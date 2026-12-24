'use client'

// Shown inside an open edit form when someone else changed the task after the
// form was opened. Saving would overwrite their change, so the choice is put
// in front of the user first.
export function TaskEditConflictBanner({
  onLoadTheirVersion,
  onKeepMine,
}: {
  onLoadTheirVersion: () => void
  onKeepMine: () => void
}) {
  return (
    <div
      role="alert"
      className="mb-3 flex flex-wrap items-center gap-2 rounded-xl border border-amber-300/70 bg-amber-50 px-3 py-2 text-xs text-ink"
    >
      <span>
        Someone else changed this task while you were editing. Saving will
        overwrite their change.
      </span>
      <button
        type="button"
        onClick={onLoadTheirVersion}
        className="rounded-full border border-line bg-surface px-2.5 py-1 font-semibold hover:bg-paper"
      >
        Load their version
      </button>
      <button
        type="button"
        onClick={onKeepMine}
        className="rounded-full border border-line bg-surface px-2.5 py-1 font-semibold hover:bg-paper"
      >
        Keep mine
      </button>
    </div>
  )
}
