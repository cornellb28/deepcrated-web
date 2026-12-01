// ── Newsletter integration test against a REAL Supabase ───────────────────
// Separate from the unit tests (tests/*.test.mts), which use an in-memory
// store. This runs the migrations and lib/newsletter/service.ts against a real
// Postgres + PostgREST. Loops is faked: nothing is sent and Loops is never
// called.
//
// IT WIPES THE TARGET DATABASE (supabase db reset). Use a throwaway project or
// a local `supabase start`. It refuses to run against:
//   - the project this repo is linked to (supabase/.temp/project-ref);
//   - the project in .env.local or NEXT_PUBLIC_SUPABASE_URL;
//   - any project with auth users, or with rows in public.entitlements;
//   - any host that is not *.supabase.co, localhost or 127.0.0.1.
// It needs NEWSLETTER_IT_CONFIRM_WIPE set to the target's project ref ("local"
// for a local stack), so a wipe is always typed by hand.
//
// Env (deliberately NOT the app's variable names, so .env.local is never used):
//   NEWSLETTER_IT_SUPABASE_URL        https://<ref>.supabase.co or http://127.0.0.1:54321
//   NEWSLETTER_IT_SERVICE_ROLE_KEY    that project's service role key
//   NEWSLETTER_IT_ANON_KEY            that project's anon key
//   NEWSLETTER_IT_DB_URL              postgres connection string, percent-encoded
//   NEWSLETTER_IT_CONFIRM_WIPE        the project ref, or "local"
//
// Run: npm run test:newsletter:integration
//
// Steps: reset to the migration BEFORE the newsletter one, seed
// public.waitlist, push the newsletter migration and any after it (so the legacy copy runs on
// real rows), then exercise the store and handlers.

import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHmac, randomBytes } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { CURRENT_CONSENT, LIMITS } from '@/lib/newsletter/config'
import { sha256Hex } from '@/lib/newsletter/crypto'
import {
  confirmSubscription,
  handleLoopsWebhook,
  parseSubscribe,
  processSubscribe,
  runSync,
  type Deps
} from '@/lib/newsletter/handlers'
import { createSupabaseNewsletterStore } from '@/lib/newsletter/service'
import { createFakeLoops } from '../helpers/fake-loops.mts'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const MIGRATIONS = join(ROOT, 'supabase/migrations')
const NEWSLETTER_MIGRATION = '20261122000000_email_subscribers.sql'
const DAY = 24 * 60 * 60 * 1000

// ── Guards ────────────────────────────────────────────────────────────────

function fail(msg: string): never {
  console.error(`REFUSED: ${msg}`)
  process.exit(2)
}

function env(name: string): string {
  const v = process.env[name]
  if (!v) fail(`${name} is not set. See the header of this file.`)
  return v
}

function refOf(url: string): string | null {
  let host: string
  try {
    host = new URL(url).hostname
  } catch {
    return null
  }
  if (host === '127.0.0.1' || host === 'localhost') return 'local'
  const m = /^([a-z0-9]{20})\.supabase\.co$/.exec(host)
  return m ? m[1] : null
}

function protectedRefs(): Set<string> {
  const refs = new Set<string>()
  const linked = join(ROOT, 'supabase/.temp/project-ref')
  if (existsSync(linked)) refs.add(readFileSync(linked, 'utf8').trim())
  const envLocal = join(ROOT, '.env.local')
  if (existsSync(envLocal)) {
    const m = /^NEXT_PUBLIC_SUPABASE_URL=\s*"?([^"\s]+)/m.exec(readFileSync(envLocal, 'utf8'))
    const r = m && refOf(m[1])
    if (r) refs.add(r)
  }
  const r = process.env.NEXT_PUBLIC_SUPABASE_URL && refOf(process.env.NEXT_PUBLIC_SUPABASE_URL)
  if (r) refs.add(r)
  refs.delete('local')
  return refs
}

const SUPABASE_URL = env('NEWSLETTER_IT_SUPABASE_URL')
const SERVICE_KEY = env('NEWSLETTER_IT_SERVICE_ROLE_KEY')
const ANON_KEY = env('NEWSLETTER_IT_ANON_KEY')
const DB_URL = env('NEWSLETTER_IT_DB_URL')
const CONFIRM = env('NEWSLETTER_IT_CONFIRM_WIPE')

