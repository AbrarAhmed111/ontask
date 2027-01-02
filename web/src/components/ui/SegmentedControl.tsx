'use client'

import type { LucideIcon } from 'lucide-react'

// How every choice between views looks, also where the choices are links.
export const SEGMENTS_CLASS =
  'inline-flex max-w-full overflow-x-auto rounded-lg border border-line bg-surface p-0.5'
export const segmentClass = (chosen: boolean) =>
  `inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-semibold transition max-sm:min-h-10 ${
    chosen
      ? 'bg-[var(--ws-accent-soft,#e9f0ec)] text-[var(--ws-accent,#375b4b)]'
      : 'text-muted hover:text-ink'
  }`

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
      className={`${SEGMENTS_CLASS} ${className}`}
    >
      {options.map(({ id, label: text, icon: Icon }) => (
        <button
          key={id}
          type="button"
          aria-pressed={value === id}
          onClick={() => onChange(id)}
          className={segmentClass(value === id)}
        >
          {Icon && <Icon size={13} />}
          {text}
        </button>
      ))}
    </div>
  )
}
