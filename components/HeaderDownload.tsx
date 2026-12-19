'use client'

// The header's Download pill. Hidden on the download page and the
// post-download step, where the page's own button is the one primary action.

import { usePathname } from 'next/navigation'
import { ButtonLink } from '@/components/ui'

const HIDDEN_ON = ['/download', '/welcome']

export function HeaderDownload() {
  const pathname = usePathname()
  if (HIDDEN_ON.includes(pathname)) return null
  return (
    <ButtonLink href="/download" variant="pill">
      Download
    </ButtonLink>
  )
}
