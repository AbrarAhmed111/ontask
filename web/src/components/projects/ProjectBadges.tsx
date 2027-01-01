import { CircleAlert, CircleCheck, CircleX, Lock } from 'lucide-react'
import { HEALTH_LABELS, STATUS_LABELS } from '@/lib/projects/projects'
import type { ProjectHealth, ProjectStatus } from '@/types/workspace'

const BADGE =
  'inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-tiny font-bold'

const STATUS_STYLE: Record<ProjectStatus, string> = {
  planned: 'bg-slate-100 text-muted',
  active: 'bg-[var(--ws-accent-soft,#e9f0ec)] text-[var(--ws-accent,#375b4b)]',
  on_hold: 'bg-amber-50 text-amber-700',
  completed: 'bg-emerald-50 text-emerald-700',
  archived: 'bg-slate-100 text-muted',
}

export function StatusBadge({ status }: { status: ProjectStatus }) {
  return (
    <span className={`${BADGE} ${STATUS_STYLE[status]}`}>
      {STATUS_LABELS[status]}
    </span>
  )
}

const HEALTH = {
  on_track: { icon: CircleCheck, style: 'bg-emerald-50 text-emerald-700' },
  at_risk: { icon: CircleAlert, style: 'bg-amber-50 text-amber-700' },
  off_track: { icon: CircleX, style: 'bg-coral/10 text-coral' },
}

export function HealthBadge({ health }: { health: ProjectHealth | null }) {
  if (!health) return null
  const { icon: Icon, style } = HEALTH[health]
  return (
    <span className={`${BADGE} ${style}`}>
      <Icon size={11} aria-hidden /> {HEALTH_LABELS[health]}
    </span>
  )
}

export function PrivateBadge() {
  return (
    <span
      className={`${BADGE} bg-slate-100 text-muted`}
      title="Only its people, the Owner and Admins see this page. Its tasks are visible to everybody in the workspace."
    >
      <Lock size={10} aria-hidden /> Hidden page
    </span>
  )
}
