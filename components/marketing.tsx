// Marketing-page building blocks (Spotify-influenced: oversized type, pills,
// lifted cards). Colors/sizes come from the @theme tokens in globals.css.

import type { ReactNode } from 'react'

export function Eyebrow({ children }: { children: ReactNode }) {
  return (
    <p className="mb-4 text-[12px] font-semibold uppercase tracking-[1.4px] text-accent">{children}</p>
  )
}

// One problem -> outcome pair. Text only: real screenshots replace drawn
// panels, so there is no decorative visual slot.
export function FeatureRow({ eyebrow, title, body }: { eyebrow: string; title: string; body: string }) {
  return (
    <div className="grid gap-4 py-12 md:grid-cols-[1fr_1.2fr] md:gap-16 md:py-16">
      <div>
        <Eyebrow>{eyebrow}</Eyebrow>
        <h3 className="text-headline font-bold text-ink">{title}</h3>
      </div>
      <p className="max-w-lg text-[16px] leading-relaxed text-muted md:pt-9">{body}</p>
    </div>
  )
}

// Live / Coming soon. Text, not color alone, carries the meaning.
export function StatusBadge({ live, children }: { live: boolean; children: ReactNode }) {
  return (
    <span
      className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
        live ? 'bg-ok/15 text-ok' : 'bg-surface-3 text-ink-2'
      }`}
    >
      {children}
    </span>
  )
}