const REF = refOf(SUPABASE_URL) ?? fail('NEWSLETTER_IT_SUPABASE_URL must be https://<ref>.supabase.co, localhost or 127.0.0.1')
if (protectedRefs().has(REF)) fail('that is the linked or configured project for this repo. Use a throwaway project.')
if (CONFIRM !== REF) fail(`NEWSLETTER_IT_CONFIRM_WIPE must equal the target project ref (${REF}).`)
{
  const dbHost = (() => {
    try {
      return new URL(DB_URL)
    } catch {
      return fail('NEWSLETTER_IT_DB_URL is not a valid URL')
    }
  })()
  const ok =
    REF === 'local'
      ? ['127.0.0.1', 'localhost'].includes(dbHost.hostname)
      : dbHost.hostname.includes(REF) || decodeURIComponent(dbHost.username).endsWith(`.${REF}`)
  if (!ok) fail('NEWSLETTER_IT_DB_URL does not point at the same project as NEWSLETTER_IT_SUPABASE_URL.')
}

const admin: SupabaseClient = createClient(SUPABASE_URL, SERVICE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false }
})
const anon: SupabaseClient = createClient(SUPABASE_URL, ANON_KEY, {
  auth: { persistSession: false, autoRefreshToken: false }
})

{
  const { data, error } = await admin.auth.admin.listUsers({ page: 1, perPage: 1 })
  if (error) fail(`could not list auth users (${error.status ?? 'error'}). Check the URL and service role key.`)
  if (data.users.length > 0) fail('the target project has auth users. This script only runs on an empty, throwaway project.')
  const ent = await admin.from('entitlements').select('user_id', { count: 'exact', head: true })
  if (!ent.error && (ent.count ?? 0) > 0) fail('public.entitlements has rows.')
}

// ── Supabase CLI, in a temp workdir (never the repo's linked project) ─────

const work = mkdtempSync(join(tmpdir(), 'newsletter-it-'))
mkdirSync(join(work, 'supabase/migrations'), { recursive: true })

// With a localhost URL the CLI resets the running local stack, which it finds
// by project_id. Point the temp workdir at the one running stack.
if (REF === 'local') {
  const names = execFileSync('docker', ['ps', '--format', '{{.Names}}'], { encoding: 'utf8' })
    .split('\n')
    .filter((n) => n.startsWith('supabase_db_'))
  if (names.length !== 1) fail(`expected exactly one running local Supabase stack, found ${names.length}.`)
  writeFileSync(join(work, 'supabase/config.toml'), `project_id = "${names[0].slice('supabase_db_'.length)}"\n`)
}

function cli(args: string[]) {
  try {
    execFileSync('supabase', [...args, '--db-url', DB_URL, '--workdir', work, '--yes'], {
      stdio: 'pipe',
      encoding: 'utf8'
    })
  } catch (err) {
    const e = err as { stdout?: string; stderr?: string }
    const out = `${e.stdout ?? ''}\n${e.stderr ?? ''}`.split(DB_URL).join('<db-url>')
    console.error(out.slice(-2000))
    throw new Error(`supabase ${args[0]} ${args[1]} failed`)
  }
}

async function waitFor(what: string, probe: () => PromiseLike<{ error: unknown }>) {
  for (let i = 0; i < 30; i++) {
    const { error } = await probe()
    if (!error) return
    await new Promise((r) => setTimeout(r, 1000))
  }
  throw new Error(`PostgREST never saw ${what}`)
}

const all = readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql')).sort()
const before = all.filter((f) => f < NEWSLETTER_MIGRATION)
if (!all.includes(NEWSLETTER_MIGRATION)) fail('newsletter migration not found')
// The whole chain must replay from git. An empty file means the branch predates
// chore/restore-entitlements-migrations, which fills the entitlements ones.
const empty = before.filter((f) => readFileSync(join(MIGRATIONS, f), 'utf8').trim() === '')
if (empty.length) {
  rmSync(work, { recursive: true, force: true })
  fail(`empty migration file(s): ${empty.join(', ')}. Merge chore/restore-entitlements-migrations first.`)
}
for (const f of before) copyFileSync(join(MIGRATIONS, f), join(work, 'supabase/migrations', f))
const lastBefore = before.at(-1)!.split('_')[0]

console.log(`target: ${REF}. resetting to ${lastBefore} (${before.length} migrations)...`)
cli(['db', 'reset', '--version', lastBefore, '--no-seed'])
await waitFor('public.waitlist', () => admin.from('waitlist').select('id', { head: true }))

// ── Seed the legacy waitlist ──────────────────────────────────────────────

