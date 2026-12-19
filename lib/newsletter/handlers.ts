// ── Newsletter and waitlist logic, as pure functions ──────────────────────
// Route handlers (app/api/newsletter/*, app/api/waitlist) build real
// dependencies and call these; tests call them with fakes. Nothing here reads
// env or a request.
//
// Rules this file enforces:
//   - Supabase is the source of truth. Loops is only ever told what Supabase
//     already decided.
//   - Never send subscribed:true for a contact Loops reports as unsubscribed,
//     unless the address unsubscribed earlier AND has since confirmed a fresh
//     opt-in (pendingResubscribe, set only by newsletter_confirm).
//   - Never log an email address. log() takes counts, codes and statuses only.

import {
  CONSENT_VERSIONS,
  DEFAULT_SOURCE,
  INTERESTS,
  LIMITS,
  LOOPS_SPACING_MS,
  MAX_SYNC_ATTEMPTS,
  RECONCILE_BATCH,
  SOURCES,
  SYNC_BATCH,
  TOKEN_TTL_MS,
  TOPIC,
  type Interest
} from './config.ts'
import { hmacHex, isTokenShape, sha256Hex, verifyLoopsSignature } from './crypto.ts'
import { loopsErrorCode, type LoopsClient } from './loops-core.ts'
import type { NewsletterStore, PruneCounts, SyncRow, UnsubscribeReason } from './types.ts'
import { normalizeDjType, normalizeEmail, normalizeSoftware, softwareForLoops } from '../waitlist.ts'

export interface Deps {
  store: NewsletterStore
  loops: LoopsClient
  now(): Date
  hashSecret: string
  confirmTransactionalId: string
  listId: string
  confirmUrl(token: string): string
  newToken(): string
  sleep(ms: number): Promise<void>
  // Never pass an email address, token or IP to this.
  log(event: string, fields?: Record<string, string | number>): void
}

// ── Parsing ───────────────────────────────────────────────────────────────

export interface SubscribeInput {
  email: string
  interest: Interest
  consentVersion: string
  consentText: string
  source: string
  djType: string | null
  djSoftware: string | null
}

// Returns null for anything that must not be stored: not an object, honeypot
// filled, bad email, unknown interest, consent not given, or a consent version
// that does not match the interest. The caller never tells the visitor which.
export function parseSubscribe(raw: unknown, forcedInterest?: Interest): SubscribeInput | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const body = raw as Record<string, unknown>

  if (typeof body.website === 'string' && body.website.trim() !== '') return null

  const email = normalizeEmail(body.email)
  if (!email) return null

  const interest: Interest | null =
    forcedInterest ??
    (body.interest === undefined
      ? 'newsletter'
      : (INTERESTS as readonly unknown[]).includes(body.interest)
        ? (body.interest as Interest)
        : null)
  if (!interest) return null

  // Explicit opt-in: the box must have been ticked (it is unticked by default).
  if (body.consent !== true) return null
  const version = typeof body.consentVersion === 'string' ? body.consentVersion : ''
  const consent = CONSENT_VERSIONS[version]
  if (!consent || consent.interest !== interest) return null

  const source = (SOURCES as readonly unknown[]).includes(body.source) ? (body.source as string) : DEFAULT_SOURCE[interest]

  return {
    email,
    interest,
    consentVersion: version,
    consentText: consent.text,
    source,
    djType: normalizeDjType(body.djType),
    djSoftware: normalizeSoftware(body.djSoftware)
  }
}

// ── Subscribe (runs after the response has been sent) ─────────────────────

export type SubscribeOutcome =
  | 'ip_limited'
  | 'ignored'
  | 'blocked'
  | 'already_confirmed'
  | 'global_capped'
  | 'email_limited'
  | 'sent'
  | 'send_failed'

export async function processSubscribe(deps: Deps, input: SubscribeInput | null, ip: string): Promise<SubscribeOutcome> {
  const { store, log } = deps

  // Every submission counts against the IP, valid or not.
  if (!(await store.checkIp(hmacHex(deps.hashSecret, 'ip', ip), LIMITS.ipPerHour, LIMITS.ipPerDay))) {
    log('ip_limited')
    return 'ip_limited'
  }
  if (!input) return 'ignored'

  const token = deps.newToken()
  const r = await store.request({
    email: input.email,
    emailHash: hmacHex(deps.hashSecret, 'email', input.email),
    interest: input.interest,
    consentText: input.consentText,
    consentVersion: input.consentVersion,
    source: input.source,
    djType: input.djType,
    djSoftware: input.djSoftware,
    tokenHash: sha256Hex(token),
    tokenExpiresAt: new Date(deps.now().getTime() + TOKEN_TTL_MS),
    emailLimit: LIMITS.confirmationsPerEmail,
    emailWindowSeconds: LIMITS.confirmationsPerEmailWindowSeconds,
    globalCap: LIMITS.confirmationCap,
    globalWindowSeconds: LIMITS.confirmationCapWindowSeconds
  })

  if ('sends30d' in r) warnIfNearCap(deps, r.sends30d)
  if (r.result !== 'send') {
    if (r.result === 'global_capped') log('confirmation_cap_reached', { cap: LIMITS.confirmationCap })
    return r.result
  }

  // One immediate retry for a transient failure. The token id is the
  // idempotency key, so a retry (or a duplicate after a timeout) cannot send
  // the same confirmation twice.
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      await deps.loops.sendTransactional({
        transactionalId: deps.confirmTransactionalId,
        email: input.email,
        idempotencyKey: r.tokenId,
        dataVariables: { confirmUrl: deps.confirmUrl(token), topic: TOPIC[input.interest] }
      })
      return 'sent'
    } catch (err) {
      const code = loopsErrorCode(err)
      log('confirmation_send_failed', { code, attempt })
      if (code === 'not_configured' || /^http_4\d\d$/.test(code)) break
    }
  }
  return 'send_failed'
}

