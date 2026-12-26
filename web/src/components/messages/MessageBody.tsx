import { Fragment, ReactNode, useMemo } from 'react'
import { Inline, readBlocks } from '@/lib/messages/format'

const accent = 'text-[var(--ws-accent,#375b4b)]'

function Parts({ parts, me }: { parts: Inline[]; me: string }): ReactNode {
  return parts.map((part, index) => {
    switch (part.kind) {
      case 'text':
        return <Fragment key={index}>{part.text}</Fragment>
      case 'code':
        return (
          <code
            key={index}
            className="rounded bg-slate-100 px-1 py-0.5 font-mono text-[0.92em]"
          >
            {part.text}
          </code>
        )
      case 'link':
        return (
          <a
            key={index}
            href={part.href}
            target="_blank"
            rel="noopener noreferrer"
            className={`${accent} underline underline-offset-2`}
          >
            {part.text}
          </a>
        )
      case 'mention':
        return (
          <span
            key={index}
            className={`rounded px-0.5 font-semibold ${
              part.text === me || part.text === '@everyone'
                ? 'bg-amber-100 text-amber-900'
                : `bg-[var(--ws-accent-soft,#e9f0ec)] ${accent}`
            }`}
          >
            {part.text}
          </span>
        )
      case 'bold':
        return (
          <strong key={index} className="font-bold">
            <Parts parts={part.parts} me={me} />
          </strong>
        )
      case 'italic':
        return (
          <em key={index}>
            <Parts parts={part.parts} me={me} />
          </em>
        )
      case 'underline':
        return (
          <u key={index} className="underline-offset-2">
            <Parts parts={part.parts} me={me} />
          </u>
        )
      case 'strike':
        return (
          <s key={index}>
            <Parts parts={part.parts} me={me} />
          </s>
        )
    }
  })
}

// What was written, with its formatting. Built from elements: nothing in a
// message is ever read as HTML.
export function MessageBody({
  body,
  mentions,
  myName,
  children,
}: {
  body: string
  // The names that were mentioned, each with its "@".
  mentions: string[]
  myName: string
  // After the last word.
  children?: ReactNode
}) {
  const blocks = useMemo(() => readBlocks(body, mentions), [body, mentions])
  const me = `@${myName}`
  return (
    <div className="space-y-1 text-[13px] leading-5 text-ink [overflow-wrap:anywhere]">
      {blocks.map((block, index) => {
        const isLast = index === blocks.length - 1
        if (block.kind === 'code')
          return (
            <Fragment key={index}>
              <pre className="max-w-full overflow-x-auto rounded-lg border border-line bg-slate-50 px-3 py-2 font-mono text-xs leading-5">
                {block.text}
              </pre>
              {isLast && children}
            </Fragment>
          )
        if (block.kind === 'list') {
          const List = block.ordered ? 'ol' : 'ul'
          return (
            <Fragment key={index}>
              <List
                start={block.ordered ? block.start : undefined}
                className={`space-y-0.5 pl-5 ${block.ordered ? 'list-decimal' : 'list-disc'}`}
              >
                {block.items.map((item, at) => (
                  <li key={at}>
                    <Parts parts={item} me={me} />
                  </li>
                ))}
              </List>
              {isLast && children}
            </Fragment>
          )
        }
        return (
          <p key={index} className="whitespace-pre-wrap">
            <Parts parts={block.parts} me={me} />
            {isLast && children}
          </p>
        )
      })}
    </div>
  )
}
