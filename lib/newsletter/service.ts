// ── Newsletter: real dependencies (Supabase, Loops, env) ──────────────────
// Server only. Separate from the Stripe webhook, sign-in handoff and storage
// code; it shares only the service-role client factory.
//
// Env (server only, set per environment; see .env.local.example):
//   LOOPS_API_KEY                   existing
//   LOOPS_CONFIRM_TRANSACTIONAL_ID  the confirmation email (data variables: confirmUrl, topic)
//   LOOPS_NEWSLETTER_LIST_ID        the one mailing list
//   LOOPS_WEBHOOK_SECRET            whsec_… from Loops > Settings > Webhooks
//   EMAIL_HASH_SECRET               random, 32+ bytes; keys the IP/email HMACs
//   CRON_SECRET                     Vercel sends it to /api/newsletter/sync

import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createAdminClient } from '@/lib/supabase/admin'
import { hit } from '@/lib/rate-limit'
import { siteUrl } from '@/lib/site'
import type { Interest } from './config'
import { newToken } from './crypto'
import { parseSubscribe, processSubscribe, type Deps } from './handlers'
import { createLoopsClient } from './loops-core'
import type { NewsletterStore, PruneCounts, SubscriberStatus, SyncRow } from './types'

function check<T>(res: { data: T | null; error: { message: string; code?: string } | null }, what: string): T {
  // Postgres error messages can quote values; keep only the code.
  if (res.error) throw new Error(`${what} failed: ${res.error.code ?? 'unknown'}`)
  return res.data as T
}

const SYNC_SELECT = 'id, email, status, dj_software, pending_resubscribe, sync_generation, email_consents(interest, status, source, requested_at)'

interface SyncSelectRow {
  id: string
  email: string
  status: SubscriberStatus
  dj_software: string | null
  pending_resubscribe: boolean
  sync_generation: number
  email_consents: Array<{ interest: Interest; status: string; source: string; requested_at: string }>
}

function toSyncRow(r: SyncSelectRow): SyncRow {
  const confirmed = (r.email_consents ?? [])
    .filter((c) => c.status === 'confirmed')
    .sort((a, b) => b.requested_at.localeCompare(a.requested_at))
  return {
    id: r.id,
    email: r.email,
    status: r.status,
    pendingResubscribe: r.pending_resubscribe,
    interests: confirmed.map((c) => c.interest),
    source: confirmed[0]?.source ?? null,
    djSoftware: r.dj_software ?? null,
    generation: Number(r.sync_generation)
  }
}

