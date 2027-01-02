'use client'

import {
  KeyboardEvent as ReactKeyboardEvent,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react'
import Link from 'next/link'
import {
  ArrowLeft,
  ArrowLeftRight,
  CalendarClock,
  CirclePlus,
  FileText,
  FolderKanban,
  LayoutGrid,
  Lightbulb,
  ListTodo,
  MessageSquare,
  Search,
  Sparkles,
  StickyNote,
  Target,
  UserRound,
  X,
} from 'lucide-react'
import { useOpenPage } from '@/hooks/useOpenPage'
import { AskModal } from '@/components/ai/AskModal'
import { Modal } from '@/components/ui/Modal'
import { usePaletteSearch } from '@/hooks/usePaletteSearch'
import { isPageShortcut } from '@/lib/pageShortcut'
import {
  PaletteEntry,
  PaletteStep,
  PaletteWorkspace,
  askEntries,
  chooseEntries,
  contentEntry,
  foundEntry,
  goToEntries,
} from '@/lib/planning/palette'
import { sectionIcon } from '@/lib/workspaceSections'
import { getWorkspaceTheme } from '@/lib/workspaceThemes'

const ICONS = {
  task: ListTodo,
  goal: Target,
  event: CalendarClock,
  idea: Lightbulb,
  project: FolderKanban,
  workspace: LayoutGrid,
  add: CirclePlus,
  switch: ArrowLeftRight,
  ask: Sparkles,
  person: UserRound,
  file: FileText,
  note: StickyNote,
  message: MessageSquare,
}
// Said by a screen reader before the name; the others speak for themselves.
const KIND_NAMES: Partial<Record<PaletteEntry['kind'], string>> = {
  task: 'Task',
  goal: 'Goal',
  event: 'Event',
  idea: 'Idea',
  project: 'Project',
  page: 'Page',
  workspace: 'Workspace',
  person: 'Person',
  file: 'File',
  note: 'Note',
  message: 'Message',
}
const STEP_PROMPTS: Record<PaletteStep, string> = {
  add: 'Add a task to which workspace?',
  switch: 'Switch to which workspace?',
}

// On a keyboard set to a script without a "k", the key is known by its place.
const isShortcut = (event: KeyboardEvent) =>
  (event.ctrlKey || event.metaKey) &&
  !event.shiftKey &&
  !event.altKey &&
  (event.key.toLowerCase() === 'k' ||
    (event.code === 'KeyK' && !/^[a-z]$/i.test(event.key)))

// The search button, and Ctrl+K (Command+K on a Mac) anywhere on the page.
// Mount one per page.
export function CommandPalette({
  userId,
  workspaceId,
  field = false,
  className = '',
}: {
  userId: string
  // The workspace on screen, if any: its pages come first.
  workspaceId?: string
  // Looks like a search box where there is room for one.
  field?: boolean
  className?: string
}) {
  const [open, setOpen] = useState(false)
  // Known in the browser only.
  const [isMac, setIsMac] = useState(false)
  useEffect(() => setIsMac(/Mac|iPhone|iPad/.test(navigator.platform)), [])
  const [asking, setAsking] = useState<{
    workspace: PaletteWorkspace
    question: string
  } | null>(null)
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const isSlash = event.key === '/' && isPageShortcut(event)
      if (event.defaultPrevented || !(isShortcut(event) || isSlash)) return
      // Another dialog can hold something half written; leaving would lose it.
      if (!open && document.querySelector('[aria-modal="true"]')) return
      event.preventDefault()
      setOpen(!open)
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [open])

  return (
    <>
      <button
        type="button"
        aria-label="Search"
        aria-keyshortcuts="Control+K Meta+K"
        title={`Search (${isMac ? '⌘K' : 'Ctrl+K'})`}
        onClick={() => setOpen(true)}
        className={`h-9 shrink-0 items-center border transition ${field ? 'flex w-9 justify-center lg:w-52 lg:justify-start lg:gap-2 lg:px-3' : 'grid w-9 place-items-center'} ${className}`}
      >
        <Search size={15} className="shrink-0" />
        {field && (
          <>
            <span className="text-xs text-muted max-lg:hidden">Search</span>
            <kbd className="ml-auto rounded border border-line px-1.5 py-0.5 font-sans text-tiny text-muted max-lg:hidden">
              {isMac ? '⌘K' : 'Ctrl K'}
            </kbd>
          </>
        )}
      </button>
      {open && (
        <Modal title="Search" bare onClose={() => setOpen(false)}>
          <Palette
            userId={userId}
            workspaceId={workspaceId}
            onClose={() => setOpen(false)}
            onAsk={(workspace, question) => {
              setOpen(false)
              setAsking({ workspace, question })
            }}
          />
        </Modal>
      )}
      {asking && (
        <AskModal
          userId={userId}
          workspace={asking.workspace}
          firstQuestion={asking.question}
          onClose={() => setAsking(null)}
        />
      )}
    </>
  )
}

