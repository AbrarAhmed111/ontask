import type { ReactNode } from 'react'
import { Link } from '@/components/navigation/Link'
import { ArrowRight } from 'lucide-react'

// A link that looks like a small button, under an answer of Ask OnTask.
export function ButtonLink({
  href,
  onFollow,
  children,
}: {
  href: string
  onFollow?: () => void
  children: ReactNode
}) {
  return (
    <Link
      href={href}
      prefetch={false}
      onClick={event => {
        if (!event.ctrlKey && !event.metaKey && !event.shiftKey) onFollow?.()
      }}
      className="inline-flex min-h-8 items-center gap-1.5 rounded-lg border border-line bg-surface px-3 py-1.5 text-xs font-semibold text-ink transition hover:border-[var(--ws-accent,#375b4b)] max-sm:min-h-10"
    >
      {children} <ArrowRight size={12} aria-hidden />
    </Link>
  )
}
