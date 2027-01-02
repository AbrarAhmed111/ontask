import { partsInZone, zonedTimeToInstant } from '@/lib/dailyReportWindow'
import type { WorkspaceRole } from '@/types/workspace'

// The Reports page: who worked on what, and how much, over a day, a week, a
// month or any dates. The numbers come from one database function,
// get_workspace_activity_report (supabase/migrations/20261129130000); this
// module turns its JSON into typed rows, works out the ranges in the
// workspace's time zone, and builds the exports.

export type ReportPeriod = 'day' | 'week' | 'month' | 'custom'

export type ReportRange = {
  period: ReportPeriod
  // Inclusive local dates (YYYY-MM-DD) in the report's time zone.
  startDate: string
  endDate: string
  // The instants the database is asked about: [start, end).
  start: string
  end: string
  timeZone: string
}

export type ReportMember = {
  userId: string
  displayName: string
  avatarUrl: string | null
  role: WorkspaceRole
  focusSeconds: number
  tasksWorked: number
  tasksCompleted: number
  tasksCreated: number
  sessionSeconds: number
  breakSeconds: number
  sessionCount: number
}

export type ReportDay = {
  day: string
  userId: string
  focusSeconds: number
  tasksCompleted: number
}

export type ReportTask = {
  taskId: string
  userId: string
  title: string
  status: string | null
  goalName: string | null
  focusSeconds: number
  completed: boolean
}

export type WorkspaceReport = {
  workspaceId: string
  start: string
  end: string
  timeZone: string
  generatedAt: string
  members: ReportMember[]
  daily: ReportDay[]
  tasks: ReportTask[]
}

const num = (value: unknown) => {
  const n = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(n) ? n : 0
}
const str = (value: unknown) => (typeof value === 'string' ? value : '')
const nullableStr = (value: unknown) =>
  typeof value === 'string' && value !== '' ? value : null
const list = (value: unknown): Record<string, unknown>[] =>
  Array.isArray(value)
    ? value.filter(
        (item): item is Record<string, unknown> =>
          !!item && typeof item === 'object',
      )
    : []

export function parseWorkspaceReport(raw: unknown): WorkspaceReport | null {
  if (!raw || typeof raw !== 'object') return null
  const record = raw as Record<string, unknown>
  return {
    workspaceId: str(record.workspace_id),
    start: str(record.start),
    end: str(record.end),
    timeZone: str(record.timezone) || 'UTC',
    generatedAt: str(record.generated_at),
    members: list(record.members).map(m => ({
      userId: str(m.user_id),
      displayName: str(m.display_name) || 'Member',
      avatarUrl: nullableStr(m.avatar_url),
      role: m.role === 'owner' || m.role === 'admin' ? m.role : 'member',
      focusSeconds: num(m.focus_seconds),
      tasksWorked: num(m.tasks_worked),
      tasksCompleted: num(m.tasks_completed),
      tasksCreated: num(m.tasks_created),
      sessionSeconds: num(m.session_seconds),
      breakSeconds: num(m.break_seconds),
      sessionCount: num(m.session_count),
    })),
    daily: list(record.daily).map(d => ({
      day: str(d.day),
      userId: str(d.user_id),
      focusSeconds: num(d.focus_seconds),
      tasksCompleted: num(d.tasks_completed),
    })),
    tasks: list(record.tasks).map(t => ({
      taskId: str(t.task_id),
      userId: str(t.user_id),
      title: str(t.title) || 'Untitled task',
      status: nullableStr(t.status),
      goalName: nullableStr(t.goal_name),
      focusSeconds: num(t.focus_seconds),
      completed: t.completed === true,
    })),
  }
}

// ── dates ───────────────────────────────────────────────────────────────────

type LocalDate = { year: number; month: number; day: number }

const pad = (n: number) => String(n).padStart(2, '0')

export function formatLocalDate({ year, month, day }: LocalDate) {
  return `${year}-${pad(month)}-${pad(day)}`
}

export function parseLocalDate(value: string): LocalDate | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!match) return null
  const [year, month, day] = match.slice(1).map(Number)
  const check = new Date(Date.UTC(year, month - 1, day))
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null
  }
  return { year, month, day }
}

export function addDays(date: LocalDate, delta: number): LocalDate {
  const d = new Date(Date.UTC(date.year, date.month - 1, date.day + delta))
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
  }
}

// 0 = Monday ... 6 = Sunday (weeks start on Monday).
function weekdayIndex(date: LocalDate) {
  const sunday0 = new Date(
    Date.UTC(date.year, date.month - 1, date.day),
  ).getUTCDay()
  return (sunday0 + 6) % 7
}

export function todayIn(timeZone: string, now = new Date()): LocalDate {
  const parts = partsInZone(now, timeZone)
  return { year: parts.year, month: parts.month, day: parts.day }
}