const RUN = randomBytes(3).toString('hex')
const em = (name: string) => `it-${RUN}-${name}@example.com`
const longSoftware = 'S'.repeat(150)
const WAITLIST = [
  { email: em('legacy-a'), dj_type: 'working', dj_software: 'Serato', source: 'waitlist' },
  { email: em('legacy-b'), dj_type: null, dj_software: null, source: 'welcome' },
  { email: em('legacy-c'), dj_type: 'bedroom', dj_software: null, source: 'waitlist' },
  { email: em('legacy-long'), dj_type: null, dj_software: longSoftware, source: 'waitlist' },
  { email: em('legacy-gone'), dj_type: null, dj_software: null, source: 'waitlist', unsubscribed_at: new Date(Date.now() - DAY).toISOString() }
]
{
  const { error } = await admin.from('waitlist').insert(WAITLIST)
  if (error) throw new Error(`seed failed: ${error.code}`)
}

const after = all.filter((f) => f >= NEWSLETTER_MIGRATION)
console.log(`pushing ${after.join(', ')}...`)
for (const f of after) copyFileSync(join(MIGRATIONS, f), join(work, 'supabase/migrations', f))
cli(['db', 'push'])
await waitFor('public.email_subscribers', () => admin.from('email_subscribers').select('id', { head: true }))
await waitFor('newsletter_confirm()', () => admin.rpc('newsletter_confirm', { p_token_hash: '0'.repeat(64) }))
rmSync(work, { recursive: true, force: true })

// ── Harness ───────────────────────────────────────────────────────────────

const store = createSupabaseNewsletterStore(admin)
const fake = createFakeLoops()
const LIST = 'list_it'
const HASH_SECRET = randomBytes(32).toString('base64')
const WEBHOOK_SECRET = `whsec_${randomBytes(24).toString('base64')}`
const logs: Array<{ event: string; fields?: Record<string, unknown> }> = []
let clockOffset = 0
let tokenN = 0
const deps: Deps & { webhookSecret: string; schedule(t: () => Promise<unknown>): void } = {
  store,
  loops: fake.loops,
  now: () => new Date(Date.now() + clockOffset),
  hashSecret: HASH_SECRET,
  confirmTransactionalId: 'tx_it',
  listId: LIST,
  confirmUrl: (t) => `https://example.invalid/newsletter/confirm?token=${t}`,
  newToken: () => `${RUN}${String(++tokenN).padStart(43 - RUN.length, 'x')}`,
  sleep: async () => {},
  log: (event, fields) => logs.push({ event, fields }),
  webhookSecret: WEBHOOK_SECRET,
  schedule: (t) => void t()
}

let ipN = 0
const freshIp = () => `198.51.100.${++ipN % 250}-${RUN}-${ipN}`
const subscribe = (
  email: string,
  interest: 'newsletter' | 'cloud_waitlist' = 'newsletter',
  ip = freshIp(),
  answers: { djType?: string; djSoftware?: string } = {}
) =>
  processSubscribe(
    deps,
    parseSubscribe({ email, interest, consent: true, consentVersion: CURRENT_CONSENT[interest].version, source: 'newsletter', ...answers }),
    ip
  )
const lastToken = (email: string) => {
  const send = fake.sends().filter((s) => s.email === email).at(-1)
  assert.ok(send, `a confirmation was sent to ${email}`)
  return new URL((send.body as { dataVariables: { confirmUrl: string } }).dataVariables.confirmUrl).searchParams.get('token')!
}
const sub = async (email: string) =>
  (await admin.from('email_subscribers').select('*').eq('email', email).maybeSingle()).data as Record<string, unknown> | null
const consents = async (email: string) => {
  const s = await sub(email)
  if (!s) return []
  return ((await admin.from('email_consents').select('*').eq('subscriber_id', s.id as string)).data ?? []) as Array<Record<string, unknown>>
}
type Query = ReturnType<ReturnType<SupabaseClient['from']>['select']>
const count = async (table: string, filter: (q: Query) => Query = (q) => q) => {
  const { count: n, error } = await filter(admin.from(table).select('*', { count: 'exact', head: true }))
  if (error) throw new Error(`count ${table}: ${error.code}`)
  return n ?? 0
}
const webhook = async (eventName: string, email: string, id = `msg_${randomBytes(8).toString('hex')}`) => {
  const rawBody = JSON.stringify({
    eventName,
    eventTime: Math.floor(Date.now() / 1000),
    webhookSchemaVersion: '1.0.0',
    contactIdentity: { id: 'c', email, userId: null }
  })
  const ts = String(Math.floor(Date.now() / 1000))
  const key = Buffer.from(WEBHOOK_SECRET.replace(/^whsec_/, ''), 'base64')
  const sig = createHmac('sha256', key).update(`${id}.${ts}.${rawBody}`).digest('base64')
  return handleLoopsWebhook(deps, { id, timestamp: ts, signature: `v1,${sig}`, rawBody })
}