function Palette({
  userId,
  workspaceId,
  onClose,
  onAsk,
}: {
  userId: string
  workspaceId?: string
  onClose: () => void
  onAsk: (workspace: PaletteWorkspace, question: string) => void
}) {
  const openPage = useOpenPage()
  const listId = useId()
  const inputRef = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState('')
  const [step, setStep] = useState<PaletteStep | null>(null)
  const [activeKey, setActiveKey] = useState<string | null>(null)
  const { workspaces, rows, content, searching, failed } = usePaletteSearch(
    userId,
    step ? '' : query,
  )

  const groups = (
    step
      ? [
          {
            label: 'Workspaces',
            entries: chooseEntries(step, query, workspaces, workspaceId),
          },
        ]
      : [
          {
            label: 'Go to',
            entries: goToEntries(query, workspaces, workspaceId),
          },
          {
            label: query.trim() ? 'Found' : 'Recent',
            entries: rows.map(foundEntry),
          },
          {
            label: 'People, files, notes and messages',
            entries: content.map(contentEntry),
          },
          {
            label: 'Ask',
            entries: askEntries(query, workspaces, workspaceId),
          },
        ]
  ).filter(group => group.entries.length > 0)
  const entries = groups.flatMap(group => group.entries)
  // The first, unless one still listed was moved to.
  const active = entries.find(entry => entry.key === activeKey) ?? entries[0]
  const optionId = (entry: PaletteEntry) => `${listId}-${entry.key}`

  const search = (value: string) => {
    setQuery(value)
    setActiveKey(null)
  }
  const goToStep = (next: PaletteStep | null) => {
    setStep(next)
    search('')
    inputRef.current?.focus()
  }
  const choose = (entry: PaletteEntry) => {
    if ('step' in entry) goToStep(entry.step)
    const current = workspaces.find(w => w.id === workspaceId)
    if ('ask' in entry && current) onAsk(current, entry.ask)
  }
  const move = (by: number) => {
    if (!active) return
    const next =
      entries[(entries.indexOf(active) + by + entries.length) % entries.length]
    setActiveKey(next.key)
    document.getElementById(optionId(next))?.scrollIntoView({
      block: 'nearest',
    })
  }
  const onKeyDown = (event: ReactKeyboardEvent) => {
    // Enter and the arrows are the input method's while it is composing.
    if (event.nativeEvent.isComposing) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      move(event.key === 'ArrowDown' ? 1 : -1)
    } else if (event.key === 'Enter') {
      event.preventDefault()
      if (!active) return
      if (!('href' in active)) return choose(active)
      onClose()
      openPage(active.href)
    } else if (event.key === 'Backspace' && step && !query) {
      event.preventDefault()
      goToStep(null)
    }
  }

  // Asking is always there and is no result.
  const found = entries.filter(entry => entry.kind !== 'ask').length
  const nothing = found === 0 && (step ? workspaces.length > 0 : !searching)
  return (
    <>
      <div className="flex shrink-0 items-center gap-3 border-b border-line pl-4 pr-3">
        {step ? (
          <button
            type="button"
            aria-label="Back to search"
            onClick={() => goToStep(null)}
            className="shrink-0 rounded-md p-0.5 text-muted transition hover:text-ink"
          >
            <ArrowLeft size={16} />
          </button>
        ) : (
          <Search size={16} className="shrink-0 text-muted" />
        )}
        <input
          ref={inputRef}
          autoFocus
          role="combobox"
          aria-label={step ? STEP_PROMPTS[step] : 'Search all your workspaces'}
          aria-expanded={entries.length > 0}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={active && optionId(active)}
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          placeholder={step ? STEP_PROMPTS[step] : 'Search all your workspaces'}
          value={query}
          onChange={event => search(event.target.value)}
          onKeyDown={onKeyDown}
          className="h-14 min-w-0 flex-1 bg-transparent text-base text-ink outline-none placeholder:text-muted sm:text-sm"
        />
        <button
          type="button"
          data-modal-close
          aria-label="Close search"
          onClick={onClose}
          className="shrink-0 rounded-lg p-1.5 text-muted transition hover:bg-slate-100 hover:text-ink"
        >
          <X size={16} />
        </button>
      </div>
      <div
        id={listId}
        role="listbox"
        aria-label="Results"
        className="min-h-0 overflow-y-auto overscroll-contain p-2 empty:hidden"
      >
        {groups.map(group => (
          <div key={group.label} role="group" aria-label={group.label}>
            <p
              aria-hidden
              className="px-3 pb-1 pt-2 text-xs font-semibold text-muted"
            >
              {group.label}
            </p>
            {group.entries.map(entry => (
              <PaletteRow
                key={entry.key}
                id={optionId(entry)}
                entry={entry}
                active={entry === active}
                onPoint={() => setActiveKey(entry.key)}
                onChoose={choose}
                onFollow={onClose}
              />
            ))}
          </div>
        ))}
      </div>
      {!step && failed ? (
        <p role="alert" className="px-5 pb-4 pt-2 text-xs text-coral">
          Couldn&rsquo;t search everything. Check your connection and try again.
        </p>
      ) : (
        <p
          role="status"
          className={nothing ? 'px-5 py-6 text-xs text-muted' : 'sr-only'}
        >
          {nothing
            ? `Nothing found for “${query.trim()}”.`
            : `${found} ${found === 1 ? 'result' : 'results'}`}
        </p>
      )}
    </>
  )
}

