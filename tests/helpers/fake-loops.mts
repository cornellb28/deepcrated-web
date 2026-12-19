// Fake LoopsClient: an in-memory contact list plus a call log. Never touches
// the network. `fail` makes the next N calls of a kind throw.
import { LoopsError, type LoopsClient } from '../../lib/newsletter/loops-core.ts'

export interface FakeContact {
  subscribed: boolean
  mailingLists: Record<string, boolean>
  interests?: string
  source?: string
  djSoftware?: string
}

export function createFakeLoops() {
  const contacts = new Map<string, FakeContact>()
  const calls: Array<{ op: string; email: string; body?: unknown; key?: string }> = []
  const sentKeys = new Set<string>()
  const fail = { send: 0, find: 0, update: 0, code: 'http_500' }

  const maybeFail = (kind: 'send' | 'find' | 'update') => {
    if (fail[kind] > 0) {
      fail[kind]--
      throw new LoopsError(fail.code)
    }
  }

  const loops: LoopsClient = {
    async sendTransactional({ email, idempotencyKey, dataVariables, transactionalId }) {
      calls.push({ op: 'send', email, key: idempotencyKey, body: { dataVariables, transactionalId } })
      maybeFail('send')
      if (sentKeys.has(idempotencyKey)) return 'duplicate'
      sentKeys.add(idempotencyKey)
      return 'sent'
    },
    async findContact(email) {
      calls.push({ op: 'find', email })
      maybeFail('find')
      const c = contacts.get(email)
      return c ? { subscribed: c.subscribed } : null
    },
    async updateContact(body) {
      calls.push({ op: 'update', email: body.email, body })
      maybeFail('update')
      const c = contacts.get(body.email) ?? { subscribed: true, mailingLists: {} }
      if (body.subscribed !== undefined) c.subscribed = body.subscribed
      Object.assign(c.mailingLists, body.mailingLists ?? {})
      if (body.interests !== undefined) c.interests = body.interests
      if (body.source !== undefined) c.source = body.source
      if (body.djSoftware !== undefined) c.djSoftware = body.djSoftware
      contacts.set(body.email, c)
    }
  }

  return {
    loops,
    contacts,
    calls,
    fail,
    sends: () => calls.filter((c) => c.op === 'send'),
    delivered: () => sentKeys.size,
    // Whether any call ever tried to set subscribed:true for this email.
    resubscribeAttempts: (email: string) =>
      calls.filter((c) => c.op === 'update' && c.email === email && (c.body as { subscribed?: boolean }).subscribed === true)
  }
}
