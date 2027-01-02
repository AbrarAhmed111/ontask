'use client'

import { ReactNode, useId } from 'react'
import { ChevronRight } from 'lucide-react'

// A section of a page that opens and closes at its heading. Closed it is one
// line, so a page can hold what is not needed every day without being long.
export function Disclosure({
  title,
  count,
  hint,
  isOpen,
  onToggle,
  actions,
  children,
}: {
  title: string
  count?: ReactNode
  // What is inside, in a few words, beside the title.
  hint?: ReactNode
  isOpen: boolean
  onToggle: (open: boolean) => void
  // Beside the heading, whether it is open or not.
  actions?: ReactNode
  children: ReactNode
}) {
  const id = useId()
  return (
    <section>
      <div className="flex min-h-9 flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <h2 className="min-w-0 text-base font-bold tracking-tight text-ink">
          <button
            type="button"
            aria-expanded={isOpen}
            aria-controls={isOpen ? id : undefined}
            onClick={() => onToggle(!isOpen)}
            className="group/heading flex min-h-9 max-w-full items-center gap-2 text-left max-sm:min-h-11"
          >
            <ChevronRight
              size={16}
              aria-hidden
              className={`shrink-0 text-muted transition-transform group-hover/heading:text-ink ${isOpen ? 'rotate-90' : ''}`}
            />
            {title}
            {count !== undefined && (
              <span className="text-sm font-normal tabular-nums text-muted">
                {count}
              </span>
            )}
            {hint && (
              <span className="min-w-0 truncate text-xs font-normal text-muted">
                {hint}
              </span>
            )}
          </button>
        </h2>
        {actions && (
          <div className="flex flex-wrap items-center gap-2">{actions}</div>
        )}
      </div>
      {isOpen && (
        <div id={id} className="mt-3">
          {children}
        </div>
      )}
    </section>
  )
}
