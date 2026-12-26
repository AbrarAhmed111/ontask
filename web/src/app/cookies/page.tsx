import type { Metadata } from 'next'
import Link from 'next/link'
import { LegalPage, Section } from '@/components/legal/LegalPage'

export const metadata: Metadata = {
  title: 'Cookie Policy | OnTask',
  description: 'What OnTask keeps in your browser.',
}

export default function CookiesPage() {
  return (
    <LegalPage
      title="Cookie Policy"
      intro="OnTask uses only the cookies it needs to work. There are none for ads or for following you around, which is why no banner asks about them."
    >
      <Section title="Cookies">
        <ul>
          <li>
            <b>Signing in:</b> keeps you signed in between pages and visits.
          </li>
          <li>
            <b>Connecting Google, Slack or GitHub:</b> makes sure that whoever
            comes back from there is you. It is gone within minutes.
          </li>
          <li>
            <b>Google’s sign-in button:</b> Google may set its own cookies when
            it shows you its sign-in.
          </li>
        </ul>
      </Section>
      <Section title="Kept on your device">
        <ul>
          <li>
            Settings such as light or dark, and the sound for a finished task.
          </li>
          <li>
            A copy of what you last opened, so that it loads faster and can be
            read without a connection.
          </li>
          <li>Whether push alerts are on for this device.</li>
        </ul>
        <p>Signing out removes the copy of your work from the device.</p>
      </Section>
      <Section title="Your choice">
        <p>
          You can delete all of it in your browser’s settings. You are then
          signed out, and can’t sign in while cookies are blocked. More about
          your data is in the <Link href="/privacy">Privacy Policy</Link>.
        </p>
      </Section>
    </LegalPage>
  )
}
