import { CSSProperties, useRef } from 'react'
import styles from '@/components/landing/landing.module.css'
import { useScrollProgress } from '@/hooks/useScrollProgress'

// The three arcs of the logo, each one a thing OnTask keeps apart.
const RINGS = [
  { name: 'Goal progress', value: '64%', part: 0.64, radius: 150 },
  { name: 'Time planned', value: '8h 00m', part: 0.86, radius: 112 },
  { name: 'Time worked', value: '6h 20m', part: 0.68, radius: 74 },
]

export function TimeSection() {
  const ref = useRef<HTMLElement>(null)
  useScrollProgress(ref, 'pass')
  return (
    <section ref={ref} className={styles.time}>
      <div className={styles.rings} aria-hidden>
        {RINGS.map((ring, index) => (
          <svg
            key={ring.name}
            viewBox="-170 -170 340 340"
            className={styles.ring}
            style={{ '--i': index, '--part': ring.part } as CSSProperties}
          >
            <circle r={ring.radius} />
            <circle r={ring.radius} pathLength={1} />
          </svg>
        ))}
      </div>
      <div className={styles.timeText}>
        <h2>Hours worked are not progress made</h2>
        <p>
          Start a task and its timer runs. Pause, and it stops. OnTask keeps the
          time you planned, the time you worked and how far the goal has come as
          three separate numbers.
        </p>
        <dl>
          {RINGS.map((ring, index) => (
            <div key={ring.name} data-ring={index}>
              <dt>{ring.name}</dt>
              <dd>{ring.value}</dd>
            </div>
          ))}
        </dl>
        <p>
          At the end of the day, an AI-written Daily Report says what got done,
          what is blocked and what is left.
        </p>
      </div>
    </section>
  )
}
