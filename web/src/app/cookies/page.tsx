import type { Metadata } from 'next'
import Link from 'next/link'
import { CookieChoiceControl } from '@/components/cookies/CookieChoiceControl'
import { LegalPage, Section } from '@/components/legal/LegalPage'

export const metadata: Metadata = {
  title: 'Cookie Policy | OnTask',
  description: 'What OnTask keeps in your browser.',
}

export default function CookiesPage() {
  return (
    <LegalPage
      title="Cookie Policy"
      intro="OnTask uses the cookies it needs to work, and asks before Google’s quick sign-in may add its own. There are none for ads or for following you around."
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
            <b>Google’s quick sign-in, only if you accept:</b> a pop-up on our
            home page for people who are signed out. Google may set its own
            cookies when it shows.
          </li>
          <li>
            <b>Google, when you ask for it:</b> choosing “Continue with Google”
            or picking files from Google Drive opens Google, which uses its own
            cookies.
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
          <li>Your answer about cookies.</li>
        </ul>
        <p>Signing out removes the copy of your work from the device.</p>
      </Section>
      <Section title="Your choice">
        <p>
          You can change your answer here at any time. Without Google’s quick
          sign-in you can still sign in with Google or your email. Cookies
          Google already set on its own address stay until you delete them.
        </p>
        <CookieChoiceControl />
        <p>
          In your browser’s settings you can delete everything OnTask keeps. You
          are then signed out, and can’t sign in while cookies are blocked. More
          about your data is in the <Link href="/privacy">Privacy Policy</Link>.
        </p>
      </Section>
    </LegalPage>
  )
}
