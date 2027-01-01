import { eventHref } from '@/lib/events'
import {
  PERSONAL_WORKSPACE_NAME,
  PERSONAL_WORKSPACE_PATH,
  PERSONAL_WORKSPACE_SLUG,
  workspacePath,
} from '@/lib/workspaces'
import { WorkspaceSection, sectionsOf } from '@/lib/workspaceSections'
import type { Workspace } from '@/types/workspace'

// What Ctrl+K lists. Tasks, Goals, events and ideas are found by the database
// (search_my_workspaces); pages, workspaces and actions are matched here.

export type PaletteWorkspace = Pick<
  Workspace,
  'id' | 'name' | 'slug' | 'type' | 'accent' | 'eventsEnabled' | 'aiEnabled'
>

export type FoundRow = {
  kind: 'task' | 'goal' | 'event' | 'idea' | 'project'
  id: string
  title: string
  status: string
  goal_id: string | null
  goal_name: string | null
  workspace_id: string
  workspace_name: string
  workspace_slug: string
  workspace_type: Workspace['type']
  workspace_accent: string
}

// Something in the text of the work rather than its title (search_my_content).
export type ContentRow = {
  kind: 'person' | 'file' | 'note' | 'message'
  id: string
  title: string
  detail: string | null
  // The conversation of a message, the task of a note or file.
  target_id: string | null
  project_id: string | null
} & Pick<
  FoundRow,
  | 'workspace_id'
  | 'workspace_name'
  | 'workspace_slug'
  | 'workspace_type'
  | 'workspace_accent'
>

// An action that first asks which workspace.
export type PaletteStep = 'add' | 'switch'

export type PaletteEntry = {
  key: string
  kind:
    | FoundRow['kind']
    | ContentRow['kind']
    | 'page'
    | 'workspace'
    | 'ask'
    | PaletteStep
  label: string
  // Where it is; empty when there is nothing to say.
  detail: string
  accent?: string
  // For a page, which one.
  section?: WorkspaceSection
} & (
  | { href: string }
  | { step: PaletteStep }
  // Opens Ask OnTask, with this question if there is one.
  | { ask: string }
)

const GO_TO_LIMIT = 5

const wordsOf = (text: string) =>
  text.toLowerCase().split(/\s+/).filter(Boolean)
const nameOf = (workspace: Pick<Workspace, 'type' | 'name'>) =>
  workspace.type === 'personal' ? PERSONAL_WORKSPACE_NAME : workspace.name

// The database's rule: every word is somewhere in the title. Used on the answer
// to an earlier query, so what is listed always fits what is typed.
export const fitsTitle = (title: string, query: string) =>
  wordsOf(query).every(word => title.toLowerCase().includes(word))

// Every word typed starts a word of the text.
const fitsWords = (text: string, query: string) => {
  const words = wordsOf(text)
  return wordsOf(query).every(typed =>
    words.some(word => word.startsWith(typed)),
  )
}

// The one you are in first, then the Personal Workspace, then by name.
const inOrder = (
  workspaces: PaletteWorkspace[],
  currentId: string | undefined,
) =>
  [...workspaces].sort(
    (a, b) =>
      Number(b.id === currentId) - Number(a.id === currentId) ||
      Number(b.type === 'personal') - Number(a.type === 'personal') ||
      a.name.localeCompare(b.name),
  )

const workspaceEntry = (
  workspace: PaletteWorkspace,
  href = workspacePath(workspace),
): PaletteEntry => ({
  key: `workspace-${workspace.id}`,
  kind: 'workspace',
  label: nameOf(workspace),
  detail: '',
  accent: workspace.accent,
  href,
})

const MINE: { section: 'today' | 'my-work'; label: string }[] = [
  { section: 'today', label: 'Today' },
  { section: 'my-work', label: 'All my tasks' },
]

