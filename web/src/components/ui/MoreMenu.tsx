'use client'

import { useState } from 'react'
import { LucideIcon, MoreHorizontal } from 'lucide-react'
import { DropdownPanel } from '@/components/ui/DropdownPanel'

export type MoreMenuItem = {
  label: string
  icon: LucideIcon
  onClick: () => void
  isDanger?: boolean
}

// "..." with what is done to a thing now and then, such as deleting it.
export function MoreMenu({
  label,
  items,
  icon: Icon = MoreHorizontal,
  className = '',
}: {
  label: string
  items: MoreMenuItem[]
  icon?: LucideIcon
  className?: string
}) {
  const [open, setOpen] = useState(false)
  if (items.length === 0) return null
  return (
    <div className="relative">
      <button
        type="button"
        aria-label={label}
        aria-expanded={open}
        onClick={() => setOpen(current => !current)}
        className={`grid h-9 w-9 place-items-center rounded-lg text-muted transition hover:bg-slate-100 hover:text-ink max-sm:h-11 max-sm:w-11 ${className}`}
      >
        <Icon size={16} />
      </button>
      {open && (
        <DropdownPanel onClose={() => setOpen(false)} className="w-44 p-1.5">
          {items.map(({ label: name, icon: ItemIcon, onClick, isDanger }) => (
            <button
              key={name}
              type="button"
              onClick={() => {
                setOpen(false)
                onClick()
              }}
              className={`flex min-h-9 w-full items-center gap-2 rounded-lg px-2.5 text-left text-xs font-semibold transition max-sm:min-h-11 ${
                isDanger
                  ? 'text-coral hover:bg-coral/10'
                  : 'text-ink hover:bg-slate-100'
              }`}
            >
              <ItemIcon size={14} /> {name}
            </button>
          ))}
        </DropdownPanel>
      )}
    </div>
  )
}
