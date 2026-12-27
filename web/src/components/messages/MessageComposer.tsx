'use client'

import {
  KeyboardEvent,
  ReactNode,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import {
  Bold,
  Code,
  Italic,
  Link2,
  List,
  ListOrdered,
  Mic,
  Paperclip,
  SendHorizontal,
  Smile,
  SquareCode,
  Strikethrough,
  Trash2,
  Type,
  Underline,
  Users,
  X,
} from 'lucide-react'
import { PersonFace } from '@/components/messages/ConversationFace'
import { EmojiPicker } from '@/components/messages/EmojiPicker'
import { FloatingPanel } from '@/components/messages/FloatingPanel'
import { LocalFiles } from '@/components/messages/MessageAttachments'
import { canRecord, useVoiceRecorder } from '@/hooks/useVoiceRecorder'
import {
  DraftState,
  EMPTY_DRAFT,
  loadDraft,
  mentionAt,
  mentionsIn,
  saveDraft,
  withTakenBack,
} from '@/lib/messages/drafts'
import {
  MAX_FILES,
  acceptFiles,
  durationLabel,
  localFile,
} from '@/lib/messages/files'
import { emojiAt, rememberEmoji, suggestEmoji } from '@/lib/messages/emoji'
import { Mark, applyMark, continueList } from '@/lib/messages/format'
import { messagePreview } from '@/lib/messages/liveList'
import type { Draft } from '@/lib/messages/messageStore'
import {
  ConversationPerson,
  MAX_MESSAGE,
  Message,
  nameOf,
} from '@/lib/messages/messages'
import { showErrorToast } from '@/lib/toast'

const MAX_HEIGHT = 160
const SUGGESTIONS = 6

const MARKS: { mark: Mark; label: string; key?: string; icon: ReactNode }[] = [
  { mark: 'bold', label: 'Bold', key: 'b', icon: <Bold size={13} /> },
  { mark: 'italic', label: 'Italic', key: 'i', icon: <Italic size={13} /> },
  {
    mark: 'underline',
    label: 'Underline',
    key: 'u',
    icon: <Underline size={13} />,
  },
  { mark: 'strike', label: 'Strikethrough', icon: <Strikethrough size={13} /> },
  { mark: 'bullets', label: 'Bulleted list', icon: <List size={13} /> },
  { mark: 'numbers', label: 'Numbered list', icon: <ListOrdered size={13} /> },
  { mark: 'link', label: 'Link', icon: <Link2 size={13} /> },
  { mark: 'code', label: 'Code', key: 'e', icon: <Code size={13} /> },
  { mark: 'block', label: 'Code block', icon: <SquareCode size={13} /> },
]

const tool =
  'grid h-8 w-8 shrink-0 place-items-center rounded-lg text-muted transition hover:bg-slate-100 hover:text-ink max-sm:h-10 max-sm:w-10 max-sm:[&>svg]:h-5 max-sm:[&>svg]:w-5 aria-pressed:bg-slate-100 aria-pressed:text-ink'

export type ComposerHandle = {
  replyTo: (messageId: string) => void
  addFiles: (files: File[]) => void
  // A message that was taken back.
  putBack: (taken: DraftState) => void
}

type Suggestion =
  | { kind: 'person'; name: string; person: ConversationPerson }
  | { kind: 'everyone'; name: 'everyone' }
  | { kind: 'emoji'; name: string; sign: string }

export function MessageComposer({
  draftKey,
  to,
  meId,
  people,
  isGroup,
  findMessage,
  onSend,
  onTyping,
  onStopTyping,
  onEditLast,
  autoFocus = false,
  handle,
}: {
  draftKey: string
  to: string
  meId: string
  people: ConversationPerson[]
  isGroup: boolean
  findMessage: (id: string) => Message | null | undefined
  onSend: (draft: Draft) => void
  onTyping: () => void
  onStopTyping: () => void
  // The up arrow in an empty field.
  onEditLast: () => void
  autoFocus?: boolean
  handle?: React.Ref<ComposerHandle>
}) {
  const [draft, setDraft] = useState<DraftState>(() => loadDraft(draftKey))
  const [caret, setCaret] = useState(0)
  const [chosen, setChosen] = useState(0)
  // The "@" or ":" whose suggestions were closed with Escape.
  const [closedAt, setClosedAt] = useState<number | null>(null)
  const [isFormatting, setIsFormatting] = useState(false)
  const [picking, setPicking] = useState(false)
  const field = useRef<HTMLTextAreaElement>(null)
  const picker = useRef<HTMLInputElement>(null)
  const emojiButton = useRef<HTMLButtonElement>(null)
  // Where the caret goes once a changed text is in the field.
  const nextCaret = useRef<[number, number] | null>(null)

  const change = useCallback(
    (next: Partial<DraftState>) =>
      setDraft(previous => ({ ...previous, ...next })),
    [],
  )
  useEffect(() => saveDraft(draftKey, draft), [draftKey, draft])

  const addFiles = useCallback((files: File[], seconds?: number) => {
    if (files.length === 0) return
    setDraft(previous => {
      const { accepted, problem } = acceptFiles(files, previous.files.length)
      if (problem) queueMicrotask(() => showErrorToast(problem))
      return {
        ...previous,
        files: [
          ...previous.files,
          ...accepted.map(file => localFile(file, seconds ?? null)),
        ],
      }
    })
  }, [])

  useImperativeHandle(
    handle,
    () => ({
      replyTo: id => {
        change({ replyToId: id })
        field.current?.focus()
      },
      addFiles: files => {
        addFiles(files)
        field.current?.focus()
      },
      putBack: taken => {
        nextCaret.current = [taken.text.length, taken.text.length]
        setDraft(previous => withTakenBack(previous, taken))
        setCaret(taken.text.length)
        field.current?.focus()
      },
    }),
    [change, addFiles],
  )

  const recorder = useVoiceRecorder(
    (file, seconds) => addFiles([file], seconds),
    showErrorToast,
  )

  const mention = isGroup ? mentionAt(draft.text, caret) : null
  const shortcode = mention ? null : emojiAt(draft.text, caret)
  const word = mention ?? shortcode
  const suggestions = useMemo<Suggestion[]>(() => {
    if (!word || word.from === closedAt) return []
    if (shortcode)
      return suggestEmoji(shortcode.query, SUGGESTIONS).map(
        ([sign, about]) => ({ kind: 'emoji' as const, name: about, sign }),
      )
    if (!mention) return []
    const query = mention.query.toLowerCase()
    const found: Suggestion[] = people
      .filter(p => p.userId !== meId && p.kind !== null)
      .map(person => ({
        kind: 'person' as const,
        name: nameOf(person),
        person,
      }))
      .filter(({ name }) =>
        name
          .toLowerCase()
          .split(' ')
          .some((_, i, words) => words.slice(i).join(' ').startsWith(query)),
      )
      .slice(0, SUGGESTIONS)
    if ('everyone'.startsWith(query))
      found.push({ kind: 'everyone', name: 'everyone' })
    return found
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mention?.from, word?.from, word?.query, people, meId, closedAt])
  useEffect(() => setChosen(0), [word?.query])

  const insert = (text: string, from: number, to: number) => {
    const next = draft.text.slice(0, from) + text + draft.text.slice(to)
    if (next.length > MAX_MESSAGE) return
    const at = from + text.length
    nextCaret.current = [at, at]
    change({ text: next })
    setCaret(at)
  }
  const pick = (suggestion: Suggestion) => {
    if (!word) return
    if (suggestion.kind === 'emoji') {
      rememberEmoji(suggestion.sign)
      return insert(`${suggestion.sign} `, word.from, caret)
    }
    insert(`@${suggestion.name} `, word.from, caret)
    if (suggestion.kind === 'person')
      setDraft(previous => ({
        ...previous,
        mentions: {
          ...previous.mentions,
          [suggestion.name]: suggestion.person.userId,
        },
      }))
  }
  const format = (mark: Mark) => {
    const element = field.current
    if (!element) return
    const next = applyMark(
      draft.text,
      element.selectionStart,
      element.selectionEnd,
      mark,
    )
    if (next.text.length > MAX_MESSAGE) return
    nextCaret.current = [next.start, next.end]
    change({ text: next.text })
    element.focus()
  }

  const canSend = Boolean(draft.text.trim()) || draft.files.length > 0
  const send = () => {
    if (!canSend) return
    // Only after one was taken back into a field that had something in it.
    if (draft.files.length > MAX_FILES)
      return showErrorToast(`Send up to ${MAX_FILES} files at a time.`)
    if (draft.text.length > MAX_MESSAGE)
      return showErrorToast(`Keep it under ${MAX_MESSAGE} characters.`)
    const { ids, all } = mentionsIn(draft.text, draft.mentions)
    onSend({
      body: draft.text,
      files: draft.files,
      replyToId: draft.replyToId,
      mentions: ids,
      mentionsAll: isGroup && all,
    })
    onStopTyping()
    setDraft(EMPTY_DRAFT)
    setCaret(0)
    field.current?.focus()
  }

  // A phone's keyboard has no Shift+Enter, so there Enter starts a new line and
  // the button sends.
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) return
    if (suggestions.length > 0) {
      const step =
        event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0
      if (step) {
        event.preventDefault()
        setChosen(c => (c + step + suggestions.length) % suggestions.length)
        return
      }
      if (event.key === 'Enter' || event.key === 'Tab') {
        event.preventDefault()
        pick(suggestions[Math.min(chosen, suggestions.length - 1)])
        return
      }
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        setClosedAt(word?.from ?? null)
        return
      }
    }
    if (
      event.key === 'ArrowUp' &&
      !event.shiftKey &&
      !draft.text &&
      draft.files.length === 0
    ) {
      event.preventDefault()
      onEditLast()
      return
    }
    if (event.key === 'Escape' && draft.replyToId) {
      event.stopPropagation()
      change({ replyToId: null })
      return
    }
    if ((event.ctrlKey || event.metaKey) && !event.altKey) {
      const mark = MARKS.find(m => m.key === event.key.toLowerCase())
      if (mark) {
        event.preventDefault()
        format(mark.mark)
        return
      }
    }
    if (event.key !== 'Enter') return
    const isTouch = window.matchMedia('(pointer: coarse)').matches
    if (event.shiftKey || isTouch) {
      const at = event.currentTarget.selectionStart
      const list =
        at === event.currentTarget.selectionEnd
          ? continueList(draft.text, at)
          : null
      if (list) {
        event.preventDefault()
        nextCaret.current = [list.caret, list.caret]
        change({ text: list.text })
      }
      return
    }
    event.preventDefault()
    send()
  }

  const isRecording = recorder.seconds !== null
  useLayoutEffect(() => {
    const element = field.current
    if (!element) return
    element.style.height = 'auto'
    element.style.height = `${Math.min(element.scrollHeight, MAX_HEIGHT)}px`
    if (nextCaret.current) {
      element.setSelectionRange(...nextCaret.current)
      nextCaret.current = null
    }
  }, [draft.text, isRecording])

  useEffect(() => {
    if (autoFocus && !window.matchMedia('(pointer: coarse)').matches)
      field.current?.focus()
    // Only when it is opened.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const quoted = draft.replyToId ? findMessage(draft.replyToId) : null
  const listId = `mentions-${draftKey}`

  return (
    <div className="relative shrink-0 border-t border-line p-2.5 max-sm:p-2">
      {suggestions.length > 0 && (
        <ul
          id={listId}
          role="listbox"
          aria-label={shortcode ? 'Emoji' : 'People to mention'}
          className="motion-safe:animate-[messageIn_140ms_ease-out] absolute inset-x-2.5 bottom-full z-10 mb-1 max-h-56 max-w-xs overflow-y-auto rounded-xl border border-line bg-panel p-1 shadow-xl"
        >
          {suggestions.map((suggestion, index) => (
            <li
              key={
                suggestion.kind === 'person'
                  ? suggestion.person.userId
                  : suggestion.kind === 'emoji'
                    ? suggestion.sign
                    : 'everyone'
              }
              id={`${listId}-${index}`}
              role="option"
              aria-selected={index === chosen}
              // Before the field loses the focus.
              onMouseDown={event => {
                event.preventDefault()
                pick(suggestion)
              }}
              onMouseEnter={() => setChosen(index)}
              className={`flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-xs text-ink ${index === chosen ? 'bg-slate-100' : ''}`}
            >
              {suggestion.kind === 'person' ? (
                <PersonFace
                  person={suggestion.person}
                  className="h-6 w-6 text-[9px]"
                />
              ) : suggestion.kind === 'emoji' ? (
                <span className="grid h-6 w-6 place-items-center text-base leading-none">
                  {suggestion.sign}
                </span>
              ) : (
                <span className="grid h-6 w-6 place-items-center rounded-full bg-slate-100 text-muted">
                  <Users size={12} />
                </span>
              )}
              <span className="truncate font-semibold">{suggestion.name}</span>
              {suggestion.kind === 'everyone' && (
                <span className="text-[11px] text-muted">
                  Everybody in this group
                </span>
              )}
            </li>
          ))}
        </ul>
      )}

      {draft.replyToId && (
        <div className="mb-2 flex items-center gap-2 motion-safe:animate-[messageIn_160ms_ease-out] border-l-2 border-[var(--ws-accent,#375b4b)] pl-2.5">
          <span className="min-w-0 flex-1 text-[11px]">
            <span className="block font-semibold text-[var(--ws-accent,#375b4b)]">
              Reply to{' '}
              {quoted?.authorId === meId
                ? 'yourself'
                : (quoted?.authorName ?? 'a message')}
            </span>
            <span className="block truncate text-muted">
              {quoted ? messagePreview(quoted) : ''}
            </span>
          </span>
          <button
            type="button"
            aria-label="Don’t reply"
            onClick={() => change({ replyToId: null })}
            className={tool}
          >
            <X size={13} />
          </button>
        </div>
      )}

      {draft.files.length > 0 && (
        <div className="mb-2">
          <LocalFiles
            files={draft.files}
            onRemove={id =>
              change({ files: draft.files.filter(f => f.id !== id) })
            }
          />
        </div>
      )}

      {recorder.seconds !== null ? (
        <div className="flex items-center gap-2" role="status">
          <span className="ml-1.5 h-2.5 w-2.5 animate-pulse rounded-full bg-rose-500" />
          <span className="flex-1 text-xs text-ink">
            Recording{' '}
            <span className="tabular-nums text-muted">
              {durationLabel(recorder.seconds)}
            </span>
          </span>
          <button
            type="button"
            aria-label="Throw the recording away"
            onClick={recorder.cancel}
            className={tool}
          >
            <Trash2 size={14} />
          </button>
          <button
            type="button"
            onClick={recorder.stop}
            className="rounded-lg bg-[var(--ws-accent,#375b4b)] px-3 py-2 text-xs font-semibold text-on-accent transition hover:opacity-90"
          >
            Done
          </button>
        </div>
      ) : (
        <form
          onSubmit={event => {
            event.preventDefault()
            send()
          }}
          className="rounded-xl border border-line bg-surface transition-colors focus-within:border-[var(--ws-accent,#375b4b)]"
        >
          {isFormatting && (
            <div
              role="toolbar"
              aria-label="Formatting"
              className="flex flex-wrap gap-0.5 border-b border-line px-1 py-0.5"
            >
              {MARKS.map(({ mark, label, key, icon }) => (
                <button
                  key={mark}
                  type="button"
                  aria-label={label}
                  title={key ? `${label} (Ctrl+${key.toUpperCase()})` : label}
                  onMouseDown={event => event.preventDefault()}
                  onClick={() => format(mark)}
                  className={tool}
                >
                  {icon}
                </button>
              ))}
            </div>
          )}
          <textarea
            ref={field}
            value={draft.text}
            rows={1}
            maxLength={MAX_MESSAGE}
            aria-label={`Write to ${to}`}
            placeholder={`Write to ${to}`}
            aria-autocomplete="list"
            aria-controls={suggestions.length > 0 ? listId : undefined}
            aria-activedescendant={
              suggestions.length > 0 ? `${listId}-${chosen}` : undefined
            }
            onChange={event => {
              change({ text: event.target.value })
              setCaret(event.target.selectionStart)
              setClosedAt(null)
              if (event.target.value.trim()) onTyping()
              else onStopTyping()
            }}
            onSelect={event => setCaret(event.currentTarget.selectionStart)}
            onKeyDown={onKeyDown}
            onPaste={event => {
              const files = [...event.clipboardData.files]
              if (files.length === 0) return
              event.preventDefault()
              addFiles(files)
            }}
            className="block w-full resize-none bg-transparent px-3 pb-1 pt-2.5 text-[13px] leading-5 text-ink outline-none placeholder:text-muted"
          />
          <div className="flex items-center gap-0.5 px-1 pb-1">
            <input
              ref={picker}
              type="file"
              multiple
              hidden
              aria-label="Files to attach"
              onChange={event => {
                addFiles([...(event.target.files ?? [])])
                event.target.value = ''
              }}
            />
            <button
              type="button"
              aria-label="Attach files"
              title="Attach files"
              onClick={() => picker.current?.click()}
              className={tool}
            >
              <Paperclip size={14} />
            </button>
            <button
              ref={emojiButton}
              type="button"
              aria-label="Emoji"
              title="Emoji"
              aria-expanded={picking}
              onClick={() => setPicking(true)}
              className={tool}
            >
              <Smile size={14} />
            </button>
            <button
              type="button"
              aria-label="Formatting"
              title="Formatting"
              aria-pressed={isFormatting}
              onClick={() => setIsFormatting(current => !current)}
              className={tool}
            >
              <Type size={14} />
            </button>
            <span className="flex-1" />
            {draft.text.length > MAX_MESSAGE - 200 && (
              <span className="px-1 text-[10px] tabular-nums text-muted">
                {MAX_MESSAGE - draft.text.length}
              </span>
            )}
            {!canSend && canRecord() && (
              <button
                type="button"
                aria-label="Record a voice message"
                title="Record a voice message"
                onClick={recorder.start}
                className={tool}
              >
                <Mic size={14} />
              </button>
            )}
            <button
              type="submit"
              aria-label="Send"
              disabled={!canSend}
              className="grid h-8 w-8 shrink-0 place-items-center rounded-lg max-sm:h-10 max-sm:w-10 max-sm:rounded-full bg-[var(--ws-accent,#375b4b)] text-on-accent transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40 motion-safe:enabled:active:scale-90"
            >
              <SendHorizontal size={14} />
            </button>
          </div>
        </form>
      )}
      {picking && (
        <FloatingPanel anchor={emojiButton} onClose={() => setPicking(false)}>
          <EmojiPicker
            onPick={emoji => {
              setPicking(false)
              const at = field.current?.selectionStart ?? draft.text.length
              insert(emoji, at, field.current?.selectionEnd ?? at)
              requestAnimationFrame(() => field.current?.focus())
            }}
          />
        </FloatingPanel>
      )}
    </div>
  )
}
