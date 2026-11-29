// ── POST /api/newsletter/subscribe ────────────────────────────────────────
// Body: { email, interest?: 'newsletter' | 'cloud_waitlist', consent: true,
//         consentVersion, source?, website (honeypot) }
//
// Every submission gets the same 200 {"ok":true}, whatever happens, unless a
// required setting is missing: then everyone gets the same 503. The work
// (rate limits, pending consent, confirmation email) runs after the response
// via after(). See lib/newsletter/handlers.ts.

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
    process: (body, ip) => runSubscribe(body, ip),
    missingConfig: missingSubscribeConfig,
    log
  })
}
