import Image from 'next/image'
import githubIcon from '@/assets/img/github-icon.png'
import slackIcon from '@/assets/img/slack-icon.png'

// The logos of what OnTask connects to, in their own colours. Each stands next
// to its name, so they are hidden from screen readers.
type LogoProps = { size?: number }

function Calendar({ size }: { size: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="-3.75 -3.75 200 200"
      aria-hidden
      focusable="false"
    >
      <path fill="#fff" d="M43.6 43.6h105.3v105.3H43.6z" />
      <path
        fill="#1a73e8"
        d="M65.2 125.3c-3.9-2.7-6.7-6.5-8.1-11.7l9.1-3.8c.8 3.2 2.3 5.6 4.3 7.4 2.1 1.7 4.6 2.6 7.5 2.6 3 0 5.6-.9 7.7-2.7s3.2-4.1 3.2-7c0-2.9-1.1-5.2-3.4-7s-5.1-2.7-8.5-2.7h-5.3v-9h4.7c2.9 0 5.4-.8 7.4-2.4 2-1.6 3-3.7 3-6.5 0-2.4-.9-4.4-2.7-5.8s-4-2.2-6.8-2.2c-2.7 0-4.8.7-6.4 2.1s-2.7 3.2-3.4 5.3l-9-3.8c1.2-3.4 3.4-6.4 6.6-9 3.2-2.6 7.3-3.9 12.3-3.9 3.7 0 7 .7 10 2.1 2.9 1.4 5.3 3.4 6.9 5.9 1.7 2.5 2.5 5.4 2.5 8.5 0 3.2-.8 5.9-2.3 8.2-1.6 2.2-3.5 3.9-5.7 5.1v.5c3 1.3 5.4 3.2 7.3 5.7 1.9 2.6 2.9 5.6 2.9 9.2s-.9 6.8-2.7 9.6c-1.8 2.8-4.3 5-7.5 6.6-3.2 1.6-6.8 2.4-10.8 2.4-4.6 0-8.9-1.3-12.8-3.9zM121.3 80l-10 7.3-5-7.6 18-13h6.9v61.2h-9.9z"
      />
      <path fill="#ea4335" d="m148.9 196.3 47.4-47.4h-47.4z" />
      <path fill="#34a853" d="M43.6 148.9v47.4h105.3v-47.4z" />
      <path
        fill="#4285f4"
        d="M12-3.8C3.3-3.8-3.8 3.3-3.8 12v136.9h47.4V43.6h105.3V-3.8z"
      />
      <path
        fill="#188038"
        d="M-3.8 148.9v31.6c0 8.7 7.1 15.8 15.8 15.8h31.6v-47.4z"
      />
      <path fill="#fbbc04" d="M148.9 43.6v105.3h47.4V43.6z" />
      <path
        fill="#1967d2"
        d="M196.3 43.6V12c0-8.7-7.1-15.8-15.8-15.8h-31.6v47.4z"
      />
    </svg>
  )
}

function Meet({ size }: { size: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 -7.75 87.5 87.5"
      aria-hidden
      focusable="false"
    >
      <path
        fill="#00832d"
        d="m49.5 36 8.53 9.75 11.47 7.33 2-17.02-2-16.64-11.69 6.44z"
      />
      <path
        fill="#0066da"
        d="M0 51.5V66c0 3.315 2.685 6 6 6h14.5l3-10.96-3-9.54-9.95-3z"
      />
      <path fill="#e94235" d="M20.5 0 0 20.5l10.55 3 9.95-3 2.95-9.41z" />
      <path fill="#2684fc" d="M20.5 20.5H0v31h20.5z" />
      <path
        fill="#00ac47"
        d="M82.6 8.68 69.5 19.42v33.66l13.16 10.79c1.97 1.54 4.85.135 4.85-2.37V11c0-2.535-2.945-3.925-4.91-2.32zM49.5 36v15.5h-29V72h43c3.315 0 6-2.685 6-6V53.08z"
      />
      <path
        fill="#ffba00"
        d="M63.5 0h-43v20.5h29V36l20-16.57V6c0-3.315-2.685-6-6-6z"
      />
    </svg>
  )
}

function Drive({ size }: { size: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 -4.65 87.3 87.3"
      aria-hidden
      focusable="false"
    >
      <path
        fill="#0066da"
        d="m6.6 66.85 3.85 6.65c.8 1.4 1.95 2.5 3.3 3.3l13.75-23.8H0c0 1.55.4 3.1 1.2 4.5z"
      />
      <path
        fill="#00ac47"
        d="M43.65 25 29.9 1.2c-1.35.8-2.5 1.9-3.3 3.3l-25.4 44A9.06 9.06 0 0 0 0 53h27.5z"
      />
      <path
        fill="#ea4335"
        d="M73.55 76.8c1.35-.8 2.5-1.9 3.3-3.3l1.6-2.75 7.65-13.25c.8-1.4 1.2-2.95 1.2-4.5H59.798l5.852 11.5z"
      />
      <path
        fill="#00832d"
        d="M43.65 25 57.4 1.2C56.05.4 54.5 0 52.9 0H34.4c-1.6 0-3.15.45-4.5 1.2z"
      />
      <path
        fill="#2684fc"
        d="M59.8 53H27.5L13.75 76.8c1.35.8 2.9 1.2 4.5 1.2h50.8c1.6 0 3.15-.45 4.5-1.2z"
      />
      <path
        fill="#ffba00"
        d="m73.4 26.5-12.7-22c-.8-1.4-1.95-2.5-3.3-3.3L43.65 25l16.15 28h27.45c0-1.55-.4-3.1-1.2-4.5z"
      />
    </svg>
  )
}

export type Integration = 'calendar' | 'meet' | 'drive' | 'github' | 'slack'

export const INTEGRATION_NAMES: Record<Integration, string> = {
  calendar: 'Google Calendar',
  meet: 'Google Meet',
  drive: 'Google Drive',
  github: 'GitHub',
  slack: 'Slack',
}

export function Logo({ of, size = 24 }: LogoProps & { of: Integration }) {
  if (of === 'calendar') return <Calendar size={size} />
  if (of === 'meet') return <Meet size={size} />
  if (of === 'drive') return <Drive size={size} />
  return (
    <Image
      src={of === 'github' ? githubIcon : slackIcon}
      alt=""
      width={size}
      height={size}
      className={of === 'github' ? 'dark:invert' : undefined}
    />
  )
}
