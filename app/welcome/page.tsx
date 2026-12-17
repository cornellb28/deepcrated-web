import type { Metadata } from 'next'
import Link from 'next/link'
import { JoinWaitlistButton } from '@/components/JoinWaitlistButton'
import { Eyebrow } from '@/components/marketing'
import { StartDownload } from '@/components/StartDownload'
import { ButtonLink } from '@/components/ui'
import { UnnotarizedNote } from '@/components/UnnotarizedNote'
import { getUser } from '@/lib/auth'
import { getLatestMac } from '@/lib/releases'
import { ACCOUNT_LINE, CLOUD_LIVE } from '@/lib/launch'
import { BRAND } from '@/lib/site'

export const metadata: Metadata = {
  title: 'Welcome',
  robots: { index: false, follow: true }
}

// The step after Download. The download never depends on anything here, and
// the account is optional.
export default async function WelcomePage({
  searchParams
}: {
  searchParams: Promise<{ download?: string | string[] }>
}) {
  const [params, user, release] = await Promise.all([searchParams, getUser(), getLatestMac()])
  // Only auto-start when there is a release to start; otherwise the link
  // below goes to /download, which explains why it's unavailable.
  const startDownload = params.download === 'mac' && release !== null

  return (
    <div className="mx-auto max-w-2xl px-6 py-20 sm:py-28">
      {startDownload && release && <StartDownload url={release.url} />}

      <div className="text-center">
        <Eyebrow>Welcome</Eyebrow>
        <h1 className="text-display font-extrabold text-ink">You’re in.</h1>
        <p className="mx-auto mt-6 max-w-md text-[16px] leading-relaxed text-muted">
          {startDownload ? 'Your download is starting. ' : ''}
          <Link href={release ? '/download/mac' : '/download'} className="text-ink underline underline-offset-2">
            {startDownload ? 'Download again' : `Download ${BRAND} for macOS`}
          </Link>
          {startDownload ? ' if it doesn’t.' : '.'}
        </p>
      </div>

      <section aria-labelledby="open-heading" className="mt-12 rounded-3xl bg-surface p-7 sm:p-8">
        <h2 id="open-heading" className="text-[18px] font-bold text-ink">
          Open {BRAND}
        </h2>
        <ol className="mt-4 flex list-decimal flex-col gap-2 pl-5 text-[14px] leading-relaxed text-ink-2">
          <li>Open the downloaded file in your Downloads folder.</li>
          <li>Drag {BRAND} into Applications.</li>
          <li>Open {BRAND} from Applications.</li>
        </ol>
        <div className="mt-4">
          <UnnotarizedNote />
        </div>
      </section>

      <section aria-labelledby="account-heading" className="mt-4 rounded-3xl bg-surface p-7 shadow-lift sm:p-8">
        {!user ? (
          <>
            <h2 id="account-heading" className="text-[18px] font-bold text-ink">
              Create your free account
            </h2>
            <p className="mt-2 text-[14px] leading-relaxed text-muted">{ACCOUNT_LINE}</p>
            <div className="mt-6 flex flex-wrap items-center gap-4">
              <ButtonLink href="/login?mode=signup&next=%2Fwelcome" variant="pillLg">
                Sign up free
              </ButtonLink>
              <span className="text-[13px] text-faint">Optional. The app works without one.</span>
            </div>
          </>
        ) : CLOUD_LIVE ? (
          <>
            <h2 id="account-heading" className="text-[18px] font-bold text-ink">
              Put your library on your phone
            </h2>
            <p className="mt-2 text-[14px] leading-relaxed text-muted">Play your full tracks on your phone.</p>
            <div className="mt-6">
              <ButtonLink href="/pricing?interval=year" variant="pillLg">
                Upgrade
              </ButtonLink>
            </div>
          </>
        ) : (
          <>
            <h2 id="account-heading" className="text-[18px] font-bold text-ink">
              Cloud is coming soon
            </h2>
            <p className="mt-2 mb-6 text-[14px] leading-relaxed text-muted">
              Your library on your phone. Get an email when it’s ready.
            </p>
            {user.email ? (
              <JoinWaitlistButton email={user.email} />
            ) : (
              <ButtonLink href="/waitlist" variant="pillLg">
                Join the cloud waitlist
              </ButtonLink>
            )}
          </>
        )}
      </section>

      <p className="mt-8 text-center text-[13px] text-muted">
        Need help?{' '}
        <Link href="/support" className="underline underline-offset-2 hover:text-ink">
          Support
        </Link>
      </p>
    </div>
  )
}
