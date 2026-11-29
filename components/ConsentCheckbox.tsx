// The explicit opt-in box on every email signup. Unticked by default and
// required. The wording comes from lib/newsletter/config.ts, and the form
// sends its version, so what is stored is exactly what was shown.

import { CURRENT_CONSENT, type Interest } from '@/lib/newsletter/config'

export function ConsentCheckbox({ interest, id }: { interest: Interest; id: string }) {
  return (
    <label htmlFor={id} className="flex items-start gap-3 text-[14px] leading-relaxed text-ink-2">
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

// Shown when the server answers 503: signups are switched off because a
// server setting is missing, for every visitor alike.
export const UNAVAILABLE = 'Signups aren’t working right now. Nothing was saved and no email was sent. Please try again later.'

// Shown after any signup. Every submission gets the same response, so this
// must be true whether or not an email was actually sent.
export function CheckYourEmail() {
  return (
    <div role="status" className="rounded-2xl bg-surface-3 p-6 text-center">
      <p className="text-[18px] font-semibold text-ink">Check your email</p>
      <p className="mt-2 text-[14px] leading-relaxed text-muted">
        To finish, open the confirmation link we email you. It expires in 24 hours. If you’re already
        subscribed, you won’t get another email.
      </p>
    </div>
  )
}