function PaletteRow({
  id,
  entry,
  active,
  onPoint,
  onChoose,
  onFollow,
}: {
  id: string
  entry: PaletteEntry
  active: boolean
  onPoint: () => void
  onChoose: (entry: PaletteEntry) => void
  onFollow: () => void
}) {
  const Icon =
    entry.kind === 'page' ? sectionIcon(entry.section) : ICONS[entry.kind]
  const kind = KIND_NAMES[entry.kind]
  const shared = {
    id,
    role: 'option',
    'aria-selected': active,
    // Reached with the arrow keys; Tab stays with the search field.
    tabIndex: -1,
    // Not on enter: a list scrolled by the keyboard moves under a still mouse.
    onMouseMove: active ? undefined : onPoint,
    className: `flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left ${active ? 'bg-slate-100' : ''}`,
  }
  const content = (
    <>
      <Icon
        size={15}
        aria-hidden
        className="shrink-0 text-muted"
        style={
          entry.accent
            ? { color: getWorkspaceTheme(entry.accent).strong }
            : undefined
        }
      />
      <span className="min-w-0 flex-1 sm:flex sm:items-baseline sm:justify-between sm:gap-4">
        <span className="block truncate text-sm font-semibold text-ink">
          {kind && <span className="sr-only">{kind}: </span>}
          {entry.label}
        </span>
        {entry.detail && (
          <span className="block truncate text-detail text-muted sm:max-w-[50%] sm:shrink-0">
            {entry.detail}
          </span>
        )}
      </span>
    </>
  )
  return !('href' in entry) ? (
    <button type="button" {...shared} onClick={() => onChoose(entry)}>
      {content}
    </button>
  ) : (
    <Link
      {...shared}
      href={entry.href}
      prefetch={false}
      onClick={event => {
        // Opened in another tab: the search stays for the next one.
        if (!event.ctrlKey && !event.metaKey && !event.shiftKey) onFollow()
      }}
    >
      {content}
    </Link>
  )
}
