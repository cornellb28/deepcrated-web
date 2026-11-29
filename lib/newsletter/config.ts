// ── Newsletter and waitlist: wording, limits, constants ───────────────────
// Pure and env-free: the signup forms import the consent wording from here so
// the text a visitor sees is exactly the text stored with their consent.
//
// Changing consent wording: add a NEW version below and point CURRENT_CONSENT
// at it. Keep old versions in CONSENT_VERSIONS for a while so a page that was
// loaded before the change still records the text it actually showed.

export const INTERESTS = ['newsletter', 'cloud_waitlist'] as const
export type Interest = (typeof INTERESTS)[number]

export const CONSENT_VERSIONS: Record<string, { interest: Interest; text: string }> = {
  'newsletter-2026-11-22': {
    interest: 'newsletter',
    text: 'Send me DeepCrated news and product updates by email. I can unsubscribe at any time.'
  },
  'waitlist-2026-11-22': {
    interest: 'cloud_waitlist',
    text: 'Email me when DeepCrated cloud sync and mobile launch, and about launch offers.'
  }
}

export const CURRENT_CONSENT: Record<Interest, { version: string; text: string }> = {
  newsletter: { version: 'newsletter-2026-11-22', text: CONSENT_VERSIONS['newsletter-2026-11-22'].text },
  cloud_waitlist: { version: 'waitlist-2026-11-22', text: CONSENT_VERSIONS['waitlist-2026-11-22'].text }
}

// Where a signup came from. Anything else falls back to the interest's default.
export const SOURCES = ['newsletter', 'waitlist', 'welcome'] as const
export const DEFAULT_SOURCE: Record<Interest, (typeof SOURCES)[number]> = {
  newsletter: 'newsletter',
  cloud_waitlist: 'waitlist'
}

// Shown in the confirmation email ({topic} data variable).
export const TOPIC: Record<Interest, string> = {
  newsletter: 'the DeepCrated newsletter',
  cloud_waitlist: 'the DeepCrated cloud waitlist'
}

// ── Send guard ────────────────────────────────────────────────────────────
// Enforced in the database (newsletter_check_ip / newsletter_request).
// When a limit is hit the visitor sees the same response and no email is sent.
export const LIMITS = {
  ipPerHour: 5,
  ipPerDay: 20,
  confirmationsPerEmail: 3,
  confirmationsPerEmailWindowSeconds: 24 * 60 * 60,
  // Loops free plan: 4,000 sends per rolling 30 days, shared with marketing
  // email. Confirmations may use at most 1,000 of them.
  confirmationCap: 1000,
  confirmationCapWindowSeconds: 30 * 24 * 60 * 60,
  // Log a warning once confirmations reach this share of the cap.
  capWarnRatio: 0.8
} as const

export const TOKEN_TTL_MS = 24 * 60 * 60 * 1000

// Loops allows 10 requests/second per team. The sync job spaces contacts out.
export const LOOPS_SPACING_MS = 250
export const SYNC_BATCH = 50
export const RECONCILE_BATCH = 150
export const MAX_SYNC_ATTEMPTS = 10

// Largest signup body read, in bytes.
export const MAX_BODY_BYTES = 8 * 1024
