'use client'

import { useEffect, useMemo, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import {
  BarChart3,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  Printer,
  RefreshCw,
  Sparkles,
  Timer,
  Users,
} from 'lucide-react'
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { AskModal } from '@/components/ai/AskModal'
import { PersonButton } from '@/components/profile/ProfileContext'
import { SummaryCard } from '@/components/reports/SummaryCard'
import { Avatar } from '@/components/ui/Avatar'
import { Skeleton } from '@/components/ui/Skeleton'
import { useWorkspaceDetail } from '@/components/workspaces/WorkspaceDetailContext'
import { useWorkspaceBrief } from '@/hooks/useWorkspaceBrief'
import {
  useWorkspaceInsights,
  useWorkspaceReport,
} from '@/hooks/useWorkspaceReport'
import {
  Insight,
  ReportMember,
  ReportPeriod,
  ReportRange,
  WorkspaceReport,
  dailyFocusSeries,
  dayCount,
  formatDuration,
  formatLocalDate,
  hoursValue,
  parseLocalDate,
  periodPhrase,
  rangeLabel,
  reportFileName,
  reportRange,
  reportToCsv,
  reportTotals,
  shiftRange,
  shortDayLabel,
  todayIn,
} from '@/lib/reports/report'
import { ROLE_LABELS } from '@/lib/access'
import { themed } from '@/lib/appearance/themed'
import { workspacePath } from '@/lib/workspaces'

// The categorical series palette (lib/appearance/palette.ts; each mode's set is
// checked for colour-blind separation and against its card), assigned to members
// in a FIXED order -- the workspace's member list -- so a member keeps their
// colour whatever the range or ranking. A ninth member onwards folds into
// "Others".
const SERIES = [
  'rgb(var(--c-chart-1))',
  'rgb(var(--c-chart-2))',
  'rgb(var(--c-chart-3))',
  'rgb(var(--c-chart-4))',
  'rgb(var(--c-chart-5))',
  'rgb(var(--c-chart-6))',
  'rgb(var(--c-chart-7))',
  'rgb(var(--c-chart-8))',
]
const OTHERS_COLOR = 'rgb(var(--c-chart-others))'
const GRID_COLOR = 'rgb(var(--c-chart-grid))'
const TICK = { fontSize: 10, fill: 'rgb(var(--c-muted))' }
const HOVER_FILL = 'rgb(var(--c-forest) / 0.06)'
const OTHERS_KEY = '__others__'

const PERIODS: { id: ReportPeriod; label: string }[] = [
  { id: 'day', label: 'Day' },
  { id: 'week', label: 'Week' },
  { id: 'month', label: 'Month' },
  { id: 'custom', label: 'Custom' },
]

const INSIGHT_STYLE: Record<Insight['kind'], string> = {
  praise: 'border-emerald-200 bg-emerald-50/70',
  workload: 'border-amber-200 bg-amber-50/70',
  fun: 'border-violet-200 bg-violet-50/70',
  team: 'border-sky-200 bg-sky-50/70',
}

const INSIGHT_LABEL: Record<Insight['kind'], string> = {
  praise: 'Shout-out',
  workload: 'Heads-up',
  fun: 'Fun fact',
  team: 'Team',
}

function useTimezone() {
  const { workspace } = useWorkspaceDetail()
  const userZone =
    typeof Intl !== 'undefined'
      ? Intl.DateTimeFormat().resolvedOptions().timeZone
      : 'UTC'
  return workspace?.timezone && workspace.timezone !== 'UTC'
    ? workspace.timezone
    : userZone
}

function Tile({
  icon: Icon,
  label,
  value,
  hint,
}: {
  icon: typeof Clock
  label: string
  value: string
  hint?: string
}) {
  return (
    <div className="rounded-2xl border border-line bg-panel px-4 py-3.5 shadow-sm">
      <p className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.1em] text-muted">
        <Icon size={12} /> {label}
      </p>
      <p className="mt-1.5 text-2xl font-extrabold tracking-tight text-ink tabular-nums">
        {value}
      </p>
      {hint && <p className="mt-0.5 text-[11px] text-muted">{hint}</p>}
    </div>
  )
}

