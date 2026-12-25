import { useMemo } from 'react'
import Link from 'next/link'
import { ExternalLink, MapPin, Users } from 'lucide-react'
import { JoinCall } from '@/components/events/EventParts'
import { useGoogleMeetings } from '@/hooks/useGoogle'
import { shiftDay, workspaceToday } from '@/lib/dailyUpdates'
import { formatEventClock } from '@/lib/events'
import type { GoogleMeeting } from '@/lib/google/meetings'
import { fullDay } from '@/lib/planning/calendar'
import { minutesToInstant } from '@/lib/planning/timeline'
import { PERSONAL_WORKSPACE_PATH } from '@/lib/workspaces'

const DAYS = 14

export function meetingTime(meeting: GoogleMeeting, timeZone: string): string {
  if (meeting.allDay) return 'All day'
  const start = formatEventClock(meeting.startsAt, timeZone)
  return meeting.endsAt === meeting.startsAt
    ? start
    : `${start} – ${formatEventClock(meeting.endsAt, timeZone)}`
}

// The day a meeting is listed under: one that began before today is on today.
export const dayOfMeeting = (
  meeting: GoogleMeeting,
  today: string,
  timeZone: string,
): string => {
  const day = meeting.allDay
    ? meeting.startsAt
    : workspaceToday(timeZone, new Date(meeting.startsAt))
  return day < today ? today : day
}

export function ReconnectGoogle() {
  return (
    <p className="rounded-xl border border-line bg-panel px-4 py-3 text-xs text-muted">
      Google signed OnTask out, so your meetings are not shown.{' '}
      <Link
        href={`${PERSONAL_WORKSPACE_PATH}/settings?integrations-settings`}
        className="font-semibold text-[var(--ws-accent,#375b4b)] hover:underline"
      >
        Connect again
      </Link>
    </p>
  )
}

// The next two weeks of the person's own Google Calendar.
export function GoogleMeetings({
  now,
  timeZone,
}: {
  now: number
  timeZone: string
}) {
  const today = workspaceToday(timeZone, new Date(now))
  const { meetings, expired } = useGoogleMeetings(
    minutesToInstant(today, 0, timeZone),
    minutesToInstant(shiftDay(today, DAYS), 0, timeZone),
  )
  const days = useMemo(() => {
    const byDay = new Map<string, GoogleMeeting[]>()
    for (const meeting of meetings) {
      if (!meeting.allDay && Date.parse(meeting.endsAt) <= now) continue
      const day = dayOfMeeting(meeting, today, timeZone)
      byDay.set(day, [...(byDay.get(day) ?? []), meeting])
    }
    return [...byDay].sort(([a], [b]) => (a < b ? -1 : 1))
  }, [meetings, now, today, timeZone])

  if (expired) return <ReconnectGoogle />
  if (days.length === 0) return null
  return (
    <section
      aria-labelledby="google-meetings"
      className="rounded-2xl border border-line bg-panel shadow-sm"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-line/70 px-5 py-3">
        <h2 id="google-meetings" className="text-sm font-bold text-ink">
          From Google Calendar
        </h2>
        <p className="text-[11px] text-muted">
          The next two weeks. Only you see these.
        </p>
      </div>
      {days.map(([day, rows]) => (
        <div key={day} className="px-5 py-3">
          <h3 className="text-[10px] font-bold uppercase tracking-[0.14em] text-muted">
            {day === today ? 'Today' : fullDay(day)}
          </h3>
          <ul className="divide-y divide-line/70">
            {rows.map(meeting => (
              <li
                key={`${meeting.id}-${meeting.startsAt}`}
                className="flex flex-wrap items-center gap-x-4 gap-y-2 py-2.5"
              >
                <span className="w-28 shrink-0 text-xs font-bold tabular-nums text-ink">
                  {meetingTime(meeting, timeZone)}
                </span>
                <div className="min-w-0 flex-1">
                  {meeting.googleUrl ? (
                    <a
                      href={meeting.googleUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex max-w-full items-center gap-1.5 text-sm font-semibold text-ink hover:underline"
                    >
                      <span className="truncate">{meeting.title}</span>
                      <ExternalLink
                        size={11}
                        aria-label="Opens in Google Calendar"
                        className="shrink-0 text-muted"
                      />
                    </a>
                  ) : (
                    <p className="truncate text-sm font-semibold text-ink">
                      {meeting.title}
                    </p>
                  )}
                  {(meeting.guests > 0 || meeting.location) && (
                    <p className="mt-0.5 flex flex-wrap gap-x-3 text-[11px] text-muted">
                      {meeting.guests > 0 && (
                        <span className="inline-flex items-center gap-1">
                          <Users size={11} />
                          {meeting.guests === 1
                            ? '1 other person'
                            : `${meeting.guests} other people`}
                        </span>
                      )}
                      {meeting.location && (
                        <span className="inline-flex min-w-0 items-center gap-1">
                          <MapPin size={11} className="shrink-0" />
                          <span className="truncate">{meeting.location}</span>
                        </span>
                      )}
                    </p>
                  )}
                </div>
                {meeting.joinUrl && <JoinCall url={meeting.joinUrl} quiet />}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  )
}