const results: string[] = []
async function t(name: string, fn: () => Promise<void>) {
  try {
    await fn()
    results.push(`ok   ${name}`)
  } catch (err) {
    results.push(`FAIL ${name}\n     ${err instanceof Error ? err.message.split('\n').join('\n     ') : String(err)}`)
  }
}

// ── Legacy copy ───────────────────────────────────────────────────────────

await t('legacy copy: one subscriber per waitlist row, statuses and sync queue right', async () => {
  const emails = WAITLIST.map((w) => w.email)
  const rows = (await admin.from('email_subscribers').select('email, status, unsubscribe_reason, loops_sync_needed, dj_software').in('email', emails)).data!
  assert.equal(rows.length, 5)
  assert.equal(rows.filter((r) => r.status === 'active').length, 4)
  const gone = rows.find((r) => r.email === em('legacy-gone'))!
  assert.equal(gone.status, 'unsubscribed')
  assert.equal(gone.unsubscribe_reason, 'legacy')
  assert.equal(gone.loops_sync_needed, false)
  assert.equal(rows.filter((r) => r.loops_sync_needed).length, 4)
  assert.equal(rows.find((r) => r.email === em('legacy-long'))!.dj_software.length, 100)
})

await t('legacy copy: cloud_waitlist only, legacy version and note, 4 confirmed + 1 withdrawn, 5 log rows', async () => {
  const ids = (await admin.from('email_subscribers').select('id').in('email', WAITLIST.map((w) => w.email))).data!.map((r) => r.id)
  const cs = (await admin.from('email_consents').select('interest, status, consent_version, consent_text, confirmed_at').in('subscriber_id', ids)).data!
  assert.equal(cs.length, 5)
  assert.ok(cs.every((c) => c.interest === 'cloud_waitlist'))
  assert.ok(cs.every((c) => c.consent_version === 'legacy-waitlist-2026-10'))
  assert.ok(cs.every((c) => String(c.consent_text).startsWith('Legacy:')))
  assert.equal(cs.filter((c) => c.status === 'confirmed').length, 4)
  assert.equal(cs.filter((c) => c.status === 'withdrawn').length, 1)
  assert.equal(await count('email_consent_log', (q) => q.in('subscriber_id', ids).eq('event', 'legacy_import')), 5)
  assert.equal(await count('email_consents', (q) => q.in('subscriber_id', ids).eq('interest', 'newsletter')), 0)
})

await t('legacy copy: public.waitlist kept unchanged', async () => {
  assert.equal(await count('waitlist'), 5)
})

// ── Access ────────────────────────────────────────────────────────────────

await t('anon key cannot read the tables or run the functions', async () => {
  for (const table of ['email_subscribers', 'email_consents', 'email_confirmation_tokens', 'email_guard_events', 'email_consent_log', 'loops_webhook_events']) {
    const { error } = await anon.from(table).select('*').limit(1)
    assert.ok(error, `${table}: expected a permission error for anon`)
  }
  for (const [fn, args] of [
    ['newsletter_confirm', { p_token_hash: '0'.repeat(64) }],
    ['newsletter_prune', {}],
    ['newsletter_check_ip', { p_ip_hash: '0'.repeat(64), p_hour_limit: 5, p_day_limit: 20 }],
    ['newsletter_mark_unsubscribed', { p_email: em('anon'), p_reason: 'spam_report' }]
  ] as const) {
    const { error } = await anon.rpc(fn, args)
    assert.ok(error, `${fn} callable by anon`)
  }
  assert.equal(await sub(em('anon')), null)
})

// ── Subscribe and confirm ─────────────────────────────────────────────────

const A = em('a')
await t('subscribe: pending consent with wording and version, hashed token, hashed guard rows', async () => {
  assert.equal(await subscribe(A), 'sent')
  const [c] = await consents(A)
  assert.equal(c.status, 'pending')
  assert.equal(c.consent_text, CURRENT_CONSENT.newsletter.text)
  assert.equal(c.consent_version, CURRENT_CONSENT.newsletter.version)
  const token = lastToken(A)
  const tok = (await admin.from('email_confirmation_tokens').select('token_hash').eq('consent_id', c.id as string)).data!
  assert.deepEqual(tok.map((r) => r.token_hash), [sha256Hex(token)])
  const guard = (await admin.from('email_guard_events').select('ip_hash, email_hash').order('id', { ascending: false }).limit(5)).data!
  for (const g of guard) {
    for (const v of [g.ip_hash, g.email_hash]) assert.ok(v === null || /^[0-9a-f]{64}$/.test(v))
  }
})

