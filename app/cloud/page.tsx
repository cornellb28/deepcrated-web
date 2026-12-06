import type { Metadata } from 'next'
import { Eyebrow, StatusBadge } from '@/components/marketing'
import { ButtonLink } from '@/components/ui'
import { CLOUD_BADGE, CLOUD_CTA, CLOUD_FEATURES, CLOUD_LIVE } from '@/lib/launch'
import { BRAND } from '@/lib/site'

export const metadata: Metadata = {
  title: 'Cloud',
  description: CLOUD_LIVE
    ? `Play your full tracks on your phone and keep play history in sync between desktop and mobile with ${BRAND} Cloud.`
    : `${BRAND} Cloud puts your library on your phone. Coming soon. Join the waitlist.`
}

export default function CloudPage() {
  return (
    <div className="mx-auto max-w-5xl px-6 py-20 sm:py-28">
      <header className="mx-auto max-w-3xl text-center">
        <div className="mb-3">
          <StatusBadge live={CLOUD_LIVE}>{CLOUD_BADGE}</StatusBadge>
        </div>
        <Eyebrow>{BRAND} Cloud</Eyebrow>
        <h1 className="text-display font-extrabold text-ink">Your library on your phone.</h1>
        <p className="mx-auto mt-6 max-w-xl text-[17px] leading-relaxed text-muted">
          Play your full tracks on your phone. The desktop app stays free; Cloud is the optional extra.
        </p>
      </header>

      <div className="mt-16 grid gap-4 sm:grid-cols-2">
        {CLOUD_FEATURES.map((f) => (
          <div key={f.title} className="rounded-3xl bg-surface p-7">
            <h2 className="text-[17px] font-bold text-ink">{f.title}</h2>
            <p className="mt-3 text-[14px] leading-relaxed text-muted">{f.body}</p>
          </div>
        ))}
      </div>

      <div className="mt-14 text-center">
        <ButtonLink href={CLOUD_CTA.href} variant="pillLg">
          {CLOUD_CTA.label}
        </ButtonLink>
      </div>
    </div>
  )
}
