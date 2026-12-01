// Run: node --test tests/*.test.mts
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { CURRENT_CONSENT, LIMITS, TOKEN_TTL_MS } from '../lib/newsletter/config.ts'
import { isTokenShape, verifyLoopsSignature } from '../lib/newsletter/crypto.ts'
import {
  confirmSubscription,
  handleLoopsWebhook,
  parseSubscribe,
  processSubscribe,
  runSync,
  syncSubscriber,
  type Deps
} from '../lib/newsletter/handlers.ts'
import { ACCEPTED_BODY, handleSubscribeRequest, UNAVAILABLE_BODY } from '../lib/newsletter/http.ts'
import { createLoopsClient, LoopsError } from '../lib/newsletter/loops-core.ts'
import { createNewsletterStore } from './helpers/newsletter-store.mts'
import { createFakeLoops } from './helpers/fake-loops.mts'

const LIST = 'list_test'
const SECRET_B64 = Buffer.from('test-webhook-secret-bytes').toString('base64')
const WEBHOOK_SECRET = `whsec_${SECRET_B64}`

function setup() {
  const clock = { now: new Date('2026-11-22T12:00:00Z') }
  const mem = createNewsletterStore(clock)
  const fake = createFakeLoops()
  const logs: Array<{ event: string; fields?: Record<string, string | number> }> = []
  const scheduled: Array<() => Promise<unknown>> = []
  let n = 0
  const deps: Deps & { webhookSecret: string; schedule(t: () => Promise<unknown>): void } = {
    store: mem.store,
    loops: fake.loops,
    now: () => clock.now,
    hashSecret: 'test-hash-secret',
    confirmTransactionalId: 'tx_confirm',
    listId: LIST,
    confirmUrl: (t) => `https://example.invalid/newsletter/confirm?token=${t}`,
    newToken: () => String(++n).padStart(43, 'a'),
    sleep: async () => {},
    log: (event, fields) => logs.push({ event, fields }),
    webhookSecret: WEBHOOK_SECRET,
    schedule: (t) => scheduled.push(t)
  }
  const advance = (ms: number) => {
    clock.now = new Date(clock.now.getTime() + ms)
    mem.ageGuard(ms)
  }
  return { deps, mem, fake, logs, clock, scheduled, advance }
}

const body = (email: string, interest: 'newsletter' | 'cloud_waitlist' = 'newsletter', extra: Record<string, unknown> = {}) => ({
  email,
  interest,
  consent: true,
  consentVersion: CURRENT_CONSENT[interest].version,
  ...extra
})

let ipN = 0
const freshIp = () => `203.0.113.${++ipN}`

async function subscribe(ctx: ReturnType<typeof setup>, email: string, interest: 'newsletter' | 'cloud_waitlist' = 'newsletter', ip = freshIp()) {
  return processSubscribe(ctx.deps, parseSubscribe(body(email, interest)), ip)
}

// The token from the most recent confirmation email to this address.
function lastToken(ctx: ReturnType<typeof setup>, email: string): string {
  const send = ctx.fake.sends().filter((s) => s.email === email).at(-1)
  assert.ok(send, 'a confirmation was sent')
  const url = (send.body as { dataVariables: { confirmUrl: string } }).dataVariables.confirmUrl
  return new URL(url).searchParams.get('token')!
}

function signed(payload: unknown, opts: { id?: string; ts?: number; secret?: string } = {}) {
  const rawBody = JSON.stringify(payload)
  const id = opts.id ?? `msg_${Math.random().toString(36).slice(2)}`
  const ts = String(opts.ts ?? Math.floor(new Date('2026-11-22T12:00:00Z').getTime() / 1000))
  const key = Buffer.from((opts.secret ?? WEBHOOK_SECRET).replace(/^whsec_/, ''), 'base64')
  const sig = createHmac('sha256', key).update(`${id}.${ts}.${rawBody}`).digest('base64')
  return { id, timestamp: ts, signature: `v1,${sig}`, rawBody }
}

const event = (eventName: string, email: string) => ({
  eventName,
  eventTime: 1795000000,
  webhookSchemaVersion: '1.0.0',
  contactIdentity: { id: 'c1', email, userId: null }
})

// ── Parsing ───────────────────────────────────────────────────────────────

test('parse: accepts a ticked box with the current wording version', () => {
  const p = parseSubscribe(body('  Fan@Example.com ', 'newsletter', { source: 'welcome' }))
  assert.equal(p?.email, 'fan@example.com')
  assert.equal(p?.consentText, CURRENT_CONSENT.newsletter.text)
  assert.equal(p?.source, 'welcome')
})

test('parse: rejects no consent, false consent, wrong version, honeypot, bad email, bad interest', () => {
  for (const bad of [
    { ...body('a@example.com'), consent: undefined },
    { ...body('a@example.com'), consent: 'true' },
    { ...body('a@example.com'), consent: false },
    { ...body('a@example.com'), consentVersion: 'nope' },
    { ...body('a@example.com'), consentVersion: CURRENT_CONSENT.cloud_waitlist.version },
    { ...body('a@example.com'), website: 'spam.example' },
    { ...body('not-an-email') },
    { ...body('a@example.com'), interest: 'everything' },
    null,
    [body('a@example.com')],
    'a@example.com'
  ]) {
    assert.equal(parseSubscribe(bad), null, JSON.stringify(bad))
  }
})

