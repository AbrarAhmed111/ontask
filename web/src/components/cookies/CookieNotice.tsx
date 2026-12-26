'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { setCookieChoice, useCookieChoice } from '@/lib/cookieChoice'
import { useSidebarMode } from '@/lib/sidebarMode'

// Both answers look the same on purpose: neither is pushed.
const BUTTON =
  'rounded-lg border border-line bg-surface px-3.5 py-2.5 text-xs font-semibold text-ink transition hover:border-forest hover:text-forest'

// Asks about cookies on every page until there is an answer. It never blocks
// the page.
export function CookieNotice() {
  const choice = useCookieChoice()
  const sidebarMode = useSidebarMode()
  const inWorkspace = /^\/workspaces\/[^/]+/.test(usePathname() ?? '')

  if (choice !== 'unanswered') return null
  return (
    <section
      aria-labelledby="cookie-notice-title"
      // In a workspace, clear of the sidebar and, on a phone, of the round
      // button of the messages.
      className={`fixed left-4 z-40 w-[min(380px,calc(100vw-32px))] rounded-2xl border border-line bg-panel p-5 text-ink shadow-lg animate-[fadeIn_220ms_ease-out] print:hidden ${
        inWorkspace
          ? `bottom-[calc(4.25rem+env(safe-area-inset-bottom))] sm:bottom-4 ${sidebarMode === 'expanded' ? 'sm:left-60' : 'sm:left-[84px]'}`
          : 'bottom-[max(1rem,env(safe-area-inset-bottom))]'
      }`}
    >
      <h2 id="cookie-notice-title" className="text-sm font-bold">
        Cookies on OnTask
      </h2>
      <p className="mt-1.5 text-xs leading-5 text-muted">
        We use cookies to keep you signed in. With your OK, Google can also show
        its quick sign-in, which may set its own.{' '}
        <Link href="/cookies" className="font-semibold text-forest underline">
          Cookie Policy
        </Link>
      </p>
      <div className="mt-4 grid grid-cols-2 gap-2">
        <button
          type="button"
          className={BUTTON}
          onClick={() => setCookieChoice('necessary')}
        >
          Only necessary
        </button>
        <button
          type="button"
          className={BUTTON}
          onClick={() => setCookieChoice('accepted')}
        >
          Accept
        </button>
      </div>
    </section>
  )
}
