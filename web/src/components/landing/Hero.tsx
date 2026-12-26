import { ReactNode, useRef } from 'react'
import { Check, GitPullRequest, Pause, Video } from 'lucide-react'
import { InstallButton } from '@/components/install/InstallButton'
import styles from '@/components/landing/landing.module.css'
import { useBeat } from '@/hooks/useBeat'
import { useScrollProgress } from '@/hooks/useScrollProgress'

// How many people use OnTask. Update it by hand.
const PEOPLE = 15

const TASKS = [
  { name: 'Write the pricing copy', who: 'M', state: 'Completed' },
  { name: 'Build the plan switcher', who: 'S', state: 'In progress' },
  { name: 'Check it on phones', who: 'D', state: 'In review' },
  { name: 'Tell existing customers', who: 'M', state: 'Pending' },
]

const NEWS = [
  { who: 'D', text: 'opened a pull request' },
  { who: 'M', text: 'finished “Write the pricing copy”' },
  { who: 'S', text: 'attached plans.fig' },
]

const clock = (seconds: number) =>
  [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map(part => String(part).padStart(2, '0'))
    .join(':')

export function Hero({ start }: { start: ReactNode }) {
  const ref = useRef<HTMLElement>(null)
  useScrollProgress(ref, 'leave')
  const beat = useBeat(ref, 1000)
  const news = NEWS[Math.floor(beat / 4) % NEWS.length]

  return (
    <section ref={ref} className={styles.hero}>
      <div className={styles.heroInner}>
        <div className={styles.heroText}>
          <h1>Your team’s work, and the talk about it, in one place</h1>
          <p>
            OnTask keeps tasks, goals, messages and pull requests together, so
            nobody has to ask how it’s going.
          </p>
          <div className={styles.actions}>
            {start}
            <InstallButton className={styles.secondary} />
          </div>
          <p className={styles.people}>
            {PEOPLE} people already run their day on OnTask.
          </p>
        </div>

        {/* A picture of a workspace. The text above says what it shows. */}
        <div className={styles.stage} aria-hidden>
          <div className={styles.board}>
            <div className={styles.boardHead}>
              <strong>Pricing page launch</strong>
              <span className={styles.faces}>
                {['M', 'S', 'D'].map(person => (
                  <i key={person} data-who={person}>
                    {person}
                  </i>
                ))}
              </span>
            </div>
            <div className={styles.goal}>
              <span>Goal</span>
              <b>
                <i />
              </b>
              <span>64%</span>
            </div>
            <ul className={styles.tasks}>
              {TASKS.map(task => (
                <li key={task.name} data-state={task.state}>
                  <span className={styles.tick}>
                    {task.state === 'Completed' && <Check size={12} />}
                  </span>
                  <span className={styles.taskName}>{task.name}</span>
                  <span className={styles.state}>{task.state}</span>
                  <i data-who={task.who}>{task.who}</i>
                </li>
              ))}
            </ul>
          </div>
          <div className={`${styles.float} ${styles.timer}`}>
            <span className={styles.live} />
            <div>
              <small>Build the plan switcher</small>
              <strong>{clock(4327 + beat)}</strong>
            </div>
            <Pause size={16} />
          </div>
          <div className={`${styles.float} ${styles.message}`}>
            <i data-who="S">S</i>
            <p>Switcher works. Can you try it on your phone?</p>
          </div>
          <div className={`${styles.float} ${styles.pull}`}>
            <GitPullRequest size={16} />
            <p>Plan switcher</p>
            <span className={styles.state}>In review</span>
          </div>
          <div className={`${styles.float} ${styles.meeting}`}>
            <Video size={16} />
            <p>Launch call at 15:00</p>
          </div>
          <div className={`${styles.float} ${styles.news}`} key={news.text}>
            <i data-who={news.who}>{news.who}</i>
            <p>{news.text}</p>
          </div>
        </div>
      </div>
    </section>
  )
}