test('parse: /api/waitlist forces cloud_waitlist and needs the waitlist wording', () => {
  assert.equal(parseSubscribe(body('a@example.com', 'newsletter'), 'cloud_waitlist'), null)
  const p = parseSubscribe(body('a@example.com', 'cloud_waitlist', { djType: 'working', djSoftware: 'Serato' }), 'cloud_waitlist')
  assert.equal(p?.interest, 'cloud_waitlist')
  assert.equal(p?.source, 'waitlist')
  assert.equal(p?.djType, 'working')
  assert.equal(p?.djSoftware, 'Serato')
  // An unlisted software value is dropped, not a reason to reject the signup.
  const q = parseSubscribe(body('a@example.com', 'cloud_waitlist', { djSoftware: 'Winamp' }), 'cloud_waitlist')
  assert.equal(q?.email, 'a@example.com')
  assert.equal(q?.djSoftware, null)
})

// ── Identical responses ───────────────────────────────────────────────────

test('every submission gets a byte-identical response, and work is deferred', async () => {
  const requests = [
    JSON.stringify(body('new@example.com')),
    JSON.stringify(body('new@example.com')), // duplicate
    JSON.stringify({ email: 'x@example.com' }), // no consent
    JSON.stringify({ ...body('x@example.com'), website: 'bot' }), // honeypot
    JSON.stringify(body('nope')), // invalid email
    '{not json',
    '',
    '[]',
    'x'.repeat(20_000)
  ]
  const seen: string[] = []
  for (const text of requests) {
    let scheduled = 0
    const res = await handleSubscribeRequest(new Request('https://example.invalid/api/newsletter/subscribe', { method: 'POST', body: text }), {
      ip: '203.0.113.9',
      schedule: () => void scheduled++,
      process: async () => {
        throw new Error('must not run inline')
      }
    })
    assert.equal(scheduled, 1)
    seen.push(JSON.stringify({ status: res.status, headers: [...res.headers.entries()], body: await res.text() }))
  }
  assert.equal(new Set(seen).size, 1)
  assert.equal(JSON.parse(seen[0]).body, ACCEPTED_BODY)
})

test('signup endpoint: a missing setting gives every submission the same 503, and nothing runs', async () => {
  const requests = [
    JSON.stringify({ email: 'new@example.com', consent: true, consentVersion: 'newsletter-2026-11-22' }),
    JSON.stringify({ email: 'x@example.com' }),
    '{not json',
    ''
  ]
  const seen: string[] = []
  const logged: Array<[string, Record<string, string> | undefined]> = []
  for (const text of requests) {
    let scheduled = 0
    const res = await handleSubscribeRequest(new Request('https://example.invalid/api/waitlist', { method: 'POST', body: text }), {
      ip: '203.0.113.9',
      schedule: () => void scheduled++,
      process: async () => {
        throw new Error('must not run')
      },
      missingConfig: () => 'LOOPS_CONFIRM_TRANSACTIONAL_ID',
      log: (event, fields) => void logged.push([event, fields])
    })
    assert.equal(scheduled, 0)
    seen.push(JSON.stringify({ status: res.status, headers: [...res.headers.entries()], body: await res.text() }))
  }
  assert.equal(new Set(seen).size, 1)
  assert.equal(JSON.parse(seen[0]).status, 503)
  assert.equal(JSON.parse(seen[0]).body, UNAVAILABLE_BODY)
  // Only the setting's name is logged, never the request.
  assert.deepEqual(logged[0], ['not_configured', { missing: 'LOOPS_CONFIRM_TRANSACTIONAL_ID' }])
  assert.ok(!JSON.stringify(logged).includes('example.com'))
})

test('signup endpoint: with every setting present the normal 200 is unchanged', async () => {
  let scheduled = 0
  const res = await handleSubscribeRequest(new Request('https://example.invalid/api/waitlist', { method: 'POST', body: '{}' }), {
    ip: '203.0.113.9',
    schedule: () => void scheduled++,
    process: async () => {},
    missingConfig: () => null
  })
  assert.equal(scheduled, 1)
  assert.equal(res.status, 200)
  assert.equal(await res.text(), ACCEPTED_BODY)
})

// ── Tokens ────────────────────────────────────────────────────────────────

test('token: single use; a second click says already confirmed', async () => {
  const ctx = setup()
  assert.equal(await subscribe(ctx, 'a@example.com'), 'sent')
  const token = lastToken(ctx, 'a@example.com')
  assert.ok(isTokenShape(token))
  assert.deepEqual(await confirmSubscription(ctx.deps, token), { status: 'confirmed', interest: 'newsletter' })
  assert.deepEqual(await confirmSubscription(ctx.deps, token), { status: 'already_confirmed', interest: 'newsletter' })
  assert.equal(ctx.mem.tokens.filter((t) => t.usedAt !== null).length, 1)
})

