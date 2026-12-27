// What is sent waits a moment before it goes, so that it can be taken back
// while nobody has seen it: once it is out, deleting it leaves a trace and a
// notification.
export const HOLD_MS = 4000

export type Hold = {
  // Once the moment is over, or `release` was called.
  over: Promise<void>
  release: () => void
}

const holds = new Set<Hold>()

export function holdBack(ms = HOLD_MS): Hold {
  let release!: () => void
  const over = new Promise<void>(resolve => {
    const timer = setTimeout(() => release(), ms)
    release = () => {
      clearTimeout(timer)
      holds.delete(hold)
      resolve()
    }
  })
  const hold = { over, release }
  holds.add(hold)
  return hold
}

// Everything that waits goes now: the page may be about to close. Says whether
// there was any.
export function releaseHolds(): boolean {
  const waiting = [...holds]
  waiting.forEach(hold => hold.release())
  return waiting.length > 0
}
