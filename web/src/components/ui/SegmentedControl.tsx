'use client'

import type { LucideIcon } from 'lucide-react'

// A row of buttons where one is always chosen: a view, a grouping.
export function SegmentedControl<T extends string>({
  label,
  options,
  value,
  onChange,
  className = '',
}: {
  label: string
  options: readonly { id: T; label: string; icon?: LucideIcon }[]
  value: T
  onChange: (value: T) => void
  className?: string
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className={`inline-flex rounded-lg border border-line bg-surface p-0.5 ${className}`}
    >
      {options.map(({ id, label: text, icon: Icon }) => (
        <button
          key={id}
          type="button"
          aria-pressed={value === id}
          onClick={() => onChange(id)}
          className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition ${
            value === id
              ? 'bg-[var(--ws-accent-soft,#e9f0ec)] text-[var(--ws-accent,#375b4b)]'
              : 'text-muted hover:text-ink'
          }`}
        >
          {Icon && <Icon size={13} />}
          {text}
        </button>
      ))}
    </div>
  )
}
