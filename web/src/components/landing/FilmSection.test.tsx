import { act, create, type ReactTestRenderer } from 'react-test-renderer'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FilmSection } from '@/components/landing/FilmSection'
import { filmGround } from '@/components/landing/filmGround'

const video = {
  muted: false,
  currentTime: 5,
  load: vi.fn(),
  play: vi.fn(() => Promise.resolve()),
  pause: vi.fn(),
  preload: 'none',
}
let still = false
let onScreen: (isIntersecting: boolean) => void
let near: (isIntersecting: boolean) => void
let pageLoaded: () => void
let view: ReactTestRenderer

const show = () =>
  act(() => {
    view = create(<FilmSection />, {
      createNodeMock: element =>
        element.type === 'video'
          ? video
          : { style: { setProperty: () => {} }, scrollIntoView: () => {} },
    })
  })
const button = (index: number) => view.root.findAllByType('button')[index]
const file = () => view.root.findAllByType('source')[2].props.src
const press = (index: number) => act(() => button(index).props.onClick())

beforeEach(() => {
  vi.clearAllMocks()
  still = false
  video.currentTime = 5
  video.preload = 'none'
  near = () => {}
  pageLoaded = () => {}
  vi.stubGlobal('document', { readyState: 'loading' })
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('window', {
    matchMedia: () => ({ matches: still }),
    requestAnimationFrame: () => 1,
    cancelAnimationFrame: () => {},
    addEventListener: (_: string, listener: () => void) => {
      pageLoaded = listener
    },
    removeEventListener: () => {},
  })
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      private tell: (isIntersecting: boolean) => void
      private early: boolean
      constructor(
        report: (entries: { isIntersecting: boolean }[]) => void,
        options: { rootMargin?: string },
      ) {
        this.tell = isIntersecting => report([{ isIntersecting }])
        this.early = Boolean(options.rootMargin)
      }
      observe() {
        if (this.early) near = this.tell
        else onScreen = this.tell
      }
      disconnect() {}
    },
  )
})
afterEach(() => {
  act(() => view.unmount())
  vi.unstubAllGlobals()
})

describe('the film on the landing page', () => {
  it('moves without sound while it is on screen', () => {
    show()
    expect(video.play).not.toHaveBeenCalled()
    onScreen(true)
    expect(video.play).toHaveBeenCalledOnce()
    expect(video.muted).toBe(true)
    onScreen(false)
    expect(video.pause).toHaveBeenCalledOnce()
  })

  it('is fetched before it is on screen, but after the page', () => {
    show()
    near(true)
    expect(video.preload).toBe('none')
    pageLoaded()
    near(false)
    expect(video.preload).toBe('none')
    near(true)
    expect(video.preload).toBe('auto')
    expect(video.play).not.toHaveBeenCalled()
  })

  it('plays the whole film with sound, then the quiet part again', () => {
    show()
    expect(file()).toBe('/film/ontask-quiet-1080-av1.mp4')
    expect(video.load).not.toHaveBeenCalled()
    press(0)
    expect(file()).toBe('/film/ontask-1080-av1.mp4')
    expect(video.muted).toBe(false)
    expect(video.load).toHaveBeenCalledOnce()
    expect(video.play).toHaveBeenCalledOnce()
    act(() => view.root.findByType('video').props.onEnded())
    expect(file()).toBe('/film/ontask-quiet-1080-av1.mp4')
    expect(video.muted).toBe(true)
    expect(video.load).toHaveBeenCalledTimes(2)
    expect(video.play).toHaveBeenCalledTimes(2)
    expect(button(0).children).toContain('Play with sound')
  })

  it('goes on without sound, and starts over when sound is back', () => {
    show()
    press(0)
    press(0)
    expect(video.muted).toBe(true)
    expect(video.currentTime).toBe(5)
    press(0)
    expect(video.muted).toBe(false)
    expect(video.currentTime).toBe(0)
    expect(video.load).toHaveBeenCalledOnce()
  })

  it('stays paused once somebody paused it', () => {
    show()
    act(() => view.root.findByType('video').props.onPlay())
    press(1)
    expect(video.pause).toHaveBeenCalledOnce()
    onScreen(true)
    expect(video.play).not.toHaveBeenCalled()
  })

  it('waits for a press with reduced motion', () => {
    still = true
    show()
    onScreen(true)
    pageLoaded()
    near(true)
    expect(video.preload).toBe('none')
    expect(video.play).not.toHaveBeenCalled()
    press(0)
    expect(video.play).toHaveBeenCalledOnce()
  })
})

describe('the colours around the film', () => {
  it('change softly, and keep the words readable', () => {
    expect(filmGround(0).top).toBe('rgb(10 18 16)')
    expect(filmGround(13)).toMatchObject({
      top: 'rgb(248 249 243)',
      ink: '#18221f',
    })
    expect(filmGround(15.9).top).toBe('rgb(141 167 153)')
    expect(filmGround(30).ink).toBe('#fff')
  })
})
