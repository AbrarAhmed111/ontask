'use client'

import { useEffect } from 'react'
import { reportError } from '@/lib/errors/reportError'

// When even the layout failed: no styles and no other part of the app.
export default function GlobalError({
  error,
  reset,
}: {
  error: Error
  reset: () => void
}) {
  useEffect(() => reportError(error), [error])
  return (
    <html lang="en">
      <body style={{ fontFamily: 'system-ui', padding: 32 }}>
        <h1>Something went wrong</h1>
        <p>OnTask could not open. Your work is saved.</p>
        <button type="button" onClick={reset}>
          Try again
        </button>
      </body>
    </html>
  )
}
