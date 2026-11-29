import type { Metadata } from 'next'
import Link from 'next/link'
import { Eyebrow } from '@/components/marketing'
import { NewsletterForm } from '@/components/NewsletterForm'
import { BRAND } from '@/lib/site'

export const metadata: Metadata = {
  title: 'Newsletter',
  description: `News and product updates from ${BRAND}, by email.`
}

export default function NewsletterPage() {
  return (
    <div className="mx-auto max-w-xl px-6 py-20 sm:py-28">
      <div className="text-center">
        <Eyebrow>Newsletter</Eyebrow>
        <h1 className="text-headline font-extrabold text-ink">{BRAND} news, by email.</h1>
        <p className="mx-auto mt-6 max-w-md text-[16px] leading-relaxed text-muted">
          New features and product updates. We’ll email you a link to confirm first.
        </p>
      </div>

      <div className="mt-10 rounded-3xl bg-surface p-6 shadow-lift sm:p-8">
        <NewsletterForm />
      </div>

      <p className="mt-8 text-center text-[13px] text-muted">
        Unsubscribe any time. See our{' '}
        <Link href="/privacy" className="underline underline-offset-2 hover:text-ink">
          Privacy Policy
        </Link>
        .
      </p>
    </div>
  )
}