export function dayCount(startDate: string, endDate: string) {
  const a = parseLocalDate(startDate)
  const b = parseLocalDate(endDate)
  if (!a || !b) return 0
  return (
    Math.round(
      (Date.UTC(b.year, b.month - 1, b.day) -
        Date.UTC(a.year, a.month - 1, a.day)) /
        86_400_000,
    ) + 1
  )
}

export const MAX_REPORT_DAYS = 93

// The range for a period that contains `anchor` (a local date), e.g. the week
// (Monday-Sunday) or calendar month around it. `custom` uses the two dates
// as given (swapped if reversed, capped at MAX_REPORT_DAYS).
export function reportRange(
  period: ReportPeriod,
  anchor: LocalDate,
  timeZone: string,
  customEnd?: LocalDate,
): ReportRange {
  let first: LocalDate
  let last: LocalDate
  if (period === 'day') {
    first = anchor
    last = anchor
  } else if (period === 'week') {
    first = addDays(anchor, -weekdayIndex(anchor))
    last = addDays(first, 6)
  } else if (period === 'month') {
    first = { year: anchor.year, month: anchor.month, day: 1 }
    last = addDays(
      anchor.month === 12
        ? { year: anchor.year + 1, month: 1, day: 1 }
        : { year: anchor.year, month: anchor.month + 1, day: 1 },
      -1,
    )
  } else {
    const end = customEnd ?? anchor
    const [a, b] =
      formatLocalDate(anchor) <= formatLocalDate(end)
        ? [anchor, end]
        : [end, anchor]
    first = a
    last = b
    if (dayCount(formatLocalDate(a), formatLocalDate(b)) > MAX_REPORT_DAYS) {
      last = addDays(a, MAX_REPORT_DAYS - 1)
    }
  }
  const afterLast = addDays(last, 1)
  return {
    period,
    startDate: formatLocalDate(first),
    endDate: formatLocalDate(last),
    start: zonedTimeToInstant(
      first.year,
      first.month,
      first.day,
      0,
      0,
      0,
      timeZone,
    ).toISOString(),
    end: zonedTimeToInstant(
      afterLast.year,
      afterLast.month,
      afterLast.day,
      0,
      0,
      0,
      timeZone,
    ).toISOString(),
    timeZone,
  }
}

// The same-length range just before / after (prev/next arrows).
export function shiftRange(range: ReportRange, direction: -1 | 1): ReportRange {
  const start = parseLocalDate(range.startDate)!
  const end = parseLocalDate(range.endDate)!
  if (range.period === 'month') {
    const anchor = direction === -1 ? addDays(start, -1) : addDays(end, 1)
    return reportRange('month', anchor, range.timeZone)
  }
  const length = dayCount(range.startDate, range.endDate)
  const first = addDays(start, direction * length)
  if (range.period === 'custom') {
    return reportRange(
      'custom',
      first,
      range.timeZone,
      addDays(first, length - 1),
    )
  }
  return reportRange(range.period, first, range.timeZone)
}

// Every local date in the range, for chart axes.
export function rangeDays(range: ReportRange): string[] {
  const start = parseLocalDate(range.startDate)
  if (!start) return []
  const days: string[] = []
  const count = dayCount(range.startDate, range.endDate)
  for (let i = 0; i < count; i++) days.push(formatLocalDate(addDays(start, i)))
  return days
}

const MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
]
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

export function shortDayLabel(value: string, withWeekday = false) {
  const date = parseLocalDate(value)
  if (!date) return value
  const label = `${MONTHS[date.month - 1]} ${date.day}`
  return withWeekday ? `${WEEKDAYS[weekdayIndex(date)]} ${label}` : label
}

export function rangeLabel(range: ReportRange) {
  const start = parseLocalDate(range.startDate)
  const end = parseLocalDate(range.endDate)
  if (!start || !end) return ''
  if (range.period === 'day')
    return shortDayLabel(range.startDate, true) + `, ${start.year}`
  if (range.period === 'month')
    return `${MONTHS[start.month - 1]} ${start.year}`
  const sameYear = start.year === end.year
  return `${shortDayLabel(range.startDate)}${sameYear ? '' : `, ${start.year}`} – ${shortDayLabel(range.endDate)}, ${end.year}`
}

// How the AI talks about the range ("today", "this week", ...).
export function periodPhrase(range: ReportRange, today: LocalDate) {
  const todayStr = formatLocalDate(today)
  const containsToday = range.startDate <= todayStr && todayStr <= range.endDate
  if (range.period === 'day') {
    if (containsToday) return 'today'
    if (range.startDate === formatLocalDate(addDays(today, -1))) {
      return 'yesterday'
    }
    return `on ${shortDayLabel(range.startDate, true)}`
  }
  if (range.period === 'week') return containsToday ? 'this week' : 'that week'
  if (range.period === 'month')
    return containsToday ? 'this month' : 'that month'
  return 'over these dates'
}

