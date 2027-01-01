'use client'

import { ReactNode } from 'react'
import { BottomSheet } from '@/components/ui/DropdownPanel'

export type SheetAction = {
  label: string
  icon: ReactNode
  run: () => void
  isDanger?: boolean
}

// What can be done with something that was held down, on a phone.
export function ActionSheet({
  title,
  actions,
  onClose,
  children,
}: {
  title: string
  actions: SheetAction[]
  onClose: () => void
  // Between the title and the actions.
  children?: ReactNode
}) {
  return (
    <BottomSheet label={title} onClose={onClose}>
      <p className="line-clamp-2 px-3 pb-2 text-[15px] font-bold text-ink">
        {title}
      </p>
      {children}
      <ul>
        {actions.map(({ label, icon, run, isDanger }) => (
          <li key={label}>
            <button
              type="button"
              onClick={() => {
                onClose()
                run()
              }}
              className={`flex min-h-12 w-full items-center gap-3 rounded-xl px-3 text-left text-base active:bg-slate-100 ${isDanger ? 'text-coral' : 'text-ink'}`}
            >
              <span className={isDanger ? '' : 'text-muted'}>{icon}</span>
              {label}
            </button>
          </li>
        ))}
      </ul>
    </BottomSheet>
  )
}
