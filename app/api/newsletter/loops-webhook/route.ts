// ── POST /api/newsletter/loops-webhook ────────────────────────────────────
// Loops > Settings > Webhooks points here (one endpoint per Loops account).
// Subscribe it to: contact.unsubscribed, contact.mailingList.unsubscribed,
// email.hardBounced, email.spamReported.
//
// Verifies the signature over the RAW body, ignores redeliveries by
// webhook-id, and records unsubscribes (hard bounce and spam report block the
// address for good). Returns 2xx quickly; a 5xx makes Loops retry.

import { after, NextResponse } from 'next/server'
import { handleLoopsWebhook } from '@/lib/newsletter/handlers'
import { buildNewsletterDeps, log } from '@/lib/newsletter/service'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(request: Request) {
  const rawBody = await request.text()
  try {
    const r = await handleLoopsWebhook(
      {
        ...buildNewsletterDeps(),
        webhookSecret: process.env.LOOPS_WEBHOOK_SECRET,
        schedule: (task) =>
          after(() =>
            task().catch((err) => log('webhook_followup_error', { error: err instanceof Error ? err.name : 'unknown' }))
          )
      },
      {
        id: request.headers.get('webhook-id'),
        timestamp: request.headers.get('webhook-timestamp'),
        signature: request.headers.get('webhook-signature'),
        rawBody
      }
    )
    return NextResponse.json(r.body, { status: r.status })
  } catch (err) {
    log('webhook_error', { error: err instanceof Error ? err.message.slice(0, 120) : 'unknown' })
    return NextResponse.json({ ok: false }, { status: 500 })
  }
}
