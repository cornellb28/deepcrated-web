import { DemoVideo } from '@/components/DemoVideo'
import { Eyebrow, FeatureRow, StatusBadge } from '@/components/marketing'
import { ButtonLink } from '@/components/ui'
import { CLOUD_BADGE, CLOUD_CTA, CLOUD_LIVE } from '@/lib/launch'
import { BRAND } from '@/lib/site'

// Problems DJs already have, stated plainly. Each one maps to a fix below
// that the desktop app ships today. No quotes, no numbers.
const PROBLEMS = [
  'Tags are missing or wrong, so tracks never turn up when you search.',
  'The same track sits in three different folders.',
  'Tracks have no BPM or key.',
  'You move files and your crates break.',
  'You only find out a file is damaged when it fails at a gig.',
  'You rebuild the same crates inside your DJ software.'
]

const FIXES = [
  {
    eyebrow: 'Tagging',
    title: `Tag it in ${BRAND}, see it in Serato.`,
    body: 'Written to standard fields like Comment and Grouping, so they show up in Serato and any other app.'
  },
  {
    eyebrow: 'Library health',
    title: 'Fix what’s broken before the gig.',
    body: 'Library health finds missing or moved files, damaged audio, possible duplicates, and tracks with no BPM, key, genre or artist.'
  },
  {
    eyebrow: 'BPM and key',
    title: 'Get BPM and key for tracks that have none.',
    body: 'Analyze tracks for BPM and key, shown in Camelot notation, then find the ones that still need it.'
  },
  {
    eyebrow: 'Moves and relinks',
    title: 'Move files without breaking crates.',
    body: `${BRAND} watches your library folders and follows files you move or rename. A rescan relinks tracks it lost.`
  },
  {
    eyebrow: 'Crates and Serato',
    title: 'Bring your Serato crates with you.',
    body: 'Import your Serato database, crates and history. Build crates here, then export them back to Serato as .crate files.'
  }
]

export default function HomePage() {
  return (
    <div className="mx-auto max-w-6xl px-6">
      <section className="py-24 text-center sm:py-32">
        <Eyebrow>DJ library management</Eyebrow>
        <h1 className="mx-auto max-w-4xl text-display font-extrabold text-ink">Your crates, finally organized.</h1>
        <p className="mx-auto mt-7 max-w-xl text-[17px] leading-relaxed text-muted">
          {BRAND} gives DJs a smarter way to organize, prepare, manage, and access their music libraries across
          their devices.
        </p>
        <div className="mt-10 flex flex-wrap items-center justify-center gap-4">
          <ButtonLink href="/download" variant="pillLg">
            Download free
          </ButtonLink>
          <ButtonLink href="#features" variant="pillOutline" className="px-6 py-3.5 text-[15px]">
            See how it works
          </ButtonLink>
        </div>
        <p className="mt-5 text-[13px] text-faint">Free · macOS (Apple Silicon) · No account needed</p>
      </section>

      <section aria-label={`What ${BRAND} is`} className="grid gap-4 md:grid-cols-2">
        <div className="rounded-3xl bg-surface p-7">
          <div className="flex items-center gap-3">
            <h2 className="text-[20px] font-bold text-ink">Organized</h2>
            <StatusBadge live>Live</StatusBadge>
          </div>
          <p className="mt-3 text-[15px] leading-relaxed text-muted">
            The free desktop app: tags, BPM and key, crates, library health, and Serato import and .crate export.
            Nothing in it is locked.
          </p>
        </div>
        <div className="rounded-3xl bg-surface p-7">
          <div className="flex items-center gap-3">
            <h2 className="text-[20px] font-bold text-ink">Connected</h2>
            <StatusBadge live={CLOUD_LIVE}>{CLOUD_BADGE}</StatusBadge>
          </div>
          <p className="mt-3 text-[15px] leading-relaxed text-muted">
            Browse your crates and play anything, anywhere. Play history syncs between desktop and mobile.
          </p>
          <ButtonLink href="/cloud" variant="pillOutline" className="mt-5">
            {CLOUD_LIVE ? 'See Cloud' : 'About Cloud'}
          </ButtonLink>
        </div>
      </section>

      <section aria-labelledby="problems-heading" className="py-24">
        <h2 id="problems-heading" className="text-headline font-bold text-ink">
          Sound familiar?
        </h2>
        <ul className="mt-10 grid gap-3 sm:grid-cols-2">
          {PROBLEMS.map((p) => (
            <li key={p} className="rounded-2xl border border-line-soft px-5 py-4 text-[15px] leading-relaxed text-ink-2">
              {p}
            </li>
          ))}
        </ul>
      </section>

      <section
        id="features"
        aria-labelledby="how-heading"
        className="scroll-mt-44 sm:scroll-mt-20"
      >
        <h2 id="how-heading" className="text-headline font-bold text-ink">
          How {BRAND} fixes it.
        </h2>
        <div className="divide-y divide-line-soft">
          {FIXES.map((f) => (
            <FeatureRow key={f.title} {...f} />
          ))}
        </div>
      </section>

      <DemoVideo />

      <section className="my-16 rounded-3xl bg-surface p-8 shadow-lift sm:p-14">
        <div className="mb-3">
          <StatusBadge live={CLOUD_LIVE}>{CLOUD_BADGE}</StatusBadge>
        </div>
        <Eyebrow>Cloud</Eyebrow>
        <h2 className="max-w-2xl text-headline font-bold text-ink">Your library on your phone.</h2>
        <p className="mt-5 max-w-lg text-[16px] leading-relaxed text-muted">
          Play your full tracks on your phone. Your tracks upload as streaming-quality copies, and the desktop app
          stays free.
        </p>
        <div className="mt-8">
          <ButtonLink href={CLOUD_CTA.href} variant="pillOutline">
            {CLOUD_CTA.label}
          </ButtonLink>
        </div>
      </section>

      <section className="py-24 text-center">
        <h2 className="mx-auto max-w-3xl text-headline font-extrabold text-ink">
          Spend less time managing your music.
        </h2>
        <p className="mx-auto mt-5 max-w-md text-[17px] leading-relaxed text-muted">
          Spend more time doing what you love: DJing.
        </p>
        <div className="mt-9">
          <ButtonLink href="/download" variant="pillLg">
            Download free
          </ButtonLink>
        </div>
      </section>
    </div>
  )
}
