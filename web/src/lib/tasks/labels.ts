import type { LabelColor, WorkspaceLabel } from '@/types/workspace'

// How a workspace's labels look and which names are allowed. The database
// stores a palette key, never a colour value
// (supabase/migrations/20261224180000_task_planning.sql).

export const LABEL_NAME_MAX = 30

export const LABEL_COLORS: LabelColor[] = [
  'blue',
  'green',
  'amber',
  'red',
  'violet',
  'teal',
  'pink',
  'orange',
  'gray',
]

export const LABEL_COLOR_NAMES: Record<LabelColor, string> = {
  gray: 'Gray',
  red: 'Red',
  orange: 'Orange',
  amber: 'Yellow',
  green: 'Green',
  teal: 'Teal',
  blue: 'Blue',
  violet: 'Purple',
  pink: 'Pink',
}

const CHIP: Record<LabelColor, string> = {
  gray: 'bg-slate-100 text-slate-700',
  red: 'bg-red-50 text-red-700',
  orange: 'bg-orange-50 text-orange-700',
  amber: 'bg-amber-50 text-amber-800',
  green: 'bg-emerald-50 text-emerald-700',
  teal: 'bg-teal-50 text-teal-700',
  blue: 'bg-sky-50 text-sky-700',
  violet: 'bg-violet-50 text-violet-700',
  pink: 'bg-pink-50 text-pink-700',
}

const DOT: Record<LabelColor, string> = {
  gray: 'bg-slate-400',
  red: 'bg-red-500',
  orange: 'bg-orange-500',
  amber: 'bg-amber-400',
  green: 'bg-emerald-500',
  teal: 'bg-teal-500',
  blue: 'bg-sky-500',
  violet: 'bg-violet-500',
  pink: 'bg-pink-500',
}

export type LabelRow = {
  id: string
  workspace_id: string
  name: string
  color: LabelColor
  created_by: string | null
  created_at: string
}

export function rowToLabel(row: LabelRow): WorkspaceLabel {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    name: row.name,
    color: row.color,
    createdBy: row.created_by,
    createdAt: row.created_at,
  }
}

// A colour this version doesn't know (from a newer one) is drawn gray.
export function labelChipClass(color: string): string {
  return CHIP[color as LabelColor] ?? CHIP.gray
}

export function labelDotClass(color: string): string {
  return DOT[color as LabelColor] ?? DOT.gray
}

// The least used colour, so labels created in a row look different.
export function nextLabelColor(
  labels: Pick<WorkspaceLabel, 'color'>[],
): LabelColor {
  const uses = (color: LabelColor) =>
    labels.filter(label => label.color === color).length
  return LABEL_COLORS.reduce((best, color) =>
    uses(color) < uses(best) ? color : best,
  )
}

export function sortLabels(labels: WorkspaceLabel[]): WorkspaceLabel[] {
  return [...labels].sort((a, b) =>
    a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }),
  )
}

// What is wrong with a name, or null. `exceptId` is the label being renamed.
export function labelNameProblem(
  name: string,
  labels: Pick<WorkspaceLabel, 'id' | 'name'>[],
  exceptId?: string,
): string | null {
  const wanted = name.trim()
  if (!wanted) return 'Give the label a name.'
  if (wanted.length > LABEL_NAME_MAX)
    return `Keep it to ${LABEL_NAME_MAX} characters.`
  return labels.some(
    label =>
      label.id !== exceptId &&
      label.name.toLowerCase() === wanted.toLowerCase(),
  )
    ? `There is already a label called “${wanted}”.`
    : null
}