await t('confirm: consent confirmed, Loops gets list + interests, sync marked done (generation match)', async () => {
  assert.equal((await confirmSubscription(deps, lastToken(A))).status, 'confirmed')
  const [c] = await consents(A)
  assert.equal(c.status, 'confirmed')
  const contact = fake.contacts.get(A)!
  assert.equal(contact.subscribed, true)
  assert.equal(contact.mailingLists[LIST], true)
  assert.equal(contact.interests, 'newsletter')
  const s = (await sub(A))!
  assert.equal(s.loops_sync_needed, false)
  assert.ok(s.loops_synced_at)
})

await t('token single use: a second click does not confirm again', async () => {
  const r = await confirmSubscription(deps, lastToken(A))
  assert.notEqual(r.status, 'confirmed')
})

await t('token single use: 5 parallel clicks on a fresh link, exactly one confirms', async () => {
  const P = em('parallel')
  assert.equal(await subscribe(P), 'sent')
  const token = lastToken(P)
  const rs = await Promise.all(Array.from({ length: 5 }, () => confirmSubscription(deps, token)))
  assert.equal(rs.filter((r) => r.status === 'confirmed').length, 1, JSON.stringify(rs))
})

await t('expired link: expired, consent stays pending', async () => {
  const E = em('expired')
  clockOffset = -25 * 60 * 60 * 1000
  try {
    assert.equal(await subscribe(E), 'sent')
  } finally {
    clockOffset = 0
  }
  assert.equal((await confirmSubscription(deps, lastToken(E))).status, 'expired')
  assert.equal((await consents(E))[0].status, 'pending')
})

await t('a newer request revokes the older link', async () => {
  const N = em('newer')
  await subscribe(N)
  const first = lastToken(N)
  await subscribe(N)
  const second = lastToken(N)
  assert.notEqual((await confirmSubscription(deps, first)).status, 'confirmed')
  assert.equal((await confirmSubscription(deps, second)).status, 'confirmed')
})

await t('unknown token: invalid', async () => {
  assert.equal((await confirmSubscription(deps, 'z'.repeat(43))).status, 'invalid')
})

// ── Rate limits ───────────────────────────────────────────────────────────

await t('rate-limit function: 5 per hour per IP hash, the 6th refused', async () => {
  const h = sha256Hex(`ip-${RUN}`)
  for (let i = 0; i < LIMITS.ipPerHour; i++) assert.equal(await store.checkIp(h, LIMITS.ipPerHour, LIMITS.ipPerDay), true)
  assert.equal(await store.checkIp(h, LIMITS.ipPerHour, LIMITS.ipPerDay), false)
})

await t('signups from one IP: the 6th in an hour is ip_limited', async () => {
  const ip = `203.0.113.77-${RUN}`
  const out: string[] = []
  for (let i = 0; i < LIMITS.ipPerHour + 1; i++) out.push(await subscribe(em(`ip${i}`), 'newsletter', ip))
  assert.deepEqual(out.slice(0, LIMITS.ipPerHour), Array(LIMITS.ipPerHour).fill('sent'))
  assert.equal(out.at(-1), 'ip_limited')
})

await t('per-address limit: 3 confirmation emails per 24 h, then email_limited', async () => {
  const L = em('limit')
  const out: string[] = []
  for (let i = 0; i < LIMITS.confirmationsPerEmail + 1; i++) out.push(await subscribe(L))
  assert.equal(out.filter((o) => o === 'sent').length, LIMITS.confirmationsPerEmail)
  assert.equal(out.at(-1), 'email_limited')
})

// ── Unsubscribe and blocked ───────────────────────────────────────────────

await t('Loops unsubscribe webhook: unsubscribed, consents withdrawn, not queued; replay is a no-op', async () => {
  const id = `msg_${RUN}_unsub`
  assert.equal((await webhook('contact.unsubscribed', A, id)).status, 200)
  const s = (await sub(A))!
  assert.equal(s.status, 'unsubscribed')
  assert.equal(s.loops_sync_needed, false)
  assert.ok((await consents(A)).every((c) => c.status === 'withdrawn'))
  const logRows = await count('email_consent_log', (q) => q.eq('subscriber_id', s.id).eq('event', 'withdrawn'))
  assert.equal((await webhook('contact.unsubscribed', A, id)).status, 200)
  assert.equal(await count('email_consent_log', (q) => q.eq('subscriber_id', s.id).eq('event', 'withdrawn')), logRows)
})

await t('after unsubscribing: only a fresh confirmed opt-in resubscribes', async () => {
  fake.contacts.get(A)!.subscribed = false
  const before = fake.resubscribeAttempts(A).length
  assert.equal(await subscribe(A), 'sent')
  assert.equal(fake.resubscribeAttempts(A).length, before, 'no subscribed:true before the click')
  assert.equal((await confirmSubscription(deps, lastToken(A))).status, 'confirmed')
  assert.equal(fake.resubscribeAttempts(A).length, before + 1)
  const s = (await sub(A))!
  assert.equal(s.status, 'active')
  assert.equal(s.pending_resubscribe, false)
})

