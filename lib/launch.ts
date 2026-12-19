// ── The cloud launch switch ───────────────────────────────────────────────
// ONE place decides whether cloud sync, cloud storage and mobile are live.
// Every badge, button and line of cloud copy on the site reads CLOUD_LIVE, so
// flipping NEXT_PUBLIC_CLOUD_LIVE to "true" (and redeploying: NEXT_PUBLIC_
// values are inlined at build time) changes them all together.
//
// Off: cloud is "Coming soon", the CTA is the waitlist, and no page renders a
// buy button. On: the CTA is the plan and checkout appears on /pricing.

export const CLOUD_LIVE = process.env.NEXT_PUBLIC_CLOUD_LIVE === 'true'

export const CLOUD_BADGE = CLOUD_LIVE ? 'Live' : 'Coming soon'

// What a cloud plan does, in a DJ's words. Present tense on purpose: it is
// only ever shown as live when CLOUD_LIVE is on, and with a Coming soon badge
// otherwise. Never say "your files" or "lossless" here.
export const CLOUD_FEATURES = [
  { title: 'On your phone', body: 'Play your full tracks on your phone.' },
  { title: 'Anywhere', body: 'Browse your crates and play anything, anywhere.' },
  { title: 'In sync', body: 'Play history syncs between desktop and mobile.' },
  { title: 'Uploads', body: 'Your tracks upload as streaming-quality copies.' }
] as const

// The cloud call to action. Off: the waitlist. On: the plans.
export const CLOUD_CTA = CLOUD_LIVE
  ? { label: 'Get Sync', href: '/pricing?interval=year' }
  : { label: 'Join the waitlist', href: '/waitlist' }

export const ACCOUNT_LINE = 'One account for desktop now, and for mobile when it launches.'