test('token: two parallel clicks confirm once', async () => {
  const ctx = setup()
  await subscribe(ctx, 'a@example.com')
  const token = lastToken(ctx, 'a@example.com')
  const [r1, r2] = await Promise.all([confirmSubscription(ctx.deps, token), confirmSubscription(ctx.deps, token)])
  assert.deepEqual([r1.status, r2.status].sort(), ['already_confirmed', 'confirmed'])
})

test('token: expires after 24 hours and then does nothing', async () => {
  const ctx = setup()
  await subscribe(ctx, 'a@example.com')
  const token = lastToken(ctx, 'a@example.com')
  ctx.advance(TOKEN_TTL_MS + 1)
  assert.deepEqual(await confirmSubscription(ctx.deps, token), { status: 'expired', interest: 'newsletter' })
  assert.equal(ctx.mem.consents('a@example.com')[0].status, 'pending')
  assert.equal(ctx.fake.calls.filter((c) => c.op === 'update').length, 0)
})

test('token: just inside 24 hours still works', async () => {
  const ctx = setup()
  await subscribe(ctx, 'a@example.com')
  const token = lastToken(ctx, 'a@example.com')
  ctx.advance(TOKEN_TTL_MS - 1000)
  assert.equal((await confirmSubscription(ctx.deps, token)).status, 'confirmed')
})

test('token: a newer signup revokes the older link', async () => {
  const ctx = setup()
  await subscribe(ctx, 'a@example.com')
  const first = lastToken(ctx, 'a@example.com')
  await subscribe(ctx, 'a@example.com')
  const second = lastToken(ctx, 'a@example.com')
  assert.equal((await confirmSubscription(ctx.deps, first)).status, 'expired')
  assert.equal((await confirmSubscription(ctx.deps, second)).status, 'confirmed')
})

test('token: malformed and unknown tokens are invalid', async () => {
  const ctx = setup()
  for (const t of [undefined, '', 'short', 'x'.repeat(44), 42, 'a'.repeat(43)]) {
    assert.deepEqual(await confirmSubscription(ctx.deps, t), { status: 'invalid' })
  }
})

test('only the token hash is stored', async () => {
  const ctx = setup()
  await subscribe(ctx, 'a@example.com')
  const token = lastToken(ctx, 'a@example.com')
  assert.equal(ctx.mem.tokens.some((t) => t.hash === token), false)
  assert.match(ctx.mem.tokens[0].hash, /^[0-9a-f]{64}$/)
})

test('confirming syncs to Loops: on the list, with interests, no audience add at send time', async () => {
  const ctx = setup()
  await subscribe(ctx, 'a@example.com', 'cloud_waitlist')
  await confirmSubscription(ctx.deps, lastToken(ctx, 'a@example.com'))
  assert.deepEqual(ctx.fake.contacts.get('a@example.com'), {
    subscribed: true,
    mailingLists: { [LIST]: true },
    interests: 'cloud_waitlist',
    source: 'waitlist'
  })
  assert.equal(ctx.mem.sub('a@example.com')?.syncNeeded, false)
})

// ── No resubscribe after an unsubscribe ───────────────────────────────────

test('unsubscribe via webhook: an earlier pending link no longer works', async () => {
  const ctx = setup()
  await subscribe(ctx, 'a@example.com', 'cloud_waitlist')
  await confirmSubscription(ctx.deps, lastToken(ctx, 'a@example.com'))
  await subscribe(ctx, 'a@example.com', 'newsletter') // pending newsletter link
  const pending = lastToken(ctx, 'a@example.com')

  const r = await handleLoopsWebhook(ctx.deps, signed(event('contact.unsubscribed', 'a@example.com')))
  assert.equal(r.status, 200)
  assert.equal(ctx.mem.sub('a@example.com')?.status, 'unsubscribed')

  assert.equal((await confirmSubscription(ctx.deps, pending)).status, 'expired')
  assert.equal(ctx.mem.sub('a@example.com')?.status, 'unsubscribed')
  assert.equal(ctx.fake.resubscribeAttempts('a@example.com').length, 1) // only the original confirm
})

test('Loops says unsubscribed at confirm time (missed webhook): honored, never resubscribed', async () => {
  const ctx = setup()
  ctx.fake.contacts.set('a@example.com', { subscribed: false, mailingLists: {} })
  await subscribe(ctx, 'a@example.com')
  const r = await confirmSubscription(ctx.deps, lastToken(ctx, 'a@example.com'))
  assert.equal(r.status, 'unsubscribed')
  assert.equal(ctx.mem.sub('a@example.com')?.status, 'unsubscribed')
  assert.equal(ctx.mem.sub('a@example.com')?.unsubscribeReason, 'reconcile')
  assert.equal(ctx.fake.calls.filter((c) => c.op === 'update').length, 0)
  assert.equal(ctx.fake.contacts.get('a@example.com')?.subscribed, false)
})

