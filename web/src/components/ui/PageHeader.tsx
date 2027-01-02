import type { ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'

// The top of a page: its icon from the side menu, its title, and the buttons that act on the whole page.
// Every page uses this one, so a title never changes size or place between
// them.
export function PageHeader({
  icon: Icon,
  title,
  description,
  tabs,
  children,
}: {
  icon: LucideIcon
  title: string
  // One line under the title.
  description?: ReactNode
  // Views of the page, beside its title.
  tabs?: ReactNode
  // Buttons, at the far end.
  children?: ReactNode
}) {
  return (
    <div className="mb-6 flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
      <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 max-sm:w-full max-sm:justify-between">
        <div className="min-w-0">
          <h1 className="phone-title flex items-center gap-2 text-2xl font-bold text-ink">
            <Icon
              aria-hidden
              className="h-6 w-6 shrink-0 text-[var(--ws-accent,#375b4b)] max-sm:hidden"
            />
            {title}
          </h1>
          {description && (
            <div className="mt-1 text-sm text-muted">{description}</div>
          )}
        </div>
        {tabs}
      </div>
      {children && (
        <div className="flex flex-wrap items-center gap-2 max-sm:w-full">
          {children}
        </div>
      )}
    </div>
  )
}
