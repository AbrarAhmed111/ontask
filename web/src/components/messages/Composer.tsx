'use client'

import { KeyboardEvent, useLayoutEffect, useRef, useState } from 'react'
import { SendHorizontal } from 'lucide-react'
import { MAX_MESSAGE } from '@/lib/messages/messages'

// What was typed and not sent, while the tab is open.
const drafts = new Map<string, string>()

const MAX_HEIGHT = 160

export function Composer({
  draftKey,
  to,
  onSend,
}: {
  draftKey: string
  to: string
  onSend: (text: string) => void
}) {
  const [text, setText] = useState(() => drafts.get(draftKey) ?? '')
  const field = useRef<HTMLTextAreaElement>(null)

  const change = (next: string) => {
    setText(next)
    if (next) drafts.set(draftKey, next)
    else drafts.delete(draftKey)
  }
  const send = () => {
    if (!text.trim()) return
    onSend(text)
    change('')
    field.current?.focus()
  }
  // A phone's keyboard has no Shift+Enter, so there Enter starts a new line and
  // the button sends.
  const onKeyDown = (event: KeyboardEvent) => {
    if (
      event.key !== 'Enter' ||
      event.shiftKey ||
      event.nativeEvent.isComposing ||
      window.matchMedia('(pointer: coarse)').matches
    )
      return
    event.preventDefault()
    send()
  }

  useLayoutEffect(() => {
    const element = field.current
    if (!element) return
    element.style.height = 'auto'
    element.style.height = `${Math.min(element.scrollHeight, MAX_HEIGHT)}px`
  }, [text])

  return (
    <form
      onSubmit={event => {
        event.preventDefault()
        send()
      }}
      className="flex items-end gap-2 border-t border-line p-3"
    >
      <textarea
        ref={field}
        value={text}
        rows={1}
        maxLength={MAX_MESSAGE}
        aria-label={`Write to ${to}`}
        placeholder={`Write to ${to}`}
        onChange={event => change(event.target.value)}
        onKeyDown={onKeyDown}
        className="min-w-0 flex-1 resize-none rounded-xl border border-line bg-surface px-3.5 py-2.5 text-[13px] leading-5 text-ink outline-none placeholder:text-muted focus:border-[var(--ws-accent,#375b4b)]"
      />
      <button
        type="submit"
        aria-label="Send"
        disabled={!text.trim()}
        className="grid h-[42px] w-[42px] shrink-0 place-items-center rounded-xl bg-[var(--ws-accent,#375b4b)] text-on-accent transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
      >
        <SendHorizontal size={16} />
      </button>
    </form>
  )
}
