import Image from 'next/image'
import Link from 'next/link'
import { Suspense } from 'react'
import { BRAND } from '@/lib/site'
import { AccountChip, AccountChipSkeleton } from '@/components/AccountChip'
import { HeaderDownload } from '@/components/HeaderDownload'

// Download is not a nav link: it is the accent pill on the right.
const LINKS = [
  { href: '/#features', label: 'Features' },
  { href: '/cloud', label: 'Cloud' }
]

export function SiteHeader() {
  // One sticky wrapper holds the header and, on mobile, the nav bar beneath
  // it, so the nav stays pinned under the header whatever height it wraps to.
  return (
    <div className="sticky top-0 z-40 bg-page/90 backdrop-blur">
      <header className="border-b border-line-soft">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-6 gap-y-1 px-6 py-3">
          <Link href="/" className="flex items-center gap-2 text-[15px] font-semibold text-ink">
            <Image src="/brand/mark.svg" alt="" width={22} height={24} unoptimized />
            {BRAND}
          </Link>

          <nav aria-label="Main" className="hidden flex-1 items-center gap-5 text-[13px] font-medium text-muted sm:flex">
            {LINKS.map((l) => (
              <Link key={l.href} href={l.href} className="whitespace-nowrap px-1 py-1 transition-colors hover:text-ink">
                {l.label}
              </Link>
            ))}
          </nav>

          <div className="flex items-center gap-3">
            <Suspense fallback={<AccountChipSkeleton />}>
              <AccountChip />
            </Suspense>
            <HeaderDownload />
          </div>
        </div>
      </header>

      {/* Mobile only: full-width button group between the header and the page.
          Tap (active) and keyboard focus get the accent too, since hover never
          fires on touch. */}
      <nav aria-label="Main" className="border-b border-line-soft px-6 py-3 sm:hidden">
        <div className="grid grid-cols-2 divide-x divide-line overflow-hidden rounded-xl border border-line text-[13px] font-medium text-muted">
          {LINKS.map((l) => (
            <Link
              key={l.href}
              href={l.href}
              className="flex items-center justify-center px-2 py-4 text-center leading-tight transition-colors hover:bg-accent hover:text-white focus-visible:bg-accent focus-visible:text-white focus-visible:outline-none active:bg-accent active:text-white"
            >
              {l.label}
            </Link>
          ))}
        </div>
      </nav>
    </div>
  )
}