function warnIfNearCap(deps: Deps, sends: number) {
  if (sends >= LIMITS.confirmationCap * LIMITS.capWarnRatio) {
    deps.log('confirmation_cap_warning', { sends, cap: LIMITS.confirmationCap })
  }
}

// ── Confirm ───────────────────────────────────────────────────────────────

export type ConfirmStatus =
  | 'confirmed'
  | 'already_confirmed'
  | 'used'
  | 'expired'
  | 'invalid'
  | 'blocked'
  | 'unsubscribed'

export async function confirmSubscription(
  deps: Deps,
  token: unknown
): Promise<{ status: ConfirmStatus; interest?: Interest }> {
  if (!isTokenShape(token)) return { status: 'invalid' }
  const r = await deps.store.confirm(sha256Hex(token))
  if (r.result === 'invalid') return { status: 'invalid' }
  if (r.result !== 'confirmed') return { status: r.result, interest: r.interest }

  // Supabase now says confirmed. Mirror to Loops; if Loops fails, the row
  // stays queued for the daily sync and the visitor still sees success.
  const row = await deps.store.getSyncRow(r.subscriberId)
  if (row) {
    const s = await syncSubscriber(deps, row)
    if (s === 'unsubscribed_in_loops') return { status: 'unsubscribed', interest: r.interest }
  }
  return { status: 'confirmed', interest: r.interest }
}

// ── Mirror one subscriber to Loops ────────────────────────────────────────

export type SyncOutcome = 'synced' | 'unsubscribed_in_loops' | 'failed'

export async function syncSubscriber(deps: Deps, row: SyncRow): Promise<SyncOutcome> {
  const { store, loops, log } = deps
  try {
    const contact = await loops.findContact(row.email)

    if (row.status === 'active') {
      if (contact && !contact.subscribed && !row.pendingResubscribe) {
        // Loops has an unsubscribe we never heard about (missed webhook, or
        // an unsubscribe from before this system). Honor it here; do not
        // touch Loops.
        await store.markUnsubscribed(row.email, 'reconcile')
        log('loops_reported_unsubscribe')
        return 'unsubscribed_in_loops'
      }
      const subscribe = !contact || !contact.subscribed
      // Only a confirmed waitlist member's answer goes to Loops. An
      // unconfirmed signup can leave an answer on any address's row.
      const djSoftware = row.interests.includes('cloud_waitlist') ? softwareForLoops(row.djSoftware) : null
      await loops.updateContact({
        email: row.email,
        ...(subscribe ? { subscribed: true } : {}),
        mailingLists: { [deps.listId]: true },
        interests: row.interests.join(','),
        ...(row.source ? { source: row.source } : {}),
        ...(djSoftware ? { djSoftware } : {})
      })
    } else if (contact && contact.subscribed) {
      // Unsubscribed or blocked here, still subscribed in Loops (for example a
      // list-only unsubscribe): unsubscribe is global, so push it.
      await loops.updateContact({ email: row.email, subscribed: false })
    }

    await store.markSynced(row.id, row.generation)
    return 'synced'
  } catch (err) {
    const code = loopsErrorCode(err)
    await store.markSyncFailed(row.id, row.generation, code)
    log('loops_sync_failed', { code })
    return 'failed'
  }
}

// ── Daily job: retry, reconcile, prune ────────────────────────────────────

export interface SyncReport {
  synced: number
  failed: number
  unsubscribedInLoops: number
  reconciled: number
  reconcileMissing: number
  reconcileFailed: number
  confirmations30d: number
  pruned: PruneCounts | null
}

// The retention cleanup. Needs only the database, so the daily job runs it
// even when Loops is not configured or failing. Returns null on failure.
export async function runPrune(store: NewsletterStore, log: Deps['log']): Promise<PruneCounts | null> {
  try {
    const pruned = await store.prune()
    log('pruned', { ...pruned })
    return pruned
  } catch (err) {
    log('prune_failed', { error: err instanceof Error ? err.message.slice(0, 120) : 'unknown' })
    return null
  }
}

