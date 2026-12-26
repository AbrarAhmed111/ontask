// Plays one sound and says, at every moment, where it is and whether it is
// waiting for data. Apart from React, so that it can be tested.

export type PlayerState = {
  // Somebody pressed Play and did not stop it, also while nothing is heard yet.
  isOn: boolean
  // It is on and has to wait: for the address, the file, or more of the file.
  isLoading: boolean
  failed: boolean
  // In seconds.
  at: number
  length: number
  // Up to where it is on this device.
  loadedTo: number
}

export const IDLE: PlayerState = {
  isOn: false,
  isLoading: false,
  failed: false,
  at: 0,
  length: 0,
  loadedTo: 0,
}

// One is heard at a time, also of those that are still loading.
let current: { owner: object; stop: () => void } | null = null

export function takeOver(owner: object, stop: () => void) {
  if (current && current.owner !== owner) current.stop()
  current = { owner, stop }
}

export function silence() {
  current?.stop()
  current = null
}

const HAVE_METADATA = 1
const HAVE_FUTURE_DATA = 3
// A file that does not say how long it is is read to its end; not for ever.
const MEASURE_MS = 20_000

type Options = {
  // How long it is said to be, until the file itself is known.
  said: number | null
  onChange: (state: PlayerState) => void
  // Another address of the same file: the first is valid for a short time.
  renew?: () => Promise<string | null>
  onFail?: () => void
}

export class AudioPlayer {
  private isOn = false
  private stalled = false
  private measuring: AbortController | null = null
  private measured = false
  private renewing = false
  private mayRenew = true
  private failed = false
  private hasSource = false
  private disposed = false
  // Where it is to go on, while the element itself can't be there.
  private kept: number | null = null
  private speed = 1
  private frame: number | null = null
  private lastTime = 0
  private readonly listening = new AbortController()

  constructor(
    private readonly element: HTMLAudioElement,
    private readonly options: Options,
  ) {
    element.preload = 'metadata'
    const on = (type: string, run: () => void) =>
      element.addEventListener(type, run, { signal: this.listening.signal })
    on('loadedmetadata', () => this.arrived())
    on('waiting', () => this.stall())
    on('seeking', () => this.stall())
    on('seeked', () => {
      if (element.readyState >= HAVE_FUTURE_DATA) this.stalled = false
      this.tell()
    })
    on('playing', () => {
      if (this.measuring) return
      this.stalled = false
      this.mayRenew = true
      this.tell()
    })
    // By a key of the keyboard, the headphones or a call.
    on('play', () => {
      if (this.measuring || element.paused || this.isOn) return
      this.isOn = true
      takeOver(this, this.stop)
      this.tell()
    })
    on('pause', () => {
      if (this.measuring || this.renewing || !element.paused) return
      this.isOn = false
      this.tell()
    })
    on('ended', () => {
      if (this.measuring || !element.ended) return
      this.isOn = false
      element.currentTime = 0
      this.tell()
    })
    on('error', () => this.recover())
    for (const type of ['timeupdate', 'durationchange', 'progress'])
      on(type, () => this.tell())
  }

  setSource(url: string) {
    this.stopMeasuring()
    this.hasSource = true
    this.measured = false
    this.failed = false
    this.element.src = url
    this.element.load()
    this.start()
    this.tell()
  }

  // There is no address for it.
  setMissing() {
    this.fail()
  }

  toggle() {
    if (this.isOn) return this.stop()
    this.isOn = true
    this.mayRenew = true
    takeOver(this, this.stop)
    if (this.failed || this.element.error) this.recover()
    else this.start()
    this.tell()
  }

  readonly stop = () => {
    this.isOn = false
    this.stalled = false
    if (!this.measuring) this.element.pause()
    this.tell()
  }

  seek(to: number) {
    const { element } = this
    const at = Math.max(0, Math.min(to, this.length()))
    if (
      !this.hasSource ||
      this.renewing ||
      this.measuring ||
      element.readyState < HAVE_METADATA
    )
      this.kept = at
    else if (this.isUnmeasured()) {
      this.kept = at
      this.measure()
    } else element.currentTime = at
    this.tell()
  }

  setSpeed(speed: number) {
    this.speed = speed
    // A new address puts it back to the default.
    this.element.defaultPlaybackRate = speed
    this.element.playbackRate = speed
  }

  dispose() {
    this.disposed = true
    this.stopMeasuring()
    this.listening.abort()
    if (this.frame !== null) cancelAnimationFrame(this.frame)
    if (current?.owner === this) current = null
    this.element.pause()
    // Lets go of the connection.
    this.element.removeAttribute('src')
    this.element.load()
  }

