import { act, create, type ReactTestRenderer } from 'react-test-renderer'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FilmSection, QUIET_START } from '@/components/landing/FilmSection'
import { filmGround } from '@/components/landing/filmGround'

const video = {
  muted: false,
  currentTime: QUIET_START,
  play: vi.fn(() => Promise.resolve()),
  pause: vi.fn(),
}
let still = false
let onScreen: (isIntersecting: boolean) => void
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
const press = (index: number) => act(() => button(index).props.onClick())

beforeEach(() => {
  vi.clearAllMocks()
  still = false
  video.currentTime = QUIET_START
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('window', {
    matchMedia: () => ({ matches: still }),
    requestAnimationFrame: () => 1,
    cancelAnimationFrame: () => {},
  })
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(report: (entries: { isIntersecting: boolean }[]) => void) {
        onScreen = isIntersecting => report([{ isIntersecting }])
      }
      observe() {}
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

  it('plays from the start with sound, then goes on quietly', () => {
    show()
    press(0)
    expect(video.muted).toBe(false)
    expect(video.currentTime).toBe(0)
    expect(video.play).toHaveBeenCalledOnce()
    act(() => view.root.findByType('video').props.onEnded())
    expect(video.muted).toBe(true)
    expect(video.currentTime).toBe(QUIET_START)
    expect(button(0).children).toContain('Play with sound')
  })

  it('starts from the beginning when sound is asked for while it loads', () => {
    show()
    const loaded = () =>
      act(() =>
        view.root
          .findByType('video')
          .props.onLoadedMetadata({ currentTarget: video }),
      )
    video.currentTime = 0
    loaded()
    expect(video.currentTime).toBe(QUIET_START)
    press(0)
    loaded()
    expect(video.currentTime).toBe(0)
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
