'use client'

// One-click waitlist join for a signed-in user: their account email goes to
// the same /api/waitlist the waitlist form uses.

import { useState } from 'react'
import { Button } from '@/components/ui'

type State = 'idle' | 'loading' | 'done' | 'error'

export function JoinWaitlistButton({ email }: { email: string }) {
  const [state, setState] = useState<State>('idle')
  const [message, setMessage] = useState<string | null>(null)

  async function join() {
    setState('loading')
    setMessage(null)
    try {
      const res = await fetch('/api/waitlist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email })
      })
      const body = await res.json().catch(() => ({}))
      if (res.ok && body.ok) return setState('done')
      setMessage(body.error ?? 'Something went wrong. Please try again.')
      setState('error')
    } catch {
      setMessage('Could not reach the server. Check your connection and try again.')
      setState('error')
    }
  }

  if (state === 'done') {
    return (
      <p role="status" className="text-[16px] font-semibold text-ink">
        You’re on the list.
      </p>
    )
  }

  return (
    <div className="flex flex-col items-start gap-2">
      <Button variant="pillLg" onClick={join} disabled={state === 'loading'}>
        {state === 'loading' ? 'Joining…' : 'Join the cloud waitlist'}
      </Button>
      <p className="text-[12px] text-faint">Uses {email}. Unsubscribe any time.</p>
      {state === 'error' && message && (
        <p role="alert" className="text-[13px] text-warn">
          {message}
        </p>
      )}
    </div>
  )
}
