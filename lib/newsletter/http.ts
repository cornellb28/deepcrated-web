// ── The signup endpoint's request/response shell ──────────────────────────
// Pure (Web Request/Response only) so tests can check that every submission
// gets a byte-identical response.
//
// The response is decided before any work happens and never depends on the
// input: valid, invalid, duplicate, rate-limited, blocked or Loops down all
// get the same 200 {"ok":true}. The real work is handed to `schedule` (Next's
// after()), so response timing does not depend on it either.

import { MAX_BODY_BYTES } from './config.ts'

export const ACCEPTED_BODY = '{"ok":true}'

export function acceptedResponse(): Response {
  return new Response(ACCEPTED_BODY, {
    status: 200,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }
  })
}

export async function readJsonCapped(request: Request): Promise<unknown> {
  try {
    const text = await request.text()
    if (text.length > MAX_BODY_BYTES) return null
    return JSON.parse(text)
  } catch {
    return null
  }
}

export async function handleSubscribeRequest(
  request: Request,
  opts: {
    ip: string
    schedule(task: () => Promise<unknown>): void
    process(body: unknown, ip: string): Promise<unknown>
  }
): Promise<Response> {
  const body = await readJsonCapped(request)
  opts.schedule(() => opts.process(body, opts.ip))
  return acceptedResponse()
}
