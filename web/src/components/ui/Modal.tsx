'use client'

import {
  CSSProperties,
  ReactNode,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
} from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { SheetHandle } from '@/components/ui/DropdownPanel'
import { usePortalTheme } from '@/components/ui/PortalTheme'
import { useCloseOnBack } from '@/hooks/useCloseOnBack'
import { PHONE_QUERY, useIsPhone } from '@/hooks/useIsPhone'
import { useSheetDrag } from '@/hooks/useSheetDrag'
import { lockBodyScroll } from '@/lib/scrollLock'

// What Tab stops at, so never something taken out of the Tab order.
const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'textarea:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  '[tabindex]',
]
  .map(selector => `${selector}:not([tabindex="-1"])`)
  .join(', ')

// A field to type into (not a checkbox/radio, not read-only).
const FIELD_SELECTOR =
  'input:not([disabled]):not([readonly]):not([type="hidden"]):not([type="checkbox"]):not([type="radio"]):not([type="file"]), textarea:not([disabled]):not([readonly])'

const SIZE_CLASSES = { md: 'max-w-md', lg: 'max-w-4xl' }

// The dialog is capped to the viewport so form actions never end up below the
// visible screen on short viewports. `fill` lets a child own the internal
// scrolling/pinning (see ResourcesModal); the default path scrolls the modal
// body while keeping the title row reachable.
// `100dvh` follows mobile/browser chrome; plain `100vh` is the fallback.
const FILL_CLASSES =
  'flex max-h-[calc(100vh-2rem)] flex-col overflow-hidden pb-0 supports-[height:100dvh]:max-h-[calc(100dvh-2rem)]'
const DIALOG_CLASSES =
  'flex max-h-[calc(100vh-2rem)] flex-col overflow-hidden supports-[height:100dvh]:max-h-[calc(100dvh-2rem)]'
const ASIDE_CLASSES =
  'max-w-md overflow-hidden md:grid md:max-w-3xl md:grid-cols-[5fr_7fr]'
const BARE_CLASSES =
  'flex max-h-[min(34rem,calc(100vh-2rem))] max-w-xl flex-col overflow-hidden supports-[height:100dvh]:max-h-[min(34rem,calc(100dvh-2rem))]'

const SIDE_CLASSES =
  'flex flex-col overflow-hidden sm:h-full sm:rounded-r-none sm:border-y-0 sm:border-r-0 sm:motion-safe:animate-[panelIn_200ms_ease-out]'

// On a phone every dialog but a bare one is a sheet: at the bottom, as wide as
// the screen, and above the keyboard.
const SHEET_CLASSES =
  'max-sm:!max-h-[calc(var(--visible-height)-var(--status-bar)-1.5rem)] max-sm:max-w-none max-sm:rounded-b-none max-sm:rounded-t-[26px] max-sm:border-0 max-sm:animate-[sheetIn_280ms_cubic-bezier(0.32,0.72,0,1)] max-sm:motion-reduce:animate-none'
const SHEET_PADDING =
  'max-sm:px-4 max-sm:pt-0 max-sm:pb-[max(1rem,var(--home-bar))]'

// Open modals, oldest first. Only the topmost answers Escape and Tab, so a
// confirmation opened over another dialog closes by itself instead of taking
// the dialog underneath with it, and two focus traps never fight.
const openModals: symbol[] = []

type ModalProps = {
  title: string
  // Shown in place of the title, which still names the dialog: a title that can
  // be changed where it stands.
  heading?: ReactNode
  // Where the thing in the dialog belongs, in small text above the title.
  eyebrow?: string
  children: ReactNode
  onClose: () => void
  size?: 'md' | 'lg'
  fill?: boolean
  // Only the children, near the top of the screen: no title row and no padding.
  // `title` still names the dialog for a screen reader.
  bare?: boolean
  // A panel along the right side, as tall as the screen; `size="lg"` is wider.
  side?: boolean
  // Fills the left half on screens wide enough for two halves.
  aside?: ReactNode
  // On a phone: the button at the top that sends the form with this id, across
  // from Cancel. The form hides its own buttons there.
  phoneSubmit?: { label: string; formId: string }
}

// <body> exists only in the browser: on the server (and for the hydration
// pass) there is nowhere to portal to, so nothing is rendered until then.
const subscribeToNothing = () => () => {}
const getPortalHost = () => document.body
const getServerPortalHost = () => null

