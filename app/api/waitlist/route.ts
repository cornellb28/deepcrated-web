// ── POST /api/waitlist ────────────────────────────────────────────────────
// The cloud waitlist signup. Same double opt-in flow as the newsletter, with
// interest fixed to cloud_waitlist: the address is stored as pending and only
// joins once the emailed link is confirmed. See lib/newsletter/*.
//
// Body: { email, consent: true, consentVersion, djType?, djSoftware?,
//         source?, website (honeypot) }
//
// Every submission gets the same 200 {"ok":true} (a 503 for everyone if the
// server is missing a setting). The old public.waitlist
// table is no longer written; its rows were copied into email_subscribers.

import { after } from 'next/server'
import { handleSubscribeRequest } from '@/lib/newsletter/http'
import { log, missingSubscribeConfig, runSubscribe } from '@/lib/newsletter/service'
import { clientIp } from '@/lib/rate-limit'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(request: Request) {
  return handleSubscribeRequest(request, {
    ip: clientIp(request),
    schedule: (task) => after(task),
    process: (body, ip) => runSubscribe(body, ip, 'cloud_waitlist'),
    missingConfig: missingSubscribeConfig,
    log
  })
}