test('voluntary unsubscribe, then a fresh double opt-in: resubscribed exactly once', async () => {
  const ctx = setup()
  await subscribe(ctx, 'a@example.com')
  await confirmSubscription(ctx.deps, lastToken(ctx, 'a@example.com'))
  ctx.fake.contacts.get('a@example.com')!.subscribed = false
  await handleLoopsWebhook(ctx.deps, signed(event('contact.unsubscribed', 'a@example.com')))

  // Signing up again sends a new confirmation but changes nothing yet.
  await subscribe(ctx, 'a@example.com')
  assert.equal(ctx.mem.sub('a@example.com')?.status, 'unsubscribed')
  assert.equal(ctx.fake.contacts.get('a@example.com')?.subscribed, false)

  const r = await confirmSubscription(ctx.deps, lastToken(ctx, 'a@example.com'))
  assert.equal(r.status, 'confirmed')
  assert.equal(ctx.fake.contacts.get('a@example.com')?.subscribed, true)
  assert.equal(ctx.mem.sub('a@example.com')?.pendingResubscribe, false)

  // Unsubscribes again in Loops and the webhook is lost: the daily job
  // records it locally and does not resubscribe.
  ctx.fake.contacts.get('a@example.com')!.subscribed = false
  const before = ctx.fake.resubscribeAttempts('a@example.com').length
  const report = await runSync(ctx.deps)
  assert.equal(report.reconciled, 1)
  assert.equal(ctx.mem.sub('a@example.com')?.status, 'unsubscribed')
  assert.equal(ctx.fake.resubscribeAttempts('a@example.com').length, before)
  assert.equal(ctx.fake.contacts.get('a@example.com')?.subscribed, false)
})

test('reconcile only ever unsubscribes locally; it never writes to Loops', async () => {
  const ctx = setup()
  for (const e of ['a@example.com', 'b@example.com', 'c@example.com']) {
    await subscribe(ctx, e)
    await confirmSubscription(ctx.deps, lastToken(ctx, e))
  }
  ctx.fake.contacts.get('b@example.com')!.subscribed = false
  ctx.fake.contacts.delete('c@example.com')
  const updatesBefore = ctx.fake.calls.filter((c) => c.op === 'update').length
  const report = await runSync(ctx.deps)
  assert.equal(report.reconciled, 1)
  assert.equal(report.reconcileMissing, 1)
  assert.equal(ctx.fake.calls.filter((c) => c.op === 'update').length, updatesBefore)
  assert.equal(ctx.mem.sub('b@example.com')?.status, 'unsubscribed')
  assert.equal(ctx.mem.sub('a@example.com')?.status, 'active')
  assert.equal(ctx.mem.sub('c@example.com')?.status, 'active')
})

test('hard bounce blocks permanently; later signups send nothing', async () => {
  const ctx = setup()
  await subscribe(ctx, 'a@example.com')
  await confirmSubscription(ctx.deps, lastToken(ctx, 'a@example.com'))
  await handleLoopsWebhook(ctx.deps, signed(event('email.hardBounced', 'a@example.com')))
  // Loops sends contact.unsubscribed after a bounce: must not downgrade.
  await handleLoopsWebhook(ctx.deps, signed(event('contact.unsubscribed', 'a@example.com')))
  assert.equal(ctx.mem.sub('a@example.com')?.status, 'blocked')

  const sendsBefore = ctx.fake.sends().length
  assert.equal(await subscribe(ctx, 'a@example.com'), 'blocked')
  assert.equal(await subscribe(ctx, 'a@example.com', 'cloud_waitlist'), 'blocked')
  assert.equal(ctx.fake.sends().length, sendsBefore)
})

test('spam report blocks an address we have never seen', async () => {
  const ctx = setup()
  await handleLoopsWebhook(ctx.deps, signed(event('email.spamReported', 'unknown@example.com')))
  assert.equal(ctx.mem.sub('unknown@example.com')?.status, 'blocked')
  assert.equal(await subscribe(ctx, 'unknown@example.com'), 'blocked')
})

test('a list-only unsubscribe is global: pushed back to Loops as subscribed:false', async () => {
  const ctx = setup()
  await subscribe(ctx, 'a@example.com')
  await confirmSubscription(ctx.deps, lastToken(ctx, 'a@example.com'))
  const r = await handleLoopsWebhook(ctx.deps, signed({ ...event('contact.mailingList.unsubscribed', 'a@example.com'), mailingList: { id: LIST } }))
  assert.equal(r.status, 200)
  assert.equal(ctx.scheduled.length, 1)
  await ctx.scheduled[0]()
  assert.equal(ctx.fake.contacts.get('a@example.com')?.subscribed, false)
  assert.equal(ctx.mem.sub('a@example.com')?.syncNeeded, false)
})

// ── Rate limits ───────────────────────────────────────────────────────────