// The dialog is rendered through a portal into <body> rather than in place.
// Rendered in place it lived inside the page layout, so where it stacked was
// decided by every ancestor between it and the root -- the workspace content
// wrapper animates opacity (which makes a stacking context while it runs),
// and any transform/filter/isolation added there later would either trap the
// modal beneath the sticky z-30 header or re-anchor its `fixed inset-0`
// backdrop to that ancestor instead of the viewport. As a direct child of
// <body> its z-50 competes only with the root-level layers.
export function Modal(props: ModalProps) {
  const host = useSyncExternalStore(
    subscribeToNothing,
    getPortalHost,
    getServerPortalHost,
  )
  const theme = usePortalTheme()
  if (!host) return null
  return createPortal(<ModalDialog {...props} theme={theme} />, host)
}

function ModalDialog({
  title,
  heading,
  eyebrow,
  children,
  onClose,
  size = 'md',
  fill = false,
  bare = false,
  side = false,
  aside,
  phoneSubmit,
  theme,
}: ModalProps & { theme?: CSSProperties }) {
  const isPhone = useIsPhone()
  const dialogRef = useRef<HTMLElement>(null)
  const previouslyFocusedRef = useRef<HTMLElement | null>(null)
  // Unique per open modal: a confirmation over another dialog would
  // otherwise share one `modal-title` id and be labelled by the wrong title.
  const titleId = useId()

  // Keep the latest onClose reachable without making it an effect
  // dependency — callers pass an inline function that gets a new identity
  // on every render (e.g. any re-render triggered by typing into a field
  // inside the modal), and re-running the effect below on every keystroke
  // would steal focus back to the dialog's first field each time.
  const onCloseRef = useRef(onClose)
  useEffect(() => {
    onCloseRef.current = onClose
  })

  useLayoutEffect(() => {
    const id = Symbol('modal')
    openModals.push(id)
    const releaseScroll = lockBodyScroll()
    previouslyFocusedRef.current = document.activeElement as HTMLElement | null

    // Don't steal focus from a field that already autofocused itself (React
    // commits child effects, including the native `autofocus` attribute,
    // before this parent effect runs) — only take over if nothing inside
    // the dialog has focus yet.
    // Prefer the first field of the dialog's body, so typing starts right
    // away; the close button comes first in the DOM, and focusing it meant
    // keystrokes went nowhere and Enter closed the dialog.
    if (!dialogRef.current?.contains(document.activeElement)) {
      // On a phone, focusing a field opens the keyboard over a dialog that may
      // only be there to read.
      const isForReading =
        window.matchMedia?.(PHONE_QUERY).matches &&
        !dialogRef.current?.querySelector('form')
      const field = isForReading
        ? dialogRef.current
        : dialogRef.current?.querySelector<HTMLElement>(FIELD_SELECTOR)
      const focusables = Array.from(
        dialogRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR) ??
          [],
      ).filter(element => !element.hasAttribute('data-modal-close'))
      ;(field ?? focusables[0] ?? dialogRef.current)?.focus()
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (openModals[openModals.length - 1] !== id) return
      if (event.key === 'Escape') {
        onCloseRef.current()
        return
      }
      if (event.key !== 'Tab') return

      const focusables = Array.from(
        dialogRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR) ??
          [],
      )
      if (focusables.length === 0) {
        event.preventDefault()
        return
      }
      const first = focusables[0]
      const last = focusables[focusables.length - 1]
      const active = document.activeElement

      if (event.shiftKey) {
        if (active === first || !dialogRef.current?.contains(active)) {
          event.preventDefault()
          last.focus()
        }
      } else if (active === last) {
        event.preventDefault()
        first.focus()
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      openModals.splice(openModals.indexOf(id), 1)
      releaseScroll()
      const previouslyFocused = previouslyFocusedRef.current
      if (previouslyFocused && document.body.contains(previouslyFocused)) {
        previouslyFocused.focus()
      }
    }
    // Intentionally mount/unmount-only — see onCloseRef above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const drag = useSheetDrag(dialogRef, onClose)
  useCloseOnBack(onClose)
  // Only one of the two rows at the top is there, so that Tab never stops at a
  // hidden button.
  const sendsFromTop = isPhone ? phoneSubmit : undefined

  const content = (
    <>
      <div {...drag} className="shrink-0 max-sm:touch-none">
        <SheetHandle />
        {sendsFromTop && (
          <div className="mb-3 grid grid-cols-[1fr_auto_1fr] items-center gap-2">
            <button
              type="button"
              data-modal-close
              onClick={onClose}
              className="min-h-11 justify-self-start text-base text-[var(--ws-accent,#375b4b)]"
            >
              Cancel
            </button>
            <p id={titleId} className="text-[17px] font-bold text-ink">
              {title}
            </p>
            <button
              type="submit"
              form={sendsFromTop.formId}
              className="min-h-9 justify-self-end rounded-full bg-[var(--ws-accent,#375b4b)] px-4 text-[15px] font-bold text-on-accent"
            >
              {sendsFromTop.label}
            </button>
          </div>
        )}
      </div>
      {!sendsFromTop && (
        <div
          {...drag}
          className="mb-6 flex shrink-0 items-start justify-between gap-4 max-sm:mb-4 max-sm:touch-none"
        >
          <div className="min-w-0 flex-1">
            {eyebrow && (
              <p className="mb-1 truncate text-xs text-muted">{eyebrow}</p>
            )}
            <h2
              id={titleId}
              aria-label={heading ? title : undefined}
              className={`break-words font-bold tracking-tight text-ink ${aside ? 'text-2xl' : 'text-xl'}`}
            >
              {heading ?? title}
            </h2>
          </div>
          <button
            type="button"
            data-modal-close
            aria-label="Close dialog"
            onClick={onClose}
            className="shrink-0 rounded-lg p-1.5 text-muted transition hover:bg-slate-100 hover:text-ink max-sm:-mt-1 max-sm:grid max-sm:h-9 max-sm:w-9 max-sm:place-items-center max-sm:rounded-full max-sm:bg-slate-100"
          >
            <X size={18} />
          </button>
        </div>
      )}
      {fill ? (
        <div className="flex min-h-0 flex-1 flex-col">{children}</div>
      ) : (
        <div className="-mx-1 min-h-0 flex-1 overflow-y-auto px-1 pb-1">
          {children}
        </div>
      )}
    </>
  )

  return (
    <div
      style={theme}
      className={`fixed inset-0 z-50 grid bg-black/50 p-4 backdrop-blur-sm animate-[fadeIn_180ms_ease-out] ${bare ? 'items-start justify-items-center max-sm:p-2 max-sm:pt-[max(0.5rem,var(--status-bar))] sm:pt-[12vh]' : side ? 'items-stretch justify-items-end sm:p-0 max-sm:items-end max-sm:p-0 max-sm:pb-[var(--keyboard)]' : 'place-items-center max-sm:items-end max-sm:p-0 max-sm:pb-[var(--keyboard)]'}`}
      onMouseDown={event => event.target === event.currentTarget && onClose()}
    >
      <section
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={bare ? title : undefined}
        aria-labelledby={bare ? undefined : titleId}
        tabIndex={-1}
        className={`w-full rounded-2xl border border-line bg-panel shadow-2xl outline-none animate-[modalIn_220ms_ease-out] ${bare ? BARE_CLASSES : aside ? `${ASIDE_CLASSES} ${SHEET_CLASSES}` : side ? `p-6 ${SIDE_CLASSES} ${size === 'lg' ? 'max-w-xl' : 'max-w-md'} ${SHEET_CLASSES} ${SHEET_PADDING}` : `p-6 ${SIZE_CLASSES[size]} ${fill ? FILL_CLASSES : DIALOG_CLASSES} ${SHEET_CLASSES} ${SHEET_PADDING}`}`}
      >
        {bare ? (
          children
        ) : aside ? (
          <>
            <div className="hidden min-h-0 md:block">{aside}</div>
            <div className="flex max-h-[calc(100vh-2rem)] min-w-0 flex-col p-6 supports-[height:100dvh]:max-h-[calc(100dvh-2rem)] max-sm:!max-h-[calc(var(--visible-height)-var(--status-bar)-1.5rem)] max-sm:px-4 max-sm:pt-0 max-sm:pb-[max(1rem,var(--home-bar))] sm:p-8">
              {content}
            </div>
          </>
        ) : (
          content
        )}
      </section>
    </div>
  )
}
