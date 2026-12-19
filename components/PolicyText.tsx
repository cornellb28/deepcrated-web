import { Fragment } from 'react'
import { POLICY_CONFIG } from '@/lib/privacy-policy'

// Renders one policy string: fills {placeholders} from POLICY_CONFIG, turns
// every [CONFIRM: ...] into a highlighted marker so it cannot ship unnoticed,
// and [text](https://...) into a link (https only).
// The highlight uses a visible label and colour, not colour alone.

type ConfigKey = 'companyName' | 'contactEmail' | 'mailingAddress'

function fill(text: string): string {
  return text.replace(/\{(companyName|contactEmail|mailingAddress)\}/g, (_, key: ConfigKey) => POLICY_CONFIG[key])
}

export function PolicyText({ text }: { text: string }) {
  const parts = fill(text).split(/(\[CONFIRM:[^\]]*\]|\[[^\]]+\]\(https:\/\/[^)\s]+\))/g)
  return (
    <>
      {parts.map((part, i) => {
        const link = /^\[([^\]]+)\]\((https:\/\/[^)\s]+)\)$/.exec(part)
        if (link) {
          return (
            <a key={i} href={link[2]} className="underline underline-offset-2 hover:text-ink">
              {link[1]}
            </a>
          )
        }
        return part.startsWith('[CONFIRM:') ? (
          <mark
            key={i}
            className="rounded bg-warn/25 px-1 font-medium text-warn"
            data-confirm="true"
          >
            {part}
          </mark>
        ) : (
          <Fragment key={i}>{part}</Fragment>
        )
      })}
    </>
  )
}