test('IP limit: 5 per hour, then nothing is stored or sent', async () => {
  const ctx = setup()
  const ip = freshIp()
  for (let i = 0; i < LIMITS.ipPerHour; i++) assert.equal(await subscribe(ctx, `u${i}@example.com`, 'newsletter', ip), 'sent')
  assert.equal(await subscribe(ctx, 'late@example.com', 'newsletter', ip), 'ip_limited')
  assert.equal(ctx.mem.sub('late@example.com'), undefined)
  // Invalid submissions count too.
  assert.equal(await processSubscribe(ctx.deps, null, ip), 'ip_limited')
  ctx.advance(60 * 60 * 1000 + 1)
  assert.equal(await subscribe(ctx, 'late@example.com', 'newsletter', ip), 'sent')
})

test('IP limit: 20 per day', async () => {
  const ctx = setup()
  const ip = freshIp()
  let sent = 0
  for (let hour = 0; hour < 5; hour++) {
    for (let i = 0; i < LIMITS.ipPerHour; i++) {
      if ((await processSubscribe(ctx.deps, null, ip)) !== 'ip_limited') sent++
    }
    ctx.advance(60 * 60 * 1000 + 1)
  }
  assert.equal(sent, LIMITS.ipPerDay)
})

test('per-email limit: 3 confirmations per 24 hours', async () => {
  const ctx = setup()
  const results = []
  for (let i = 0; i < 4; i++) results.push(await subscribe(ctx, 'a@example.com'))
  assert.deepEqual(results, ['sent', 'sent', 'sent', 'email_limited'])
  assert.equal(ctx.fake.sends().length, 3)
  ctx.advance(24 * 60 * 60 * 1000 + 1)
  assert.equal(await subscribe(ctx, 'a@example.com'), 'sent')
})

test('global cap: stops sends at the cap and warns from 80%', async () => {
  const ctx = setup()
  const warnAt = LIMITS.confirmationCap * LIMITS.capWarnRatio
  for (let i = 0; i < LIMITS.confirmationCap; i++) ctx.mem.guard.push({ kind: 'confirmation_sent', email: `h${i}`, at: ctx.clock.now.getTime() })
  ctx.mem.guard.splice(warnAt - 1) // now at warnAt - 1 sends
  assert.equal(await subscribe(ctx, 'a@example.com'), 'sent')
  assert.ok(ctx.logs.some((l) => l.event === 'confirmation_cap_warning' && l.fields?.sends === warnAt))
  while (ctx.mem.guard.filter((g) => g.kind === 'confirmation_sent').length < LIMITS.confirmationCap) {
    ctx.mem.guard.push({ kind: 'confirmation_sent', email: 'x', at: ctx.clock.now.getTime() })
  }
  const sends = ctx.fake.sends().length
  assert.equal(await subscribe(ctx, 'b@example.com'), 'global_capped')
  assert.equal(ctx.fake.sends().length, sends)
  assert.ok(ctx.logs.some((l) => l.event === 'confirmation_cap_reached'))
})

test('already confirmed: no second email', async () => {
  const ctx = setup()
  await subscribe(ctx, 'a@example.com')
  await confirmSubscription(ctx.deps, lastToken(ctx, 'a@example.com'))
  assert.equal(await subscribe(ctx, 'a@example.com'), 'already_confirmed')
  assert.equal(ctx.fake.sends().length, 1)
})

// ── Loops failures ────────────────────────────────────────────────────────

test('confirmation send: one retry with the same idempotency key, delivered once', async () => {
  const ctx = setup()
  ctx.fake.fail.send = 1
  assert.equal(await subscribe(ctx, 'a@example.com'), 'sent')
  const keys = ctx.fake.sends().map((s) => s.key)
  assert.equal(keys.length, 2)
  assert.equal(keys[0], keys[1])
  assert.equal(ctx.fake.delivered(), 1)
})

test('confirmation send: a 4xx is not retried', async () => {
  const ctx = setup()
  ctx.fake.fail.send = 1
  ctx.fake.fail.code = 'http_400'
  assert.equal(await subscribe(ctx, 'a@example.com'), 'send_failed')
  assert.equal(ctx.fake.sends().length, 1)
})

test('Loops down at confirm: visitor still sees success, the daily job retries, no duplicates', async () => {
  const ctx = setup()
  await subscribe(ctx, 'a@example.com')
  ctx.fake.fail.find = 1
  const r = await confirmSubscription(ctx.deps, lastToken(ctx, 'a@example.com'))
  assert.equal(r.status, 'confirmed')
  assert.equal(ctx.mem.sub('a@example.com')?.status, 'active')
  assert.equal(ctx.mem.sub('a@example.com')?.syncNeeded, true)
  assert.equal(ctx.mem.sub('a@example.com')?.lastError, 'http_500')
  assert.equal(ctx.fake.contacts.has('a@example.com'), false)

  const first = await runSync(ctx.deps)
  assert.equal(first.synced, 1)
  assert.equal(ctx.fake.contacts.get('a@example.com')?.subscribed, true)
  const updates = ctx.fake.calls.filter((c) => c.op === 'update').length

  const second = await runSync(ctx.deps)
  assert.equal(second.synced, 0)
  assert.equal(ctx.fake.calls.filter((c) => c.op === 'update').length, updates)
})

