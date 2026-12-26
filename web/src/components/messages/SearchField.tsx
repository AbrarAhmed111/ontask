import { Search } from 'lucide-react'

export function SearchField({
  value,
  onChange,
  label,
  autoFocus,
  className = '',
}: {
  value: string
  onChange: (value: string) => void
  label: string
  autoFocus?: boolean
  className?: string
}) {
  return (
    <label
      className={`flex items-center gap-2 rounded-lg border border-line bg-surface px-2.5 focus-within:border-[var(--ws-accent,#375b4b)] ${className}`}
    >
      <Search size={13} className="shrink-0 text-muted" />
      <input
        type="search"
        autoFocus={autoFocus}
        value={value}
        onChange={event => onChange(event.target.value)}
        placeholder={label}
        aria-label={label}
        className="min-w-0 flex-1 bg-transparent py-2 text-xs text-ink outline-none placeholder:text-muted"
      />
    </label>
  )
}
