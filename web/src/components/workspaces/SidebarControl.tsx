'use client'

import { KeyboardEvent, useEffect, useRef } from 'react'
import { PanelLeftDashed } from 'lucide-react'
import { DropdownPanel } from '@/components/ui/DropdownPanel'
import { setSidebarMode, SidebarMode, useSidebarMode } from '@/lib/sidebarMode'

const OPTIONS: { value: SidebarMode; label: string }[] = [
  { value: 'expanded', label: 'Expanded' },
  { value: 'collapsed', label: 'Collapsed' },
  { value: 'hover', label: 'Expand on hover' },
]

// The button at the bottom of the sidebar and its menu: Expanded, Collapsed or
// Expand on hover. The sidebar holds `open`, because it has to stay as it is
// while the menu is.
export function SidebarControl({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const mode = useSidebarMode()
  const triggerRef = useRef<HTMLButtonElement>(null)
  const optionRefs = useRef<(HTMLButtonElement | null)[]>([])

  useEffect(() => {
    if (!open) return
    const current = OPTIONS.findIndex(option => option.value === mode)
    optionRefs.current[current]?.focus()
    // Only when opening: a choice closes the menu.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const close = () => {
    onOpenChange(false)
    triggerRef.current?.focus()
  }

  const onOptionKeyDown = (event: KeyboardEvent, index: number) => {
    const last = OPTIONS.length - 1
    const next = {
      ArrowDown: index === last ? 0 : index + 1,
      ArrowUp: index === 0 ? last : index - 1,
      Home: 0,
      End: last,
    }[event.key]
    if (next !== undefined) {
      event.preventDefault()
      optionRefs.current[next]?.focus()
    } else if (event.key === 'Escape') {
      event.preventDefault()
      close()
    } else if (event.key === 'Tab') {
      onOpenChange(false)
    }
  }

  return (
    <div className="relative">
      <button
        ref={triggerRef}
        type="button"
        aria-label="Sidebar control"
        aria-haspopup="menu"
        aria-expanded={open}
        title={open ? undefined : 'Sidebar control'}
        onClick={() => onOpenChange(!open)}
        className={`grid h-9 w-9 place-items-center rounded-lg transition hover:bg-slate-100 hover:text-ink ${
          open ? 'bg-slate-100 text-ink' : 'text-muted'
        }`}
      >
        <PanelLeftDashed size={16} />
      </button>
      {open && (
        <DropdownPanel
          onClose={() => onOpenChange(false)}
          align="left"
          placement="above"
          className="w-52"
        >
          <p
            aria-hidden
            className="border-b border-line px-3.5 py-2.5 text-xs font-semibold text-muted"
          >
            Sidebar control
          </p>
          <div role="menu" aria-label="Sidebar control" className="p-1">
            {OPTIONS.map(({ value, label }, index) => {
              const selected = mode === value
              return (
                <button
                  key={value}
                  ref={element => {
                    optionRefs.current[index] = element
                  }}
                  type="button"
                  role="menuitemradio"
                  aria-checked={selected}
                  tabIndex={-1}
                  onClick={() => {
                    setSidebarMode(value)
                    close()
                  }}
                  onKeyDown={event => onOptionKeyDown(event, index)}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-semibold text-ink outline-none transition hover:bg-slate-100 focus-visible:bg-slate-100"
                >
                  <span className="grid w-4 shrink-0 place-items-center">
                    {selected && (
                      <span className="h-2 w-2 rounded-full bg-[var(--ws-accent,#375b4b)]" />
                    )}
                  </span>
                  {label}
                </button>
              )
            })}
          </div>
        </DropdownPanel>
      )}
    </div>
  )
}
