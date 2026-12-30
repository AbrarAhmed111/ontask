'use client'

import { ClipboardEvent, FormEvent, useEffect, useRef, useState } from 'react'
import { Plus } from 'lucide-react'
import { DAILY_TODO_LIMIT, titlesFrom } from '@/lib/dailyTodos'

// A line at the end of a list. Enter adds it and leaves the field ready for the
// next one; a list that is pasted becomes one todo a line.
export function AddTodo({
  label,
  placeholder,
  quiet = false,
  focusAtFirst = false,
  onAdd,
}: {
  label: string
  placeholder: string
  quiet?: boolean
  focusAtFirst?: boolean
  onAdd: (title: string) => Promise<boolean>
}) {
  const [draft, setDraft] = useState('')
  const input = useRef<HTMLInputElement>(null)

  // Not on a touch screen, where it would bring up the keyboard, and never away
  // from something else.
  const mayFocus = useRef(focusAtFirst)
  useEffect(() => {
    if (
      mayFocus.current &&
      window.matchMedia('(hover: hover) and (pointer: fine)').matches &&
      document.activeElement === document.body &&
      !document.querySelector('[role=dialog]')
    )
      input.current?.focus({ preventScroll: true })
  }, [])

  const add = async (title: string) => {
    // What could not be saved is given back, unless something else is there now.
    if (!(await onAdd(title))) setDraft(current => current || title)
  }
  const submit = (event: FormEvent) => {
    event.preventDefault()
    const title = draft.trim()
    if (!title) return
    setDraft('')
    input.current?.focus()
    void add(title)
  }
  const paste = (event: ClipboardEvent) => {
    const titles = titlesFrom(event.clipboardData.getData('text'))
    if (titles.length < 2) return
    event.preventDefault()
    titles.forEach(title => void add(title))
  }

  return (
    <form
      onSubmit={submit}
      className={`flex items-center gap-1 rounded-xl border border-transparent transition-colors focus-within:border-line focus-within:bg-surface ${quiet ? '' : 'mt-1'}`}
    >
      <label className="flex min-w-0 flex-1 cursor-text items-center">
        <span className="grid h-11 w-11 shrink-0 place-items-center text-muted sm:h-10 sm:w-10">
          <Plus size={quiet ? 15 : 17} aria-hidden />
        </span>
        <span className="sr-only">{label}</span>
        <input
          ref={input}
          value={draft}
          onChange={event => setDraft(event.target.value)}
          onPaste={paste}
          maxLength={DAILY_TODO_LIMIT}
          placeholder={placeholder}
          autoComplete="off"
          enterKeyHint="enter"
          className={`h-11 min-w-0 flex-1 text-ellipsis bg-transparent text-ink outline-none placeholder:text-muted/80 sm:h-10 ${quiet ? 'text-sm' : 'text-base sm:text-[15px]'}`}
        />
      </label>
      {draft.trim() && (
        <button
          type="submit"
          // Keeps the keyboard of a phone open for the next one.
          onPointerDown={event => event.preventDefault()}
          onMouseDown={event => event.preventDefault()}
          className="mr-1.5 min-h-9 shrink-0 rounded-lg bg-[var(--ws-accent,#375b4b)] px-3.5 text-xs font-semibold text-on-accent sm:min-h-7"
        >
          Add
        </button>
      )}
    </form>
  )
}
