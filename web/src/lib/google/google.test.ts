import { describe, expect, it } from 'vitest'
import { readPicked } from '@/lib/google/drivePicker'
import { GoogleCalendarItem, readMeeting } from '@/lib/google/meetings'

const item = (over: Partial<GoogleCalendarItem> = {}): GoogleCalendarItem => ({
  id: 'm1',
  status: 'confirmed',
  summary: 'Review',
  start: { dateTime: '2026-12-25T10:00:00+05:00' },
  end: { dateTime: '2026-12-25T10:30:00+05:00' },
  hangoutLink: 'https://meet.google.com/abc-defg-hij',
  htmlLink: 'https://www.google.com/calendar/event?eid=1',
  ...over,
})

describe('a meeting from Google Calendar', () => {
  it('is read with its time as an instant', () => {
    expect(readMeeting(item({ location: ' Room 2 ' }))).toEqual({
      id: 'm1',
      title: 'Review',
      startsAt: '2026-12-25T05:00:00.000Z',
      endsAt: '2026-12-25T05:30:00.000Z',
      allDay: false,
      location: 'Room 2',
      guests: 0,
      joinUrl: 'https://meet.google.com/abc-defg-hij',
      googleUrl: 'https://www.google.com/calendar/event?eid=1',
    })
  })

  it('ends an all-day one on its last day', () => {
    const meeting = readMeeting(
      item({ start: { date: '2026-12-25' }, end: { date: '2026-12-27' } }),
    )
    expect(meeting).toMatchObject({
      allDay: true,
      startsAt: '2026-12-25',
      endsAt: '2026-12-26',
    })
  })

  it('leaves out what nobody goes to', () => {
    expect(readMeeting(item({ status: 'cancelled' }))).toBeNull()
    expect(
      readMeeting(
        item({ attendees: [{ self: true, responseStatus: 'declined' }] }),
      ),
    ).toBeNull()
    expect(readMeeting(item({ start: undefined }))).toBeNull()
  })

  it('gives the call only to those invited', () => {
    const others = [{ responseStatus: 'accepted' }, { resource: true }]
    // In the calendar, but not on the list.
    expect(readMeeting(item({ attendees: others }))).toMatchObject({
      joinUrl: null,
      guests: 1,
    })
    for (const mine of [
      { attendees: [...others, { self: true }] },
      { attendees: others, organizer: { self: true } },
      { attendees: others, creator: { self: true } },
    ])
      expect(readMeeting(item(mine))?.joinUrl).toBe(
        'https://meet.google.com/abc-defg-hij',
      )
  })

  it('finds the call of another service, and only as a web link', () => {
    const with_ = (uri: string) =>
      readMeeting(
        item({
          hangoutLink: undefined,
          conferenceData: {
            entryPoints: [
              { entryPointType: 'phone', uri: 'tel:+1' },
              { entryPointType: 'video', uri },
            ],
          },
        }),
      )?.joinUrl
    expect(with_('https://zoom.us/j/1')).toBe('https://zoom.us/j/1')
    expect(with_('javascript:alert(1)')).toBeNull()
  })
})

describe('files picked in Google Drive', () => {
  it('keeps the name, kind and link, and nothing that is not in Drive', () => {
    expect(
      readPicked([
        {
          name: 'Plan',
          mimeType: 'application/vnd.google-apps.document',
          url: 'https://docs.google.com/document/d/1/edit?usp=drive_web',
        },
        {
          name: 'Logo.png',
          sizeBytes: '2048',
          url: 'https://drive.google.com/file/d/2/view',
        },
        { name: 'Trap', url: 'https://docs.google.com.evil.co/x' },
        { name: 'No link' },
      ]),
    ).toEqual([
      {
        name: 'Plan',
        mimeType: 'application/vnd.google-apps.document',
        size: 0,
        url: 'https://docs.google.com/document/d/1/edit?usp=drive_web',
      },
      {
        name: 'Logo.png',
        mimeType: 'application/octet-stream',
        size: 2048,
        url: 'https://drive.google.com/file/d/2/view',
      },
    ])
  })
})
