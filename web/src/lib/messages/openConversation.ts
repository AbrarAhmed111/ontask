// The conversations on screen (the Inbox and any number of floating windows), so
// that their messages do not also pop up, ring or toast while they are read.
// Counted: the same one can be open in two places.
const open = new Map<string, number>()
// Set while the person asked not to be disturbed.
let quiet = false

export function showConversation(id: string): () => void {
  open.set(id, (open.get(id) ?? 0) + 1)
  return () => {
    const left = (open.get(id) ?? 1) - 1
    if (left > 0) open.set(id, left)
    else open.delete(id)
  }
}

export function setChatQuiet(value: boolean) {
  quiet = value
}

export function isBeingRead(
  entityType: string | null | undefined,
  entityId: string | null | undefined,
): boolean {
  if (entityType !== 'conversation') return false
  return (
    quiet ||
    (Boolean(entityId) &&
      open.has(entityId!) &&
      typeof document !== 'undefined' &&
      document.visibilityState === 'visible' &&
      document.hasFocus())
  )
}
