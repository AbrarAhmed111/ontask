'use client'

import { useEffect, useState } from 'react'
import { Trash2 } from 'lucide-react'

const ARM_MS = 4000

// Deleting a task also drops its focused-time history and there is no undo,
// and the button sits right beside others -- so it takes two clicks: the first
// arms it ("Delete?"), the second deletes. It disarms by itself after a few
// seconds, or when focus leaves it.
export function ArmedDeleteButton({
  title,
  onDelete,
}: {
  title: string
  onDelete: () => void
}) {
  const [armed, setArmed] = useState(false)
  useEffect(() => {
    if (!armed) return
    const id = setTimeout(() => setArmed(false), ARM_MS)
    return () => clearTimeout(id)
  }, [armed])
  return (
    <button
      type="button"
      aria-label={armed ? `Confirm deleting ${title}` : `Delete ${title}`}
      title={armed ? 'Click again to delete' : 'Delete'}
      onClick={() => {
        if (armed) {
          setArmed(false)
          onDelete()
        } else {
          setArmed(true)
        }
      }}
      onBlur={() => setArmed(false)}
      className={`inline-flex shrink-0 items-center gap-1 rounded-lg p-2 text-detail font-semibold transition ${
        armed
          ? 'bg-coral px-2.5 text-on-accent hover:bg-coral/90'
          : 'text-muted hover:bg-coral/10 hover:text-coral'
      }`}
    >
      <Trash2 size={15} />
      {armed && 'Delete?'}
    </button>
  )
}
