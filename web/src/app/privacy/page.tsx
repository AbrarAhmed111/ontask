import type { Metadata } from 'next'
import Link from 'next/link'
import {
  Contact,
  LegalPage,
  OPERATOR,
  Section,
} from '@/components/legal/LegalPage'

export const metadata: Metadata = {
  title: 'Privacy Policy | OnTask',
  description: 'What OnTask knows about you, why, and who else gets it.',
}

// Describes what the code does. Change it together with the code: a new
// service, a new Google permission, or something new sent to the AI.
export default function PrivacyPage() {
  return (
    <LegalPage
      title="Privacy Policy"
      intro={`What OnTask knows about you, why, and who else gets it. OnTask is run by ${OPERATOR} (“we”). We don’t sell your data, show ads or use analytics trackers.`}
    >
      <Section title="What we keep">
        <ul>
          <li>
            <b>Your account:</b> name, email address and profile picture, and
            your password as a hash that can’t be read back. If you sign in with
            Google, we get your name, email address and picture from Google.
          </li>
          <li>
            <b>Your work:</b> tasks, goals, projects, notes, files, messages,
            events, daily updates, recorded time, and the history of what
            changed in a workspace.
          </li>
          <li>
            <b>Your settings:</b> such as time zone, working hours, job title
            and which alerts you want.
          </li>
          <li>
            <b>Devices with push alerts on:</b> the address your browser gives
            us to deliver them.
          </li>
          <li>
            <b>Technical logs:</b> our hosting services record requests,
            including IP addresses, to keep OnTask running and safe.
          </li>
        </ul>
      </Section>
      <Section title="Why">
        <p>
          To run OnTask for you: to show your work to you and the people you
          share it with, to send the alerts and emails you have on, to write
          reports, and to keep accounts safe. We don’t use it for anything else.
        </p>
      </Section>
      <Section title="Who can see it">
        <p>
          Your Personal Workspace is only yours. In a shared workspace, members
          see its work, who is there and who is working on what. Messages can be
          read only by those in the conversation. Clients see only the project
          they were invited to.
        </p>
        <p>
          We look at what is in a workspace only when it is needed to fix a
          problem, to keep OnTask safe, or because the law requires it.
        </p>
      </Section>
      <Section title="Services that work for us">
        <ul>
          <li>
            <b>Supabase</b> stores the database, the files and the accounts.
          </li>
          <li>
            <b>Vercel</b> hosts the website.
          </li>
          <li>An email service delivers our emails.</li>
          <li>
            Your browser’s maker (such as Google, Apple or Mozilla) delivers
            push alerts.
          </li>
          <li>
            <b>Google Fonts</b> delivers a typeface, and sees your IP address
            when it does.
          </li>
          <li>
            <b>AI providers</b>, described next.
          </li>
        </ul>
        <p>They may process data in other countries than yours.</p>
      </Section>
      <Section title="AI features">
        <p>
          To write reports, summaries, answers and suggestions, OnTask sends
          facts from the workspace to an AI provider: names of tasks, goals and
          projects, daily updates, why a task is blocked, what changed and when,
          and what you ask. One of Google Gemini, Groq, OpenAI, Mistral or
          Cerebras then writes the text.
        </p>
        <p>
          People in the workspace are replaced by references, but text that
          somebody typed, such as a name in a task’s title, may be sent as it
          is. Messages, your notes, files and code are never sent. An Owner or
          Admin can turn AI features and the Daily Report off in Settings.
        </p>
        <p>
          Ask OnTask can prepare a change, such as a new task. It is saved only
          when you confirm it. Your conversation with it is kept in your browser
          for 30 days, not on our servers, and is removed when you log out.
        </p>
      </Section>
      <Section title="Google">
        <p>Only if you connect it, and only for this:</p>
        <ul>
          <li>
            <b>Calendar:</b> read your meetings, to show them to you. They are
            not stored, nobody else sees them, and OnTask can’t change them.
          </li>
          <li>
            <b>Meet:</b> make a call link when you ask for one.
          </li>
          <li>
            <b>Drive:</b> open the files you pick, and no others. We keep their
            name and link, not the file.
          </li>
        </ul>
        <p>
          The keys that allow this are stored encrypted, and are deleted when
          you disconnect Google in Settings. Google data is not used for ads or
          sold, and Calendar data is not sent to AI providers.
        </p>
        <p>
          OnTask’s use and transfer of information received from Google APIs
          adheres to the{' '}
          <a
            href="https://developers.google.com/terms/api-services-user-data-policy"
            target="_blank"
            rel="noreferrer"
          >
            Google API Services User Data Policy
          </a>
          , including the Limited Use requirements.
        </p>
      </Section>
      <Section title="Slack and GitHub">
        <p>
          If a workspace connects Slack, its updates and Daily Reports are
          posted to the channel chosen there. If it connects GitHub, we receive
          the names and states of branches and pull requests in the repositories
          it chose.
        </p>
      </Section>
      <Section title="How long we keep it">
        <p>
          As long as your account or the workspace exists. What you delete is
          removed from OnTask, and may stay in backups for a while. Work you
          added to a shared workspace belongs to it and can stay after you
          leave.
        </p>
      </Section>
      <Section title="Your rights">
        <p>
          You can ask for a copy of your data, have it corrected, or have your
          account deleted. Write to us through <Contact />. We may ask you to
          prove the account is yours. Depending on where you live, you may also
          complain to your data protection authority.
        </p>
      </Section>
      <Section title="Children">
        <p>OnTask is not for anybody under 16.</p>
      </Section>
      <Section title="Changes">
        <p>
          When this policy changes, the date at the top does too. We tell you
          about important changes in OnTask or by email. What is kept in your
          browser is in the <Link href="/cookies">Cookie Policy</Link>.
        </p>
      </Section>
    </LegalPage>
  )
}
