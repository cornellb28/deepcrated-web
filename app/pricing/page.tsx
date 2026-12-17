import type { Metadata } from 'next'
import Link from 'next/link'
import { ButtonLink, Card, Check } from '@/components/ui'
import { CheckoutButton } from '@/components/CheckoutButton'
import { StatusBadge } from '@/components/marketing'
import { CLOUD_BADGE, CLOUD_LIVE } from '@/lib/launch'
import { FREE_TIER, PAID_TIERS } from '@/lib/plans'
import { getTierPricing, type TierPricing } from '@/lib/stripe'
import { getUser } from '@/lib/auth'
import { parseInterval, type Interval } from '@/lib/price-map'
import { BRAND } from '@/lib/site'

export const metadata: Metadata = {
  title: 'Pricing',
  description: `The ${BRAND} desktop app is free with nothing locked. Cloud plans for your library on your phone are optional.`
}

// Whole-percent saving of the annual price against twelve monthly payments,
// from Stripe's own amounts. Rounded down so it never overstates. Null (and
// nothing shown) unless both prices are real and in the same currency.
function annualSavingPercent(pricing: TierPricing, tier: string): number | null {
  const month = pricing[tier]?.month
  const year = pricing[tier]?.year
  if (!month || !year || month.currency !== year.currency) return null
  const twelve = month.unitAmount * 12
  if (twelve <= 0 || year.unitAmount >= twelve) return null
  return Math.floor(((twelve - year.unitAmount) / twelve) * 100)
}

// Answers must stay true. Cloud-only answers render only once cloud is live.
const FAQ: { q: string; a: string; cloudOnly?: boolean }[] = [
  {
    q: 'Do I need an account?',
    a: `No. The ${BRAND} desktop app works fully signed out. You need an account only for a Cloud plan.`
  },
  {
    q: 'Does my music leave my computer?',
    a: CLOUD_LIVE
      ? 'Not on Free. On a Cloud plan, your tracks upload as streaming-quality copies so you can play them on your phone.'
      : 'Not with the free app. Optional features that go online are off by default and listed in our Privacy Policy.'
  },
  {
    q: 'What if I cancel?',
    a: 'You keep your plan until the end of the period you have already paid for. The desktop app stays free.',
    cloudOnly: true
  },
  {
    q: 'What happens to my cloud library if I stop paying?',
    a: 'Your cloud library becomes read-only for 60 days, then it is deleted. Your library on your computer is not affected.',
    cloudOnly: true
  }
]

