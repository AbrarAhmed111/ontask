import Link from 'next/link'
import { PERSONAL_WORKSPACE_PATH } from '@/lib/workspaces'

const TABS = [
  { page: 'today', label: 'Today' },
  { page: 'my-work', label: 'All my tasks' },
] as const

// The two halves of one page: what to do today, and everything else the person
// is on. The sidebar lists them as one.
export function DayTabs({
  current,
}: {
  current: (typeof TABS)[number]['page']
}) {
  return (
    <nav
      aria-label="Your work"
      className="flex gap-1 rounded-xl bg-slate-100 p-1"
    >
      {TABS.map(({ page, label }) => (
        <Link
          key={page}
          prefetch
          href={`${PERSONAL_WORKSPACE_PATH}/${page}`}
          aria-current={page === current ? 'page' : undefined}
          className={`flex min-h-8 items-center whitespace-nowrap rounded-lg px-3 text-xs font-bold transition max-sm:min-h-10 ${
            page === current
              ? 'bg-surface text-ink shadow-sm'
              : 'text-muted hover:text-ink'
          }`}
        >
          {label}
        </Link>
      ))}
    </nav>
  )
}