export function createSupabaseNewsletterStore(admin: SupabaseClient): NewsletterStore {
  const subscribers = () => admin.from('email_subscribers')
  return {
    async checkIp(ipHash, hourLimit, dayLimit) {
      return Boolean(
        check(
          await admin.rpc('newsletter_check_ip', { p_ip_hash: ipHash, p_hour_limit: hourLimit, p_day_limit: dayLimit }),
          'newsletter_check_ip'
        )
      )
    },

    async request(a) {
      const rows = check(
        await admin.rpc('newsletter_request', {
          p_email: a.email,
          p_email_hash: a.emailHash,
          p_interest: a.interest,
          p_consent_text: a.consentText,
          p_consent_version: a.consentVersion,
          p_source: a.source,
          p_dj_type: a.djType,
          p_dj_software: a.djSoftware,
          p_token_hash: a.tokenHash,
          p_token_expires_at: a.tokenExpiresAt.toISOString(),
          p_email_limit: a.emailLimit,
          p_email_window_seconds: a.emailWindowSeconds,
          p_global_cap: a.globalCap,
          p_global_window_seconds: a.globalWindowSeconds
        }),
        'newsletter_request'
      ) as Array<{ result: string; token_id: string | null; sends_30d: number | null }>
      const row = rows?.[0]
      if (!row) throw new Error('newsletter_request returned no row')
      if (row.result === 'send') return { result: 'send', tokenId: String(row.token_id), sends30d: Number(row.sends_30d) }
      if (row.result === 'global_capped' || row.result === 'email_limited') {
        return { result: row.result, sends30d: Number(row.sends_30d) }
      }
      if (row.result === 'blocked' || row.result === 'already_confirmed') return { result: row.result }
      throw new Error('newsletter_request returned an unknown result')
    },

    async confirm(tokenHash) {
      const rows = check(await admin.rpc('newsletter_confirm', { p_token_hash: tokenHash }), 'newsletter_confirm') as Array<{
        result: string
        interest: Interest | null
        subscriber_id: string | null
      }>
      const row = rows?.[0]
      if (!row || row.result === 'invalid' || !row.interest) return { result: 'invalid' }
      if (row.result === 'confirmed') return { result: 'confirmed', interest: row.interest, subscriberId: String(row.subscriber_id) }
      if (row.result === 'already_confirmed' || row.result === 'used' || row.result === 'expired' || row.result === 'blocked') {
        return { result: row.result, interest: row.interest }
      }
      return { result: 'invalid' }
    },

    async markUnsubscribed(email, reason) {
      return String(
        check(await admin.rpc('newsletter_mark_unsubscribed', { p_email: email, p_reason: reason }), 'newsletter_mark_unsubscribed')
      )
    },

    async getSyncRow(id) {
      const row = check(await subscribers().select(SYNC_SELECT).eq('id', id).maybeSingle(), 'subscriber select')
      return row ? toSyncRow(row as unknown as SyncSelectRow) : null
    },

    async getSyncRowByEmail(email) {
      const row = check(await subscribers().select(SYNC_SELECT).eq('email', email).maybeSingle(), 'subscriber select')
      return row ? toSyncRow(row as unknown as SyncSelectRow) : null
    },

    async dueForSync(limit, maxAttempts) {
      const rows = check(
        await subscribers()
          .select(SYNC_SELECT)
          .eq('loops_sync_needed', true)
          .lt('loops_sync_attempts', maxAttempts)
          .order('updated_at', { ascending: true })
          .limit(limit),
        'sync queue select'
      )
      return ((rows ?? []) as unknown as SyncSelectRow[]).map(toSyncRow)
    },

    async markSynced(id, generation) {
      const now = new Date().toISOString()
      check(
        await subscribers()
          .update({
            loops_sync_needed: false,
            pending_resubscribe: false,
            loops_sync_attempts: 0,
            loops_last_error: null,
            loops_synced_at: now,
            loops_checked_at: now,
            updated_at: now
          })
          .eq('id', id)
          .eq('sync_generation', generation),
        'mark synced'
      )
    },

    async markSyncFailed(id, generation, code) {
      const row = check(await subscribers().select('loops_sync_attempts').eq('id', id).maybeSingle(), 'attempts select') as {
        loops_sync_attempts: number
      } | null
      if (!row) return
      check(
        await subscribers()
          .update({
            loops_sync_attempts: Number(row.loops_sync_attempts) + 1,
            loops_last_error: code.slice(0, 64),
            updated_at: new Date().toISOString()
          })
          .eq('id', id)
          .eq('sync_generation', generation),
        'mark sync failed'
      )
    },

    async dueForReconcile(limit) {
      const rows = check(
        await subscribers()
          .select('id, email, email_consents!inner(status)')
          .eq('status', 'active')
          .eq('loops_sync_needed', false)
          .eq('email_consents.status', 'confirmed')
          .order('loops_checked_at', { ascending: true, nullsFirst: true })
          .limit(limit),
        'reconcile select'
      ) as Array<{ id: string; email: string }> | null
      return (rows ?? []).map((r) => ({ id: r.id, email: r.email }))
    },

    async markChecked(id) {
      check(await subscribers().update({ loops_checked_at: new Date().toISOString() }).eq('id', id), 'mark checked')
    },

    async recordWebhook(id, eventType) {
      const { error } = await admin.from('loops_webhook_events').insert({ webhook_id: id.slice(0, 128), event_type: eventType.slice(0, 64) })
      if (!error) return true
      if (error.code === '23505') return false
      throw new Error(`webhook insert failed: ${error.code ?? 'unknown'}`)
    },

    async forgetWebhook(id) {
      check(await admin.from('loops_webhook_events').delete().eq('webhook_id', id.slice(0, 128)), 'webhook delete')
    },

    async confirmationsSent(windowSeconds) {
      const since = new Date(Date.now() - windowSeconds * 1000).toISOString()
      const { count, error } = await admin
        .from('email_guard_events')
        .select('id', { count: 'exact', head: true })
        .eq('kind', 'confirmation_sent')
        .gt('created_at', since)
      if (error) throw new Error(`guard count failed: ${error.code ?? 'unknown'}`)
      return count ?? 0
    },

    async prune(): Promise<PruneCounts> {
      const rows = check(await admin.rpc('newsletter_prune'), 'newsletter_prune') as Array<Record<string, number>> | null
      const r = rows?.[0]
      if (!r) throw new Error('newsletter_prune returned no row')
      return {
        guardEvents: Number(r.guard_events),
        webhookEvents: Number(r.webhook_events),
        tokens: Number(r.tokens),
        pendingConsents: Number(r.pending_consents),
        consentLog: Number(r.consent_log),
        subscribers: Number(r.subscribers)
      }
    }
  }
}

