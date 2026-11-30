// ── Storage interface for the newsletter ──────────────────────────────────
// Implemented by lib/newsletter/service.ts (Supabase, calling the SQL
// functions in supabase/migrations/*_email_subscribers.sql) and by an
// in-memory fake in tests/helpers/newsletter-store.mts.

import type { Interest } from './config.ts'

export type SubscriberStatus = 'active' | 'unsubscribed' | 'blocked'

export type UnsubscribeReason = 'loops_unsubscribe' | 'list_unsubscribe' | 'hard_bounce' | 'spam_report' | 'reconcile'

export interface RequestArgs {
  email: string
  emailHash: string
  interest: Interest
  consentText: string
  consentVersion: string
  source: string
  djType: string | null
  djSoftware: string | null
  tokenHash: string
  tokenExpiresAt: Date
  emailLimit: number
  emailWindowSeconds: number
  globalCap: number
  globalWindowSeconds: number
}

export type RequestResult =
  | { result: 'send'; tokenId: string; sends30d: number }
  | { result: 'global_capped' | 'email_limited'; sends30d: number }
  | { result: 'blocked' | 'already_confirmed' }

export type ConfirmResult =
  | { result: 'confirmed'; interest: Interest; subscriberId: string }
  | { result: 'already_confirmed' | 'used' | 'expired' | 'blocked'; interest: Interest }
  | { result: 'invalid' }

export interface SyncRow {
  id: string
  email: string
  status: SubscriberStatus
  pendingResubscribe: boolean
  interests: Interest[]
  source: string | null
  djSoftware: string | null
  generation: number
}

export interface NewsletterStore {
  // Records the attempt and returns true when under both limits.
  checkIp(ipHash: string, hourLimit: number, dayLimit: number): Promise<boolean>
  request(args: RequestArgs): Promise<RequestResult>
  confirm(tokenHash: string): Promise<ConfirmResult>
  markUnsubscribed(email: string, reason: UnsubscribeReason): Promise<string>
  getSyncRow(id: string): Promise<SyncRow | null>
  getSyncRowByEmail(email: string): Promise<SyncRow | null>
  dueForSync(limit: number, maxAttempts: number): Promise<SyncRow[]>
  // Both only apply if the generation still matches (no newer change).
  markSynced(id: string, generation: number): Promise<void>
  markSyncFailed(id: string, generation: number, code: string): Promise<void>
  // Active, confirmed, not waiting for a sync; least recently checked first.
  dueForReconcile(limit: number): Promise<Array<{ id: string; email: string }>>
  markChecked(id: string): Promise<void>
  // True if this webhook id had not been seen before.
  recordWebhook(id: string, eventType: string): Promise<boolean>
  forgetWebhook(id: string): Promise<void>
  confirmationsSent(windowSeconds: number): Promise<number>
  prune(): Promise<PruneCounts>
}

// Rows deleted by one cleanup run (newsletter_prune).
export interface PruneCounts {
  guardEvents: number
  webhookEvents: number
  tokens: number
  pendingConsents: number
  consentLog: number
  subscribers: number
}
