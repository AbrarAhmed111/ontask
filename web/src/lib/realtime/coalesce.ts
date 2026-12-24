// Leading-and-trailing throttle for realtime refetches. The first event of a
// quiet period runs at once, so a single change shows immediately. Events that
// follow inside the window are folded into one more run when the window ends,
// and that run opens a new window, so a burst (a bulk update, a batch of
// notifications) costs a read per `ms`, not one per row.
export function coalesce(fn: () => void, ms: number) {
  let timer: ReturnType<typeof setTimeout> | null = null
  let pending = false

  const schedule = () => {
    timer = setTimeout(() => {
      if (pending) {
        pending = false
        fn()
        schedule()
      } else {
        timer = null
      }
    }, ms)
  }

  const run = () => {
    if (timer === null) {
      fn()
      schedule()
    } else {
      pending = true
    }
  }

  const cancel = () => {
    if (timer !== null) clearTimeout(timer)
    timer = null
    pending = false
  }

  return { run, cancel }
}

export const REALTIME_COALESCE_MS = 300
