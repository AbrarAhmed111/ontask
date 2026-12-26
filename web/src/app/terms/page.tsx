import type { Metadata } from 'next'
import Link from 'next/link'
import {
  Contact,
  LegalPage,
  OPERATOR,
  Section,
} from '@/components/legal/LegalPage'

export const metadata: Metadata = {
  title: 'Terms and Conditions | OnTask',
  description: 'The rules for using OnTask.',
}

export default function TermsPage() {
  return (
    <LegalPage
      title="Terms and Conditions"
      intro={`These are the rules for using OnTask, which is run by ${OPERATOR} (“we”). By creating an account or using OnTask you agree to them.`}
    >
      <Section title="Your account">
        <ul>
          <li>You must be at least 16 years old.</li>
          <li>
            Give an email address that is yours, and keep your password to
            yourself. You are responsible for what is done with your account.
          </li>
          <li>Tell us if you think somebody else has got into it.</li>
        </ul>
      </Section>
      <Section title="Workspaces and the people in them">
        <p>
          Whoever owns a shared workspace decides who is in it and what they may
          do, together with its Admins. What you put into a shared workspace can
          be seen by its members, and may stay there after you leave. If you use
          OnTask for an employer or a client, their rules for your work apply as
          well.
        </p>
      </Section>
      <Section title="What you put into OnTask">
        <p>
          It stays yours. You allow us to store it, show it to the people you
          share it with, and process it as far as running OnTask needs. Put in
          only what you have the right to use and share.
        </p>
      </Section>
      <Section title="What is not allowed">
        <ul>
          <li>Breaking the law, or harming or harassing others.</li>
          <li>Sending spam or spreading malware.</li>
          <li>
            Getting into accounts, workspaces or data that are not yours, or
            trying to get around limits and permissions.
          </li>
          <li>Overloading OnTask, or copying it to sell it as your own.</li>
        </ul>
      </Section>
      <Section title="AI features">
        <p>
          Reports, summaries, answers and suggestions may be written by AI and
          can be wrong or incomplete. Check them before you rely on them, and do
          not use them alone to judge a person’s work.
        </p>
      </Section>
      <Section title="Services you connect">
        <p>
          Google, Slack and GitHub are run by others, under their own terms.
          Connecting them is your choice, and you can disconnect them in
          Settings. We are not responsible for what they do or for when they do
          not work.
        </p>
      </Section>
      <Section title="Changes and availability">
        <p>
          OnTask is still growing. Features may change or end, and it may
          sometimes be unavailable. Keep your own copy of anything you cannot
          afford to lose.
        </p>
      </Section>
      <Section title="Ending it">
        <p>
          You can stop using OnTask at any time and ask us to delete your
          account. We may suspend or close an account that breaks these terms or
          puts others at risk. Where we reasonably can, we say so beforehand.
        </p>
      </Section>
      <Section title="Responsibility">
        <p>
          OnTask is provided as it is, without a promise that it is free of
          errors or fits a particular purpose. As far as the law allows, we are
          not liable for indirect losses, such as lost profit or lost data.
          Nothing here takes away rights that the law gives you and that cannot
          be given up.
        </p>
      </Section>
      <Section title="Changes to these terms">
        <p>
          When we change them, the date at the top changes. We tell you about
          important changes in OnTask or by email before they apply.
        </p>
      </Section>
      <Section title="Contact">
        <p>
          Reach us through <Contact />. How we handle your data is in the{' '}
          <Link href="/privacy">Privacy Policy</Link>.
        </p>
      </Section>
    </LegalPage>
  )
}
