import { CSSProperties, useCallback, useRef, useState } from 'react'
import styles from '@/components/landing/landing.module.css'
import {
  INTEGRATION_NAMES,
  type Integration,
  Logo,
} from '@/components/landing/logos'
import { useScrollProgress } from '@/hooks/useScrollProgress'

type Step = {
  of: Integration
  time: string
  title: string
  text: string
  // On the card: what arrives, and the time worked by then.
  row: string
  worked: string
}

const STEPS: Step[] = [
  {
    of: 'calendar',
    time: '9:00',
    title: 'Your meetings are already there',
    text: 'Connect Google Calendar and today’s meetings show next to today’s tasks.',
    row: 'Launch planning, 9:30',
    worked: '0h 00m',
  },
  {
    of: 'meet',
    time: '9:30',
    title: 'Join from the event',
    text: 'One press adds a Google Meet link to an event. Only the people invited to it see the link.',
    row: 'Join the call',
    worked: '0h 25m',
  },
  {
    of: 'drive',
    time: '10:15',
    title: 'Attach the file, don’t copy it',
    text: 'Pick files from Google Drive for a workspace or a project. Drive still decides who can open them.',
    row: 'Pricing brief',
    worked: '1h 10m',
  },
  {
    of: 'github',
    time: '14:40',
    title: 'The task moves when the code does',
    text: 'Open a pull request and its task goes to In review. Merge it and the task is completed.',
    row: 'Plan switcher, merged',
    worked: '4h 35m',
  },
  {
    of: 'slack',
    time: '17:30',
    title: 'Slack hears about it too',
    text: 'Choose a channel and OnTask posts what changed, and the Daily Report, for anybody still over there.',
    row: 'Posted to #launch',
    worked: '6h 20m',
  },
]

const stepAt = (progress: number) =>
  Math.min(STEPS.length - 1, Math.floor(progress * STEPS.length))

// One working day. The section is several screens tall and its content stays in
// place while each integration flies in and lands on the day's card.
export function DayStory() {
  const ref = useRef<HTMLElement>(null)
  const [active, setActive] = useState(0)
  const follow = useCallback(
    (progress: number) => setActive(stepAt(progress)),
    [],
  )
  useScrollProgress(ref, 'pin', follow)

  return (
    <section ref={ref} id="day" className={styles.story}>
      <div className={styles.pinned}>
        <div className={styles.storyText}>
          <h2>One day, with the tools you already use</h2>
          <ol>
            {STEPS.map((step, index) => (
              <li key={step.of} data-active={index === active}>
                <span className={styles.stepName}>
                  <Logo of={step.of} size={26} /> {INTEGRATION_NAMES[step.of]}
                </span>
                <div className={styles.stepBody}>
                  <h3>{step.title}</h3>
                  <p>{step.text}</p>
                </div>
              </li>
            ))}
          </ol>
        </div>
        <div className={styles.dayStage} aria-hidden>
          <div className={styles.day}>
            <div className={styles.dayHead}>
              <strong>Tuesday</strong>
              <span>
                Worked <b>{STEPS[active].worked}</b>
              </span>
            </div>
            {STEPS.map((step, index) => (
              <div key={step.of} className={styles.slot}>
                <time>{step.time}</time>
                <div
                  className={styles.dock}
                  style={{ '--i': index } as CSSProperties}
                >
                  <Logo of={step.of} size={28} />
                  <span>{step.row}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  )
}