// ── Waitlist answers count only once confirmed ────────────────────────────

const tokenAnswers = async (email: string) => {
  const ids = (await consents(email)).map((c) => c.id as string)
  return ((await admin.from('email_confirmation_tokens').select('dj_type, dj_software').in('consent_id', ids)).data ?? [])
    .filter((r) => r.dj_type !== null || r.dj_software !== null)
}
const answersOf = async (email: string) => {
  const s = (await sub(email))!
  return [s.dj_type, s.dj_software]
}
const joinWaitlist = (email: string, djType: string | undefined, djSoftware: string | undefined) =>
  subscribe(email, 'cloud_waitlist', freshIp(), { djType, djSoftware })

await t('answers: kept on the link until confirmed, then copied, sent to Loops and cleared from the link', async () => {
  const W = em('answers')
  assert.equal(await joinWaitlist(W, 'working', 'Serato'), 'sent')
  assert.deepEqual(await answersOf(W), [null, null], 'not on the subscriber yet')
  assert.deepEqual(await tokenAnswers(W), [{ dj_type: 'working', dj_software: 'Serato' }])
  assert.equal((await confirmSubscription(deps, lastToken(W))).status, 'confirmed')
  assert.deepEqual(await answersOf(W), ['working', 'Serato'])
  assert.deepEqual(await tokenAnswers(W), [])
  assert.equal(fake.contacts.get(W)!.djSoftware, 'Serato')
})

await t('answers: signing up again cannot change a confirmed waitlist member', async () => {
  const W = em('answers')
  assert.equal(await joinWaitlist(W, 'collector', 'Traktor'), 'already_confirmed')
  assert.deepEqual(await answersOf(W), ['working', 'Serato'])
  assert.deepEqual(await tokenAnswers(W), [])
})

await t('answers: an unconfirmed waitlist signup cannot put answers on a newsletter subscriber', async () => {
  const W = em('answers-news')
  await subscribe(W)
  assert.equal((await confirmSubscription(deps, lastToken(W))).status, 'confirmed')
  assert.equal(await joinWaitlist(W, 'veteran', 'Traktor'), 'sent')
  assert.deepEqual(await answersOf(W), [null, null])
  assert.equal(fake.contacts.get(W)!.djSoftware, undefined)
})

await t('answers: an unconfirmed signup cannot change answers of an unsubscribed or legacy member', async () => {
  const W = em('answers')
  await webhook('contact.unsubscribed', W)
  fake.contacts.get(W)!.subscribed = false
  assert.equal(await joinWaitlist(W, 'collector', 'Traktor'), 'sent')
  assert.deepEqual(await answersOf(W), ['working', 'Serato'])
  assert.equal(await joinWaitlist(em('legacy-a'), 'collector', 'Traktor'), 'already_confirmed')
  assert.deepEqual(await answersOf(em('legacy-a')), ['working', 'Serato'])
})

await t('answers: each link carries its own; a revoked link changes nothing; every copy is cleared', async () => {
  const W = em('answers-two')
  await joinWaitlist(W, 'bedroom', 'Rekordbox')
  const first = lastToken(W)
  await joinWaitlist(W, 'professional', 'Traktor')
  assert.equal((await confirmSubscription(deps, first)).status, 'expired')
  assert.deepEqual(await answersOf(W), [null, null])
  assert.equal((await confirmSubscription(deps, lastToken(W))).status, 'confirmed')
  assert.deepEqual(await answersOf(W), ['professional', 'Traktor'])
  assert.deepEqual(await tokenAnswers(W), [])
})

await t('answers: a rate-limited resubmission does not change the answers on the live link', async () => {
  const W = em('answers-limited')
  for (let i = 0; i < LIMITS.confirmationsPerEmail; i++) assert.equal(await joinWaitlist(W, 'working', 'Serato'), 'sent')
  assert.equal(await joinWaitlist(W, 'collector', 'Traktor'), 'email_limited')
  assert.equal((await confirmSubscription(deps, lastToken(W))).status, 'confirmed')
  assert.deepEqual(await answersOf(W), ['working', 'Serato'])
})

await t('answers: a blank answer on re-joining keeps the stored one', async () => {
  const W = em('answers-two')
  await webhook('contact.unsubscribed', W)
  fake.contacts.get(W)!.subscribed = false
  assert.equal(await joinWaitlist(W, undefined, 'Serato'), 'sent')
  assert.equal((await confirmSubscription(deps, lastToken(W))).status, 'confirmed')
  assert.deepEqual(await answersOf(W), ['professional', 'Serato'])
})

