// The floating messenger: which conversations have a window, and which of those
// are folded down to their title. Kept for the tab, per person and workspace, so
// a reload finds them where they were; only ids are kept, never what was said.

export type ChatWindowState = { id: string; minimized: boolean }

export const MAX_WINDOWS = 4

// The newest is the last, next to the button.
export function openWindow(
  windows: ChatWindowState[],
  id: string,
): ChatWindowState[] {
  if (windows.some(w => w.id === id))
    return windows.map(w => (w.id === id ? { ...w, minimized: false } : w))
  return [...windows, { id, minimized: false }].slice(-MAX_WINDOWS)
}

export const closeWindow = (windows: ChatWindowState[], id: string) =>
  windows.filter(w => w.id !== id)

export const minimizeWindow = (
  windows: ChatWindowState[],
  id: string,
  minimized: boolean,
) => windows.map(w => (w.id === id ? { ...w, minimized } : w))

const WINDOW = 336
const FOLDED = 208
const LAUNCHER = 88
const LIST = 372

// The ones that fit next to each other, the newest first to stay.
export function windowsThatFit(
  windows: ChatWindowState[],
  width: number,
  listOpen: boolean,
): ChatWindowState[] {
  let room = width - LAUNCHER - (listOpen ? LIST : 0)
  const shown: ChatWindowState[] = []
  for (const w of [...windows].reverse()) {
    room -= w.minimized ? FOLDED : WINDOW
    if (room < 0 && shown.length > 0) break
    shown.unshift(w)
  }
  return shown
}

const key = (workspaceId: string, userId: string) =>
  `ontask:chat-windows:${userId}:${workspaceId}`

export function loadWindows(
  workspaceId: string,
  userId: string,
): ChatWindowState[] {
  try {
    const stored: unknown = JSON.parse(
      window.sessionStorage.getItem(key(workspaceId, userId)) ?? '[]',
    )
    return Array.isArray(stored)
      ? stored
          .filter(
            (w): w is ChatWindowState =>
              typeof w?.id === 'string' && typeof w?.minimized === 'boolean',
          )
          .slice(-MAX_WINDOWS)
      : []
  } catch {
    return []
  }
}

export function saveWindows(
  workspaceId: string,
  userId: string,
  windows: ChatWindowState[],
) {
  try {
    window.sessionStorage.setItem(
      key(workspaceId, userId),
      JSON.stringify(windows),
    )
  } catch {
    // Private mode: they last as long as the page.
  }
}
