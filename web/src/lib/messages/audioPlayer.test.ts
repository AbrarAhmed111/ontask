import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  AudioPlayer,
  PlayerState,
  silence,
  takeOver,
} from '@/lib/messages/audioPlayer'
import { durationLabel } from '@/lib/messages/files'

// What the player uses of an <audio>, moved by hand.
class FakeAudio extends EventTarget {
  src = ''
  preload = ''
  paused = true
  ended = false
  seeking = false
  readyState = 0
  duration = NaN
  error: object | null = null
  playbackRate = 1
  defaultPlaybackRate = 1
  realLength = 0
  ranges: [number, number][] = []
  playError: Error | null = null
  private time = 0
  buffered = {
    get length() {
      return 0
    },
    start: (i: number) => this.ranges[i][0],
    end: (i: number) => this.ranges[i][1],
  }
  constructor() {
    super()
    const ranges = () => this.ranges
    Object.defineProperty(this.buffered, 'length', {
      get: () => ranges().length,
    })
  }
  get currentTime() {
    return this.time
  }
  set currentTime(to: number) {
    this.time = Math.min(to, this.realLength || to)
    this.seeking = true
    this.tell('seeking')
  }
  tell(type: string) {
    this.dispatchEvent(new Event(type))
  }
  load() {
    this.time = 0
    this.readyState = 0
    this.duration = NaN
    this.error = null
    this.paused = true
  }
  removeAttribute() {
    this.src = ''
  }
  play() {
    if (this.playError) return Promise.reject(this.playError)
    this.paused = false
    this.tell('play')
    return Promise.resolve()
  }
  pause() {
    if (this.paused) return
    this.paused = true
    this.tell('pause')
  }
  // The browser's part.
  metadata(duration: number, realLength = duration) {
    this.duration = duration
    this.realLength = realLength
    this.readyState = 1
    this.tell('loadedmetadata')
  }
  seeked() {
    this.seeking = false
    this.readyState = 4
    this.tell('seeked')
  }
  playsAt(time: number) {
    this.readyState = 4
    this.seeking = false
    this.time = time
    this.tell('playing')
    this.tell('timeupdate')
  }
  breaks() {
    this.error = {}
    this.paused = true
    this.tell('error')
  }
}

const made: AudioPlayer[] = []
function setUp({
  said = null as number | null,
  renew = undefined as (() => Promise<string | null>) | undefined,
} = {}) {
  const audio = new FakeAudio()
  let state = {} as PlayerState
  const onFail = vi.fn()
  const player = new AudioPlayer(audio as unknown as HTMLAudioElement, {
    said,
    onChange: next => {
      state = next
    },
    renew,
    onFail,
  })
  made.push(player)
  return { audio, player, onFail, state: () => state }
}
const settle = () => new Promise(resolve => setTimeout(resolve))