// ── duration ────────────────────────────────────────────────────────────────

export function formatDuration(seconds: number) {
  const safe = Math.max(0, Math.floor(seconds))
  const hours = Math.floor(safe / 3600)
  const minutes = Math.floor((safe % 3600) / 60)
  if (hours === 0) return `${minutes}m`
  return minutes === 0 ? `${hours}h` : `${hours}h ${minutes}m`
}

export function hoursValue(seconds: number) {
  return Math.round((seconds / 3600) * 10) / 10
}

// ── totals ──────────────────────────────────────────────────────────────────

export function reportTotals(report: WorkspaceReport) {
  return report.members.reduce(
    (sum, m) => ({
      focusSeconds: sum.focusSeconds + m.focusSeconds,
      tasksCompleted: sum.tasksCompleted + m.tasksCompleted,
      sessionSeconds: sum.sessionSeconds + m.sessionSeconds,
      activeMembers:
        sum.activeMembers +
        (m.focusSeconds > 0 || m.tasksCompleted > 0 || m.sessionSeconds > 0
          ? 1
          : 0),
    }),
    { focusSeconds: 0, tasksCompleted: 0, sessionSeconds: 0, activeMembers: 0 },
  )
}

// One row per day with a key per member (seconds -> hours), for a stacked
// bar chart.
export function dailyFocusSeries(report: WorkspaceReport, range: ReportRange) {
  const byDay = new Map<string, Record<string, number>>()
  for (const d of report.daily) {
    const row = byDay.get(d.day) ?? {}
    row[d.userId] = (row[d.userId] ?? 0) + d.focusSeconds
    byDay.set(d.day, row)
  }
  return rangeDays(range).map(day => {
    const row = byDay.get(day) ?? {}
    const out: Record<string, number | string> = { day }
    for (const m of report.members)
      out[m.userId] = hoursValue(row[m.userId] ?? 0)
    return out
  })
}

// ── export ──────────────────────────────────────────────────────────────────

function csvCell(value: string | number | boolean | null | undefined) {
  if (value === null || value === undefined) return ''
  const text = String(value)
  // Neutralise spreadsheet formulas (=, +, -, @ at the start) -- the titles
  // are user-written.
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}

function csvRows(rows: (string | number | boolean | null | undefined)[][]) {
  return rows.map(row => row.map(csvCell).join(',')).join('\r\n')
}

// A single CSV with three sections -- the summary per member, each member's
// tasks, and each member's days -- so one file answers "who worked on what,
// and how much". Hours are decimal so a spreadsheet can sum them.
export function reportToCsv(
  report: WorkspaceReport,
  range: ReportRange,
  workspaceName: string,
) {
  const names = new Map(report.members.map(m => [m.userId, m.displayName]))
  const hours = (seconds: number) => (seconds / 3600).toFixed(2)
  const summary = csvRows([
    ['OnTask report', workspaceName],
    ['From', range.startDate, 'To', range.endDate, 'Time zone', range.timeZone],
    [],
    [
      'Member',
      'Role',
      'Focused hours',
      'Tasks completed',
      'Tasks worked on',
      'Tasks created',
      'Hours at work (sessions)',
      'Break hours',
      'Work sessions',
    ],
    ...report.members.map(m => [
      m.displayName,
      m.role,
      hours(m.focusSeconds),
      m.tasksCompleted,
      m.tasksWorked,
      m.tasksCreated,
      hours(m.sessionSeconds),
      hours(m.breakSeconds),
      m.sessionCount,
    ]),
  ])
  const tasks = csvRows([
    [
      'Member',
      'Task',
      'Goal',
      'Focused hours',
      'Completed in range',
      'Current status',
    ],
    ...report.tasks.map(t => [
      names.get(t.userId) ?? 'Member',
      t.title,
      t.goalName,
      hours(t.focusSeconds),
      t.completed ? 'yes' : 'no',
      t.status,
    ]),
  ])
  const days = csvRows([
    ['Date', 'Member', 'Focused hours', 'Tasks completed'],
    ...report.daily
      .filter(d => d.focusSeconds > 0 || d.tasksCompleted > 0)
      .map(d => [
        d.day,
        names.get(d.userId) ?? 'Member',
        hours(d.focusSeconds),
        d.tasksCompleted,
      ]),
  ])
  return `${summary}\r\n\r\n${tasks}\r\n\r\n${days}\r\n`
}

export function reportFileName(workspaceName: string, range: ReportRange) {
  const slug =
    workspaceName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'workspace'
  return range.startDate === range.endDate
    ? `ontask-${slug}-${range.startDate}.csv`
    : `ontask-${slug}-${range.startDate}-to-${range.endDate}.csv`
}

