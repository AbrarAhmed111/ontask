# Google Calendar, Meet and Drive

Part 6 of the professional roadmap. The Owner asked for: Google Drive for files,
Google Calendar for upcoming events and meetings, and Google Meet links shown on
an upcoming event only to those it invites.

## What people get

- **Calendar.** Connect Google once in Settings, Integrations. The next meetings
  from your own Google Calendar then show on Today (in the timeline) and on the
  Personal Workspace's Events page, each with its Join button. Only you see them.
- **Meet.** An event in OnTask can carry a video call link. With Google
  connected, one press makes a Google Meet link; any other `https` link can be
  pasted. The link is shown only to whoever made the event and the people the
  event is for. Everybody else in the workspace sees the event without it, and
  is told that the link is for those invited.
- **Drive.** "Google Drive" next to "Add" in Resources and in a project's Files
  opens Google's own file picker. The chosen files are listed like any other,
  with a link. OnTask never copies them: Drive decides who can open them.

## Decisions

- **One connection per person, never per workspace.** A calendar is private. The
  connection covers `calendar.events.readonly` and `meetings.space.created`,
  nothing else. OnTask cannot change a calendar.
- **Drive is asked for separately, in the browser**, with `drive.file` (only the
  files the person picks). Its token never reaches our server.
- **Meetings from Google are never stored.** They are read when a page needs
  them and kept in memory for that tab.
- **Tokens** are encrypted (AES-256-GCM, bound to the person) before they reach
  the database, in a table no signed-in person can read. Only the server can.
- **The database decides who sees a call link.** It is in a table of its own with
  its own row rule, not a column of the event, which everybody can read. Taking
  someone off the event takes the link away at once.
- **A Meet link is made with the Meet API**, not by writing an event into
  somebody's Google Calendar: no copies to keep in step, no surprise emails.
- Without the settings below, every Google button stays hidden and a link can
  still be pasted by hand.

## Rejected

- Two-way calendar sync: large, and a wrong guess changes people's calendars.
- Copying Drive files into OnTask: two versions of one document.
- Asking for all of Drive: `drive.file` needs no security review by Google.

## Settings (all optional)

`GOOGLE_CLIENT_SECRET` and `INTEGRATION_ENCRYPTION_KEY` turn on Calendar and Meet
(with `NEXT_PUBLIC_GOOGLE_CLIENT_ID`, which already exists).
`NEXT_PUBLIC_GOOGLE_API_KEY` and `NEXT_PUBLIC_GOOGLE_PROJECT_NUMBER` turn on Drive.
