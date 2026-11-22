// ── POST /api/newsletter/confirm ──────────────────────────────────────────
// Body: { token }. Called by the button on /newsletter/confirm, never on page
// load, so a mail scanner opening the link cannot use up the token.
// Responds { status, interest? }. Never returns the email address.

import { NextResponse } from 'next/server'
import { confirmSubscription } from '@/lib/newsletter/handlers'
import { readJsonCapped } from '@/lib/newsletter/http'
import { buildNewsletterDeps, log } from '@/lib/newsletter/service'
import { clientIp, hit } from '@/lib/rate-limit'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const noStore = { 'Cache-Control': 'no-store' }

export async function POST(request: Request) {
  // Tokens are 256-bit, so this only keeps junk traffic off the database.
  if (!hit(`newsletter:confirm:${clientIp(request)}`, 30, 10 * 60 * 1000)) {
    return NextResponse.json({ status: 'rate_limited' }, { status: 429, headers: noStore })
  }
  const body = (await readJsonCapped(request)) as { token?: unknown } | null
  try {
    const result = await confirmSubscription(buildNewsletterDeps(), body?.token)
    return NextResponse.json(result, { headers: noStore })
  } catch (err) {
    log('confirm_error', { error: err instanceof Error ? err.message.slice(0, 120) : 'unknown' })
    return NextResponse.json({ status: 'error' }, { status: 500, headers: noStore })
  }
}