let frames: (() => void)[] = []
beforeEach(() => {
  frames = []
  vi.stubGlobal('requestAnimationFrame', (run: () => void) => frames.push(run))
  vi.stubGlobal('cancelAnimationFrame', () => {})
})
afterEach(() => {
  made.splice(0).forEach(player => player.dispose())
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('where a sound is', () => {
  it('follows the file and not what was said about it', () => {
    const { audio, player, state } = setUp({ said: 5 })
    player.setSource('a')
    expect(state().length).toBe(5)
    audio.metadata(4.4)
    expect(state().length).toBe(4.4)
    player.toggle()
    audio.playsAt(2.2)
    expect(state()).toMatchObject({ at: 2.2, length: 4.4, isLoading: false })
  })

  it('is told with every frame while it plays, and not after', () => {
    const { audio, player, state } = setUp()
    player.setSource('a')
    audio.metadata(4)
    player.toggle()
    audio.playsAt(1)
    ;(audio as unknown as { time: number }).time = 1.016
    frames.splice(0).forEach(run => run())
    expect(state().at).toBe(1.016)
    player.toggle()
    frames.splice(0).forEach(run => run())
    expect(frames).toHaveLength(0)
  })

  it('goes back to the start at the end', () => {
    const { audio, player, state } = setUp()
    player.setSource('a')
    audio.metadata(4)
    player.toggle()
    audio.playsAt(4)
    audio.paused = audio.ended = true
    audio.tell('pause')
    audio.tell('ended')
    expect(state()).toMatchObject({ isOn: false, isLoading: false, at: 0 })
  })
})

describe('a recording that does not say how long it is', () => {
  it('is measured before it is played, without moving', () => {
    const { audio, player, state } = setUp({ said: 5 })
    player.setSource('a')
    audio.metadata(Infinity, 4.4)
    expect(state()).toMatchObject({ at: 0, length: 5, isLoading: false })
    // Pressed too early: it waits, and says so.
    player.toggle()
    expect(state()).toMatchObject({ isOn: true, isLoading: true, at: 0 })
    expect(audio.paused).toBe(true)
    audio.duration = 4.4
    audio.tell('durationchange')
    expect(state().at).toBe(0)
    audio.seeked()
    expect(audio.currentTime).toBe(0)
    expect(audio.paused).toBe(false)
    audio.playsAt(0.1)
    expect(state()).toMatchObject({ isLoading: false, at: 0.1, length: 4.4 })
  })

  it('goes on from where it was put meanwhile', () => {
    const { audio, player, state } = setUp({ said: 5 })
    player.setSource('a')
    audio.metadata(Infinity, 4.4)
    player.seek(3)
    expect(state().at).toBe(3)
    audio.duration = 4.4
    audio.tell('durationchange')
    audio.seeked()
    expect(audio.currentTime).toBe(3)
    expect(state()).toMatchObject({ at: 3, isOn: false })
  })

  it('is played all the same when it can’t be measured', () => {
    const { audio, player, state } = setUp({ said: 5 })
    player.setSource('a')
    audio.metadata(Infinity, 6)
    player.toggle()
    audio.seeked()
    audio.seeked()
    audio.playsAt(5.5)
    expect(state()).toMatchObject({ at: 5.5, length: 5.5, isLoading: false })
  })

  it('is left alone while it is large and nobody plays it', () => {
    const { audio, player } = setUp()
    player.setSource('a')
    audio.metadata(Infinity, 900)
    expect(audio.currentTime).toBe(0)
    player.toggle()
    expect(audio.currentTime).toBe(900)
  })
})

describe('waiting', () => {
  it('shows from the press until something is heard', () => {
    const { audio, player, state } = setUp({ said: 5 })
    player.toggle()
    expect(state()).toMatchObject({ isOn: true, isLoading: true })
    player.setSource('a')
    expect(state().isLoading).toBe(true)
    audio.metadata(4)
    expect(state().isLoading).toBe(true)
    audio.playsAt(0)
    expect(state().isLoading).toBe(false)
  })

  it('shows when the data runs out in the middle', () => {
    const { audio, player, state } = setUp()
    player.setSource('a')
    audio.metadata(60)
    audio.ranges = [[0, 12]]
    player.toggle()
    audio.playsAt(12)
    expect(state().loadedTo).toBe(12)
    audio.tell('waiting')
    expect(state()).toMatchObject({ isLoading: true, at: 12 })
    audio.playsAt(12.1)
    expect(state().isLoading).toBe(false)
  })

  it('can be stopped', () => {
    const { audio, player, state } = setUp({ said: 5 })
    player.setSource('a')
    audio.metadata(Infinity, 4)
    player.toggle()
    player.toggle()
    audio.duration = 4
    audio.tell('durationchange')
    audio.seeked()
    expect(audio.paused).toBe(true)
    expect(state()).toMatchObject({ isOn: false, isLoading: false })
  })
})

describe('an address that is not valid any more', () => {
  it('is replaced once, and it goes on from there', async () => {
    const renew = vi.fn().mockResolvedValue('b')
    const { audio, player, onFail, state } = setUp({ renew })
    player.setSource('a')
    audio.metadata(60)
    player.toggle()
    audio.playsAt(20)
    audio.breaks()
    expect(state()).toMatchObject({ isOn: true, isLoading: true, at: 20 })
    await settle()
    expect(audio.src).toBe('b')
    audio.metadata(60)
    expect(audio.currentTime).toBe(20)
    // Not for ever.
    audio.breaks()
    await settle()
    expect(renew).toHaveBeenCalledTimes(1)
    expect(state()).toMatchObject({ isOn: false, failed: true })
    expect(onFail).toHaveBeenCalledTimes(1)
    // Pressed again, it is tried again.
    player.toggle()
    await settle()
    expect(renew).toHaveBeenCalledTimes(2)
    expect(state().failed).toBe(false)
  })
})

describe('one at a time', () => {
  it('stops the other, also when that one is still loading', () => {
    const first = setUp()
    const second = setUp()
    first.player.toggle()
    second.player.toggle()
    expect(first.state().isOn).toBe(false)
    const stop = vi.fn()
    takeOver({}, stop)
    expect(second.state().isOn).toBe(false)
    silence()
    expect(stop).toHaveBeenCalledTimes(1)
  })

  it('follows the keys of the headphones', () => {
    const { audio, player, state } = setUp()
    player.setSource('a')
    audio.metadata(4)
    void audio.play()
    expect(state().isOn).toBe(true)
    audio.pause()
    expect(state().isOn).toBe(false)
  })
})

it('the clock counts whole seconds that have passed', () => {
  expect([0, 0.9, 59.7, 60, 119.6, 4.9999999].map(durationLabel)).toEqual([
    '0:00',
    '0:00',
    '0:59',
    '1:00',
    '1:59',
    '0:05',
  ])
})