test('a sync that finishes after a newer unsubscribe does not clear it', async () => {
  const ctx = setup()
  await subscribe(ctx, 'a@example.com')
  await confirmSubscription(ctx.deps, lastToken(ctx, 'a@example.com'))
  const stale = await ctx.mem.store.getSyncRow(ctx.mem.sub('a@example.com')!.id)
  await ctx.mem.store.markUnsubscribed('a@example.com', 'list_unsubscribe') // needs a push
  await ctx.mem.store.markSynced(stale!.id, stale!.generation) // old generation: ignored
  assert.equal(ctx.mem.sub('a@example.com')?.syncNeeded, true)
})

// ── Webhook ───────────────────────────────────────────────────────────────

test('webhook: bad signature, wrong secret, stale timestamp and missing headers are rejected', async () => {
  const ctx = setup()
  const good = signed(event('contact.unsubscribed', 'a@example.com'))
  const cases = [
    { ...good, signature: 'v1,AAAA' },
    signed(event('contact.unsubscribed', 'a@example.com'), { secret: `whsec_${Buffer.from('other').toString('base64')}` }),
    signed(event('contact.unsubscribed', 'a@example.com'), { ts: Math.floor(ctx.clock.now.getTime() / 1000) - 301 }),
    { ...good, rawBody: good.rawBody.replace('a@example.com', 'b@example.com') },
    { ...good, id: null },
    { ...good, signature: null }
  ]
  for (const c of cases) assert.equal((await handleLoopsWebhook(ctx.deps, c)).status, 401)
  assert.equal(ctx.mem.sub('a@example.com'), undefined)
})

test('webhook: accepts any v1 entry during secret rotation', () => {
  const good = signed(event('contact.unsubscribed', 'a@example.com'))
  assert.equal(
    verifyLoopsSignature({ secret: WEBHOOK_SECRET, ...good, signature: `v1,b2xk ${good.signature}`, nowSeconds: Number(good.timestamp) }),
    true
  )
})

test('webhook: a redelivered id is processed once; unknown events are acknowledged', async () => {
  const ctx = setup()
  await subscribe(ctx, 'a@example.com')
  await confirmSubscription(ctx.deps, lastToken(ctx, 'a@example.com'))
  const req = signed(event('email.spamReported', 'a@example.com'), { id: 'msg_1' })
  assert.equal((await handleLoopsWebhook(ctx.deps, req)).status, 200)
  assert.equal((await handleLoopsWebhook(ctx.deps, req)).status, 200)
  assert.equal(ctx.logs.filter((l) => l.event === 'webhook_processed').length, 1)
  assert.equal((await handleLoopsWebhook(ctx.deps, signed(event('campaign.email.sent', 'a@example.com')))).status, 200)
})

test('webhook: a processing failure returns 500 and lets the retry through', async () => {
  const ctx = setup()
  const real = ctx.mem.store.markUnsubscribed
  ctx.mem.store.markUnsubscribed = async () => {
    throw new Error('db down')
  }
  const req = signed(event('contact.unsubscribed', 'a@example.com'), { id: 'msg_2' })
  assert.equal((await handleLoopsWebhook(ctx.deps, req)).status, 500)
  ctx.mem.store.markUnsubscribed = real
  await subscribe(ctx, 'a@example.com')
  await confirmSubscription(ctx.deps, lastToken(ctx, 'a@example.com'))
  assert.equal((await handleLoopsWebhook(ctx.deps, req)).status, 200)
  assert.equal(ctx.mem.sub('a@example.com')?.status, 'unsubscribed')
})

test('webhook: no secret configured fails closed', async () => {
  const ctx = setup()
  const r = await handleLoopsWebhook({ ...ctx.deps, webhookSecret: undefined }, signed(event('contact.unsubscribed', 'a@example.com')))
  assert.equal(r.status, 500)
})

// ── Logging ───────────────────────────────────────────────────────────────

test('nothing logged ever contains an email address or token', async () => {
  const ctx = setup()
  ctx.fake.fail.send = 2
  await subscribe(ctx, 'a@example.com')
  await subscribe(ctx, 'b@example.com')
  ctx.fake.fail.find = 1
  await confirmSubscription(ctx.deps, lastToken(ctx, 'b@example.com'))
  await handleLoopsWebhook(ctx.deps, signed(event('email.hardBounced', 'b@example.com')))
  await runSync(ctx.deps)
  assert.ok(ctx.logs.length > 0)
  const text = JSON.stringify(ctx.logs)
  assert.equal(text.includes('@'), false, text)
  assert.equal(text.includes('aaaaaaaa'), false)
})

// ── Loops client ──────────────────────────────────────────────────────────

