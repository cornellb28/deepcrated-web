'use client'

// Newsletter signup. POSTs to /api/newsletter/subscribe, which answers every
// submission the same way, so the only success state is "check your email".

import { useState } from 'react'
import { CheckYourEmail, ConsentCheckbox, UNAVAILABLE } from '@/components/ConsentCheckbox'
import { Button } from '@/components/ui'
import { CURRENT_CONSENT } from '@/lib/newsletter/config'

type State = 'idle' | 'loading' | 'done' | 'error'

const FIELD =
  'w-full rounded-xl border border-line bg-page px-4 py-3 text-[15px] text-ink placeholder:text-faint'

export function NewsletterForm({ source = 'newsletter' }: { source?: 'newsletter' | 'welcome' }) {
  const [state, setState] = useState<State>('idle')
  const [error, setError] = useState('')

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const data = new FormData(e.currentTarget)
    setState('loading')
    try {
      const res = await fetch('/api/newsletter/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: data.get('email'),
          interest: 'newsletter',
          consent: data.get('consent') === 'on',
          consentVersion: CURRENT_CONSENT.newsletter.version,
          source,
          website: data.get('website')
        })
      })
      if (res.ok) return setState('done')
      setError(res.status === 503 ? UNAVAILABLE : 'Something went wrong. Please try again.')
      setState('error')
    } catch {
      setError('Could not reach the server. Check your connection and try again.')
      setState('error')
    }
  }

  if (state === 'done') return <CheckYourEmail />

  return (
    <form onSubmit={submit} className="flex flex-col gap-5 text-left">
      <div>
        <label htmlFor="nl-email" className="mb-1.5 block text-[13px] font-medium text-ink-2">
          Email
        </label>
        <input
          id="nl-email"
          name="email"
          type="email"
          required
          autoComplete="email"
          placeholder="you@example.com"
          maxLength={254}
          className={FIELD}
        />
      </div>

      <ConsentCheckbox interest="newsletter" id="nl-consent" />

      {/* Honeypot: hidden from people and assistive tech, bots fill it in. */}
      <div aria-hidden="true" className="absolute -left-[9999px] h-0 w-0 overflow-hidden">
        <label htmlFor="nl-website">Website</label>
        <input id="nl-website" name="website" type="text" tabIndex={-1} autoComplete="off" />
      </div>

      <Button type="submit" variant="pillLg" disabled={state === 'loading'} className="w-full">
        {state === 'loading' ? 'Subscribing…' : 'Subscribe'}
      </Button>

      {state === 'error' && (
        <p role="alert" className="text-[13px] text-warn">
          {error}
        </p>
      )}
    </form>
  )
}