// Failures that mean someone didn't get what they asked for, or a job didn't
// run, log at error level so they stand out in Vercel's logs. Everything
// else is a warning. Fields are codes and counts only, never an address or
// a token.
const ERROR_EVENTS = new Set([
  'not_configured',
  'confirmation_send_failed',
  'confirmation_not_sent',
  'confirmation_cap_reached',
  'subscribe_error',
  'confirm_error',
  'loops_sync_failed',
  'reconcile_failed',
  'webhook_error',
  'webhook_failed',
  'webhook_not_configured',
  'webhook_followup_error',
  'prune_failed',
  'sync_error',
  'sync_not_configured'
])

export function log(event: string, fields?: Record<string, string | number | null>) {
  const write = ERROR_EVENTS.has(event) ? console.error : console.warn
  write(`[newsletter] ${event}`, fields ?? {})
}

export function buildNewsletterDeps(): Deps {
  return {
    store: createSupabaseNewsletterStore(createAdminClient()),
    loops: createLoopsClient({ apiKey: process.env.LOOPS_API_KEY }),
    now: () => new Date(),
    hashSecret: process.env.EMAIL_HASH_SECRET ?? '',
    confirmTransactionalId: process.env.LOOPS_CONFIRM_TRANSACTIONAL_ID ?? '',
    listId: process.env.LOOPS_NEWSLETTER_LIST_ID ?? '',
    confirmUrl: (token) => `${siteUrl()}/newsletter/confirm?token=${encodeURIComponent(token)}`,
    newToken,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    log
  }
}

// Everything a signup needs before it may store anything or send an email.
// The signup routes check it before answering (a 503 for everyone when one is
// missing); runSubscribe checks again in case it changes in between.
export function missingSubscribeConfig(): string | null {
  for (const name of [
    'NEXT_PUBLIC_SUPABASE_URL',
    'SUPABASE_SERVICE_ROLE_KEY',
    'EMAIL_HASH_SECRET',
    'LOOPS_API_KEY',
    'LOOPS_CONFIRM_TRANSACTIONAL_ID',
    'LOOPS_NEWSLETTER_LIST_ID'
  ]) {
    if (!process.env[name]) return name
  }
  return null
}

// Per-instance pre-filter so a burst on one warm instance does not reach the
// database at all. The database limits (newsletter_check_ip) are the control.
const PREFILTER_LIMIT = 10
const PREFILTER_WINDOW_MS = 10 * 60 * 1000

// Runs inside after(): never throws, never logs the address.
export async function runSubscribe(body: unknown, ip: string, forcedInterest?: Interest): Promise<void> {
  try {
    if (!hit(`newsletter:ip:${ip}`, PREFILTER_LIMIT, PREFILTER_WINDOW_MS)) return
    const missing = missingSubscribeConfig()
    if (missing) {
      log('not_configured', { missing })
      return
    }
    const outcome = await processSubscribe(buildNewsletterDeps(), parseSubscribe(body, forcedInterest), ip)
    // The visitor was told to check their email; this is the loud trace.
    if (outcome === 'send_failed') log('confirmation_not_sent', { outcome })
    else if (outcome !== 'sent' && outcome !== 'ignored') log('subscribe_outcome', { outcome })
  } catch (err) {
    log('subscribe_error', { error: err instanceof Error ? err.message.slice(0, 120) : 'unknown' })
  }
}
