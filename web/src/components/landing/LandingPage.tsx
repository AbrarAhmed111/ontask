'use client'

import { useEffect, useState } from 'react'
import Image from 'next/image'
import Link from 'next/link'
import fullLogo from '@/assets/img/Full-logo.png'
import { AuthModal } from '@/components/auth/AuthModal'
import { GoogleOneTap } from '@/components/auth/GoogleOneTap'
import { InstallButton } from '@/components/install/InstallButton'
import { ChatSection } from '@/components/landing/ChatSection'
import { DayStory } from '@/components/landing/DayStory'
import { displayFont } from '@/components/landing/displayFont'
import { FilmSection } from '@/components/landing/FilmSection'
import { Hero } from '@/components/landing/Hero'
import { InstallSection } from '@/components/landing/InstallSection'
import { TimeSection } from '@/components/landing/TimeSection'
import styles from '@/components/landing/landing.module.css'
import { useLandingAuth } from '@/components/landing/useLandingAuth'
import { Footer } from '@/components/layout/Footer'
import { WORKSPACES_PATH } from '@/lib/auth/routing'
import { useCookieChoice } from '@/lib/cookieChoice'
import { loadUnresolvedGuestTasks } from '@/lib/storage'

// Tasks from the guest mode this page used to be. Signing in still offers to
// save them (GuestWorkPrompt).
function GuestTasksNotice({ onSignIn }: { onSignIn: () => void }) {
  const [count, setCount] = useState(0)
  useEffect(() => setCount(loadUnresolvedGuestTasks().length), [])
  if (count === 0) return null
  return (
    <div className={styles.guestNotice}>
      <p>
        OnTask now needs an account. {count === 1 ? 'The task' : 'The'}{' '}
        {count === 1 ? '' : `${count} tasks `}you added as a guest{' '}
        {count === 1 ? 'is' : 'are'} still in this browser.
      </p>
      <button type="button" onClick={onSignIn}>
        Sign in to save {count === 1 ? 'it' : 'them'}
      </button>
    </div>
  )
}

// `/`, for everybody. Somebody who signs in here is sent on (useLandingAuth);
// somebody already signed in gets the way to their workspaces instead.
export function LandingPage() {
  const auth = useLandingAuth()
  const cookies = useCookieChoice()
  if (auth.leaving) return <main className="min-h-screen bg-paper" />

  const signUp = () => auth.open('signup')
  const signIn = () => auth.open('login')
  const start = (className: string) =>
    auth.user ? (
      <Link href={WORKSPACES_PATH} className={className}>
        Open OnTask
      </Link>
    ) : (
      <button type="button" className={className} onClick={signUp}>
        Create account
      </button>
    )
  return (
    <div
      data-own-type-sizes
      className={`${displayFont.variable} ${styles.page}`}
    >
      <header className={styles.nav}>
        <div className={styles.navInner}>
          <a href="#top" aria-label="OnTask, top of the page">
            <Image src={fullLogo} alt="OnTask" priority width={126} />
          </a>
          <nav aria-label="On this page" className={styles.navLinks}>
            <a href="#day">Integrations</a>
            <a href="#messages">Messages</a>
            <a href="#install">Install</a>
          </nav>
          <div className={styles.navActions}>
            {!auth.user && (
              <button type="button" className={styles.quiet} onClick={signIn}>
                Sign in
              </button>
            )}
            {start(styles.navCta)}
          </div>
        </div>
      </header>
      <main id="top">
        {!auth.user && <GuestTasksNotice onSignIn={signIn} />}
        <Hero start={start(styles.primary)} />
        <FilmSection />
        <DayStory />
        <ChatSection />
        <TimeSection />
        <InstallSection />
        <section className={styles.closing}>
          <h2>Bring your team, or start on your own.</h2>
          <p>
            Every account gets a private Personal Workspace. Shared Workspaces
            are open only to the people you invite.
          </p>
          <div className={styles.actions}>
            {start(styles.primary)}
            <InstallButton className={styles.secondary} />
          </div>
        </section>
      </main>
      <Footer />
      {auth.dialog && (
        <AuthModal
          initialStep={auth.dialog.step}
          inviteId={auth.invite?.id}
          inviteWorkspaceName={auth.invite?.workspaceName}
          prefillEmail={auth.invite?.invitedEmail ?? undefined}
          subtitle={auth.dialog.subtitle}
          onClose={auth.close}
          // The redirect reacts to the new session.
          onAuthenticated={auth.close}
        />
      )}
      {/* Google may set its own cookies, so it waits for an OK. */}
      {auth.ready && !auth.user && cookies === 'accepted' && (
        <GoogleOneTap enabled={!auth.dialog} onSignedIn={auth.close} />
      )}
    </div>
  )
}
