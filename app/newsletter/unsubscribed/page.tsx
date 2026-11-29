import type { Metadata } from 'next'
import Link from 'next/link'

// Where Loops can send people after they unsubscribe (set in Loops, if it
// offers a redirect; see docs/newsletter.md). Static: it changes nothing.
export const metadata: Metadata = {
  title: 'Unsubscribed',
  robots: { index: false, follow: true }
}

export default function UnsubscribedPage() {
  return (
    <div className="mx-auto max-w-xl px-6 py-20 text-center sm:py-28">
      <h1 className="text-headline font-extrabold text-ink">You’re unsubscribed</h1>
      <p className="mx-auto mt-6 max-w-md text-[16px] leading-relaxed text-muted">
        You won’t get any more DeepCrated emails. Changed your mind?{' '}
        <Link href="/newsletter" className="text-ink underline underline-offset-2">
          Sign up again
        </Link>{' '}
        and confirm the email we send.
      </p>
    </div>
  )
}