export async function runSync(deps: Deps): Promise<SyncReport> {
  const { store } = deps
  const report: SyncReport = {
    synced: 0,
    failed: 0,
    unsubscribedInLoops: 0,
    reconciled: 0,
    reconcileMissing: 0,
    reconcileFailed: 0,
    confirmations30d: 0,
    pruned: null
  }

  report.pruned = await runPrune(store, deps.log)

  // (a) Retry anything Loops has not caught up with yet.
  for (const row of await store.dueForSync(SYNC_BATCH, MAX_SYNC_ATTEMPTS)) {
    const s = await syncSubscriber(deps, row)
    if (s === 'synced') report.synced++
    else if (s === 'failed') report.failed++
    else report.unsubscribedInLoops++
    await deps.sleep(LOOPS_SPACING_MS)
  }

  // (b) Reconcile: catch unsubscribes whose webhook never arrived. This path
  // can only ever unsubscribe locally; it never writes to Loops.
  for (const row of await store.dueForReconcile(RECONCILE_BATCH)) {
    try {
      const contact = await deps.loops.findContact(row.email)
      if (contact && !contact.subscribed) {
        await store.markUnsubscribed(row.email, 'reconcile')
        report.reconciled++
      } else if (!contact) {
        // Deleted in Loops by hand. Leave it; re-adding could undo a removal.
        report.reconcileMissing++
      }
      await store.markChecked(row.id)
    } catch (err) {
      report.reconcileFailed++
      deps.log('reconcile_failed', { code: loopsErrorCode(err) })
    }
    await deps.sleep(LOOPS_SPACING_MS)
  }

  report.confirmations30d = await store.confirmationsSent(LIMITS.confirmationCapWindowSeconds)
  warnIfNearCap(deps, report.confirmations30d)
  if (report.reconcileMissing > 0) deps.log('reconcile_missing_in_loops', { count: report.reconcileMissing })
  return report
}

// ── Loops webhook ─────────────────────────────────────────────────────────

const WEBHOOK_REASONS: Record<string, UnsubscribeReason> = {
  'contact.unsubscribed': 'loops_unsubscribe',
  'contact.mailingList.unsubscribed': 'list_unsubscribe',
  'email.hardBounced': 'hard_bounce',
  'email.spamReported': 'spam_report'
}

export interface WebhookRequest {
  id: string | null
  timestamp: string | null
  signature: string | null
  rawBody: string
}

export async function handleLoopsWebhook(
  deps: Deps & { webhookSecret: string | undefined; schedule(task: () => Promise<unknown>): void },
  req: WebhookRequest
): Promise<{ status: number; body: Record<string, unknown> }> {
  if (!deps.webhookSecret) {
    deps.log('webhook_not_configured')
    return { status: 500, body: { ok: false } }
  }
  const valid = verifyLoopsSignature({
    secret: deps.webhookSecret,
    id: req.id,
    timestamp: req.timestamp,
    signature: req.signature,
    rawBody: req.rawBody,
    nowSeconds: Math.floor(deps.now().getTime() / 1000)
  })
  if (!valid) return { status: 401, body: { ok: false } }

  let event: { eventName?: unknown; contactIdentity?: { email?: unknown } }
  try {
    event = JSON.parse(req.rawBody)
  } catch {
    return { status: 400, body: { ok: false } }
  }

  const eventName = typeof event?.eventName === 'string' ? event.eventName : ''
  const reason = WEBHOOK_REASONS[eventName]
  const email = normalizeEmail(event?.contactIdentity?.email)
  // Other event types are acknowledged and ignored.
  if (!reason || !email) return { status: 200, body: { ok: true } }

  const id = req.id as string
  if (!(await deps.store.recordWebhook(id, eventName))) return { status: 200, body: { ok: true } }

  try {
    const result = await deps.store.markUnsubscribed(email, reason)
    deps.log('webhook_processed', { event: eventName, result })
    // Unsubscribe is global: a list-only unsubscribe, bounce or spam report
    // is pushed back to Loops as subscribed:false. After the response, so the
    // webhook answers quickly; the daily job retries a failure.
    if (reason !== 'loops_unsubscribe') {
      deps.schedule(async () => {
        const row = await deps.store.getSyncRowByEmail(email)
        if (row && row.status !== 'active') await syncSubscriber(deps, row)
      })
    }
    return { status: 200, body: { ok: true } }
  } catch (err) {
    // Let Loops retry: forget the id so the retry is not ignored.
    await deps.store.forgetWebhook(id).catch(() => {})
    deps.log('webhook_failed', { event: eventName, error: err instanceof Error ? err.name : 'unknown' })
    return { status: 500, body: { ok: false } }
  }
}
