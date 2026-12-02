'use client'

import type { TaskViewer } from '@/hooks/useTaskPresence'

// One short line saying who else has this task open and what they are doing.
// Renders nothing when nobody else is here.
export function TaskPresenceLine({ viewers }: { viewers: TaskViewer[] }) {
  if (viewers.length === 0) return null
  const phrases = viewers.map(viewer => {
    if (viewer.typing) return `${viewer.name} is typing…`
    if (viewer.editing) return `${viewer.name} is editing this task`
    return `${viewer.name} has this task open`
  })
  return (
    <p role="status" aria-live="polite" className="text-[11px] text-ink/60">
      {phrases.join(' · ')}
    </p>
  )
}
