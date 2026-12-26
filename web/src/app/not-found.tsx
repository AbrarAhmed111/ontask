'use client'

import * as React from 'react'
import Link from 'next/link'
import { Compass } from 'lucide-react'

export default function NotFound() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-paper px-4 text-ink">
      <div className="max-w-md text-center">
        <div className="mx-auto mb-6 grid h-16 w-16 place-items-center rounded-2xl bg-forest/10 text-forest">
          <Compass size={30} aria-hidden />
        </div>

        <p className="mb-2 text-[10px] font-semibold uppercase tracking-[0.2em] text-coral">
          Error 404
        </p>

        <h1 className="mb-3 text-3xl font-bold tracking-tight md:text-4xl">
          This page doesn&apos;t exist
        </h1>

        <p className="mx-auto mb-8 text-sm leading-6 text-muted">
          The link may be broken or the page may have moved.
        </p>

        <div className="flex flex-col justify-center gap-3 sm:flex-row">
          <Link
            href="/workspaces"
            className="rounded-lg bg-forest px-5 py-2.5 text-center text-xs font-semibold text-on-accent shadow-sm transition hover:opacity-90"
          >
            Go to your workspaces
          </Link>

          <button
            type="button"
            onClick={() => window.history.back()}
            className="rounded-lg border border-line bg-panel px-5 py-2.5 text-xs font-semibold text-forest transition hover:border-forest"
          >
            Go back
          </button>
        </div>
      </div>
    </main>
  )
}
