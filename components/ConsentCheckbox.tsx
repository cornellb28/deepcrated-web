// The explicit opt-in box on every email signup. Unticked by default and
// required. The wording comes from lib/newsletter/config.ts, and the form
// sends its version, so what is stored is exactly what was shown.

import Link from 'next/link'
import { CURRENT_CONSENT, type Interest } from '@/lib/newsletter/config'

export function ConsentCheckbox({ interest, id, compact = false }: { interest: Interest; id: string; compact?: boolean }) {
  return (
    <label
      htmlFor={id}
      className={`flex items-start gap-3 leading-relaxed text-ink-2 ${compact ? 'text-[12px]' : 'text-[14px]'}`}
    >
      <input
        id={id}
        name="consent"
        type="checkbox"
        required
        className="mt-1 h-4 w-4 shrink-0 accent-accent"
      />
      <span>{CURRENT_CONSENT[interest].text}</span>
    </label>
  )
}

// The short reassurance under every signup form.
export function PrivacyLine({ className = '' }: { className?: string }) {
  return (
    <p className={`text-[12px] leading-relaxed text-faint ${className}`}>
      Your files stay yours. We only use your email to send DeepCrated updates. Unsubscribe anytime.{' '}
      <Link href="/privacy" className="underline underline-offset-2 hover:text-ink">
        Privacy Policy
      </Link>
    </p>
  )
}

// Shown when the server answers 503: signups are switched off because a
// server setting is missing, for every visitor alike.
export const UNAVAILABLE = 'Signups aren’t working right now. Nothing was saved and no email was sent. Please try again later.'

// Shown after any signup. Every submission gets the same response, so this
// must be true whether or not an email was actually sent.
export function CheckYourEmail({ compact = false }: { compact?: boolean }) {
  return (
    <div role="status" className={`rounded-2xl bg-surface-3 text-center ${compact ? 'p-4' : 'p-6'}`}>
      <p className={`font-semibold text-ink ${compact ? 'text-[15px]' : 'text-[18px]'}`}>Check your email</p>
      <p className="mt-2 text-[14px] leading-relaxed text-muted">
        To finish, open the confirmation link we email you. It expires in 24 hours. If you’re already
        subscribed, you won’t get another email.
      </p>
    </div>
  )
}
