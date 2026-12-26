import { useRef } from 'react'
import styles from '@/components/landing/landing.module.css'
import { useBeat } from '@/hooks/useBeat'
import { useScrollProgress } from '@/hooks/useScrollProgress'

const CHAT = [
  { who: 'M', text: 'Are we still on for today’s launch?' },
  { who: 'S', text: 'Yes. Switcher is merged, so the task closed itself.' },
  { who: 'D', text: 'Phones look good. Finishing my check now.' },
  { who: 'M', text: 'Then I’ll write to customers at four.' },
]

export function ChatSection() {
  const ref = useRef<HTMLElement>(null)
  useScrollProgress(ref, 'pass')
  const beat = useBeat(ref, 1700)
  // One message at a time, a pause, then again. All of them before it starts.
  const shown = beat === 0 ? CHAT.length : ((beat - 1) % (CHAT.length + 3)) + 1

  return (
    <section ref={ref} id="messages" className={styles.chat}>
      <div className={styles.chatText}>
        <h2>Moving over from Slack?</h2>
        <p>
          Teams that spend their day in Slack are asking to move to OnTask, for
          one reason: there, the conversation is in one app and the work is in
          another.
        </p>
        <p>
          Here, people message each other and talk in groups right beside the
          tasks they are talking about. Only those in a conversation can read
          it, not even the workspace’s owner.
        </p>
        <p>
          Not ready to leave? Connect Slack, and your channel keeps getting the
          updates.
        </p>
      </div>
      <div className={styles.chatStage} aria-hidden>
        <div className={styles.chatWork}>
          <strong>Pricing page launch</strong>
          <span data-done>Write the pricing copy</span>
          <span data-done={shown >= 2}>Build the plan switcher</span>
          <span data-done={shown >= 3}>Check it on phones</span>
          <span>Tell existing customers</span>
        </div>
        <div className={styles.chatWindow}>
          <strong>Launch group</strong>
          {CHAT.map((message, index) => (
            <div
              key={message.text}
              className={styles.bubble}
              data-shown={index < shown}
            >
              <i data-who={message.who}>{message.who}</i>
              <p>{message.text}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  )
}
