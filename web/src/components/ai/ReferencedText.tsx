import { Fragment } from 'react'
import { Link } from '@/components/navigation/Link'
import { placeHref } from '@/lib/ai/places'
import { Named, splitReferences } from '@/lib/ai/references'

// `base` is the workspace's path.
export function namedHref({ kind, id }: Named, base: string): string | null {
  const encoded = encodeURIComponent(id)
  if (kind === 'task') return `${base}/tasks?task=${encoded}`
  if (kind === 'goal') return `${base}?goal=${encoded}`
  if (kind === 'project') return `${base}/projects/${encoded}`
  if (kind === 'place') return placeHref(id, base)
  return null
}

export function NamedLink({
  named,
  base,
  onFollow,
  className = 'font-semibold text-[var(--ws-accent,#375b4b)] underline decoration-line underline-offset-2 transition hover:decoration-current',
}: {
  named: Named
  base: string
  onFollow?: () => void
  className?: string
}) {
  const href = namedHref(named, base)
  return href ? (
    <Link
      href={href}
      prefetch={false}
      onClick={event => {
        // Opened in another tab: this page stays as it is.
        if (!event.ctrlKey && !event.metaKey && !event.shiftKey) onFollow?.()
      }}
      className={className}
    >
      {named.name}
    </Link>
  ) : (
    <span className="font-semibold">{named.name}</span>
  )
}

// A line of text in which tasks, Goals and Projects are links and people have
// their names (lib/ai/references.ts).
export function ReferencedText({
  text,
  names,
  base,
  onFollow,
  plain = false,
}: {
  text: string
  names: Named[]
  base: string
  onFollow?: () => void
  // Names without links, inside something that is a link itself.
  plain?: boolean
}) {
  return splitReferences(text, names).map((piece, index) => (
    <Fragment key={index}>
      {typeof piece === 'string' ? (
        piece
      ) : plain ? (
        piece.name
      ) : (
        <NamedLink named={piece} base={base} onFollow={onFollow} />
      )}
    </Fragment>
  ))
}

// The same over several lines, those that start with "- " or "1. " as a list.
export function ReferencedLines({
  text,
  className = '',
  ...rest
}: Parameters<typeof ReferencedText>[0] & { className?: string }) {
  const blocks: { list: boolean; lines: string[] }[] = []
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    if (!line) continue
    const item = /^(?:[-*•]|\d+[.)])\s+(.*)$/.exec(line)
    const last = blocks[blocks.length - 1]
    if (item && last?.list) last.lines.push(item[1])
    else blocks.push({ list: Boolean(item), lines: [item ? item[1] : line] })
  }
  return (
    <div className={`space-y-2 ${className}`}>
      {blocks.map(({ list, lines }, index) =>
        list ? (
          <ul key={index} className="list-disc space-y-1 pl-5">
            {lines.map((line, at) => (
              <li key={at}>
                <ReferencedText text={line} {...rest} />
              </li>
            ))}
          </ul>
        ) : (
          <p key={index}>
            <ReferencedText text={lines[0]} {...rest} />
          </p>
        ),
      )}
    </div>
  )
}
