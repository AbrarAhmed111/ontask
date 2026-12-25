// A meeting from the person's own Google Calendar, as the pages show it. Never
// stored: see docs/superpowers/specs/2026-12-25-google-design.md.
export type GoogleMeeting = {
  id: string
  title: string
  // Instants; for an all-day one, the days ("2026-12-25", the last included).
  startsAt: string
  endsAt: string
  allDay: boolean
  location: string | null
  // People invited besides oneself.
  guests: number
  joinUrl: string | null
  // The meeting in Google Calendar.
  googleUrl: string | null
}

export type GoogleStatus = {
  // This OnTask has been set up for Google Calendar and Meet.
  available: boolean
  connection: {
    email: string
    expired: boolean
    calendar: boolean
    meet: boolean
  } | null
}

type Person = {
  self?: boolean
  resource?: boolean
  responseStatus?: string
}
type When = { date?: string; dateTime?: string }
export type GoogleCalendarItem = {
  id?: string
  status?: string
  summary?: string
  location?: string
  start?: When
  end?: When
  attendees?: Person[]
  organizer?: Person
  creator?: Person
  hangoutLink?: string
  htmlLink?: string
  conferenceData?: {
    entryPoints?: { entryPointType?: string; uri?: string }[]
  }
}

export const isWebLink = (value: string | null | undefined): value is string =>
  typeof value === 'string' && /^https:\/\/[^\s/]+\S*$/.test(value)

const dayBefore = (day: string) =>
  new Date(Date.parse(`${day}T00:00:00Z`) - 864e5).toISOString().slice(0, 10)

// null for what is not a meeting to go to: cancelled, declined, or broken.
export function readMeeting(item: GoogleCalendarItem): GoogleMeeting | null {
  const attendees = item.attendees ?? []
  const me = attendees.find(person => person.self)
  const allDay = Boolean(item.start?.date)
  const startsAt = item.start?.dateTime ?? item.start?.date
  const endsAt = item.end?.dateTime ?? item.end?.date
  if (
    !item.id ||
    !startsAt ||
    !endsAt ||
    item.status === 'cancelled' ||
    me?.responseStatus === 'declined'
  )
    return null

  // A call link goes to whoever is invited. Somebody can have a meeting in
  // their calendar without that, such as one shared with them to look at.
  const invited =
    attendees.length === 0 ||
    Boolean(me || item.organizer?.self || item.creator?.self)
  const link =
    item.hangoutLink ??
    item.conferenceData?.entryPoints?.find(
      entry => entry.entryPointType === 'video',
    )?.uri

  return {
    id: item.id,
    title: item.summary?.trim() || '(No title)',
    startsAt: allDay ? startsAt : new Date(startsAt).toISOString(),
    // Google ends an all-day event on the day after its last.
    endsAt: allDay ? dayBefore(endsAt) : new Date(endsAt).toISOString(),
    allDay,
    location: item.location?.trim() || null,
    guests: attendees.filter(person => !person.self && !person.resource).length,
    joinUrl: invited && isWebLink(link) ? link : null,
    googleUrl: isWebLink(item.htmlLink) ? item.htmlLink : null,
  }
}