function Card({
  title,
  subtitle,
  action,
  children,
}: {
  title: string
  subtitle?: string
  action?: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <section className="rounded-2xl border border-line bg-panel p-4 shadow-sm sm:p-5">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-sm font-extrabold text-ink">{title}</h3>
          {subtitle && (
            <p className="mt-0.5 text-[11px] text-muted">{subtitle}</p>
          )}
        </div>
        {action}
      </div>
      {children}
    </section>
  )
}

function ChartTooltip({
  active,
  payload,
  label,
  unit,
  names,
}: {
  active?: boolean
  payload?: { dataKey?: string | number; value?: number; color?: string }[]
  label?: string
  unit: 'hours' | 'tasks'
  names: Map<string, string>
}) {
  if (!active || !payload?.length) return null
  const rows = payload.filter(p => (p.value ?? 0) > 0)
  const total = rows.reduce((sum, p) => sum + (p.value ?? 0), 0)
  return (
    <div className="min-w-[160px] rounded-xl border border-line bg-surface px-3 py-2 text-[11px] shadow-lg">
      <p className="mb-1 font-bold text-ink">
        {label && parseLocalDate(label) ? shortDayLabel(label, true) : label}
      </p>
      {rows.length === 0 ? (
        <p className="text-muted">Nothing recorded</p>
      ) : (
        rows.map(p => (
          <p
            key={String(p.dataKey)}
            className="flex items-center justify-between gap-3 text-ink"
          >
            <span className="flex items-center gap-1.5">
              <span
                className="inline-block h-2 w-2 rounded-sm"
                style={{ background: p.color }}
              />
              {names.get(String(p.dataKey)) ?? 'Member'}
            </span>
            <span className="font-semibold tabular-nums">
              {unit === 'hours'
                ? formatDuration((p.value ?? 0) * 3600)
                : p.value}
            </span>
          </p>
        ))
      )}
      {rows.length > 1 && (
        <p className="mt-1 flex justify-between border-t border-line pt-1 font-bold text-ink">
          <span>Total</span>
          <span className="tabular-nums">
            {unit === 'hours' ? formatDuration(total * 3600) : total}
          </span>
        </p>
      )}
    </div>
  )
}

