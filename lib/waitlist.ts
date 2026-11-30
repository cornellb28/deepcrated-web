// ── Waitlist input handling ───────────────────────────────────────────────
// Pure and env-free so it can be unit-tested and imported anywhere.

export const DJ_TYPES = [
  { value: 'bedroom', label: 'Bedroom' },
  { value: 'working', label: 'Working' },
  { value: 'professional', label: 'Professional' },
  { value: 'veteran', label: 'Veteran' },
  { value: 'collector', label: 'Collector / archivist' }
] as const

export type DjType = (typeof DJ_TYPES)[number]['value']

const DJ_TYPE_VALUES: string[] = DJ_TYPES.map((t) => t.value)

// Deliberately simple: one @, something either side, a dot in the domain, no
// whitespace. The real check is whether the mail arrives; this only filters junk.
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const MAX_EMAIL = 254

export function normalizeEmail(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const email = raw.trim().toLowerCase()
  if (!email || email.length > MAX_EMAIL || !EMAIL_RE.test(email)) return null
  return email
}

export function normalizeDjType(raw: unknown): DjType | null {
  return typeof raw === 'string' && DJ_TYPE_VALUES.includes(raw) ? (raw as DjType) : null
}

// "What do you DJ with?" The stored value and the Loops `djSoftware`
// property are exactly these labels, so Loops segments can match on them.
export const DJ_SOFTWARE = ['Serato', 'Rekordbox', 'Traktor', 'Virtual DJ', 'Other'] as const
export type DjSoftware = (typeof DJ_SOFTWARE)[number]

const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '')
const SOFTWARE_BY_KEY = new Map<string, DjSoftware>(DJ_SOFTWARE.map((s) => [squash(s), s]))

// Form input: one of the listed options (case and spacing ignored), else null.
export function normalizeSoftware(raw: unknown): DjSoftware | null {
  if (typeof raw !== 'string') return null
  return SOFTWARE_BY_KEY.get(squash(raw)) ?? null
}

// What to send Loops for a stored value. Rows copied from the old waitlist
// table can hold free text: a listed name is kept, anything else is 'Other'.
export function softwareForLoops(stored: string | null | undefined): DjSoftware | null {
  if (!stored || !stored.trim()) return null
  return normalizeSoftware(stored) ?? 'Other'
}
