'use client'

import * as React from 'react'
import Link from 'next/link'
import { AlertTriangle } from 'lucide-react'
import { reportError } from '@/lib/errors/reportError'

export default function Error({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  React.useEffect(() => {
    console.error(error)
    reportError(error)
  }, [error])

  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-paper px-4 text-ink">
      <div className="max-w-md text-center">
        <div className="mx-auto mb-6 grid h-16 w-16 place-items-center rounded-2xl bg-coral/10 text-coral">
          <AlertTriangle size={30} aria-hidden />
        </div>

        <h1 className="mb-3 text-3xl font-bold tracking-tight md:text-4xl">
          Something went wrong
        </h1>

        <p className="mx-auto mb-8 text-sm leading-6 text-muted">
          We hit an unexpected error. Try again, or head back home.
        </p>

        <div className="flex flex-col justify-center gap-3 sm:flex-row">
          <button
            type="button"
            onClick={() => reset()}
            className="rounded-lg bg-forest px-5 py-2.5 text-xs font-semibold text-on-accent shadow-sm transition hover:opacity-90"
          >
            Try again
          </button>

          <Link
            href="/workspaces"
            className="rounded-lg border border-line bg-panel px-5 py-2.5 text-center text-xs font-semibold text-forest transition hover:border-forest"
          >
            Go to your workspaces
          </Link>
        </div>

        {process.env.NODE_ENV === 'development' && (
          <details className="mx-auto mt-8 max-w-2xl text-left">
            <summary className="cursor-pointer text-xs text-muted hover:text-ink">
              Error details (development)
            </summary>
            <pre className="mt-2 overflow-auto rounded-lg bg-[#18221f] p-4 text-xs text-[#e17d5c]">
              {error.message}
            </pre>
          </details>
        )}
      </div>
    </main>
  )
}