function InsightsCard({
  insights,
  loading,
  failed,
  source,
  members,
  onRefresh,
}: {
  insights: Insight[] | null
  loading: boolean
  failed: boolean
  source: 'ai' | 'rules' | null
  members: Map<string, ReportMember>
  onRefresh: () => void
}) {
  return (
    <section className="relative overflow-hidden rounded-2xl border border-violet-200 bg-gradient-to-br from-violet-50 via-panel to-sky-50 p-4 shadow-sm sm:p-5">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-1.5 text-sm font-extrabold text-ink">
          <Sparkles size={15} className="text-violet-600" /> Team pulse
          {source === 'ai' && (
            <span className="rounded-full bg-violet-100 px-2 py-0.5 text-[10px] font-bold text-violet-700">
              AI
            </span>
          )}
        </h3>
        <button
          type="button"
          onClick={onRefresh}
          disabled={loading}
          data-print-hide
          className="inline-flex items-center gap-1 text-[11px] font-semibold text-violet-700 transition hover:underline disabled:opacity-50"
        >
          <RefreshCw size={12} className={loading ? 'animate-spin' : ''} />
          New takes
        </button>
      </div>
      {insights === null ? (
        failed ? (
          <p className="text-xs text-muted">
            The team pulse isn&apos;t available right now.
          </p>
        ) : (
          <div className="grid gap-2 sm:grid-cols-2">
            {[0, 1, 2, 3].map(i => (
              <Skeleton key={i} className="h-14 rounded-xl" />
            ))}
          </div>
        )
      ) : (
        <ul className="grid gap-2 sm:grid-cols-2">
          {insights.map((insight, index) => {
            const member = insight.userId ? members.get(insight.userId) : null
            return (
              <li
                key={`${index}-${insight.text}`}
                className={`flex items-start gap-2.5 rounded-xl border px-3 py-2.5 ${INSIGHT_STYLE[insight.kind]} animate-[fadeIn_0.4s_ease-out]`}
              >
                {member ? (
                  <PersonButton
                    userId={insight.userId}
                    name={member.displayName}
                    className="mt-0.5 shrink-0 rounded-full"
                  >
                    <Avatar
                      person={{
                        fullName: member.displayName,
                        avatarUrl: member.avatarUrl,
                      }}
                      className="h-7 w-7 text-[11px]"
                    />
                  </PersonButton>
                ) : (
                  <span className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-full bg-surface/80 text-violet-600">
                    <Users size={14} />
                  </span>
                )}
                <div className="min-w-0">
                  <p className="text-[10px] font-bold uppercase tracking-[0.1em] text-muted">
                    {INSIGHT_LABEL[insight.kind]}
                  </p>
                  <p className="text-xs font-semibold leading-5 text-ink">
                    {insight.text}
                  </p>
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}

function MemberRow({
  member,
  jobTitle,
  color,
  report,
  maxFocus,
}: {
  member: ReportMember
  // As it is today, not as it was in the period.
  jobTitle?: string | null
  color: string
  report: WorkspaceReport
  maxFocus: number
}) {
  const [open, setOpen] = useState(false)
  const tasks = report.tasks.filter(t => t.userId === member.userId)
  const share = maxFocus > 0 ? (member.focusSeconds / maxFocus) * 100 : 0
  return (
    <li className="border-b border-line/70 last:border-0">
      <div className="flex items-center gap-2.5 px-1 transition hover:bg-surface/60">
        <PersonButton
          userId={member.userId}
          name={member.displayName}
          className="shrink-0 rounded-full"
        >
          <Avatar
            person={{
              fullName: member.displayName,
              avatarUrl: member.avatarUrl,
            }}
            className="h-8 w-8 text-xs"
          />
        </PersonButton>
        <button
          type="button"
          onClick={() => setOpen(value => !value)}
          aria-expanded={open}
          disabled={tasks.length === 0}
          className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto] items-center gap-3 py-3 text-left disabled:cursor-default sm:grid-cols-[minmax(0,1.4fr)_repeat(4,minmax(0,0.6fr))_20px]"
        >
          <span className="min-w-0">
            <span className="flex items-center gap-1.5 truncate text-xs font-bold text-ink">
              <span
                className="inline-block h-2 w-2 shrink-0 rounded-sm"
                style={{ background: color }}
                aria-hidden
              />
              {member.displayName}
              {member.role !== 'member' && (
                <span className="rounded bg-paper px-1 text-[9px] font-bold uppercase text-muted">
                  {ROLE_LABELS[member.role]}
                </span>
              )}
            </span>
            {jobTitle && (
              <span className="mt-0.5 block truncate text-[10px] text-muted">
                {jobTitle}
              </span>
            )}
            <span className="mt-1 block h-1.5 w-full max-w-[180px] overflow-hidden rounded-full bg-line/60">
              <span
                className="block h-full rounded-full"
                style={{ width: `${share}%`, background: color }}
              />
            </span>
          </span>
          <span className="text-right text-xs font-bold tabular-nums text-ink sm:text-left">
            {formatDuration(member.focusSeconds)}
            <span className="block text-[10px] font-normal text-muted sm:hidden">
              {member.tasksCompleted} done · {member.tasksWorked} worked on
            </span>
          </span>
          <span className="hidden text-xs font-semibold tabular-nums text-ink sm:block">
            {member.tasksCompleted}
          </span>
          <span className="hidden text-xs font-semibold tabular-nums text-ink sm:block">
            {member.tasksWorked}
          </span>
          <span className="hidden text-xs font-semibold tabular-nums text-ink sm:block">
            {member.sessionCount > 0
              ? formatDuration(member.sessionSeconds)
              : '—'}
          </span>
          <ChevronDown
            size={14}
            className={`hidden text-muted transition sm:block ${open ? 'rotate-180' : ''} ${tasks.length === 0 ? 'opacity-0' : ''}`}
          />
        </button>
      </div>
      {open && tasks.length > 0 && (
        <ul className="mb-3 ml-10 space-y-1 rounded-xl border border-line/70 bg-surface/60 p-2">
          {tasks.map(task => (
            <li
              key={task.taskId}
              className="flex items-center justify-between gap-3 rounded-lg px-2 py-1.5 text-[11px]"
            >
              <span className="flex min-w-0 items-center gap-1.5">
                {task.completed ? (
                  <CheckCircle2
                    size={12}
                    className="shrink-0 text-emerald-600"
                  />
                ) : (
                  <Timer size={12} className="shrink-0 text-muted" />
                )}
                <span className="truncate font-semibold text-ink">
                  {task.title}
                </span>
                {task.goalName && (
                  <span className="hidden shrink-0 truncate rounded bg-paper px-1.5 text-[10px] text-muted sm:inline">
                    {task.goalName}
                  </span>
                )}
              </span>
              <span className="shrink-0 font-semibold tabular-nums text-muted">
                {task.focusSeconds > 0
                  ? formatDuration(task.focusSeconds)
                  : 'completed'}
              </span>
            </li>
          ))}
        </ul>
      )}
    </li>
  )
}

function downloadText(text: string, fileName: string) {
  const blob = new Blob([`﻿${text}`], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = fileName
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function ReportsClient() {
  const {
    workspaceId,
    workspace,
    members: workspaceMembers,
    ready,
    isPersonal,
    user,
  } = useWorkspaceDetail()
  const timeZone = useTimezone()
  const router = useRouter()
  const pathname = usePathname()
  const week = useSearchParams().get('week')
  const [asking, setAsking] = useState(false)
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 60_000)
    return () => window.clearInterval(id)
  }, [])
  const today = todayIn(timeZone, now)

  const [period, setPeriod] = useState<ReportPeriod>('week')
  const [range, setRange] = useState<ReportRange>(() =>
    reportRange('week', todayIn(timeZone), timeZone),
  )
  // Re-anchor when the workspace's time zone arrives or changes.
  useEffect(() => {
    setRange(current =>
      current.timeZone === timeZone
        ? current
        : reportRange(
            current.period,
            parseLocalDate(current.startDate)!,
            timeZone,
            parseLocalDate(current.endDate)!,
          ),
    )
  }, [timeZone])

  // From "Your weekly report is ready": that week, once. The address is then
  // free of it, so the arrows are not undone by a reload.
  useEffect(() => {
    if (!week) return
    const day = parseLocalDate(week)
    if (day) {
      setPeriod('week')
      setRange(reportRange('week', day, timeZone))
    }
    router.replace(pathname, { scroll: false })
  }, [week, timeZone, router, pathname])

  const choosePeriod = (next: ReportPeriod) => {
    setPeriod(next)
    if (next === 'custom') {
      setRange(
        reportRange(
          'custom',
          parseLocalDate(range.startDate)!,
          timeZone,
          parseLocalDate(range.endDate)!,
        ),
      )
    } else {
      setRange(reportRange(next, today, timeZone))
    }
  }

  const todayStr = formatLocalDate(today)
  const includesToday = range.startDate <= todayStr && todayStr <= range.endDate
  const canGoNext = range.endDate < todayStr

  const { report, loading, error, reload } = useWorkspaceReport(
    workspaceId,
    range,
    ready && Boolean(workspaceId),
  )
  const phrase = periodPhrase(range, today)
  const insights = useWorkspaceInsights(
    workspaceId,
    range,
    phrase,
    ready && Boolean(workspaceId) && !isPersonal,
  )

  // Not before its migration, and not for days that are yet to come.
  const hasSummary = workspace?.aiEnabled != null && range.startDate <= todayStr
  const summary = useWorkspaceBrief(
    workspaceId,
    range.startDate,
    range.endDate,
    ready && hasSummary,
  )

  // Colour per member, in the workspace's own member order.
  const colorFor = useMemo(() => {
    const map = new Map<string, string>()
    workspaceMembers.forEach((member, index) => {
      map.set(member.userId, SERIES[index] ?? OTHERS_COLOR)
    })
    return (userId: string) => map.get(userId) ?? OTHERS_COLOR
  }, [workspaceMembers])
  const seriesKeyFor = useMemo(() => {
    const keyed = new Set(
      workspaceMembers.slice(0, SERIES.length).map(m => m.userId),
    )
    return (userId: string) => (keyed.has(userId) ? userId : OTHERS_KEY)
  }, [workspaceMembers])

  const days = dayCount(range.startDate, range.endDate)
  const totals = report ? reportTotals(report) : null
  const memberById = useMemo(
    () => new Map((report?.members ?? []).map(m => [m.userId, m])),
    [report],
  )
  const names = useMemo(() => {
    const map = new Map<string, string>([[OTHERS_KEY, 'Others']])
    for (const m of report?.members ?? []) map.set(m.userId, m.displayName)
    return map
  }, [report])

  // Members drawn as series: the first eight of the workspace order who have
  // anything in range, plus "Others".
  const seriesKeys = useMemo(() => {
    if (!report) return []
    const keys: string[] = []
    for (const member of workspaceMembers) {
      const key = seriesKeyFor(member.userId)
      const r = memberById.get(member.userId)
      if (!r || (r.focusSeconds === 0 && r.tasksCompleted === 0)) continue
      if (!keys.includes(key)) keys.push(key)
    }
    // Report members no longer in the loaded member list.
    for (const r of report.members) {
      const key = seriesKeyFor(r.userId)
      if ((r.focusSeconds > 0 || r.tasksCompleted > 0) && !keys.includes(key))
        keys.push(key)
    }
    return keys
  }, [report, workspaceMembers, seriesKeyFor, memberById])

  const dailySeries = useMemo(() => {
    if (!report) return []
    return dailyFocusSeries(report, range).map(row => {
      const out: Record<string, number | string> = { day: row.day }
      for (const [key, value] of Object.entries(row)) {
        if (key === 'day') continue
        const target = seriesKeyFor(key)
        out[target] =
          Math.round(((Number(out[target]) || 0) + Number(value)) * 10) / 10
      }
      return out
    })
  }, [report, range, seriesKeyFor])

  const memberBars = useMemo(
    () =>
      (report?.members ?? [])
        .filter(m => m.focusSeconds > 0 || m.tasksCompleted > 0)
        .map(m => ({
          userId: m.userId,
          name: m.displayName.split(/\s+/)[0],
          hours: hoursValue(m.focusSeconds),
          completed: m.tasksCompleted,
        })),
    [report],
  )

  const exportCsv = () => {
    if (!report) return
    const name = workspace?.name ?? 'Workspace'
    downloadText(reportToCsv(report, range, name), reportFileName(name, range))
  }

  const print = () => {
    const root = document.documentElement
    root.classList.add('print-report')
    const done = () => {
      root.classList.remove('print-report')
      window.removeEventListener('afterprint', done)
    }
    window.addEventListener('afterprint', done)
    window.print()
  }

  const maxFocus = Math.max(
    0,
    ...(report?.members ?? []).map(m => m.focusSeconds),
  )
  const hasActivity = Boolean(
    totals &&
    (totals.focusSeconds > 0 ||
      totals.tasksCompleted > 0 ||
      totals.sessionSeconds > 0),
  )

  return (
    <div
      id="ontask-report"
      className="mx-auto w-full max-w-6xl space-y-4 pb-10"
    >
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="phone-title flex items-center gap-2 text-2xl font-bold text-ink">
            <BarChart3 className="h-6 w-6 text-[var(--ws-accent,#375b4b)]" />
            Reports
          </h1>
          <p className="mt-1 text-sm font-semibold text-ink">
            {rangeLabel(range)}
            {includesToday && (
              <span className="ml-2 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700">
                Live
              </span>
            )}
          </p>
          <p className="mt-0.5 text-[11px] text-muted">
            Who worked on what, and how much · {timeZone}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2" data-print-hide>
          <div
            className="inline-flex rounded-lg border border-line bg-surface/70 p-0.5"
            role="tablist"
            aria-label="Report period"
          >
            {PERIODS.map(p => (
              <button
                key={p.id}
                type="button"
                role="tab"
                aria-selected={period === p.id}
                onClick={() => choosePeriod(p.id)}
                className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition ${
                  period === p.id
                    ? 'bg-[var(--ws-accent,#375b4b)] text-on-accent shadow-sm'
                    : 'text-muted hover:text-ink'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>
          <div className="inline-flex items-center gap-1">
            <button
              type="button"
              aria-label="Previous period"
              onClick={() => setRange(r => shiftRange(r, -1))}
              className="rounded-lg border border-line bg-surface/70 p-1.5 text-muted transition hover:border-[var(--ws-accent,#375b4b)] hover:text-ink"
            >
              <ChevronLeft size={14} />
            </button>
            {!includesToday && period !== 'custom' && (
              <button
                type="button"
                onClick={() => setRange(reportRange(period, today, timeZone))}
                className="rounded-lg border border-line bg-surface/70 px-2.5 py-1.5 text-[11px] font-semibold text-[var(--ws-accent,#375b4b)] transition hover:border-[var(--ws-accent,#375b4b)]"
              >
                Now
              </button>
            )}
            <button
              type="button"
              aria-label="Next period"
              disabled={!canGoNext}
              onClick={() => setRange(r => shiftRange(r, 1))}
              className="rounded-lg border border-line bg-surface/70 p-1.5 text-muted transition hover:border-[var(--ws-accent,#375b4b)] hover:text-ink disabled:opacity-40"
            >
              <ChevronRight size={14} />
            </button>
          </div>
          {workspace?.aiEnabled && (
            <button
              type="button"
              onClick={() => setAsking(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface/70 px-3 py-1.5 text-[11px] font-semibold text-ink transition hover:border-[var(--ws-accent,#375b4b)]"
            >
              <Sparkles size={13} className="text-violet-600" /> Ask OnTask
            </button>
          )}
          <button
            type="button"
            onClick={exportCsv}
            disabled={!report}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--ws-accent,#375b4b)] px-3 py-1.5 text-[11px] font-semibold text-on-accent shadow-sm transition hover:opacity-90 disabled:opacity-50"
          >
            <Download size={13} /> Export CSV
          </button>
          <button
            type="button"
            onClick={print}
            disabled={!report}
            className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface/70 px-3 py-1.5 text-[11px] font-semibold text-ink transition hover:border-[var(--ws-accent,#375b4b)] disabled:opacity-50"
          >
            <Printer size={13} /> Print / PDF
          </button>
        </div>
      </div>

      {period === 'custom' && (
        <div
          className="flex flex-wrap items-center gap-2 rounded-xl border border-line bg-surface/60 px-3 py-2 text-[11px]"
          data-print-hide
        >
          <label className="flex items-center gap-1.5 font-semibold text-muted">
            From
            <input
              type="date"
              value={range.startDate}
              max={todayStr}
              onChange={e => {
                const start = parseLocalDate(e.target.value)
                if (start)
                  setRange(
                    reportRange(
                      'custom',
                      start,
                      timeZone,
                      parseLocalDate(range.endDate)!,
                    ),
                  )
              }}
              className="rounded-md border border-line bg-surface px-2 py-1 text-ink"
            />
          </label>
          <label className="flex items-center gap-1.5 font-semibold text-muted">
            To
            <input
              type="date"
              value={range.endDate}
              min={range.startDate}
              onChange={e => {
                const end = parseLocalDate(e.target.value)
                if (end)
                  setRange(
                    reportRange(
                      'custom',
                      parseLocalDate(range.startDate)!,
                      timeZone,
                      end,
                    ),
                  )
              }}
              className="rounded-md border border-line bg-surface px-2 py-1 text-ink"
            />
          </label>
          <span className="text-muted">Up to 93 days.</span>
        </div>
      )}

      {error && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-coral/30 bg-coral/5 px-4 py-3 text-xs font-semibold text-coral">
          {error}
          <button
            type="button"
            onClick={() => void reload()}
            className="underline"
            data-print-hide
          >
            Retry
          </button>
        </div>
      )}

      {hasSummary && (
        <SummaryCard
          // Its lists open again for another period.
          key={range.start}
          view={summary.view}
          busy={summary.busy}
          failed={summary.failed}
          // One a model wrote after the period was over stays as it is.
          onRefresh={
            includesToday || summary.view?.source !== 'ai'
              ? summary.refresh
              : undefined
          }
          base={workspacePath(workspace)}
        />
      )}
      {asking && workspace && user && (
        <AskModal
          userId={user.id}
          workspace={workspace}
          onClose={() => setAsking(false)}
        />
      )}

      {/* Tiles */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {totals ? (
          <>
            <Tile
              icon={Clock}
              label="Focused time"
              value={formatDuration(totals.focusSeconds)}
              hint={
                days > 1
                  ? `${formatDuration(totals.focusSeconds / days)} a day on average`
                  : undefined
              }
            />
            <Tile
              icon={CheckCircle2}
              label="Tasks completed"
              value={String(totals.tasksCompleted)}
            />
            <Tile
              icon={Users}
              label="Active members"
              value={`${totals.activeMembers} / ${report?.members.length ?? 0}`}
            />
            <Tile
              icon={Timer}
              label="Time at work"
              value={formatDuration(totals.sessionSeconds)}
              hint="From work sessions, breaks excluded"
            />
          </>
        ) : (
          [0, 1, 2, 3].map(i => (
            <Skeleton key={i} className="h-[86px] rounded-2xl" />
          ))
        )}
      </div>

      {!isPersonal && (
        <InsightsCard
          insights={insights.insights}
          loading={insights.loading}
          failed={insights.failed}
          source={insights.source}
          members={memberById}
          onRefresh={insights.refresh}
        />
      )}

      {report && !hasActivity && !loading ? (
        <div className="rounded-2xl border border-dashed border-line bg-surface/50 px-6 py-12 text-center">
          <p className="text-sm font-bold text-ink">
            Nothing recorded {phrase}.
          </p>
          <p className="mt-1 text-xs text-muted">
            Focused time comes from task timers, and time at work from work
            sessions.
          </p>
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-5">
          <div className="lg:col-span-3">
            <Card
              title={
                days > 1 ? 'Focused time per day' : 'Focused time per member'
              }
              subtitle="Hours, from task timers"
            >
              {!report ? (
                <Skeleton className="h-64 rounded-xl" />
              ) : (
                <div
                  className="h-64"
                  role="img"
                  aria-label="Focused time chart; the member table below has the same numbers."
                >
                  <ResponsiveContainer width="100%" height="100%">
                    {days > 1 ? (
                      <BarChart
                        data={dailySeries}
                        margin={{ top: 4, right: 4, left: -18, bottom: 0 }}
                      >
                        <CartesianGrid vertical={false} stroke={GRID_COLOR} />
                        <XAxis
                          dataKey="day"
                          tickFormatter={value => {
                            const date = parseLocalDate(String(value))
                            if (!date) return String(value)
                            return days <= 7
                              ? shortDayLabel(String(value), true).split(' ')[0]
                              : String(date.day)
                          }}
                          tick={TICK}
                          axisLine={false}
                          tickLine={false}
                          interval={days > 16 ? 1 : 0}
                        />
                        <YAxis
                          tick={TICK}
                          axisLine={false}
                          tickLine={false}
                          allowDecimals={false}
                        />
                        <Tooltip
                          cursor={{ fill: HOVER_FILL }}
                          content={<ChartTooltip unit="hours" names={names} />}
                        />
                        {seriesKeys.length > 1 && (
                          <Legend
                            iconType="square"
                            iconSize={8}
                            wrapperStyle={{
                              fontSize: 11,
                              color: 'rgb(var(--c-ink))',
                            }}
                            formatter={value =>
                              names.get(String(value)) ?? 'Member'
                            }
                          />
                        )}
                        {seriesKeys.map((key, index) => (
                          <Bar
                            key={key}
                            dataKey={key}
                            stackId="focus"
                            fill={
                              key === OTHERS_KEY ? OTHERS_COLOR : colorFor(key)
                            }
                            stroke="rgb(var(--c-panel))"
                            strokeWidth={1}
                            radius={
                              index === seriesKeys.length - 1 ? [4, 4, 0, 0] : 0
                            }
                            maxBarSize={36}
                          />
                        ))}
                      </BarChart>
                    ) : (
                      <BarChart
                        data={memberBars}
                        margin={{ top: 4, right: 4, left: -18, bottom: 0 }}
                      >
                        <CartesianGrid vertical={false} stroke={GRID_COLOR} />
                        <XAxis
                          dataKey="name"
                          tick={TICK}
                          axisLine={false}
                          tickLine={false}
                        />
                        <YAxis tick={TICK} axisLine={false} tickLine={false} />
                        <Tooltip
                          cursor={{ fill: HOVER_FILL }}
                          formatter={value => [
                            formatDuration(Number(value) * 3600),
                            'Focused',
                          ]}
                          contentStyle={{
                            fontSize: 11,
                            borderRadius: 12,
                            backgroundColor: 'rgb(var(--c-surface))',
                            border: `1px solid ${themed('#cccccc', '#34413b')}`,
                          }}
                        />
                        <Bar
                          dataKey="hours"
                          radius={[4, 4, 0, 0]}
                          maxBarSize={40}
                          fill={SERIES[0]}
                        />
                      </BarChart>
                    )}
                  </ResponsiveContainer>
                </div>
              )}
            </Card>
          </div>
          <div className="lg:col-span-2">
            <Card title="Tasks completed" subtitle="Per member">
              {!report ? (
                <Skeleton className="h-64 rounded-xl" />
              ) : memberBars.length === 0 ? (
                <p className="py-10 text-center text-xs text-muted">
                  No tasks completed {phrase}.
                </p>
              ) : (
                <ul className="space-y-2.5">
                  {[...memberBars]
                    .sort(
                      (a, b) => b.completed - a.completed || b.hours - a.hours,
                    )
                    .map(bar => {
                      const max = Math.max(
                        1,
                        ...memberBars.map(b => b.completed),
                      )
                      const member = memberById.get(bar.userId)
                      return (
                        <li
                          key={bar.userId}
                          className="flex items-center gap-2.5"
                          title={`${member?.displayName}: ${bar.completed} completed`}
                        >
                          <PersonButton
                            userId={bar.userId}
                            name={member?.displayName ?? bar.name}
                            className="shrink-0 rounded-full"
                          >
                            <Avatar
                              person={{
                                fullName: member?.displayName,
                                avatarUrl: member?.avatarUrl,
                              }}
                              className="h-6 w-6 text-[10px]"
                            />
                          </PersonButton>
                          <span className="w-16 shrink-0 truncate text-[11px] font-semibold text-ink">
                            {bar.name}
                          </span>
                          <span className="h-3 min-w-0 flex-1 overflow-hidden rounded-r bg-line/40">
                            <span
                              className="block h-full rounded-r transition-[width] duration-500"
                              style={{
                                width: `${(bar.completed / max) * 100}%`,
                                background: colorFor(bar.userId),
                              }}
                            />
                          </span>
                          <span className="w-6 shrink-0 text-right text-xs font-bold tabular-nums text-ink">
                            {bar.completed}
                          </span>
                        </li>
                      )
                    })}
                </ul>
              )}
            </Card>
          </div>
        </div>
      )}

      <Card
        title="Contributions"
        subtitle="Open a member to see every task they worked on"
      >
        {!report ? (
          <div className="space-y-2">
            {[0, 1, 2].map(i => (
              <Skeleton key={i} className="h-12 rounded-xl" />
            ))}
          </div>
        ) : (
          <>
            <div className="hidden grid-cols-[minmax(0,1.4fr)_repeat(4,minmax(0,0.6fr))_20px] gap-3 border-b border-line pb-2 pl-[46px] pr-1 text-[10px] font-bold uppercase tracking-[0.1em] text-muted sm:grid">
              <span className="-ml-[42px]">Member</span>
              <span>Focused</span>
              <span>Completed</span>
              <span>Worked on</span>
              <span>At work</span>
              <span />
            </div>
            <ul>
              {report.members.map(member => (
                <MemberRow
                  key={member.userId}
                  member={member}
                  jobTitle={
                    workspaceMembers.find(m => m.userId === member.userId)
                      ?.jobTitle
                  }
                  color={colorFor(member.userId)}
                  report={report}
                  maxFocus={maxFocus}
                />
              ))}
            </ul>
          </>
        )}
      </Card>
    </div>
  )
}
