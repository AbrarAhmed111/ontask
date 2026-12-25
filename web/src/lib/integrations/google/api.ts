import {
  GoogleCalendarItem,
  GoogleMeeting,
  isWebLink,
  readMeeting,
} from '@/lib/google/meetings'
import { GOOGLE_TIMEOUT_MS } from '@/lib/integrations/google/oauth'

const CALENDAR_URL =
  'https://www.googleapis.com/calendar/v3/calendars/primary/events'
const MEET_URL = 'https://meet.googleapis.com/v2/spaces'
const PAGE = 250

// Google no longer accepts the token.
export class GoogleUnauthorized extends Error {}

async function call(url: string, token: string, init: RequestInit = {}) {
  const response = await fetch(url, {
    ...init,
    headers: { ...init.headers, authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(GOOGLE_TIMEOUT_MS),
    cache: 'no-store',
  })
  if (response.status === 401) throw new GoogleUnauthorized()
  if (!response.ok) {
    const body = await response.text().catch(() => '')
    throw new Error(`Google answered ${response.status}: ${body.slice(0, 300)}`)
  }
  return response.json()
}

// The person's own calendar between two moments, soonest first.
export async function readCalendar(
  token: string,
  from: string,
  to: string,
): Promise<GoogleMeeting[]> {
  const params = new URLSearchParams({
    timeMin: from,
    timeMax: to,
    singleEvents: 'true',
    orderBy: 'startTime',
    maxResults: String(PAGE),
  })
  // Not birthdays, focus time or where somebody works from.
  params.append('eventTypes', 'default')
  params.append('eventTypes', 'fromGmail')
  const { items } = (await call(`${CALENDAR_URL}?${params}`, token)) as {
    items?: GoogleCalendarItem[]
  }
  return (items ?? [])
    .map(readMeeting)
    .filter((meeting): meeting is GoogleMeeting => meeting !== null)
}

// A new call nobody is in yet. Who may join without asking follows the
// person's own Google Meet settings.
export async function createMeetLink(token: string): Promise<string> {
  const { meetingUri } = await call(MEET_URL, token, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  })
  if (!isWebLink(meetingUri)) throw new Error('Google sent no meeting link')
  return meetingUri
}