  // What the file says counts; what was sent with it is only rounded.
  private length() {
    const { duration } = this.element
    return this.hasSource && Number.isFinite(duration) && duration > 0
      ? duration
      : (this.options.said ?? 0)
  }

  private isUnmeasured() {
    return this.element.duration === Infinity && !this.measured
  }

  private stall() {
    if (!this.isOn) return
    this.stalled = true
    this.lastTime = this.element.currentTime
    this.tell()
  }

  private arrived() {
    // A voice message is small and measured at once, so that its length is
    // right before it is played. Something large waits until it is.
    if (
      this.isUnmeasured() &&
      (this.isOn || this.kept !== null || this.options.said !== null)
    )
      return this.measure()
    if (this.kept !== null) {
      this.element.currentTime = this.kept
      this.kept = null
    }
    this.tell()
  }

  private start() {
    const { element } = this
    if (!this.isOn || !this.hasSource || this.measuring || this.renewing) return
    this.stalled = element.readyState < HAVE_FUTURE_DATA
    this.lastTime = element.currentTime
    if (this.isUnmeasured()) return this.measure()
    element.playbackRate = this.speed
    element.play().catch((error: Error) => {
      // Not allowed without a click, which was too long ago. Whatever is wrong
      // with the file itself comes as an event.
      if (error.name === 'NotAllowedError' && !this.disposed) this.stop()
    })
  }

  // A recording made in a browser does not say how long it is, and can't be
  // moved about in. Both are put right by going to its end once.
  private measure() {
    const { element } = this
    const measuring = new AbortController()
    this.measuring = measuring
    const { signal } = measuring
    this.kept ??= element.currentTime
    element.pause()
    let isBack = false
    const goBack = () => {
      if (isBack || signal.aborted) return
      isBack = true
      this.measured = true
      element.addEventListener('seeked', finish, { signal })
      element.currentTime = Math.min(this.kept ?? 0, this.length())
    }
    const finish = () => {
      // Moved again in the meantime.
      if (Math.abs(element.currentTime - (this.kept ?? 0)) > 0.25) {
        const to = Math.min(this.kept ?? 0, this.length())
        if (Math.abs(element.currentTime - to) > 0.25) {
          element.currentTime = to
          return
        }
      }
      this.stopMeasuring()
      this.kept = null
      this.start()
      this.tell()
    }
    element.addEventListener(
      'durationchange',
      () => {
        if (Number.isFinite(element.duration)) goBack()
      },
      { signal },
    )
    element.addEventListener('seeked', goBack, { signal })
    const timer = setTimeout(goBack, MEASURE_MS)
    signal.addEventListener('abort', () => clearTimeout(timer))
    element.currentTime = 1e101
    this.tell()
  }

  private stopMeasuring() {
    this.measuring?.abort()
    this.measuring = null
  }

  private recover() {
    if (this.disposed || this.renewing) return
    this.kept ??= this.hasSource ? this.element.currentTime : 0
    this.stopMeasuring()
    const { renew } = this.options
    if (!renew || !this.mayRenew) return this.fail()
    this.mayRenew = false
    this.renewing = true
    this.tell()
    void renew()
      .catch(() => null)
      .then(url => {
        if (this.disposed) return
        this.renewing = false
        if (url) this.setSource(url)
        else this.fail()
      })
  }

  private fail() {
    const wasOn = this.isOn
    this.isOn = false
    this.failed = true
    this.tell()
    if (wasOn) this.options.onFail?.()
  }

  private loadedTo(at: number) {
    const { buffered } = this.element
    for (let i = 0; i < buffered.length; i++)
      if (buffered.start(i) <= at + 0.1 && buffered.end(i) >= at)
        return buffered.end(i)
    return 0
  }

  private tell() {
    if (this.disposed) return
    const { element } = this
    const time = element.currentTime
    // It moves, whatever the events said.
    if (this.stalled && !element.seeking && time > this.lastTime)
      this.stalled = false
    const isLoading =
      this.isOn &&
      (!this.hasSource ||
        this.renewing ||
        this.measuring !== null ||
        this.stalled)
    const at = this.kept ?? time
    // A file that could not be measured may go on for longer than was said.
    const length = Math.max(this.length(), at)
    this.options.onChange({
      isOn: this.isOn,
      isLoading,
      failed: this.failed,
      at,
      length,
      loadedTo: Math.min(length, this.loadedTo(at)),
    })
    // The element itself tells only four times a second.
    if (this.isOn && this.frame === null)
      this.frame = requestAnimationFrame(() => {
        this.frame = null
        this.tell()
      })
  }
}
