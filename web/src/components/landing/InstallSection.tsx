import { useRef } from 'react'
import Image from 'next/image'
import { Check } from 'lucide-react'
import { InstallButton } from '@/components/install/InstallButton'
import styles from '@/components/landing/landing.module.css'
import { useScrollProgress } from '@/hooks/useScrollProgress'

const ROWS = ['Launch planning', 'Plan switcher', 'Check it on phones']

function Screen() {
  return (
    <>
      <strong>Today</strong>
      {ROWS.map((row, index) => (
        <span key={row} data-done={index < 2}>
          <i>{index < 2 && <Check size={9} />}</i>
          {row}
        </span>
      ))}
    </>
  )
}

export function InstallSection() {
  const ref = useRef<HTMLElement>(null)
  useScrollProgress(ref, 'pass')
  return (
    <section ref={ref} id="install" className={styles.install}>
      <div className={styles.installText}>
        <h2>Put it on your laptop and your phone</h2>
        <p>There is no app store and nothing to update.</p>
        <ul>
          <li>
            <b>It opens on its own.</b> Its own window and icon, not one more
            tab.
          </li>
          <li>
            <b>It can reach you.</b> Turn on alerts for a device and they arrive
            while OnTask is closed.
          </li>
          <li>
            <b>It opens without a connection.</b> Pages you opened before show
            what was last loaded. Changes need you back online.
          </li>
        </ul>
        <InstallButton className={styles.primary} />
        <p className={styles.small}>
          On an iPhone, open OnTask in Safari, tap Share, then Add to Home
          Screen.
        </p>
      </div>
      <div className={styles.devices} aria-hidden>
        <div className={styles.laptop}>
          <div className={styles.laptopScreen}>
            <Screen />
          </div>
          <div className={styles.laptopBase} />
        </div>
        <div className={styles.phone}>
          <Image src="/icons/icon-192.png" alt="" width={30} height={30} />
          <Screen />
          <p className={styles.alert}>
            <b>OnTask</b> Launch call in 10 minutes
          </p>
        </div>
      </div>
    </section>
  )
}
