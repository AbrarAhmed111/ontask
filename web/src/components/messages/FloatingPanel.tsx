'use client'

import {
  ReactNode,
  RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { createPortal } from 'react-dom'
import { usePortalTheme } from '@/components/ui/PortalTheme'
import { useCloseOnBack } from '@/hooks/useCloseOnBack'

const GAP = 6
const EDGE = 8

// A small panel next to a button inside something that scrolls or is cut off,
// such as a chat window. It is drawn over the page, at the side of the button
// where there is room.
export function FloatingPanel({
  anchor,
  onClose,
  className = '',
  children,
}: {
  anchor: RefObject<HTMLElement | null>
  onClose: () => void
  className?: string
  children: ReactNode
}) {
  const theme = usePortalTheme()
  const panel = useRef<HTMLDivElement>(null)
  const [at, setAt] = useState<{
    left: number
    top: number
    transformOrigin: string
  } | null>(null)
  useCloseOnBack(onClose)
  const close = useRef(onClose)
  useEffect(() => {
    close.current = onClose
  })

  useLayoutEffect(() => {
    const button = anchor.current?.getBoundingClientRect()
    const size = panel.current?.getBoundingClientRect()
    if (!button || !size) return
    const below = button.bottom + GAP
    const above = button.top - GAP - size.height
    const top =
      below + size.height <= window.innerHeight - EDGE
        ? below
        : Math.max(EDGE, above)
    const left = Math.min(
      Math.max(EDGE, button.right - size.width),
      window.innerWidth - size.width - EDGE,
    )
    setAt({
      left,
      top,
      transformOrigin: top === below ? 'top right' : 'bottom right',
    })
  }, [anchor])

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null
    if (!panel.current?.contains(before))
      panel.current?.querySelector<HTMLElement>('input, button')?.focus()
    const onKeyDown = (event: KeyboardEvent) => {
      const items = [
        ...(panel.current?.querySelectorAll<HTMLElement>('[role^=menuitem]') ??
          []),
      ]
      if (event.key === 'Escape') {
        event.stopPropagation()
        close.current()
      } else if (
        (event.key === 'ArrowDown' || event.key === 'ArrowUp') &&
        items.length > 0
      ) {
        event.preventDefault()
        const now = items.indexOf(document.activeElement as HTMLElement)
        const step = event.key === 'ArrowDown' ? 1 : -1
        items[(now + step + items.length) % items.length].focus()
      }
    }
    const onResize = () => close.current()
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('resize', onResize)
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('resize', onResize)
      if (before && document.body.contains(before)) before.focus()
    }
  }, [])

  return createPortal(
    <div style={theme}>
      <button
        type="button"
        aria-hidden
        tabIndex={-1}
        className="fixed inset-0 z-[60] cursor-default"
        onClick={onClose}
      />
      <div
        ref={panel}
        style={at ?? { left: 0, top: 0, visibility: 'hidden' }}
        className={`fixed z-[60] max-w-[calc(100vw-1rem)] overflow-hidden rounded-xl border border-line bg-panel text-ink shadow-xl ${at ? 'motion-safe:animate-[popIn_140ms_ease-out]' : ''} ${className}`}
      >
        {children}
      </div>
    </div>,
    document.body,
  )
}