// Pages, workspaces and actions. With nothing typed, the few always at hand.
export function goToEntries(
  query: string,
  workspaces: PaletteWorkspace[],
  currentId?: string,
): PaletteEntry[] {
  // Listed before the workspaces are known: these are the same for everyone.
  const mine = MINE.map(({ section, label }): PaletteEntry => ({
    key: `page-${section}`,
    kind: 'page',
    section,
    label,
    detail: '',
    href: `${PERSONAL_WORKSPACE_PATH}/${section}`,
  }))
  const add: PaletteEntry = {
    key: 'add',
    kind: 'add',
    label: 'Add a task',
    detail: '',
    step: 'add',
  }
  const others = workspaces.filter(w => w.id !== currentId)
  const change: PaletteEntry[] = others.length
    ? [
        {
          key: 'switch',
          kind: 'switch',
          label: 'Switch workspace',
          detail: '',
          step: 'switch',
        },
      ]
    : []
  if (!query.trim()) return [...mine, add, ...change]

  const ordered = inOrder(workspaces, currentId)
  const pages = ordered.flatMap(workspace =>
    sectionsOf({
      isPersonal: workspace.type === 'personal',
      eventsOff: workspace.type === 'shared' && !workspace.eventsEnabled,
    })
      .filter(section => !section.personalOnly)
      .map((section): PaletteEntry => ({
        key: `page-${workspace.id}-${section.id}`,
        kind: 'page',
        section: section.id,
        label: section.label,
        detail: nameOf(workspace),
        accent: workspace.accent,
        href:
          section.id === 'overview'
            ? workspacePath(workspace)
            : `${workspacePath(workspace)}/${section.id}`,
      })),
  )
  const found = [
    ...mine.filter(page => fitsWords(page.label, query)),
    ...(fitsWords('add a new task create', query) ? [add] : []),
    ...ordered
      .filter(workspace => fitsWords(nameOf(workspace), query))
      .map(workspace => workspaceEntry(workspace)),
    ...change.filter(entry => fitsWords(entry.label, query)),
    // "acme rep" is Reports in Acme; "acme" alone is not every page of it.
    ...pages.filter(
      page =>
        fitsWords(`${page.label} ${page.detail}`, query) &&
        wordsOf(query).some(word => fitsWords(page.label, word)),
    ),
  ]
  const typed = wordsOf(query).join(' ')
  const startsWithIt = (entry: PaletteEntry) =>
    entry.label.toLowerCase().startsWith(typed)
  return [
    ...found.filter(startsWithIt),
    ...found.filter(entry => !startsWithIt(entry)),
  ].slice(0, GO_TO_LIMIT)
}

// Ask OnTask, about the workspace on screen: what is typed may be a question.
export function askEntries(
  query: string,
  workspaces: PaletteWorkspace[],
  currentId?: string,
): PaletteEntry[] {
  const current = workspaces.find(w => w.id === currentId)
  if (!current?.aiEnabled) return []
  const question = query.trim()
  return [
    {
      key: 'ask',
      kind: 'ask',
      label: question ? `Ask “${question}”` : 'Ask OnTask a question',
      detail: nameOf(current),
      ask: question,
    },
  ]
}

// The workspaces to pick from, after "Add a task" or "Switch workspace".
export const chooseEntries = (
  step: PaletteStep,
  query: string,
  workspaces: PaletteWorkspace[],
  currentId?: string,
): PaletteEntry[] =>
  inOrder(workspaces, currentId)
    .filter(
      workspace =>
        fitsWords(nameOf(workspace), query) &&
        !(step === 'switch' && workspace.id === currentId),
    )
    .map(workspace =>
      workspaceEntry(
        workspace,
        step === 'add' ? `${workspacePath(workspace)}/tasks?new` : undefined,
      ),
    )

const OVER: Record<string, string> = {
  'task-completed': 'Done',
  'task-skipped': 'Skipped',
  'goal-completed': 'Completed',
  'goal-archived': 'Archived',
  'idea-completed': 'Completed',
  'project-completed': 'Completed',
  'project-archived': 'Archived',
}

export function foundEntry(row: FoundRow): PaletteEntry {
  const slug =
    row.workspace_type === 'personal'
      ? PERSONAL_WORKSPACE_SLUG
      : row.workspace_slug
  const base = workspacePath({ slug })
  const hrefs = {
    task: `${base}/tasks?task=${row.id}`,
    goal: `${base}?goal=${row.id}`,
    event: eventHref(slug, row.id),
    idea: `${base}/ideas?idea=${row.id}`,
    project: `${base}/projects/${row.id}`,
  }
  return {
    key: `${row.kind}-${row.id}`,
    kind: row.kind,
    label: row.title,
    detail: [
      OVER[`${row.kind}-${row.status}`],
      row.kind === 'task' ? row.goal_name : null,
      nameOf({ type: row.workspace_type, name: row.workspace_name }),
    ]
      .filter(Boolean)
      .join(' · '),
    accent: row.workspace_accent,
    href: hrefs[row.kind],
  }
}

export function contentEntry(row: ContentRow): PaletteEntry {
  const base = workspacePath({
    slug:
      row.workspace_type === 'personal'
        ? PERSONAL_WORKSPACE_SLUG
        : row.workspace_slug,
  })
  const task = row.target_id && `${base}/tasks?task=${row.target_id}`
  const hrefs: Record<ContentRow['kind'], string> = {
    person: `${base}/members`,
    note: task || base,
    message: `${base}/messages?c=${row.target_id}&m=${row.id}`,
    file:
      task ||
      (row.project_id ? `${base}/projects/${row.project_id}` : `${base}?files`),
  }
  return {
    key: `${row.kind}-${row.workspace_id}-${row.id}`,
    kind: row.kind,
    label: row.title,
    detail: [
      row.detail,
      nameOf({ type: row.workspace_type, name: row.workspace_name }),
    ]
      .filter(Boolean)
      .join(' · '),
    accent: row.workspace_accent,
    href: hrefs[row.kind],
  }
}
