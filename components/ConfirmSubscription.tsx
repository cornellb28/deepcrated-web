'use client'

// The confirm button on /newsletter/confirm. Confirms on a click, never on
// page load: mail scanners open links, and loading the page must not use up
// the single-use token.

import Link from 'next/link'
import { useState } from 'react'
import { Button } from '@/components/ui'

type Interest = 'newsletter' | 'cloud_waitlist'
type Status =
  | 'confirmed'
  | 'already_confirmed'
  | 'used'
  | 'expired'
  | 'invalid'
  | 'blocked'
  | 'unsubscribed'
  | 'error'

const SIGNUP_HREF: Record<Interest, string> = { newsletter: '/newsletter', cloud_waitlist: '/waitlist' }

function Result({ status, interest }: { status: Status; interest?: Interest }) {
  const signup = SIGNUP_HREF[interest ?? 'newsletter']
  const signUp = (label: string) => (
    <Link href={signup} className="text-ink underline underline-offset-2">
      {label}
    </Link>
  )
  const copy: Record<Status, { title: string; body: React.ReactNode }> = {
    confirmed:
      interest === 'cloud_waitlist'
        ? {
            title: 'You’re on the cloud waitlist',
            body: 'We’ll email you when cloud sync and mobile launch, and about launch offers. Unsubscribe any time from the link in any email.'
          }
        : {
            title: 'You’re subscribed',
            body: 'You’ll get DeepCrated news and product updates. Unsubscribe any time from the link in any email.'
          },
    already_confirmed: { title: 'You’re already confirmed', body: 'Nothing else to do.' },
    used: { title: 'This link was already used', body: <>Links work once. {signUp('Sign up again')} to get a new one.</> },
    expired: {
      title: 'This link has expired',
      body: <>Links last 24 hours, and signing up again replaces an older link. {signUp('Sign up again')} to get a new one.</>
    },
    invalid: {
      title: 'This link isn’t valid',
      body: <>Check that you opened the whole link from the email, or {signUp('sign up again')}.</>
    },
    blocked: {
      title: 'We can’t send email to this address',
      body: (
        <>
          Email to it bounced or was reported as spam, so it can’t be subscribed. If that’s a mistake,{' '}
          <Link href="/support" className="text-ink underline underline-offset-2">
            contact support
          </Link>
          .
        </>
      )
    },
    unsubscribed: {
      title: 'You unsubscribed earlier',
      body: <>This address unsubscribed from DeepCrated emails, so we haven’t subscribed it again. To subscribe, {signUp('sign up again')} and confirm the new email.</>
    },
    error: { title: 'Something went wrong', body: 'Please try again in a moment.' }
  }
  const c = copy[status]
  return (
    <div role="status" className="text-center">
      <h1 className="text-headline font-extrabold text-ink">{c.title}</h1>
      <p className="mx-auto mt-6 max-w-md text-[16px] leading-relaxed text-muted">{c.body}</p>
    </div>
  )
}

export function ConfirmSubscription({ token }: { token: string | null }) {
  const [state, setState] = useState<{ status: Status; interest?: Interest } | null>(token ? null : { status: 'invalid' })
  const [busy, setBusy] = useState(false)

  async function confirm() {
    setBusy(true)
    try {
      const res = await fetch('/api/newsletter/confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token })
      })
      const body = await res.json().catch(() => ({}))
      setState(res.ok && typeof body.status === 'string' ? body : { status: 'error' })
    } catch {
      setState({ status: 'error' })
    } finally {
      setBusy(false)
    }
  }

  if (state && state.status !== 'error') return <Result status={state.status} interest={state.interest} />

  return (
    <div className="text-center">
      <h1 className="text-headline font-extrabold text-ink">Confirm your subscription</h1>
      <p className="mx-auto mt-6 max-w-md text-[16px] leading-relaxed text-muted">
        One more step: confirm that you want emails from DeepCrated.
      </p>
      <div className="mt-8">
        <Button variant="pillLg" onClick={confirm} disabled={busy}>
          {busy ? 'Confirming…' : 'Confirm subscription'}
        </Button>
      </div>
      {state?.status === 'error' && (
        <p role="alert" className="mt-4 text-[13px] text-warn">
          Something went wrong. Please try again.
        </p>
      )}
    </div>
  )
}
