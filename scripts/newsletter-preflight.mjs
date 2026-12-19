#!/usr/bin/env node
// ── Newsletter preflight: are the required settings present? ──────────────
// Checks the environment variables the newsletter and waitlist need, and
// prints each NAME with OK, MISSING, EMPTY or INVALID. Never prints a value.
// Makes no network calls. Exits 1 if anything required is not OK.
//
//   npm run newsletter:preflight                         # reads .env.local
//   npm run newsletter:preflight -- .env.production.local
//   npm run newsletter:preflight -- --process-env        # reads the shell
//
// For Production, pull the variables first (the file is gitignored; delete
// it when done):
//   vercel env pull --environment=production .env.production.local

import { existsSync, readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

// Name, what reads it, and an optional shape check that returns a problem.
export const REQUIRED = [
  ['NEXT_PUBLIC_SUPABASE_URL', 'every newsletter route'],
  ['SUPABASE_SERVICE_ROLE_KEY', 'every newsletter route'],
  ['EMAIL_HASH_SECRET', 'signup (HMACs of IP and email)'],
  ['LOOPS_API_KEY', 'signup, confirm, webhook, daily job'],
  [
    'LOOPS_CONFIRM_TRANSACTIONAL_ID',
    'signup (the confirmation email)',
    (v) =>
      /^[A-Za-z0-9]{16,64}$/.test(v)
        ? null
        : "doesn't look like a Loops transactional ID (letters and digits only, 16-64 characters)"
  ],
  ['LOOPS_NEWSLETTER_LIST_ID', 'signup, confirm, daily job'],
  ['LOOPS_WEBHOOK_SECRET', 'Loops webhook'],
  ['CRON_SECRET', 'daily job (without it the cron gets 401)'],
  ['NEXT_PUBLIC_SITE_URL', 'the confirmation link']
]

// Not failures, but worth a look.
const WARNINGS = {
  NEXT_PUBLIC_SITE_URL: (v) =>
    v.startsWith('https://') ? null : 'not https: fine for local, wrong for Production',
  EMAIL_HASH_SECRET: (v) => (v.length >= 32 ? null : 'shorter than 32 characters')
}

// Minimal dotenv parser: KEY=value, `export KEY=value`, single or double
// quotes, # comments. Enough for .env.local and `vercel env pull` output.
export function parseEnv(text) {
  const out = {}
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const m = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line)
    if (!m) continue
    let value = m[2]
    const q = value[0]
    if ((q === '"' || q === "'") && value.lastIndexOf(q) > 0) {
      value = value.slice(1, value.lastIndexOf(q))
    } else {
      value = value.replace(/\s+#.*$/, '')
    }
    out[m[1]] = value.trim()
  }
  return out
}

export function check(env) {
  const rows = []
  for (const [name, usedBy, shape] of REQUIRED) {
    const value = env[name]
    let status = 'OK'
    let note = ''
    if (value === undefined) {
      status = 'MISSING'
    } else if (value === '') {
      status = 'EMPTY'
      note = 'if it is a Sensitive variable in Vercel, `vercel env pull` cannot read it: check the dashboard'
    } else if (shape && shape(value)) {
      status = 'INVALID'
      note = shape(value)
    } else if (WARNINGS[name]?.(value)) {
      note = `warning: ${WARNINGS[name](value)}`
    }
    rows.push({ name, usedBy, status, note })
  }
  return rows
}

function main(argv) {
  const useProcess = argv.includes('--process-env')
  const file = argv.find((a) => !a.startsWith('--')) ?? '.env.local'
  let env
  let source
  if (useProcess) {
    env = process.env
    source = 'the shell environment'
  } else {
    if (!existsSync(file)) {
      console.error(`preflight: ${file} not found`)
      return 2
    }
    env = parseEnv(readFileSync(file, 'utf8'))
    source = file
  }

  const rows = check(env)
  console.log(`Newsletter preflight, reading ${source}\n`)
  const width = Math.max(...rows.map((r) => r.name.length))
  for (const r of rows) {
    const tail = r.note ? `  (${r.note})` : ''
    console.log(`${r.status.padEnd(8)} ${r.name.padEnd(width)}  ${r.usedBy}${tail}`)
  }
  const bad = rows.filter((r) => r.status !== 'OK')
  console.log(bad.length ? `\n${bad.length} required setting(s) not OK.` : '\nAll required settings present.')
  return bad.length ? 1 : 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2))
}
