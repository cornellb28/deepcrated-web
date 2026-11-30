#!/usr/bin/env node
// ── Live signup test: hits a running site, which calls the REAL Loops ──────
// Sends five requests to one signup route and checks every answer is the
// same 200 {"ok":true}:
//   1. a valid signup        (stored as pending, confirmation email sent)
//   2. an invalid email      (ignored)
//   3. an empty body         (ignored)
//   4. the honeypot filled   (ignored)
//   5. the valid one again   (a fresh confirmation email; the first link stops working)
//
// It refuses to run without --live and --email. It makes no Loops call
// itself and reads no secrets: the site it targets does the real work, with
// whatever Supabase and Loops settings that site has. Use a test address you
// control, e.g. you+dc-test@yourdomain.
//
//   npm run newsletter:live-test -- --live --email you+dc-test@example.com
//   npm run newsletter:live-test -- --live --email ... --route newsletter --base https://www.deepcrated.com
//
// Rate limit: 5 signup attempts per IP per hour, and this uses all 5. Wait an
// hour before running it again from the same network, or requests are
// silently ignored (still 200, no email).

import { pathToFileURL } from 'node:url'
import { CURRENT_CONSENT } from '../lib/newsletter/config.ts'

const ROUTES = {
  waitlist: { path: '/api/waitlist', interest: 'cloud_waitlist', source: 'waitlist', extra: { djSoftware: 'Serato' } },
  newsletter: { path: '/api/newsletter/subscribe', interest: 'newsletter', source: 'newsletter', extra: {} }
}
const EXPECTED = '{"ok":true}'

export function parseArgs(argv) {
  const get = (name) => {
    const i = argv.indexOf(name)
    return i === -1 ? undefined : argv[i + 1]
  }
  const opts = {
    live: argv.includes('--live'),
    email: get('--email'),
    base: (get('--base') ?? 'http://localhost:3000').replace(/\/+$/, ''),
    route: get('--route') ?? 'waitlist'
  }
  const problems = []
  if (!opts.live) problems.push('pass --live to confirm you mean to send real email through Loops')
  if (!opts.email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(opts.email)) problems.push('pass --email <a test address you control>')
  if (!ROUTES[opts.route]) problems.push('--route must be waitlist or newsletter')
  try {
    new URL(opts.base)
  } catch {
    problems.push('--base must be a URL, e.g. http://localhost:3000')
  }
  return { opts, problems }
}

export function cases(route, email) {
  const r = ROUTES[route]
  const good = {
    email,
    interest: r.interest,
    consent: true,
    consentVersion: CURRENT_CONSENT[r.interest].version,
    source: r.source,
    website: '',
    ...r.extra
  }
  return [
    ['valid signup', JSON.stringify(good)],
    ['invalid email', JSON.stringify({ ...good, email: 'not-an-email' })],
    ['empty body', ''],
    ['honeypot filled', JSON.stringify({ ...good, website: 'http://spam.invalid' })],
    ['duplicate signup', JSON.stringify(good)]
  ]
}

async function main(argv) {
  const { opts, problems } = parseArgs(argv)
  if (problems.length) {
    for (const p of problems) console.error(`live-test: ${p}`)
    return 2
  }
  const url = `${opts.base}${ROUTES[opts.route].path}`
  console.log(`Live signup test against ${url}`)
  console.log('This sends real confirmation email through the Loops account that site is configured with.\n')

  let failures = 0
  for (const [name, body] of cases(opts.route, opts.email)) {
    let line
    try {
      const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body })
      const text = await res.text()
      const ok = res.status === 200 && text === EXPECTED
      if (!ok) failures++
      line = `${ok ? 'OK  ' : 'FAIL'} ${name.padEnd(17)} ${res.status}${ok ? '' : res.status === 503 ? '  (a setting is missing on the server: run newsletter:preflight)' : '  (unexpected answer)'}`
    } catch {
      failures++
      line = `FAIL ${name.padEnd(17)} could not reach ${opts.base}`
    }
    console.log(line)
    // Keep the two valid requests apart so they are clearly separate sends.
    await new Promise((r) => setTimeout(r, 1500))
  }

  console.log(`
Every answer must be the same 200, so the rest is checked by hand:
  - Inbox of the test address: two confirmation emails within a minute or two
    (valid + duplicate). Only the newest link works. Nothing from the other three.
  - Loops, before clicking: no contact for the test address yet (double opt-in).
  - Click the newest link: the page says you're confirmed. In Loops the contact
    is now subscribed, on the mailing list, with interests=${ROUTES[opts.route].interest} and source=${ROUTES[opts.route].source}${opts.route === 'waitlist' ? ' and djSoftware=Serato' : ''}.
  - Clean up: unsubscribe from the email footer, or delete the contact in Loops.
`)
  return failures ? 1 : 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2))
}
