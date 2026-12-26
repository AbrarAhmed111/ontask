'use client'

import { useEffect, useRef, useState } from 'react'
import styles from '@/components/start/StartScreen.module.css'
import { STARTING } from '@/lib/startScreen'

const LEAVE_MS = 200

// What the installed app opens with. START_SCRIPT shows it before the first
// paint; it leaves once the page works and the logo has been drawn.
export function StartScreen() {
  const screenRef = useRef<HTMLDivElement>(null)
  const [state, setState] = useState<'here' | 'leaving' | 'gone'>('here')

  useEffect(() => {
    let current = true
    const page = document.documentElement
    if (!page.hasAttribute(STARTING)) {
      setState('gone')
      return
    }
    const drawing = (
      screenRef.current?.getAnimations?.({ subtree: true }) ?? []
    )
      // Not the dot, which goes on for as long as it takes.
      .filter(one => one.effect?.getTiming().iterations !== Infinity)
    // The page works already: the rest of the drawing hurries.
    drawing.forEach(one => one.updatePlaybackRate?.(1.6))
    let timer: number | undefined
    void Promise.allSettled(drawing.map(one => one.finished)).then(() => {
      if (!current) return
      setState('leaving')
      timer = window.setTimeout(() => {
        page.removeAttribute(STARTING)
        setState('gone')
      }, LEAVE_MS)
    })
    return () => {
      current = false
      window.clearTimeout(timer)
    }
  }, [])

  if (state === 'gone') return null
  return (
    <div
      ref={screenRef}
      aria-hidden
      className={`${styles.screen} ${state === 'leaving' ? styles.leaving : ''}`}
    >
      <div className={styles.logo}>
        <svg viewBox="0 0 512 512" className={styles.tile}>
          <circle cx="243" cy="256" r="28" className={styles.dot} />
          <path
            pathLength={1}
            d="M235 347.7A92 92 0 1 1 333.3 238.5"
            className={styles.ring}
          />
          <path
            pathLength={1}
            d="M237 396.9A141 141 0 1 1 378.5 217"
            className={`${styles.ring} ${styles.outer}`}
          />
          <path
            pathLength={1}
            d="M290 314L320 345L407 257"
            className={styles.check}
          />
        </svg>
        <span className={styles.name}>OnTask</span>
      </div>
    </div>
  )
}