await t('answers: the newsletter link ignores answers; functions stay service-role only', async () => {
  const token = sha256Hex('direct-' + RUN)
  const args = {
    p_email: em('answers-direct'), p_email_hash: sha256Hex('e-' + RUN), p_interest: 'newsletter', p_consent_text: 't', p_consent_version: 'v',
    p_source: 'newsletter', p_dj_type: 'working', p_dj_software: 'Serato', p_token_hash: token,
    p_token_expires_at: new Date(Date.now() + DAY).toISOString(), p_email_limit: 3, p_email_window_seconds: 86400,
    p_global_cap: 1000, p_global_window_seconds: 2592000
  }
  assert.ok((await anon.rpc('newsletter_request', args)).error, 'anon denied')
  assert.ok((await anon.rpc('newsletter_confirm', { p_token_hash: token })).error, 'anon denied')
  assert.equal((await admin.rpc('newsletter_request', args)).error, null)
  assert.deepEqual(await tokenAnswers(em('answers-direct')), [])
})

const B = em('bounce')
await t('hard bounce blocks permanently: signup refused, a later unsubscribe never downgrades it', async () => {
  await subscribe(B)
  await confirmSubscription(deps, lastToken(B))
  assert.equal((await webhook('email.hardBounced', B)).status, 200)
  assert.equal((await sub(B))!.status, 'blocked')
  const sends = fake.sends().length
  assert.equal(await subscribe(B), 'blocked')
  assert.equal(fake.sends().length, sends)
  await webhook('contact.unsubscribed', B)
  assert.equal((await sub(B))!.status, 'blocked')
})

await t('spam report on an unknown address creates a blocked row', async () => {
  const U = em('unknown-spam')
  assert.equal((await webhook('email.spamReported', U)).status, 200)
  assert.equal((await sub(U))!.status, 'blocked')
})

await t('blocked between the email and the click: the link does not confirm', async () => {
  const X = em('block-mid')
  await subscribe(X)
  const token = lastToken(X)
  await store.markUnsubscribed(X, 'spam_report')
  assert.equal((await confirmSubscription(deps, token)).status, 'blocked')
})

// ── Store queries (PostgREST shapes) ──────────────────────────────────────

await t('getSyncRowByEmail / dueForSync / dueForReconcile / markSyncFailed shapes', async () => {
  const row = (await store.getSyncRowByEmail(A))!
  assert.equal(row.status, 'active')
  assert.deepEqual(row.interests, ['newsletter'])
  assert.equal(row.source, 'newsletter')
  assert.equal(typeof row.generation, 'number')

  const due = await store.dueForSync(500, 10)
  assert.ok(due.some((r) => r.email === em('legacy-a')))
  assert.ok(!due.some((r) => r.email === A))

  const rec = await store.dueForReconcile(500)
  const emails = new Set(rec.map((r) => r.email))
  assert.ok(emails.has(A), 'confirmed + active + synced is reconciled')
  assert.ok(!emails.has(em('expired')), 'pending-only is not reconciled')
  assert.ok(!emails.has(em('legacy-a')), 'still queued for sync is not reconciled')
  assert.ok(!emails.has(B), 'blocked is not reconciled')

  const legacyB = (await store.getSyncRowByEmail(em('legacy-b')))!
  await store.markSyncFailed(legacyB.id, legacyB.generation, 'http_500')
  await store.markSyncFailed(legacyB.id, legacyB.generation + 99, 'stale_generation')
  const s = (await sub(em('legacy-b')))!
  assert.equal(s.loops_sync_attempts, 1)
  assert.equal(s.loops_last_error, 'http_500')
})

await t('confirmationsSent matches the confirmation_sent rows', async () => {
  const n = await store.confirmationsSent(LIMITS.confirmationCapWindowSeconds)
  assert.equal(n, await count('email_guard_events', (q) => q.eq('kind', 'confirmation_sent')))
  assert.ok(n > 0)
})

// ── Daily job ─────────────────────────────────────────────────────────────

