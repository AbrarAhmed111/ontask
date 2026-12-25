import { useCallback, useEffect, useState } from 'react'
import type { GoogleMeeting, GoogleStatus } from '@/lib/google/meetings'
import { onResync } from '@/lib/realtime/onResync'

const API = '/api/integrations/google'

type Failure = { ok: false; error: string }
async function request<T>(
  path: string,
  init?: RequestInit,
): Promise<{ ok: true; body: T } | (Failure & { reason?: string })> {
  const fallback = 'Google could not be reached. Try again.'
  try {
    const response = await fetch(`${API}${path}`, init)
    const body = await response.json()
    return response.ok
      ? { ok: true, body }
      : { ok: false, error: body.error ?? fallback, reason: body.reason }
  } catch {
    return { ok: false, error: fallback }
  }
}

// The signed-in person's own connection. null until it is known, and when it
// could not be read: the pages then show nothing of Google.
export function useGoogleStatus(enabled = true) {
  const [status, setStatus] = useState<GoogleStatus | null>(null)
  useEffect(() => {
    if (!enabled) return
    let cancelled = false
    void request<GoogleStatus>('').then(result => {
      if (!cancelled && result.ok) setStatus(result.body)
    })
    return () => {
      cancelled = true
    }
  }, [enabled])

  const disconnect = useCallback(async () => {
    const result = await request('/disconnect', { method: 'POST' })
    if (result.ok) setStatus({ available: true, connection: null })
    return result
  }, [])
  return { status, disconnect }
}

export async function createMeetLink(): Promise<
  { ok: true; url: string } | Failure
> {
  const result = await request<{ url: string }>('/meet', { method: 'POST' })
  return result.ok ? { ok: true, url: result.body.url } : result
}

const REFRESH_MS = 5 * 60 * 1000

// The person's own Google meetings between two moments, read again every few
// minutes and when they come back to the tab. Empty without a connection.
export function useGoogleMeetings(from: string | null, to: string | null) {
  const [found, setFound] = useState<{
    // For another day, last day's meetings are not shown meanwhile.
    key: string
    meetings: GoogleMeeting[]
    expired: boolean
  } | null>(null)
  const key = from && to ? `${from}|${to}` : null

  useEffect(() => {
    if (!from || !to || !key) return
    let cancelled = false
    let timer: number | undefined
    let connected = true
    // Not while nobody is looking.
    const later = () => {
      timer = window.setTimeout(
        () => (document.visibilityState === 'visible' ? void load() : later()),
        REFRESH_MS,
      )
    }
    const load = async () => {
      window.clearTimeout(timer)
      if (!connected) return
      const result = await request<{ meetings: GoogleMeeting[] }>(
        `/calendar?${new URLSearchParams({ from, to })}`,
      )
      if (cancelled) return
      if (result.ok)
        setFound({ key, meetings: result.body.meetings, expired: false })
      else if (result.reason) {
        // Nothing more to ask for until they connect, which reloads the page.
        connected = false
        setFound({
          key,
          meetings: [],
          expired: result.reason === 'expired',
        })
      }
      // Anything else passes: what was there stays.
      if (connected) later()
    }
    void load()
    const stopResync = onResync(() => void load())
    return () => {
      cancelled = true
      window.clearTimeout(timer)
      stopResync()
    }
  }, [from, to, key])

  return found && found.key === key
    ? { meetings: found.meetings, expired: found.expired }
    : NOTHING
}
const NOTHING = { meetings: [] as GoogleMeeting[], expired: false }
