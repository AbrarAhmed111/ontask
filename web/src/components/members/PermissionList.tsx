import { PERMISSIONS } from '@/lib/access'
import type { WorkspacePermission } from '@/types/workspace'

// Everything a Member may or may not do, one switch each. For the whole team
// (Settings) and for one person (AccessModal).
export function PermissionList({
  allowed,
  onChange,
  noteFor,
}: {
  allowed: (permission: WorkspacePermission) => boolean
  // Omitted for somebody who may look but not change.
  onChange?: (permission: WorkspacePermission, allowed: boolean) => void
  // A few words beside a switch that needs them.
  noteFor?: (permission: WorkspacePermission) => string | null
}) {
  return (
    <ul className="divide-y divide-line/70">
      {PERMISSIONS.map(({ key, label, hint }) => {
        const on = allowed(key)
        const note = noteFor?.(key)
        return (
          <li key={key}>
            <label
              className={`flex items-start gap-3 py-3 ${onChange ? 'cursor-pointer' : ''}`}
            >
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-semibold text-ink">
                  {label}
                  {note && (
                    <span className="rounded-full bg-[var(--ws-accent-soft,#e9f0ec)] px-2 py-0.5 text-[10px] font-bold text-[var(--ws-accent,#375b4b)]">
                      {note}
                    </span>
                  )}
                </span>
                <span className="mt-0.5 block text-[11px] leading-4 text-muted">
                  {hint}
                </span>
              </span>
              <span className="relative mt-0.5 inline-flex shrink-0">
                <input
                  type="checkbox"
                  role="switch"
                  aria-label={label}
                  checked={on}
                  disabled={!onChange}
                  onChange={event => onChange?.(key, event.target.checked)}
                  className="peer absolute inset-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
                />
                <span
                  aria-hidden
                  className={`flex h-5 w-9 items-center rounded-full p-0.5 transition peer-focus-visible:ring-4 peer-focus-visible:ring-sage/30 peer-disabled:opacity-60 ${
                    on ? 'bg-[var(--ws-accent,#375b4b)]' : 'bg-slate-300'
                  }`}
                >
                  <span
                    className={`h-4 w-4 rounded-full bg-surface shadow-sm transition ${on ? 'translate-x-4' : ''}`}
                  />
                </span>
              </span>
            </label>
          </li>
        )
      })}
    </ul>
  )
}
