'use client'

import { ReactNode, useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { usePortalTheme } from '@/components/ui/PortalTheme'
import { useCloseOnBack } from '@/hooks/useCloseOnBack'
import { useIsPhone } from '@/hooks/useIsPhone'
import { useSheetDrag } from '@/hooks/useSheetDrag'
import { useTopLayer, useTopLayerPanel } from '@/hooks/useTopLayer'
import { lockBodyScroll } from '@/lib/scrollLock'

// The invisible full-screen layer behind an open panel: a click anywhere outside
// closes it. In the top layer, because inside a blurred header "the full
// screen" would be the header only.
export function ClickAway({ onClose }: { onClose: () => void }) {
  const layer = useRef<HTMLButtonElement>(null)
  useTopLayer(layer)
  return (
    <button
      ref={layer}
      type="button"
      aria-hidden
      tabIndex={-1}
      className="fixed inset-0 z-40 m-0 h-full w-full max-w-none cursor-default bg-transparent"
      onClick={onClose}
    />
  )
}

// The floating panel under a trigger, plus the invisible full-screen layer
// behind it that closes it on an outside click. Render it as a sibling of the
// trigger inside a `relative` wrapper. Size and padding come from the caller
// (an account menu is w-52, an assignee list w-56). `placement="above"` opens
// it upwards; without room on that side it opens on the other one. No card or
// dialog around it cuts it off (see useTopLayer).
//
// On a phone it is a sheet at the bottom of the screen instead, as wide as it.
export function DropdownPanel(props: DropdownPanelProps) {
  const isPhone = useIsPhone()
  return isPhone ? (
    <BottomSheet onClose={props.onClose} className={props.className}>
      {props.children}
    </BottomSheet>
  ) : (
    <AnchoredPanel {...props} />
  )
}

type DropdownPanelProps = {
  onClose: () => void
  align?: 'left' | 'right'
  placement?: 'below' | 'above'
  // At least as wide as the trigger.
  matchWidth?: boolean
  className?: string
  children: ReactNode
}

function AnchoredPanel({
  onClose,
  align = 'right',
  placement = 'below',
  matchWidth = false,
  className = '',
  children,
}: DropdownPanelProps) {
  const panel = useRef<HTMLDivElement>(null)
  useTopLayerPanel(panel, { align, placement, matchWidth })
  const horizontal = align === 'right' ? 'right-0' : 'left-0'
  const origin =
    placement === 'above'
      ? align === 'right'
        ? 'origin-bottom-right'
        : 'origin-bottom-left'
      : align === 'right'
        ? 'origin-top-right'
        : 'origin-top-left'

  return (
    <>
      <ClickAway onClose={onClose} />
      <div
        ref={panel}
        className={`absolute ${horizontal} ${origin} ${placement === 'above' ? 'bottom-full mb-2' : 'mt-2'} z-50 max-w-[calc(100vw-2rem)] overflow-hidden rounded-xl border border-line bg-panel shadow-xl animate-[dropdownIn_140ms_ease-out] ${className}`}
      >
        {children}
      </div>
    </>
  )
}

// In <body>, because a blurred header would otherwise be what "the bottom" is
// measured from.
export function BottomSheet({
  onClose,
  label,
  className = '',
  children,
}: {
  onClose: () => void
  // Names it for a screen reader, where the content has no name of its own.
  label?: string
  className?: string
  children: ReactNode
}) {
  const theme = usePortalTheme()
  const sheet = useRef<HTMLDivElement>(null)
  const drag = useSheetDrag(sheet, onClose)
  useCloseOnBack(onClose)
  useEffect(() => lockBodyScroll(), [])
  const close = useRef(onClose)
  useEffect(() => {
    close.current = onClose
  })
  // With a name it is a dialog of its own: it takes the focus, and Escape
  // closes it. Without one that is left to what opened it.
  useEffect(() => {
    if (!label) return
    const before = document.activeElement as HTMLElement | null
    sheet.current?.focus()
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close.current()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      // Not when what was chosen in it has opened something that took the focus.
      const isTaken =
        document.activeElement && document.activeElement !== document.body
      if (!isTaken && before && document.body.contains(before)) before.focus()
    }
  }, [label])
  return createPortal(
    <div style={theme} className="text-ink">
      <button
        type="button"
        aria-hidden
        tabIndex={-1}
        className="fixed inset-0 z-[60] cursor-default bg-black/50 animate-[fadeIn_180ms_ease-out]"
        onClick={onClose}
      />
      <div
        ref={sheet}
        role={label ? 'dialog' : undefined}
        aria-label={label}
        tabIndex={label ? -1 : undefined}
        className="fixed inset-x-0 outline-none bottom-[var(--keyboard)] z-[60] flex max-h-[min(85dvh,calc(var(--visible-height)-env(safe-area-inset-top)-1rem))] flex-col rounded-t-[26px] bg-panel pb-[max(0.75rem,var(--home-bar))] shadow-2xl animate-[sheetIn_260ms_cubic-bezier(0.32,0.72,0,1)] motion-reduce:animate-none"
      >
        <SheetHandle {...drag} />
        <div
          className={`${className} !w-full !max-w-none min-h-0 flex-1 overflow-y-auto overscroll-contain !px-3`}
        >
          {children}
        </div>
      </div>
    </div>,
    document.body,
  )
}

// The short bar at the top of a sheet, with room around it for a finger.
export function SheetHandle(props: Partial<ReturnType<typeof useSheetDrag>>) {
  return (
    <div
      aria-hidden
      {...props}
      className="flex h-6 shrink-0 touch-none items-center justify-center sm:hidden"
    >
      <span className="h-[5px] w-10 rounded-full bg-muted/40" />
    </div>
  )
}
