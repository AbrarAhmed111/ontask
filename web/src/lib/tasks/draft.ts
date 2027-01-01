import { escapeText } from '@/lib/richText'
import type { TaskFormValues } from '@/types'

// A task begun somewhere else, such as from a chat message, for the Tasks page
// to open its form with. Handed over on this device rather than in the address,
// which ends up in the browser's history and in logs.

const KEY = 'ontask-new-task'
const NAME_MAX = 120

type Draft = Pick<TaskFormValues, 'name' | 'description'>

// The first line is the name; the whole text is the description if there is
// more to it than the name says.
export function draftFromText(text: string): Draft {
  const body = text.trim()
  const firstLine = body.split('\n', 1)[0].trim()
  const name =
    firstLine.length > NAME_MAX
      ? `${firstLine.slice(0, NAME_MAX - 1).trimEnd()}…`
      : firstLine
  return {
    name,
    description:
      name === body
        ? ''
        : body
            .split('\n')
            .map(line => `<p>${escapeText(line)}</p>`)
            .join(''),
  }
}

export function keepTaskDraft(draft: Draft) {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(draft))
  } catch {
    // Without storage the form opens empty.
  }
}

// Once: the next "Add a task" starts empty again.
export function takeTaskDraft(): Draft | undefined {
  try {
    const kept = sessionStorage.getItem(KEY)
    sessionStorage.removeItem(KEY)
    const draft = kept ? (JSON.parse(kept) as Draft) : null
    return typeof draft?.name === 'string' &&
      typeof draft.description === 'string'
      ? { name: draft.name, description: draft.description }
      : undefined
  } catch {
    return undefined
  }
}