// ── facts for the AI insights ───────────────────────────────────────────────

export type WorkloadLevel = 'none' | 'light' | 'steady' | 'heavy' | 'very_heavy'

// Per-day focus thresholds (seconds), so a month and a day are judged alike.
function focusLevel(seconds: number, days: number): WorkloadLevel {
  const perDay = seconds / Math.max(1, days)
  if (perDay <= 0) return 'none'
  if (perDay < 1.5 * 3600) return 'light'
  if (perDay < 4 * 3600) return 'steady'
  if (perDay < 6.5 * 3600) return 'heavy'
  return 'very_heavy'
}

function countLevel(count: number, days: number): WorkloadLevel {
  const perDay = count / Math.max(1, days)
  if (count <= 0) return 'none'
  if (perDay < 1) return 'light'
  if (perDay < 2.5) return 'steady'
  if (perDay < 4) return 'heavy'
  return 'very_heavy'
}

function parallelLevel(tasksWorked: number, days: number): WorkloadLevel {
  // Several different tasks touched per day reads as juggling.
  const perDay = tasksWorked / Math.max(1, Math.min(days, 5))
  if (tasksWorked <= 0) return 'none'
  if (perDay < 2) return 'light'
  if (perDay < 3.5) return 'steady'
  if (perDay < 5) return 'heavy'
  return 'very_heavy'
}

export type InsightMemberFacts = {
  user_id: string
  display_name: string
  focus_level: WorkloadLevel
  completed_level: WorkloadLevel
  parallel_level: WorkloadLevel
  trend: 'new' | 'up' | 'flat' | 'down'
  top_focus: boolean
  top_completions: boolean
  completed_titles: string[]
}

// `days`: how many days the report covers (thresholds are per day).
export function insightFacts(
  report: WorkspaceReport,
  days: number,
  previous: WorkspaceReport | null,
): InsightMemberFacts[] {
  const maxFocus = Math.max(0, ...report.members.map(m => m.focusSeconds))
  const maxDone = Math.max(0, ...report.members.map(m => m.tasksCompleted))
  const before = new Map(
    (previous?.members ?? []).map(m => [m.userId, m.focusSeconds]),
  )
  return report.members.map(m => {
    const prior = before.get(m.userId)
    const trend: InsightMemberFacts['trend'] =
      prior === undefined
        ? 'new'
        : m.focusSeconds > prior * 1.2 + 600
          ? 'up'
          : m.focusSeconds < prior * 0.8 - 600
            ? 'down'
            : 'flat'
    return {
      user_id: m.userId,
      display_name: m.displayName,
      focus_level: focusLevel(m.focusSeconds, days),
      completed_level: countLevel(m.tasksCompleted, days),
      parallel_level: parallelLevel(m.tasksWorked, days),
      trend,
      top_focus: maxFocus > 0 && m.focusSeconds === maxFocus,
      top_completions: maxDone > 0 && m.tasksCompleted === maxDone,
      completed_titles: report.tasks
        .filter(t => t.userId === m.userId && t.completed)
        .slice(0, 3)
        .map(t => t.title),
    }
  })
}

export type Insight = {
  userId: string | null
  kind: 'praise' | 'workload' | 'fun' | 'team'
  text: string
}

// What can be said for certain when the AI service isn't configured or can't be
// reached (the service has lines of its own). Each line names what the person
// did, so no two people get the same one.
export function ruleInsights(
  facts: InsightMemberFacts[],
  phrase: string,
): Insight[] {
  const first = (name: string) => name.trim().split(/\s+/)[0] || 'Someone'
  const out: Insight[] = []
  const isOnlyTop = facts.filter(f => f.top_focus).length === 1
  for (const f of facts) {
    const name = first(f.display_name)
    const [one, two] = f.completed_titles.map(title => `“${title}”`)
    if (one) {
      out.push({
        userId: f.user_id,
        kind: 'praise',
        text: `${name} finished ${two ? `${one} and ${two}` : one} ${phrase}.`,
      })
    } else if (f.top_focus && isOnlyTop && f.focus_level !== 'light') {
      out.push({
        userId: f.user_id,
        kind: 'praise',
        text: `${name} spent the most focused time on the team ${phrase}.`,
      })
    }
    if (f.parallel_level === 'heavy' || f.parallel_level === 'very_heavy') {
      out.push({
        userId: f.user_id,
        kind: 'workload',
        text: `${name} worked on many different tasks ${phrase}. Could somebody take one over?`,
      })
    }
  }
  if (out.length === 0) {
    out.push({
      userId: null,
      kind: 'team',
      text: `No task was finished ${phrase}.`,
    })
  }
  return out.slice(0, 6)
}
