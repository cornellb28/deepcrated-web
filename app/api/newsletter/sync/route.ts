// ── GET /api/newsletter/sync ──────────────────────────────────────────────
// Daily Vercel Cron job (vercel.json). Vercel sends
// `Authorization: Bearer $CRON_SECRET`; anything else gets 401, and an unset
// CRON_SECRET fails closed.
//
// Retries Loops syncs that failed, reconciles unsubscribes whose webhook never
// arrived, prunes old rows (the retention periods in the privacy policy), and
// warns at 80% of the confirmation cap. Returns counts only. The cleanup runs
// even when Loops is not configured; a failed cleanup returns 500.

import { timingSafeEqual } from 'node:crypto'
import { NextResponse } from 'next/server'
import { runPrune, runSync } from '@/lib/newsletter/handlers'
import { buildNewsletterDeps, log } from '@/lib/newsletter/service'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 120

function authorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET
  if (!secret) return false
  const given = Buffer.from(request.headers.get('authorization') ?? '')
  const expected = Buffer.from(`Bearer ${secret}`)
  return given.length === expected.length && timingSafeEqual(given, expected)
}

export async function GET(request: Request) {
  if (!authorized(request)) return NextResponse.json({ ok: false }, { status: 401 })
  try {
    const deps = buildNewsletterDeps()
    if (!process.env.LOOPS_API_KEY || !process.env.LOOPS_NEWSLETTER_LIST_ID) {
      // The retention cleanup needs only the database, so it still runs. The
      // 500 makes the skipped Loops work show as a failed cron run.
      const pruned = await runPrune(deps.store, log)
      log('sync_not_configured')
      return NextResponse.json({ ok: false, error: 'not_configured', pruned }, { status: 500 })
    }
    const report = await runSync(deps)
    const { pruned, ...counts } = report
    log('sync_report', counts)
    return NextResponse.json({ ok: pruned !== null, ...report }, { status: pruned === null ? 500 : 200 })
  } catch (err) {
    log('sync_error', { error: err instanceof Error ? err.message.slice(0, 120) : 'unknown' })
    return NextResponse.json({ ok: false }, { status: 500 })
  }
}