await t('daily job: legacy rows reach Loops with interests=cloud_waitlist; a Loops unsubscribe is honored', async () => {
  fake.contacts.set(em('legacy-a'), { subscribed: true, mailingLists: {}, interests: 'stale' })
  fake.contacts.set(em('legacy-c'), { subscribed: false, mailingLists: {} })
  const report = await runSync(deps)
  assert.ok(report.pruned, 'cleanup ran')
  for (const name of ['legacy-a', 'legacy-b', 'legacy-long']) {
    const c = fake.contacts.get(em(name))
    assert.ok(c, `${name} sent to Loops`)
    assert.equal(c.interests, 'cloud_waitlist', name)
    assert.equal(c.mailingLists[LIST], true, name)
    assert.equal((await sub(em(name)))!.loops_sync_needed, false, name)
  }
  assert.equal(fake.resubscribeAttempts(em('legacy-a')).length, 0, 'already subscribed: no subscribed field sent')
  assert.equal(fake.contacts.get(em('legacy-a'))!.djSoftware, 'Serato', 'dj_software column reaches Loops')
  assert.equal(fake.contacts.get(em('legacy-b'))!.djSoftware, undefined, 'no software: property not sent')
  const c = (await sub(em('legacy-c')))!
  assert.equal(c.status, 'unsubscribed')
  assert.equal(c.unsubscribe_reason, 'reconcile')
  assert.equal(fake.calls.filter((x) => x.op === 'update' && x.email === em('legacy-c')).length, 0)
  assert.equal(fake.contacts.has(em('legacy-gone')), false, 'unsubscribed legacy row never sent')
})

// ── Cleanup ───────────────────────────────────────────────────────────────

await t('cleanup: 30-day rules on real rows; unsubscribed and blocked kept', async () => {
  const ago = (days: number) => new Date(Date.now() - days * DAY).toISOString()

  const STALE = em('stale')
  const FRESH = em('fresh-29d')
  await subscribe(STALE)
  await subscribe(FRESH)
  const staleSub = (await sub(STALE))!
  const freshSub = (await sub(FRESH))!
  await admin.from('email_consents').update({ requested_at: ago(31) }).eq('subscriber_id', staleSub.id as string)
  await admin.from('email_consents').update({ requested_at: ago(29) }).eq('subscriber_id', freshSub.id as string)

  // A pending second interest on a confirmed address.
  await subscribe(A, 'cloud_waitlist')
  const aSub = (await sub(A))!
  // Put A's earlier history (requests, confirm, unsubscribe) before the stale
  // request, as it would be in real time.
  await admin.from('email_consent_log').update({ created_at: ago(40) }).eq('subscriber_id', aSub.id as string)
  await admin.from('email_consents').update({ requested_at: ago(31) }).eq('subscriber_id', aSub.id as string).eq('interest', 'cloud_waitlist')
  await admin.from('email_consent_log').update({ created_at: ago(31) }).eq('subscriber_id', aSub.id as string).eq('interest', 'cloud_waitlist')

  const g = (await admin.from('email_guard_events').insert([
    { kind: 'signup_attempt', ip_hash: sha256Hex(`old-${RUN}`), created_at: ago(30.1) },
    { kind: 'signup_attempt', ip_hash: sha256Hex(`young-${RUN}`), created_at: ago(29) }
  ]).select('id, ip_hash')).data!

  const counts = await store.prune()
  assert.ok(counts.pendingConsents >= 2, JSON.stringify(counts))
  assert.ok(counts.subscribers >= 1, JSON.stringify(counts))
  assert.ok(counts.guardEvents >= 1, JSON.stringify(counts))
  assert.ok(counts.consentLog >= 1, JSON.stringify(counts))

  assert.equal(await sub(STALE), null, 'never-confirmed sign-up deleted after 30 days')
  assert.ok(await sub(FRESH), '29-day-old sign-up kept')
  assert.deepEqual(
    (await consents(A)).map((c) => [c.interest, c.status]),
    [['newsletter', 'confirmed']],
    'stale second interest deleted, confirmed one kept'
  )
  assert.equal(
    await count('email_consent_log', (q) => q.eq('subscriber_id', aSub.id).eq('interest', 'cloud_waitlist')),
    0,
    'its requested log row deleted'
  )
  const left = (await admin.from('email_guard_events').select('ip_hash').in('ip_hash', g.map((r) => r.ip_hash))).data!
  assert.deepEqual(left.map((r) => r.ip_hash), [sha256Hex(`young-${RUN}`)])
  assert.equal((await sub(em('legacy-gone')))!.status, 'unsubscribed')
  assert.equal((await sub(B))!.status, 'blocked')
})

// ── Report ────────────────────────────────────────────────────────────────

console.log(results.join('\n'))
const failed = results.filter((r) => r.startsWith('FAIL')).length
console.log(`\n${results.length - failed} passed, ${failed} failed. Target ${REF} was wiped and now holds test rows only.`)
const leaked = JSON.stringify(logs).includes('@')
if (leaked) console.log('FAIL a log line contained an email address')
process.exit(failed || leaked ? 1 : 0)
