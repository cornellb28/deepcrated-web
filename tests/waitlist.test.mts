// Run: node --test tests/*.test.mts
import test from 'node:test'
import assert from 'node:assert/strict'
import { normalizeDjType, normalizeEmail, normalizeSoftware, softwareForLoops } from '../lib/waitlist.ts'

test('normalizeEmail lowercases and trims', () => {
  assert.equal(normalizeEmail('  Foo@Example.COM '), 'foo@example.com')
})

for (const bad of ['', 'nope', 'a@b', '@x.com', 'a b@x.com', 'a@@x.com', undefined, null, 5, ['a@b.co'], 'a@b.co' + 'x'.repeat(260)]) {
  test(`normalizeEmail rejects ${JSON.stringify(bad)?.slice(0, 30)}`, () => {
    assert.equal(normalizeEmail(bad), null)
  })
}

test('normalizeDjType accepts the listed values only', () => {
  assert.equal(normalizeDjType('bedroom'), 'bedroom')
  assert.equal(normalizeDjType('collector'), 'collector')
  assert.equal(normalizeDjType('wizard'), null)
  assert.equal(normalizeDjType(undefined), null)
})

test('normalizeSoftware accepts the listed options only', () => {
  assert.equal(normalizeSoftware('Serato'), 'Serato')
  assert.equal(normalizeSoftware(' virtualdj '), 'Virtual DJ')
  assert.equal(normalizeSoftware('REKORDBOX'), 'Rekordbox')
  assert.equal(normalizeSoftware('Other'), 'Other')
  assert.equal(normalizeSoftware('Serato DJ Pro'), null)
  assert.equal(normalizeSoftware(''), null)
  assert.equal(normalizeSoftware(7), null)
})

test('softwareForLoops maps legacy free text to a listed option', () => {
  assert.equal(softwareForLoops('traktor'), 'Traktor')
  assert.equal(softwareForLoops('Serato DJ Pro'), 'Other')
  assert.equal(softwareForLoops('  '), null)
  assert.equal(softwareForLoops(null), null)
})
