'use client'

// The small newsletter signup in the site footer. Hidden on the pages that
// already carry a full signup form, so a visitor never sees two at once.

import { usePathname } from 'next/navigation'
import { NewsletterForm } from '@/components/NewsletterForm'

const HIDDEN_ON = ['/newsletter', '/waitlist']

export function FooterNewsletter() {
  const path = usePathname() ?? ''
  if (HIDDEN_ON.some((p) => path === p || path.startsWith(`${p}/`))) return null
  return (
    <section aria-labelledby="footer-newsletter" className="max-w-md">
      <h2 id="footer-newsletter" className="text-[15px] font-bold text-ink">
        Get DeepCrated updates
      </h2>
      <p className="mb-3 mt-1 text-[13px] text-muted">New features and releases, now and then. Confirm by email first.</p>
      <NewsletterForm compact />
    </section>
  )
}
