import type { Metadata } from 'next'
import { ConfirmSubscription } from '@/components/ConfirmSubscription'

// The link in the confirmation email lands here. The token is in the URL
// (it has to be, it's in an email), so the page is noindex and sends no
// referrer. It is single-use, expires after 24 hours and is stored hashed.
export const metadata: Metadata = {
  title: 'Confirm your subscription',
  robots: { index: false, follow: false },
  referrer: 'no-referrer'
}

export default async function ConfirmPage({
  searchParams
}: {
  searchParams: Promise<{ token?: string | string[] }>
}) {
  const { token } = await searchParams
  return (
    <div className="mx-auto max-w-xl px-6 py-20 sm:py-28">
      <ConfirmSubscription token={typeof token === 'string' && token ? token : null} />
    </div>
  )
}
