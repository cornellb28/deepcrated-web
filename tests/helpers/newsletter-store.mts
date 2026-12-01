// In-memory NewsletterStore with the same semantics as the SQL functions in
// supabase/migrations/*_email_subscribers.sql. Each method's check-and-write
// has no await in the middle, which stands in for the row and advisory locks.
import type { Interest } from '../../lib/newsletter/config.ts'
import type { NewsletterStore, SubscriberStatus, SyncRow } from '../../lib/newsletter/types.ts'

interface Sub {
  id: string
  email: string
  status: SubscriberStatus
  pendingResubscribe: boolean
  syncNeeded: boolean
  generation: number
  attempts: number
  lastError: string | null
  checkedAt: number
  unsubscribeReason: string | null
  djSoftware: string | null
}
interface Consent {
  id: string
  subId: string
  interest: Interest
  status: 'pending' | 'confirmed' | 'withdrawn'
  text: string
  version: string
  source: string
  requestedAt: number
}
interface Token {
  id: string
  consentId: string
  hash: string
  expiresAt: number
  usedAt: number | null
  revokedAt: number | null
  djSoftware: string | null
}

export function createNewsletterStore(clock: { now: Date }) {
  const subs: Sub[] = []
  const consents: Consent[] = []
  const tokens: Token[] = []
  const guard: Array<{ kind: 'signup_attempt' | 'confirmation_sent'; ip?: string; email?: string; at: number }> = []
  const webhooks = new Set<string>()
  let ids = 0
  const id = () => `id-${++ids}`
  const now = () => clock.now.getTime()
  const tick = () => Promise.resolve()

  const subByEmail = (email: string) => subs.find((s) => s.email === email)
  const syncRow = (s: Sub): SyncRow => {
    const confirmed = consents.filter((c) => c.subId === s.id && c.status === 'confirmed')
    return {
      id: s.id,
      email: s.email,
      status: s.status,
      pendingResubscribe: s.pendingResubscribe,
      interests: confirmed.map((c) => c.interest),
      source: confirmed.sort((a, b) => b.requestedAt - a.requestedAt)[0]?.source ?? null,
      djSoftware: s.djSoftware,
      generation: s.generation
    }
  }

  const store: NewsletterStore = {
    async checkIp(ipHash, hourLimit, dayLimit) {
      await tick()
      const t = now()
      const mine = guard.filter((g) => g.kind === 'signup_attempt' && g.ip === ipHash && g.at > t - 86400e3)
      const hour = mine.filter((g) => g.at > t - 3600e3).length
      if (hour >= hourLimit || mine.length >= dayLimit) return false
      guard.push({ kind: 'signup_attempt', ip: ipHash, at: t })
      return true
    },

    async request(a) {
      await tick()
      let s = subByEmail(a.email)
      if (!s) {
        s = { id: id(), email: a.email, status: 'active', pendingResubscribe: false, syncNeeded: false, generation: 0, attempts: 0, lastError: null, checkedAt: 0, unsubscribeReason: null, djSoftware: null }
        subs.push(s)
      }
      if (s.status === 'blocked') return { result: 'blocked' }
      let c = consents.find((x) => x.subId === s!.id && x.interest === a.interest)
      if (c && c.status === 'confirmed' && s.status === 'active') return { result: 'already_confirmed' }
      if (!c) {
        c = { id: id(), subId: s.id, interest: a.interest, status: 'pending', text: '', version: '', source: '', requestedAt: 0 }
        consents.push(c)
      }
      Object.assign(c, { status: 'pending', text: a.consentText, version: a.consentVersion, source: a.source, requestedAt: now() })

      const t = now()
      const sent = guard.filter((g) => g.kind === 'confirmation_sent')
      const global = sent.filter((g) => g.at > t - a.globalWindowSeconds * 1000).length
      if (global >= a.globalCap) return { result: 'global_capped', sends30d: global }
      const mine = sent.filter((g) => g.email === a.emailHash && g.at > t - a.emailWindowSeconds * 1000).length
      if (mine >= a.emailLimit) return { result: 'email_limited', sends30d: global }

      for (const k of tokens) if (k.consentId === c.id && k.usedAt === null && k.revokedAt === null) k.revokedAt = t
      const tok: Token = { id: id(), consentId: c.id, hash: a.tokenHash, expiresAt: a.tokenExpiresAt.getTime(), usedAt: null, revokedAt: null, djSoftware: a.interest === 'cloud_waitlist' ? a.djSoftware : null }
      tokens.push(tok)
      guard.push({ kind: 'confirmation_sent', email: a.emailHash, at: t })
      return { result: 'send', tokenId: tok.id, sends30d: global + 1 }
    },

    async confirm(hash) {
      await tick()
      const tok = tokens.find((k) => k.hash === hash)
      if (!tok) return { result: 'invalid' }
      const c = consents.find((x) => x.id === tok.consentId)!
      const s = subs.find((x) => x.id === c.subId)!
      const t = now()
      if (s.status === 'blocked') return { result: 'blocked', interest: c.interest }
      if (tok.usedAt !== null || tok.revokedAt !== null || tok.expiresAt <= t) {
        if (tok.usedAt !== null) {
          return c.status === 'confirmed' && s.status === 'active'
            ? { result: 'already_confirmed', interest: c.interest }
            : { result: 'used', interest: c.interest }
        }
        return { result: 'expired', interest: c.interest }
      }
      tok.usedAt = t
      c.status = 'confirmed'
      s.djSoftware = tok.djSoftware ?? s.djSoftware
      for (const k of tokens) if (k.consentId === c.id) k.djSoftware = null
      s.pendingResubscribe = s.pendingResubscribe || s.status === 'unsubscribed'
      s.status = 'active'
      s.syncNeeded = true
      s.generation++
      s.attempts = 0
      s.lastError = null
      return { result: 'confirmed', interest: c.interest, subscriberId: s.id }
    },

    async markUnsubscribed(email, reason) {
      await tick()
      const block = reason === 'hard_bounce' || reason === 'spam_report'
      let s = subByEmail(email)
      if (!s && block) {
        s = { id: id(), email, status: 'active', pendingResubscribe: false, syncNeeded: false, generation: 0, attempts: 0, lastError: null, checkedAt: 0, unsubscribeReason: null, djSoftware: null }
        subs.push(s)
      }
      if (!s) return 'not_found'
      if (s.status === 'blocked') return 'already_blocked'
      if (s.status === 'unsubscribed' && !block) return 'already_unsubscribed'
      const t = now()
      for (const c of consents) if (c.subId === s.id) c.status = 'withdrawn'
      for (const k of tokens) {
        if (k.usedAt === null && k.revokedAt === null && consents.some((c) => c.id === k.consentId && c.subId === s!.id)) k.revokedAt = t
      }
      s.status = block ? 'blocked' : 'unsubscribed'
      s.unsubscribeReason = reason
      s.pendingResubscribe = false
      s.syncNeeded = reason !== 'loops_unsubscribe' && reason !== 'reconcile'
      s.generation++
      s.attempts = 0
      return block ? 'blocked' : 'unsubscribed'
    },

    async getSyncRow(subId) {
      const s = subs.find((x) => x.id === subId)
      return s ? syncRow(s) : null
    },
    async getSyncRowByEmail(email) {
      const s = subByEmail(email)
      return s ? syncRow(s) : null
    },
    async dueForSync(limit, maxAttempts) {
      return subs.filter((s) => s.syncNeeded && s.attempts < maxAttempts).slice(0, limit).map(syncRow)
    },
    async markSynced(subId, generation) {
      const s = subs.find((x) => x.id === subId)
      if (!s || s.generation !== generation) return
      s.syncNeeded = false
      s.pendingResubscribe = false
      s.attempts = 0
      s.lastError = null
      s.checkedAt = now()
    },
    async markSyncFailed(subId, generation, code) {
      const s = subs.find((x) => x.id === subId)
      if (!s || s.generation !== generation) return
      s.attempts++
      s.lastError = code
    },
    async dueForReconcile(limit) {
      return subs
        .filter((s) => s.status === 'active' && !s.syncNeeded && consents.some((c) => c.subId === s.id && c.status === 'confirmed'))
        .sort((a, b) => a.checkedAt - b.checkedAt)
        .slice(0, limit)
        .map((s) => ({ id: s.id, email: s.email }))
    },
    async markChecked(subId) {
      const s = subs.find((x) => x.id === subId)
      if (s) s.checkedAt = now()
    },
    async recordWebhook(webhookId) {
      if (webhooks.has(webhookId)) return false
      webhooks.add(webhookId)
      return true
    },
    async forgetWebhook(webhookId) {
      webhooks.delete(webhookId)
    },
    async confirmationsSent(windowSeconds) {
      return guard.filter((g) => g.kind === 'confirmation_sent' && g.at > now() - windowSeconds * 1000).length
    },
    // Same rules as newsletter_prune (the consent log is not modelled).
    async prune() {
      const cutoff = now() - 30 * 24 * 60 * 60 * 1000
      const counts = { guardEvents: 0, webhookEvents: 0, tokens: 0, pendingConsents: 0, consentLog: 0, subscribers: 0 }
      for (let i = guard.length - 1; i >= 0; i--) {
        if (guard[i].at < cutoff) {
          guard.splice(i, 1)
          counts.guardEvents++
        }
      }
      const drop = new Set<string>()
      for (let i = consents.length - 1; i >= 0; i--) {
        if (consents[i].status === 'pending' && consents[i].requestedAt < cutoff) {
          drop.add(consents[i].id)
          consents.splice(i, 1)
          counts.pendingConsents++
        }
      }
      for (let i = tokens.length - 1; i >= 0; i--) {
        if (drop.has(tokens[i].consentId) || tokens[i].expiresAt < cutoff) {
          tokens.splice(i, 1)
          counts.tokens++
        }
      }
      for (let i = subs.length - 1; i >= 0; i--) {
        if (subs[i].status === 'active' && !consents.some((c) => c.subId === subs[i].id)) {
          subs.splice(i, 1)
          counts.subscribers++
        }
      }
      return counts
    }
  }

  return {
    store,
    sub: (email: string) => subByEmail(email),
    consents: (email: string) => consents.filter((c) => c.subId === subByEmail(email)?.id),
    tokens,
    guard,
    // Simulate time passing for guard rows (they are timestamped at write).
    ageGuard(ms: number) {
      for (const g of guard) g.at -= ms
    }
  }
}
