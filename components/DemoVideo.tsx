'use client'

// The home page demo: a short, muted, looping clip with a poster, plus a link
// to the full walkthrough. Self-hosted HTML5 video (B2 behind Cloudflare), so
// no third-party player or cookies. Renders nothing until DEMO_VIDEO.ready.
//
// Muted autoplay is allowed by browsers; it is skipped for people who ask for
// reduced motion, and native controls let anyone pause it.

import { useEffect, useRef } from 'react'
import { DEMO_VIDEO } from '@/lib/site'

export function DemoVideo() {
  const ref = useRef<HTMLVideoElement>(null)

  useEffect(() => {
    const video = ref.current
    if (!video) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    video.play().catch(() => {
      // Autoplay refused (e.g. low-power mode): the poster and controls stay.
    })
  }, [])

  if (!DEMO_VIDEO.ready) return null

  return (
    <section aria-labelledby="demo-heading" className="py-16">
      <h2 id="demo-heading" className="text-headline font-bold text-ink">
        See it in action.
      </h2>
      <video
        ref={ref}
        className="mt-8 aspect-video w-full rounded-3xl bg-surface shadow-lift"
        src={DEMO_VIDEO.loopSrc}
        poster={DEMO_VIDEO.poster}
        width={1920}
        height={1080}
        muted
        loop
        playsInline
        controls
        preload="metadata"
        aria-label="A short clip of DeepCrated organizing a DJ library"
      />
      <p className="mt-4 text-[14px]">
        <a href={DEMO_VIDEO.fullDemoHref} className="font-semibold text-accent underline-offset-2 hover:underline">
          Watch full demo
        </a>
      </p>
    </section>
  )
}
