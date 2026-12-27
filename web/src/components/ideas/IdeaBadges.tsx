import {
  AlertCircle,
  AlertTriangle,
  Bell,
  FlaskConical,
  HelpCircle,
  Lightbulb,
  LucideIcon,
  Search,
  Sparkles,
  TrendingUp,
} from 'lucide-react'
import type { Idea, IdeaStatus, IdeaType } from '@/types/workspace'

export const IDEA_TYPES: Record<IdeaType, { label: string; icon: LucideIcon }> =
  {
    idea: { label: 'Idea', icon: Lightbulb },
    important: { label: 'Important', icon: AlertCircle },
    improvement: { label: 'Improvement', icon: TrendingUp },
    experiment: { label: 'Experiment', icon: FlaskConical },
    opportunity: { label: 'Opportunity', icon: Sparkles },
    problem: { label: 'Problem', icon: AlertTriangle },
    research: { label: 'Research', icon: Search },
    reminder: { label: 'Reminder', icon: Bell },
    question: { label: 'Question', icon: HelpCircle },
  }

export const IDEA_STATUS_LABELS: Record<IdeaStatus, string> = {
  open: 'Open',
  planned: 'Planned',
  in_progress: 'In progress',
  completed: 'Completed',
  archived: 'Archived',
}

const STATUS_STYLE: Record<IdeaStatus, string> = {
  open: 'bg-slate-100 text-muted',
  planned: 'bg-blue-50 text-blue-700',
  in_progress:
    'bg-[var(--ws-accent-soft,#e9f0ec)] text-[var(--ws-accent,#375b4b)]',
  completed: 'bg-emerald-50 text-emerald-700',
  archived: 'bg-slate-100 text-muted',
}

export function IdeaTypeIcon({ type }: { type: IdeaType }) {
  const { icon: Icon } = IDEA_TYPES[type] ?? IDEA_TYPES.idea
  return (
    <Icon
      size={14}
      aria-hidden
      className="shrink-0 text-[var(--ws-accent,#375b4b)]"
    />
  )
}

export function IdeaStatusBadge({ status }: { status: IdeaStatus }) {
  return (
    <span
      className={`inline-flex shrink-0 items-center rounded-full px-2.5 py-1 text-[10px] font-bold ${STATUS_STYLE[status] ?? STATUS_STYLE.open}`}
    >
      {IDEA_STATUS_LABELS[status] ?? IDEA_STATUS_LABELS.open}
    </span>
  )
}

const counted = (count: number, one: string) =>
  count > 0 ? [`${count} ${one}${count === 1 ? '' : 's'}`] : []

// "2 tasks · 1 goal", or nothing when no work came from it yet.
export function linkedWork({
  taskCount,
  goalCount,
}: Pick<Idea, 'taskCount' | 'goalCount'>): string {
  return [...counted(taskCount, 'task'), ...counted(goalCount, 'goal')].join(
    ' · ',
  )
}

export function ideaDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  })
}
