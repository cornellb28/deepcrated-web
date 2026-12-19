import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { check, parseEnv, REQUIRED } from '../scripts/newsletter-preflight.mjs'

const SCRIPT = new URL('../scripts/newsletter-preflight.mjs', import.meta.url).pathname

// Fake values only. Each is distinctive so the test can prove none is printed.
const GOOD: Record<string, string> = {
  NEXT_PUBLIC_SUPABASE_URL: 'https://fakefakefake.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'value-service-role-zzz',
  EMAIL_HASH_SECRET: 'value-hash-secret-zzzzzzzzzzzzzzzzzzzzzz',
  LOOPS_API_KEY: 'value-loops-api-zzz',
  LOOPS_CONFIRM_TRANSACTIONAL_ID: 'cm0abcdefghijklmnopqrstu',
  LOOPS_NEWSLETTER_LIST_ID: 'value-list-zzz',
  LOOPS_WEBHOOK_SECRET: 'whsec_dmFsdWUtd2ViaG9vaw==',
  CRON_SECRET: 'value-cron-zzz',
  NEXT_PUBLIC_SITE_URL: 'https://example.invalid'
}

function run(fileText: string): { code: number; out: string } {
  const dir = mkdtempSync(join(tmpdir(), 'preflight-'))
  const file = join(dir, '.env.test')
  writeFileSync(file, fileText)
  try {
    const out = execFileSync(process.execPath, [SCRIPT, file], { encoding: 'utf8', env: {} as NodeJS.ProcessEnv })
    return { code: 0, out }
  } catch (err) {
    const e = err as { status: number; stdout: string }
    return { code: e.status, out: e.stdout }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

const asFile = (env: Record<string, string>, quote = '') =>
  Object.entries(env)
    .map(([k, v]) => `${k}=${quote}${v}${quote}`)
    .join('\n')

test('preflight: all present exits 0 and prints no value', () => {
  const { code, out } = run(asFile(GOOD))
  assert.equal(code, 0)
  for (const [name] of REQUIRED) assert.match(out, new RegExp(`OK\\s+${name}`))
  for (const v of Object.values(GOOD)) assert.ok(!out.includes(v), 'a value was printed')
})

test('preflight: reads `vercel env pull` style (double quotes, comments)', () => {
  const { code } = run(`# Created by Vercel CLI\n${asFile(GOOD, '"')}\nVERCEL="1"\n`)
  assert.equal(code, 0)
})

test('preflight: missing, empty and malformed settings exit 1', () => {
  const env = { ...GOOD, LOOPS_CONFIRM_TRANSACTIONAL_ID: 'Confirm your subscription' } as Record<string, string>
  delete env.CRON_SECRET
  env.LOOPS_WEBHOOK_SECRET = ''
  const { code, out } = run(asFile(env, '"'))
  assert.equal(code, 1)
  assert.match(out, /MISSING\s+CRON_SECRET/)
  assert.match(out, /EMPTY\s+LOOPS_WEBHOOK_SECRET/)
  assert.match(out, /INVALID\s+LOOPS_CONFIRM_TRANSACTIONAL_ID/)
  assert.ok(!out.includes('Confirm your subscription'))
})

test('preflight: an http site URL is a warning, not a failure', () => {
  const rows = check({ ...GOOD, NEXT_PUBLIC_SITE_URL: 'http://localhost:3000' })
  const site = rows.find((r) => r.name === 'NEXT_PUBLIC_SITE_URL')!
  assert.equal(site.status, 'OK')
  assert.match(site.note, /not https/)
})

test('preflight: parser handles export, single quotes and inline comments', () => {
  assert.deepEqual(parseEnv("export A=1\nB='two words'\nC=3 # note\n#D=4\nE=\"x#y\""), {
    A: '1',
    B: 'two words',
    C: '3',
    E: 'x#y'
  })
})
