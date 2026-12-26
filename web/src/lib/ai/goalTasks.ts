import type { TaskPriority } from '@/types/workspace'

export const MAX_WISH = 300

// A task the AI suggests for a Goal. Nothing is added until somebody picks it.
export type SuggestedTask = {
  title: string
  note: string
  priority: TaskPriority | null
}

const PRIORITIES = ['low', 'medium', 'high']

export const readSuggestions = (value: unknown): SuggestedTask[] =>
  (Array.isArray(value) ? value : []).flatMap(item => {
    const { title, note, priority } = (item ?? {}) as Record<string, unknown>
    return typeof title === 'string' && title.trim()
      ? [
          {
            title: title.trim(),
            note: typeof note === 'string' ? note.trim() : '',
            priority: PRIORITIES.includes(priority as string)
              ? (priority as TaskPriority)
              : null,
          },
        ]
      : []
  })