export default async function PricingPage({
  searchParams
}: {
  searchParams: Promise<{ interval?: string | string[] }>
}) {
  // Server-rendered toggle: ?interval=year. Anything unrecognised is monthly.
  const raw = (await searchParams).interval
  const interval: Interval = parseInterval(typeof raw === 'string' ? raw : undefined) ?? 'month'

  // Amounts come from Stripe, never from a constant in this repo — a price
  // typed into a page is a price that will one day disagree with the one the
  // customer is charged. Empty until Stripe is configured, and the tiers'
  // fallbackPrice renders instead so this page works before that.
  const [pricing, user] = await Promise.all([getTierPricing(), getUser()])

  return (
    <div className="mx-auto max-w-6xl px-6 py-16">
      <header className="mb-12 max-w-xl">
        <h1 className="text-3xl font-medium text-ink">Pricing</h1>
        <p className="mt-3 text-[14px] leading-relaxed text-muted">
          The {BRAND} desktop app is free and always will be. Cloud plans put your library on your phone.
        </p>
        {!user && (
          <p className="mt-3 text-[13px] text-muted">
            <Link href="/login?mode=signup" className="text-ink underline underline-offset-2">
              Sign up
            </Link>{' '}
            for a free account.
          </p>
        )}
      </header>

      <div role="group" aria-label="Billing interval" className="mb-8 inline-flex rounded-full bg-surface p-1 text-[13px]">
        {(['month', 'year'] as const).map((i) => (
          <Link
            key={i}
            href={i === 'month' ? '/pricing' : '/pricing?interval=year'}
            aria-current={interval === i ? 'true' : undefined}
            className={`rounded-full px-4 py-1.5 font-medium transition-colors ${
              interval === i ? 'bg-accent text-white' : 'text-muted hover:text-ink'
            }`}
          >
            {i === 'month' ? 'Monthly' : 'Annual'}
          </Link>
        ))}
      </div>

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <Card>
          <h2 className="text-[15px] font-medium text-ink">{FREE_TIER.name}</h2>
          <p className="mt-1 text-[12px] text-muted">{FREE_TIER.tagline}</p>
          <p className="mt-5 text-2xl font-medium text-ink">{FREE_TIER.fallbackPrice}</p>
          <p className="mb-5 text-[11px] text-faint">forever</p>
          <ul className="flex flex-col gap-2">
            {FREE_TIER.features.map((f) => (
              <Check key={f}>{f}</Check>
            ))}
          </ul>
        </Card>

        {PAID_TIERS.map((tier) => {
          const price = pricing[tier.key]?.[interval]
          const saving = interval === 'year' ? annualSavingPercent(pricing, tier.key) : null
          return (
            <Card key={tier.key} accent={tier.highlight}>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-[15px] font-medium text-ink">{tier.name}</h2>
                {tier.highlight && (
                  <span className="rounded-full bg-accent/12 px-2 py-0.5 text-[10px] text-accent">
                    Best for working DJs
                  </span>
                )}
                {!CLOUD_LIVE && <StatusBadge live={false}>{CLOUD_BADGE}</StatusBadge>}
              </div>
              <p className="mt-1 text-[12px] text-muted">{tier.tagline}</p>
              <p className="mt-5 text-2xl font-medium text-ink">
                {price?.label ?? (interval === 'year' ? tier.fallbackAnnual : tier.fallbackPrice)}
              </p>
              <p className="mb-5 text-[11px] text-faint">
                {saving !== null ? `Save ${saving}% vs monthly` : price ? 'billed through Stripe' : 'pricing not final'}
              </p>
              <div className="mb-5">
                {CLOUD_LIVE ? (
                  <CheckoutButton
                    tier={tier.key}
                    interval={interval}
                    label={`Get ${tier.name}`}
                    signedIn={Boolean(user)}
                    variant={tier.highlight ? 'primary' : 'outline'}
                  />
                ) : (
                  <ButtonLink href="/waitlist" variant={tier.highlight ? 'primary' : 'outline'} className="w-full">
                    Join the waitlist
                  </ButtonLink>
                )}
              </div>
              <ul className="flex flex-col gap-2">
                {tier.features.map((f) => (
                  <Check key={f}>{f}</Check>
                ))}
              </ul>
            </Card>
          )
        })}
      </div>

      {CLOUD_LIVE && (
        <p className="mt-10 max-w-xl text-[12px] leading-relaxed text-faint">
          Subscriptions are billed by Stripe and can be cancelled any time from your{' '}
          <Link href="/dashboard" className="text-muted underline underline-offset-2 hover:text-ink">
            dashboard
          </Link>
          . Cancelling keeps your access until the end of the period you have already paid for.
        </p>
      )}

      <section aria-labelledby="faq-heading" className="mt-16 max-w-3xl">
        <h2 id="faq-heading" className="text-[20px] font-bold text-ink">
          Questions
        </h2>
        <div className="mt-6 divide-y divide-line-soft border-y border-line-soft">
          {FAQ.filter((f) => CLOUD_LIVE || !f.cloudOnly).map((f) => (
            <details key={f.q} className="group py-5">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-[15px] font-semibold text-ink [&::-webkit-details-marker]:hidden">
                {f.q}
                <span aria-hidden className="text-muted transition-transform group-open:rotate-45">
                  +
                </span>
              </summary>
              <p className="mt-3 max-w-xl text-[14px] leading-relaxed text-muted">{f.a}</p>
            </details>
          ))}
        </div>
      </section>
    </div>
  )
}
