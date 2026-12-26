import Image from 'next/image'
import { Check, Loader2 } from 'lucide-react'
import fullLogo from '@/assets/img/Full-logo.png'
import { displayFont } from '@/components/landing/displayFont'
import styles from './auth.module.css'

export type AuthTask = { name: string; done: boolean }

// Beside the sign-in form: getting in, as a list of tasks that ticks itself
// off while the form is filled in. Says nothing the form doesn't, so it is
// hidden from screen readers.
export function AuthPanel({
  headline,
  tasks,
  busy,
}: {
  headline: string
  tasks: AuthTask[]
  // The last task is being worked on: the form was sent.
  busy: boolean
}) {
  const current = tasks.findIndex(task => !task.done)
  return (
    <div aria-hidden className={`${displayFont.variable} ${styles.panel}`}>
      <Image src={fullLogo} alt="" width={112} />
      <p className={styles.headline}>{headline}</p>
      <ul className={styles.tasks}>
        {tasks.map((task, index) => (
          <li
            key={task.name}
            data-state={
              task.done ? 'done' : index === current ? 'current' : 'later'
            }
          >
            <span className={styles.box}>
              {task.done ? (
                <Check size={13} strokeWidth={3.5} />
              ) : (
                busy &&
                index === current && (
                  <Loader2 size={13} className="animate-spin" />
                )
              )}
            </span>
            <span className={styles.name}>{task.name}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}