test('Loops client: transactional sends addToAudience false and the idempotency key; 409 = duplicate', async () => {
  const seen: Array<{ url: string; init: RequestInit }> = []
  let status = 200
  const client = createLoopsClient({
    apiKey: 'test-key',
    fetch: (async (url: string, init: RequestInit) => {
      seen.push({ url, init })
      return new Response('{"success":true}', { status })
    }) as typeof fetch
  })
  assert.equal(await client.sendTransactional({ transactionalId: 'tx', email: 'a@example.com', dataVariables: { confirmUrl: 'u' }, idempotencyKey: 'k1' }), 'sent')
  const sent = JSON.parse(String(seen[0].init.body))
  assert.equal(sent.addToAudience, false)
  assert.equal((seen[0].init.headers as Record<string, string>)['Idempotency-Key'], 'k1')
  assert.equal(seen[0].url, 'https://app.loops.so/api/v1/transactional')
  status = 409
  assert.equal(await client.sendTransactional({ transactionalId: 'tx', email: 'a@example.com', dataVariables: {}, idempotencyKey: 'k1' }), 'duplicate')
})

test('Loops client: find maps [] to null; errors carry the status only, never the body', async () => {
  let reply = new Response('[]', { status: 200 })
  const client = createLoopsClient({ apiKey: 'k', fetch: (async () => reply) as unknown as typeof fetch })
  assert.equal(await client.findContact('a@example.com'), null)
  reply = new Response('[{"email":"a@example.com","subscribed":false}]', { status: 200 })
  assert.deepEqual(await client.findContact('a@example.com'), { subscribed: false })
  reply = new Response('{"message":"bad a@example.com"}', { status: 400 })
  await assert.rejects(client.findContact('a@example.com'), (e: unknown) => {
    assert.ok(e instanceof LoopsError)
    assert.equal(e.code, 'http_400')
    assert.equal(e.message.includes('@'), false)
    return true
  })
})

test('Loops client: no API key means not_configured, and no request is made', async () => {
  let calls = 0
  const client = createLoopsClient({ apiKey: undefined, fetch: (async () => (calls++, new Response('[]'))) as unknown as typeof fetch })
  await assert.rejects(client.findContact('a@example.com'), (e: unknown) => e instanceof LoopsError && e.code === 'not_configured')
  assert.equal(calls, 0)
})

// ── Retention cleanup (newsletter_prune) ─────────────────────────────────

const DAY = 24 * 60 * 60 * 1000
const jump = (ctx: ReturnType<typeof setup>, ms: number) => {
  ctx.clock.now = new Date(ctx.clock.now.getTime() + ms)
}

test('cleanup deletes a never-confirmed sign-up 30 days after the last request, not before', async () => {
  const ctx = setup()
  await subscribe(ctx, 'a@example.com')
  jump(ctx, 29 * DAY)
  await runSync(ctx.deps)
  assert.ok(ctx.mem.sub('a@example.com'), 'kept at 29 days')
  jump(ctx, 2 * DAY)
  const report = await runSync(ctx.deps)
  assert.equal(ctx.mem.sub('a@example.com'), undefined)
  assert.equal(report.pruned?.pendingConsents, 1)
  assert.equal(report.pruned?.subscribers, 1)
})

test('cleanup deletes a stale pending second interest but keeps the confirmed one', async () => {
  const ctx = setup()
  await subscribe(ctx, 'a@example.com', 'cloud_waitlist')
  await confirmSubscription(ctx.deps, lastToken(ctx, 'a@example.com'))
  await subscribe(ctx, 'a@example.com', 'newsletter')
  const pendingToken = lastToken(ctx, 'a@example.com')
  jump(ctx, 31 * DAY)
  await runSync(ctx.deps)
  assert.deepEqual(
    ctx.mem.consents('a@example.com').map((c) => [c.interest, c.status]),
    [['cloud_waitlist', 'confirmed']]
  )
  assert.equal(ctx.mem.sub('a@example.com')?.status, 'active')
  assert.equal((await confirmSubscription(ctx.deps, pendingToken)).status, 'invalid')
})

test('cleanup deletes an unconfirmed re-request after unsubscribing but keeps the unsubscribe record', async () => {
  const ctx = setup()
  await subscribe(ctx, 'a@example.com')
  await confirmSubscription(ctx.deps, lastToken(ctx, 'a@example.com'))
  await ctx.mem.store.markUnsubscribed('a@example.com', 'loops_unsubscribe')
  await subscribe(ctx, 'a@example.com')
  assert.equal(ctx.mem.consents('a@example.com')[0].status, 'pending')
  jump(ctx, 31 * DAY)
  await runSync(ctx.deps)
  assert.equal(ctx.mem.consents('a@example.com').length, 0)
  assert.equal(ctx.mem.sub('a@example.com')?.status, 'unsubscribed')
})

