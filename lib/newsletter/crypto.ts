// ── Tokens, hashes and the Loops webhook signature ────────────────────────
// Pure (node:crypto only), so tests can import it directly.

import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

// 32 random bytes, base64url: 43 characters. Only its SHA-256 is stored.
export function newToken(): string {
  return randomBytes(32).toString('base64url')
}

export function isTokenShape(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value)
}

export function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

// Keyed hash for rate-limit rows: an IP or email cannot be recovered from the
// table without the server secret. The label keeps the two namespaces apart.
export function hmacHex(secret: string, label: 'ip' | 'email', value: string): string {
  return createHmac('sha256', secret).update(`${label}:${value}`).digest('hex')
}

// Loops webhooks (Standard Webhooks style): HMAC-SHA256 over
// `${webhook-id}.${webhook-timestamp}.${raw body}`, keyed with the base64
// secret after its `whsec_` prefix, sent as space-separated `v1,<base64>`.
export const WEBHOOK_TOLERANCE_SECONDS = 300

export function verifyLoopsSignature(opts: {
  secret: string
  id: string | null
  timestamp: string | null
  signature: string | null
  rawBody: string
  nowSeconds: number
}): boolean {
  const { secret, id, timestamp, signature, rawBody, nowSeconds } = opts
  if (!secret || !id || !timestamp || !signature) return false
  if (!/^\d{1,12}$/.test(timestamp)) return false
  if (Math.abs(nowSeconds - Number(timestamp)) > WEBHOOK_TOLERANCE_SECONDS) return false

  const key = Buffer.from(secret.startsWith('whsec_') ? secret.slice(6) : secret, 'base64')
  if (key.length === 0) return false
  const expected = createHmac('sha256', key).update(`${id}.${timestamp}.${rawBody}`).digest()

  for (const entry of signature.split(/\s+/)) {
    const [version, value] = entry.split(',', 2)
    if (version !== 'v1' || !value) continue
    const given = Buffer.from(value, 'base64')
    if (given.length === expected.length && timingSafeEqual(given, expected)) return true
  }
  return false
}
