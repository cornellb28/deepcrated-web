// ── Loops API client ──────────────────────────────────────────────────────
// Plain fetch, no SDK. Pure: the API key and fetch are passed in, so tests use
// a fake fetch. Errors carry an HTTP status or a short code, never a response
// body (Loops can echo the email address back).

export interface LoopsContact {
  subscribed: boolean
}

export interface LoopsClient {
  sendTransactional(opts: {
    transactionalId: string
    email: string
    dataVariables: Record<string, string>
    idempotencyKey: string
  }): Promise<'sent' | 'duplicate'>
  findContact(email: string): Promise<LoopsContact | null>
  updateContact(body: {
    email: string
    subscribed?: boolean
    mailingLists?: Record<string, boolean>
    source?: string
    interests?: string
    djSoftware?: string
  }): Promise<void>
}

export class LoopsError extends Error {
  // e.g. 'http_429', 'http_500', 'timeout', 'network', 'not_configured', 'bad_response'
  readonly code: string
  constructor(code: string) {
    super(`Loops request failed: ${code}`)
    this.name = 'LoopsError'
    this.code = code
  }
}

const BASE = 'https://app.loops.so/api/v1'

export function createLoopsClient(opts: {
  apiKey: string | undefined
  fetch?: typeof fetch
  timeoutMs?: number
}): LoopsClient {
  const doFetch = opts.fetch ?? fetch
  const timeoutMs = opts.timeoutMs ?? 5000

  async function call(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
    if (!opts.apiKey) throw new LoopsError('not_configured')
    let res: Response
    try {
      res = await doFetch(`${BASE}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${opts.apiKey}`,
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
          ...headers
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs)
      })
    } catch (err) {
      throw new LoopsError(err instanceof Error && err.name === 'TimeoutError' ? 'timeout' : 'network')
    }
    return res
  }

  return {
    async sendTransactional({ transactionalId, email, dataVariables, idempotencyKey }) {
      const res = await call(
        'POST',
        '/transactional',
        // addToAudience false: a confirmation must not create a contact.
        { transactionalId, email, addToAudience: false, dataVariables },
        { 'Idempotency-Key': idempotencyKey }
      )
      // 409: this idempotency key was already processed, so it was sent.
      if (res.status === 409) return 'duplicate'
      if (!res.ok) throw new LoopsError(`http_${res.status}`)
      return 'sent'
    },

    async findContact(email) {
      const res = await call('GET', `/contacts/find?email=${encodeURIComponent(email)}`)
      if (!res.ok) throw new LoopsError(`http_${res.status}`)
      const data: unknown = await res.json().catch(() => null)
      if (!Array.isArray(data)) throw new LoopsError('bad_response')
      const first = data[0] as { subscribed?: unknown } | undefined
      if (!first) return null
      if (typeof first.subscribed !== 'boolean') throw new LoopsError('bad_response')
      return { subscribed: first.subscribed }
    },

    async updateContact(body) {
      const res = await call('PUT', '/contacts/update', body)
      if (!res.ok) throw new LoopsError(`http_${res.status}`)
    }
  }
}

export function loopsErrorCode(err: unknown): string {
  if (err instanceof LoopsError) return err.code
  return 'unexpected'
}
