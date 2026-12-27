import { useEffect, useRef, useState } from 'react'
import { Pause, Play, Volume2, VolumeX } from 'lucide-react'
import { filmGround } from '@/components/landing/filmGround'
import styles from '@/components/landing/landing.module.css'

// Without sound it starts here, on the green the hero ends in, and leaves out
// the opening, which needs its voice. With sound it plays from the beginning.
export const QUIET_START = 8.3

const wantsStill = () =>
  window.matchMedia('(prefers-reduced-motion: reduce)').matches ||
  (navigator as { connection?: { saveData?: boolean } }).connection
    ?.saveData === true

// The product film as a part of the page: as wide as the page, in the page's
// colours, moving by itself while it is on screen. Browsers only allow sound
// after a press, so that is the one thing to press.
export function FilmSection() {
  const section = useRef<HTMLElement>(null)
  const film = useRef<HTMLVideoElement>(null)
  // Somebody paused it, or asked for less motion: it doesn't start by itself.
  const held = useRef(false)
  const [sound, setSound] = useState(false)
  const [playing, setPlaying] = useState(false)

  const play = () => {
    // Refused, for example in a phone's low power mode: the picture stays.
    film.current?.play().catch(() => {})
  }

  useEffect(() => {
    const video = film.current
    if (!video) return
    // React leaves `muted` out of the page the server sends.
    video.muted = true
    held.current = wantsStill()
    const watcher = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) video.pause()
        else if (!held.current) play()
      },
      { threshold: 0.3 },
    )
    watcher.observe(video)
    return () => watcher.disconnect()
  }, [])

  // The page around the film takes its colours with every picture shown.
  useEffect(() => {
    const video = film.current
    const page = section.current
    if (!playing || !video || !page) return
    const paint = (time: number) => {
      const ground = filmGround(time)
      page.style.setProperty('--film-top', ground.top)
      page.style.setProperty('--film-bottom', ground.bottom)
      page.style.setProperty('--film-ink', ground.ink)
    }
    let next = 0
    // The type says every browser has it; older ones don't.
    const tellsFrames: boolean = 'requestVideoFrameCallback' in video
    if (tellsFrames) {
      const follow = (_: number, shown: { mediaTime: number }) => {
        paint(shown.mediaTime)
        next = video.requestVideoFrameCallback(follow)
      }
      next = video.requestVideoFrameCallback(follow)
      return () => video.cancelVideoFrameCallback(next)
    }
    const follow = () => {
      // Before that there is no picture, and the time is still 0.
      if (video.readyState >= 2) paint(video.currentTime)
      next = window.requestAnimationFrame(follow)
    }
    follow()
    return () => window.cancelAnimationFrame(next)
  }, [playing])

  const switchSound = () => {
    const video = film.current
    if (!video) return
    const on = !sound
    setSound(on)
    video.muted = !on
    if (!on) return
    held.current = false
    video.currentTime = 0
    play()
    section.current?.scrollIntoView({
      block: 'start',
      behavior: wantsStill() ? 'auto' : 'smooth',
    })
  }

  const switchPlaying = () => {
    held.current = playing
    if (playing) film.current?.pause()
    else play()
  }

  const startAgain = () => {
    const video = film.current
    if (!video) return
    setSound(false)
    video.muted = true
    held.current = wantsStill()
    if (held.current) return
    video.currentTime = QUIET_START
    play()
  }

  return (
    <section
      ref={section}
      className={styles.film}
      aria-label="OnTask in motion"
    >
      <video
        ref={film}
        muted
        playsInline
        disablePictureInPicture
        disableRemotePlayback
        preload="none"
        poster="/film/ontask.jpg"
        width={1920}
        height={1080}
        aria-describedby="film-words"
        // Not when somebody asked for sound before it was loaded.
        onLoadedMetadata={({ currentTarget }) => {
          if (currentTarget.muted) currentTarget.currentTime = QUIET_START
        }}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={startAgain}
      >
        <source
          src="/film/ontask-720.mp4"
          type="video/mp4"
          media="(max-width: 700px)"
        />
        <source src="/film/ontask-1080.mp4" type="video/mp4" />
      </video>
      <p id="film-words" className="sr-only">
        What the film says: Too many tools. Too much switching. Meet OnTask. See
        what’s moving, and what’s blocked. Follow every task to delivery. Talk
        to your team, without leaving your work. And ask OnTask AI what needs
        attention. OnTask. Get work done.
      </p>
      <div className={styles.filmActions}>
        <button type="button" className={styles.primary} onClick={switchSound}>
          {sound ? <VolumeX size={18} /> : <Volume2 size={18} />}
          {sound ? 'Turn sound off' : 'Play with sound'}
        </button>
        <button
          type="button"
          className={styles.filmPause}
          aria-label={playing ? 'Pause the film' : 'Play the film'}
          onClick={switchPlaying}
        >
          {playing ? <Pause size={18} /> : <Play size={18} />}
        </button>
      </div>
      <small>Shown with sample data, and shortened.</small>
    </section>
  )
}
