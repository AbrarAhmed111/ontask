import { LocalFile, localFile } from '@/lib/messages/files'

// What was typed and not sent, while the tab is open. Shared by the Inbox and
// the floating windows, so going from one to the other loses nothing.
export type DraftState = {
  text: string
  files: LocalFile[]
  // Who was picked from the suggestions, by the name that stands in the text.
  mentions: Record<string, string>
  replyToId: string | null
}

export const EMPTY_DRAFT: DraftState = {
  text: '',
  files: [],
  mentions: {},
  replyToId: null,
}

const drafts = new Map<string, DraftState>()
const listeners = new Set<() => void>()

export const subscribeToDrafts = (listener: () => void) => {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

// What waits to be sent, in a few words, for the list. Empty when nothing does:
// a reply that was only started says nothing.
export function draftPreview(key: string): string {
  const draft = drafts.get(key)
  if (!draft) return ''
  const text = draft.text.trim().replace(/\s+/g, ' ').slice(0, 120)
  if (text) return text
  const { length } = draft.files
  return length === 0 ? '' : length === 1 ? '1 file' : `${length} files`
}

export const loadDraft = (key: string) => drafts.get(key) ?? EMPTY_DRAFT

export function saveDraft(key: string, draft: DraftState) {
  if (!draft.text && draft.files.length === 0 && !draft.replyToId)
    drafts.delete(key)
  else drafts.set(key, draft)
  listeners.forEach(listener => listener())
}

// A message that was taken back, in the field again. What was written there
// since stays, below it.
export function withTakenBack(
  draft: DraftState,
  taken: DraftState,
): DraftState {
  return {
    text: [taken.text, draft.text].filter(text => text.trim()).join('\n'),
    // Under other names: those of before are being removed.
    files: [
      ...taken.files.map(({ file, duration }) => localFile(file, duration)),
      ...draft.files,
    ],
    mentions: { ...taken.mentions, ...draft.mentions },
    replyToId: draft.replyToId ?? taken.replyToId,
  }
}

// The "@" that is being typed at the caret, and what follows it.
export function mentionAt(
  text: string,
  caret: number,
): { from: number; query: string } | null {
  const match = text
    .slice(0, caret)
    .match(/(?:^|[\s(])@([\p{L}\p{N}._'’-]*(?: [\p{L}\p{N}._'’-]*)?)$/u)
  if (!match) return null
  return { from: caret - match[1].length - 1, query: match[1] }
}

// The people whose name still stands in the text.
export function mentionsIn(
  text: string,
  picked: Record<string, string>,
): { ids: string[]; all: boolean } {
  const isThere = (name: string) => {
    let at = text.indexOf(`@${name}`)
    while (at !== -1) {
      const after = text[at + name.length + 1]
      if (!after || !/[\p{L}\p{N}]/u.test(after)) return true
      at = text.indexOf(`@${name}`, at + 1)
    }
    return false
  }
  const ids = Object.entries(picked)
    .filter(([name]) => isThere(name))
    .map(([, id]) => id)
  return { ids: [...new Set(ids)], all: isThere('everyone') }
}
