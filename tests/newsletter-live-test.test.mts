// The live test script's guards and payloads. No network: main() is never run.
import assert from 'node:assert/strict'
import test from 'node:test'
import { parseSubscribe } from '../lib/newsletter/handlers.ts'
import { cases, parseArgs } from '../scripts/newsletter-live-test.mjs'

test('live-test: refuses without --live and a valid --email', () => {
  assert.equal(parseArgs([]).problems.length, 2)
  assert.equal(parseArgs(['--email', 'a@example.com']).problems.length, 1)
  assert.equal(parseArgs(['--live', '--email', 'nope']).problems.length, 1)
  assert.equal(parseArgs(['--live', '--email', 'a@example.com', '--route', 'x']).problems.length, 1)
  const ok = parseArgs(['--live', '--email', 'a@example.com', '--base', 'http://localhost:3000/'])
  assert.deepEqual(ok.problems, [])
  assert.equal(ok.opts.base, 'http://localhost:3000')
  assert.equal(ok.opts.route, 'waitlist')
})

for (const route of ['waitlist', 'newsletter'] as const) {
  test(`live-test: ${route} payloads are what the server stores or ignores`, () => {
    const forced = route === 'waitlist' ? 'cloud_waitlist' : undefined
    const parsed = cases(route, 'a@example.com').map(([name, body]: string[]) => [
      name,
      parseSubscribe(body ? JSON.parse(body) : null, forced) !== null
    ])
    assert.deepEqual(parsed, [
      ['valid signup', true],
      ['invalid email', false],
      ['empty body', false],
      ['honeypot filled', false],
      ['duplicate signup', true]
    ])
  })
}
