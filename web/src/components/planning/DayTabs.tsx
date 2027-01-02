import { Link } from '@/components/navigation/Link'
import { SEGMENTS_CLASS, segmentClass } from '@/components/ui/SegmentedControl'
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
    <nav aria-label="Your work" className={SEGMENTS_CLASS}>
      {TABS.map(({ page, label }) => (
        <Link
          key={page}
          prefetch
          href={`${PERSONAL_WORKSPACE_PATH}/${page}`}
          aria-current={page === current ? 'page' : undefined}
          className={segmentClass(page === current)}
        >
          {label}
        </Link>
      ))}
    </nav>
  )
}
