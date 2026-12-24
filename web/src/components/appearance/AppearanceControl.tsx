'use client'

import { ComponentType, useId, useSyncExternalStore } from 'react'
import { Monitor, Moon, Sun } from 'lucide-react'
import {
  Appearance,
  DEFAULT_APPEARANCE,
  getAppearance,
  setAppearance,
  subscribeToAppearance,
} from '@/lib/appearance/appearance'

const OPTIONS: {
  value: Appearance
  label: string
  icon: ComponentType<{ size?: number; className?: string }>
}[] = [
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
  { value: 'system', label: 'System', icon: Monitor },
]

// Light / Dark / System. Shared by the guest Settings dialog and the workspace
// Settings page. It applies at once instead of waiting for a Save button, so
// people see the result while they choose.
export function AppearanceControl() {
  const name = useId()
  const appearance = useSyncExternalStore(
    subscribeToAppearance,
    getAppearance,
    () => DEFAULT_APPEARANCE,
  )

  return (
    <fieldset className="rounded-xl border border-line p-3">
      <legend className="sr-only">Appearance</legend>
      <div className="space-y-3">
        <div>
          <p aria-hidden className="text-xs font-semibold text-ink">
            Appearance
          </p>
          <p className="mt-1 text-[11px] leading-5 text-muted">
            System follows your computer&apos;s setting.
          </p>
        </div>
        <div className="grid max-w-sm grid-cols-3 gap-1 rounded-lg bg-slate-100 p-1">
          {OPTIONS.map(({ value, label, icon: Icon }) => {
            const selected = appearance === value
            return (
              <label
                key={value}
                className={`flex cursor-pointer items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-[11px] font-semibold transition has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-1 has-[:focus-visible]:outline-[var(--ws-accent,#375b4b)] ${
                  selected
                    ? 'bg-[var(--ws-accent,#375b4b)] text-on-accent shadow-sm'
                    : 'text-muted hover:text-ink'
                }`}
              >
                <input
                  type="radio"
                  name={name}
                  value={value}
                  checked={selected}
                  onChange={() => setAppearance(value)}
                  className="sr-only"
                />
                <Icon size={13} className="shrink-0" />
                {label}
              </label>
            )
          })}
        </div>
      </div>
    </fieldset>
  )
}