test('cleanup deletes rate-limit records once 30 days old', async () => {
  const ctx = setup()
  await subscribe(ctx, 'a@example.com')
  assert.ok(ctx.mem.guard.length > 0)
  jump(ctx, 29 * DAY)
  await runSync(ctx.deps)
  assert.ok(ctx.mem.guard.length > 0, 'kept at 29 days')
  jump(ctx, 2 * DAY)
  const report = await runSync(ctx.deps)
  assert.equal(ctx.mem.guard.length, 0)
  assert.ok((report.pruned?.guardEvents ?? 0) > 0)
})

test('a failed cleanup is reported and does not stop the Loops sync', async () => {
  const ctx = setup()
  await subscribe(ctx, 'a@example.com')
  await confirmSubscription(ctx.deps, lastToken(ctx, 'a@example.com'))
  ctx.mem.store.prune = async () => {
    throw new Error('db down')
  }
  ctx.fake.contacts.get('a@example.com')!.subscribed = false
  const report = await runSync(ctx.deps)
  assert.equal(report.pruned, null)
  assert.ok(ctx.logs.some((l) => l.event === 'prune_failed'))
  assert.equal(report.reconciled, 1)
})

// ── Legacy waitlist rows (as the migration queues them) ──────────────────

const legacyRow = (email: string, djSoftware: string | null = null) => ({
  id: `legacy-${email}`,
  email,
  status: 'active' as const,
  pendingResubscribe: false,
  interests: ['cloud_waitlist' as const],
  source: 'waitlist',
  djSoftware,
  generation: 1
})

test('legacy sync: an existing subscribed Loops contact gets interests=cloud_waitlist and the list, nothing else', async () => {
  const ctx = setup()
  ctx.fake.contacts.set('old@example.com', { subscribed: true, mailingLists: {}, interests: 'newsletter' })
  assert.equal(await syncSubscriber(ctx.deps, legacyRow('old@example.com')), 'synced')
  const update = ctx.fake.calls.find((c) => c.op === 'update')!.body as Record<string, unknown>
  assert.equal(update.interests, 'cloud_waitlist')
  assert.deepEqual(update.mailingLists, { [LIST]: true })
  assert.equal('subscribed' in update, false)
  assert.equal(ctx.fake.contacts.get('old@example.com')?.interests, 'cloud_waitlist')
})

test('sync: djSoftware reaches Loops as a listed option; legacy free text becomes Other', async () => {
  const ctx = setup()
  await syncSubscriber(ctx.deps, legacyRow('a@example.com', 'rekordbox'))
  await syncSubscriber(ctx.deps, legacyRow('b@example.com', 'Serato DJ Pro 3'))
  assert.equal(ctx.fake.contacts.get('a@example.com')?.djSoftware, 'Rekordbox')
  assert.equal(ctx.fake.contacts.get('b@example.com')?.djSoftware, 'Other')
})

test('sync: djSoftware is not sent without a confirmed waitlist interest', async () => {
  const ctx = setup()
  await syncSubscriber(ctx.deps, { ...legacyRow('n@example.com', 'Serato'), interests: ['newsletter'] })
  const c = ctx.fake.contacts.get('n@example.com')
  assert.equal(c?.interests, 'newsletter')
  assert.equal(c?.djSoftware, undefined)
})

test('an unconfirmed waitlist answer on a newsletter address never reaches Loops', async () => {
  const ctx = setup()
  await subscribe(ctx, 'n@example.com')
  const newsletterToken = lastToken(ctx, 'n@example.com')
  await processSubscribe(ctx.deps, parseSubscribe(body('n@example.com', 'cloud_waitlist', { djSoftware: 'Serato' })), freshIp())
  assert.equal(ctx.mem.sub('n@example.com')?.djSoftware, null, 'not stored on the subscriber before its own link is confirmed')
  assert.equal((await confirmSubscription(ctx.deps, newsletterToken)).status, 'confirmed')
  assert.equal(ctx.fake.contacts.get('n@example.com')?.djSoftware, undefined)
  // Confirming the waitlist too sends it.
  assert.equal((await confirmSubscription(ctx.deps, lastToken(ctx, 'n@example.com'))).status, 'confirmed')
  assert.equal(ctx.fake.contacts.get('n@example.com')?.djSoftware, 'Serato')
})

test('legacy sync: a contact unsubscribed in Loops is recorded as unsubscribed, never resubscribed', async () => {
  const ctx = setup()
  ctx.fake.contacts.set('gone@example.com', { subscribed: false, mailingLists: {} })
  assert.equal(await syncSubscriber(ctx.deps, legacyRow('gone@example.com')), 'unsubscribed_in_loops')
  assert.equal(ctx.fake.calls.filter((c) => c.op === 'update').length, 0)
})

test('a link clicked after the address was blocked reports blocked, not expired', async () => {
  const ctx = setup()
  await subscribe(ctx, 'a@example.com')
  const token = lastToken(ctx, 'a@example.com')
  await ctx.mem.store.markUnsubscribed('a@example.com', 'spam_report')
  assert.equal((await confirmSubscription(ctx.deps, token)).status, 'blocked')
  assert.equal(ctx.mem.sub('a@example.com')?.status, 'blocked')
})
