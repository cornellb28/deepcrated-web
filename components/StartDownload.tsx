'use client'

// Starts the macOS download once, when /welcome is opened from the Download
// button. `url` is the current DMG from the release manifest (an absolute,
// validated URL); the browser saves it and the welcome page stays on screen.

import { useEffect } from 'react'

export function StartDownload({ url }: { url: string }) {
  useEffect(() => {
    window.location.assign(url)
  }, [url])
  return null
}
