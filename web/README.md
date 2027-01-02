<div align="center">

# OnTask

**A calm place to plan work, focus deeply, and move projects forward together.**

Sign in for a private Personal Workspace and invite-only Shared Workspaces. Plan
daily tasks and larger Goals with dependencies, track the focused time you
actually spend, flag what's blocking work, share notes and files, see teammates
work in real time, and get an AI-written Daily Report of what got done.

Built by **[Abrar Ahmed](https://www.abrarahmed.pro)**

</div>

---

OnTask started as an intentionally simple personal timer: open the dashboard,
add today's work, start one task, pause when needed, keep moving. It's grown
from there into two cooperating services — this Next.js app and a companion AI
microservice ([`ontask-llm`](../llm)) — that add authenticated accounts,
Personal and Shared Workspaces with Goals, blockers, notes, files and live
presence, and a daily AI-generated narrative of a workspace's work.

## Core Concepts

OnTask keeps three measurements separate:

- **Daily focus target**: how much focused work you want to complete today.
- **Actual work time**: the time recorded by active task timers. Paused time
  does not count.
- **Long-term goal progress**: a percentage that you update manually for an
  optional larger goal.

Working for two hours does not automatically change goal progress. For example,
you can work on a course for two hours and manually update its overall progress
from 60% to 70%.

## Personal Workspace, Shared Workspaces

OnTask needs an account and has two places to work: privately in the Personal
Workspace, and together in Shared Workspaces.

|                        | Where                            | Who                                  | What you get                                                                                                                                                                                                       |
| ---------------------- | -------------------------------- | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Personal Workspace** | `/workspaces/personal-workspace` | Every registered user, automatically | A private, owner-only workspace: goals, tasks and subtasks, focused time, progress, activity/history, resources, and an optional AI Daily Report (off until you turn it on). Nothing to create, nothing to invite. |
| **Shared Workspaces**  | `/workspaces/<slug>`             | Invited members                      | The same workspace features plus members, invitations, assignments and team activity.                                                                                                                              |

`/workspaces` is a signed-in user's hub: their pending invitations, their
Personal Workspace, and their shared workspaces — "which workspace do I want to
work in?".

Each card says how many notifications are unread behind it. On a phone, hold a
card to go straight to one of its pages or to mark them all as read.

**Where sign-in lands you**

- First login with no pending invitation → the Personal Workspace, with a
  one-time welcome (remembered on the user's profile, so it never repeats).
- First login **with** a pending invitation → `/workspaces`, where the
  invitation waits for an explicit Accept or Reject. Nothing is ever
  auto-accepted.
- Every later login → `/workspaces`.
- `/` is open to everybody; signed-in users get an **Open OnTask** button there.
  Signing in on it leads to the places above. A signed-out visitor who opens
  anything under `/workspaces` is sent to the sign-in prompt.

**One implementation, two workspace types.** A Personal Workspace is a row in
the same `workspaces` table as a shared one, with `type = 'personal'`. Goals,
tasks, time entries, activity, resources, notifications and Daily Reports all
key off `workspace_id`, so it reuses every one of them — it just has one member,
its owner. The rules are enforced in Postgres, not only in the UI
([`0028_personal_workspaces.sql`](supabase/migrations/0028_personal_workspaces.sql)):
one personal workspace per user (unique index), no invitations and no other
members (triggers), `type` never changes, it can't be deleted or left through
the API, and row-level security keeps it invisible to everyone else. Because
`/workspaces/personal-workspace` is the same URL for every user, it's an alias
that resolves to _the signed-in user's own_ personal workspace — it can never
reach anyone else's — and the slug is reserved so a shared workspace can't take
it.

**Old guest tasks carry over.** OnTask used to have a guest mode on `/`, which
kept tasks in the browser. Somebody who still has some is told so on the landing
page, and after signing in is asked _"Save it to your Personal Workspace?"_ —
**Save My Work** imports them (subtasks become a Goal, recorded time is kept) in
one atomic database call; **Start Fresh** begins without them.

## Features

Everything below lives in one of the two places above. Here is what each one
includes:

| Feature                                                      |     Guest      |            Personal            |         Shared          |
| ------------------------------------------------------------ | :------------: | :----------------------------: | :---------------------: |
| Where your data lives                                        |    Browser     |            Supabase            |        Supabase         |
| Tasks with planned durations and a one-at-a-time focus timer |       ✓        |               ✓                |            ✓            |
| Subtasks                                                     | Under any task |          Inside Goals          |      Inside Goals       |
| Due dates, reminders, priority, labels and repeating tasks   |       —        |               ✓                |            ✓            |
| Search, filters, sorting and saved views                     |       —        |               ✓                |      ✓ (shareable)      |
| Daily focus target                                           |       ✓        |               —                |            —            |
| Goals and task dependencies                                  |       —        |               ✓                |            ✓            |
| Shared notes on tasks                                        |       —        |               ✓                |            ✓            |
| Resources (file uploads)                                     |       —        |               ✓                |            ✓            |
| Activity feed                                                |       —        |               ✓                |            ✓            |
| Notifications                                                |       —        | Own + every shared workspace's |    That workspace's     |
| Automatic AI Daily Report                                    |       —        |   Opt-in; days with activity   | ✓ (Admins can turn off) |
| Reports with a written summary, Ask OnTask, suggested tasks  |       —        |               ✓                |            ✓            |
| Weekly Report on Monday morning                              |       —        |             Opt-in             | ✓ (Admins can turn off) |
| Projects, with pages for clients                             |       —        |               —                |            ✓            |
| Messages, one to one and in groups, also with clients        |       —        |               —                |            ✓            |
| Google Calendar meetings on Today and Events                 |       —        |               ✓                |            —            |
| Video call links on Events, files from Google Drive          |       —        |               ✓                |            ✓            |
| Push and email alerts                                        |       —        |               ✓                |            ✓            |
| Slack Integration                                            |       —        |               —                |            ✓            |
| Members, invitations, assignments, live presence             |       —        |               —                |            ✓            |
| Task blockers                                                |       —        |               —                |            ✓            |
| Guided tour                                                  |       —        |  Once on sign-up, then replay  |  Replay from Settings   |

### Landing Page

`/`, for everybody ([`components/landing`](src/components/landing)):

- A workspace that stands up as you scroll, one day in which Google Calendar,
  Meet, Drive, GitHub and Slack each land on the day's card, messages beside the
  work, and how to install OnTask.
- Below the top, the 30-second product film (`FilmSection`, files in
  `public/film`). A quiet part of it (`ontask-quiet-*`, from 8.3 s) moves while
  it is on screen; a press fetches the whole film and plays it with sound. The
  section takes the film's background colours as it plays (`filmGround.ts`), so
  a new film needs new colours there. The quiet part is fetched once the page
  has loaded and the film is at most a screen away. Both come as AV1 and, for
  browsers without that, H.264. With reduced motion or data saving it waits for
  a press.
- Scrolling only sets a CSS variable (`--p`, see `useScrollProgress`), so there
  is no animation library. With reduced motion everything shows as it ends up.
- Links to sign in, invitations and expired email links open their dialog here
  (`useLandingAuth`).
- How many people use OnTask is a number in `Hero.tsx`, updated by hand.
- A card asks about cookies on every page until answered (`CookieNotice`).
  Google One Tap loads only after **Accept**; the answer can be changed on
  `/cookies` (`lib/cookieChoice.ts`).
- `/terms`, `/privacy` and `/cookies` are linked in the footer and at sign-up.
  They describe what the code does with data, so change them together with it.

### Goals and Dependencies

- Create larger outcomes with a name, a description, an optional target date,
  and active, completed, or archived states.
- Organize Goal work as a Goal → task → subtask tree. Goals are the only place
  tasks nest; ordinary Personal and Shared Workspace tasks stay flat.
- See a Goal's progress (the share of its tasks that are done), its focused
  time, and how many of its tasks are blocked.
- Link tasks with dependencies, inside a Goal or across Goals: a task can wait
  on one or more others and becomes ready once every one of them is completed or
  skipped. Blocked and ready states are derived from the tasks themselves. A
  task's details show what comes before and after it, and which of those will be
  late because something before them is.
- Keep time tracking, task progress, and Goal progress as separate measurements.

### Focused Time

- A user can run one active task per workspace, so Personal and Shared
  Workspaces can each have an independent focus timer.
- Starting another task pauses the user's active task in that same workspace,
  preserving recorded focused time.
- Assigned members control Shared Workspace timers; the Owner and Admins can
  emergency-stop a member's running timer without taking ownership of the work.
- Working Now excludes paused, blocked, completed, and skipped tasks.
- Reassigning a running task stops its timer and keeps the time already recorded
  with whoever worked it; the new assignee resumes it. A Shared Workspace task
  needs an assignee before its timer can start.
- Raising a completed task's planned time above the time already worked reopens
  it as paused, ready to resume. Nothing ever starts on its own, and a skipped
  task stays skipped.
- When a running task's planned time runs out it is completed automatically — by
  the assigned member's open browser, and only on the database's say-so: the app
  names the timer run it saw and the database, on its own clock and holding the
  task's row lock, completes it only if that run is still going and really is
  out of time. A task paused, restarted, extended or already completed elsewhere
  is left alone, and a repeated request never logs the completion twice. Nothing
  is completed from data the app has only cached; it waits for the server's
  answer first.

### Shared Notes and Resources

- Add shared notes to any workspace task — a plain task or one inside a Goal —
  with realtime updates and note counts on task cards. Everyone who can see the
  task can read its notes; only a note's author can edit or delete it.
- Upload several files at once. Each file uploads independently with its own
  status, so one failure never blocks the rest.
- Search resources and filter them by Documents, Images, PDFs, or Other. Cards
  preview images and the first lines of text and CSV files, and label Word,
  Excel, PowerPoint, and PDF files with a type badge.
- Download files through short-lived signed links. The uploader, the Owner,
  Admins, and Members allowed to delete other people's work can delete a file,
  and deleting removes the stored file too.
- Files sit in a private Supabase Storage bucket and are isolated per workspace
  by storage policies, so Personal and Shared Workspaces never see each other's.

### Accounts & Sign-in

- Email/password accounts and Google Sign-In (One Tap), via Supabase Auth.
- Password reset: "Forgot password?" emails a link to `/reset-password`. The
  link works once, in any browser or device, and expires after an hour. The form
  never tells whether an address has an account, and sends at most one email per
  minute to the same one.
- A Personal Workspace is created automatically for every account.
- Guest → Personal Workspace: tasks created before signing in can be saved into
  the new account's Personal Workspace instead of being lost.
- An account menu with your name, a link to **All workspaces**, and Log out.
  Signing out also stops Google One Tap from silently picking the same account
  again.

### Shared Workspaces

- Create workspaces with a name, description, timezone, and accent color; the
  accent themes the workspace for everyone in it. Each one has a readable URL
  (`/workspaces/<slug>`) with separate Overview, Members, and Settings pages.
- Invite teammates by email (the Owner, Admins, and Members allowed to invite;
  only the Owner invites somebody as an Admin). Invitations move through
  pending, accepted, rejected, expired, and cancelled, expire after 14 days, and
  arrive as an email whose link picks up where the invitee left off once they
  sign in. Invitees accept or reject from **All workspaces**, optionally giving
  a reason; whoever can invite can cancel or clear invitations, and other
  members only see the pending ones.
- Roles, permissions and job titles: see [Team Access](#team-access).
- Flat workspace tasks, each with a planned duration, an assignee, and an
  optional progress label, reordered by dragging. Nesting is reserved for
  [Goals](#goals-and-dependencies).
- An overview that leads with live counts (to do, in progress, blocked, done
  today), your own tasks, what needs attention and who is **working now**. Below
  them are the tasks outside Goals (closed until you open them), Goals,
  Resources and the Daily Report, one line each until opened.
- A task is one line in a list; clicking its name opens it in a panel at the
  side, where its name, people, dates and description are changed in place, next
  to its dependencies, notes and activity.
- Shared timers sync in real time via Supabase Realtime — teammates see a task
  move between queued, working, paused, blocked, completed, and skipped as it
  happens.
- Live presence: a status dot on each member's avatar shows who currently has
  the workspace open, with a brief animation on the moment someone comes online
  or goes offline.
- An activity feed of what happened across the workspace: tasks created, edited,
  started, paused, resumed, finished, reopened, deleted, assigned, reassigned,
  and moved; progress changes; Goals and dependencies; blockers; notes;
  resources; and invitations and membership changes.

### Team Access

- **Three roles.** Each Shared Workspace has one **Owner**, any number of
  **Admins**, and **Members**. Admins can do everything the Owner can except
  make or remove other Admins and hand over the workspace.
- **What Members can do** (Settings → Team access) is a switch each for inviting
  people, creating and editing Goals, assigning work to other people, editing
  other people's tasks, deleting other people's work, managing labels, templates
  and shared views, and creating team events. A new workspace starts with Goals,
  assigning, editing and events on, which is what Members could always do.
- **Exceptions for one person** — "..." → **Access** on the Members page changes
  any of these for a single Member, or (Owner only) makes them an Admin.
- **Always allowed** for everybody: creating tasks, working on, editing and
  deleting their own, taking an unassigned task, notes, blockers, ideas and
  daily updates.
- **Job titles** — people write their own on the Members page ("Software
  Engineer"), and it shows wherever they are picked or listed. It is a label and
  gives no access. The Owner and Admins can correct one.
- **Profiles** — clicking a person (top bar, Members, tasks, daily updates,
  activity, chat, projects, reports) opens their profile: email, role, job
  title, live status, local time, working hours and open tasks, with a button to
  message them. **My profile** in the account menu is the same panel for
  yourself, where you change your name, photo, job title and hours. A photo is
  cut to a small square in the browser and kept in the public `avatars` storage
  bucket (`supabase/migrations/20270112120000_profile_photos.sql`). Only people
  who share the workspace can open a profile; clients can't.
- **Handing over** (Settings → Team access, Owner only) — choose a person and
  type the workspace's name. They become the Owner and you become an Admin; only
  the new Owner can undo it. The Owner can leave after handing over.
- A change applies at once, also on pages that are already open. The person it
  is about is notified; role changes and handing over also appear in Activity.

The rules are enforced in Postgres
([`20261226130000_team_access.sql`](supabase/migrations/20261226130000_team_access.sql)),
not only in the UI: [`src/lib/access.ts`](src/lib/access.ts) repeats them to
hide what the database would refuse. Keep the two in step.

### Planning Tasks

Every task in a Personal or Shared Workspace, inside a Goal or not, can carry a
plan. It is set in the add/edit form and shown on the task's card.

- **Due date**, with an optional time, in the workspace's timezone. A task due
  by date is overdue the next day; one with a time is overdue once it passes.
- **Reminders** — on the day or at the due time, 15 minutes, 1 hour, 1 or 2
  days, or 1 week before (several allowed). One more follows if the task becomes
  overdue. They go to everyone still working on the task, or to its creator when
  nobody is assigned, and stop when it is finished. A `pg_cron` job in the
  database sends them, so no tab has to be open.
- **Priority** — Low, Medium, High or Urgent.
- **Labels** — shared by the workspace, each with a colour. Anyone can add one;
  the Owner, Admins and Members allowed to manage labels can rename, recolour or
  delete them (Settings → Workspace).
- **Repeats** — daily, every weekday, weekly or monthly. Finishing or skipping
  the task creates the next one, always due in the future. Development Tasks
  don't repeat: each is one branch and one Pull Request.
- **Finding tasks** — a bar above the queue searches and filters by assignee,
  priority, label and due date, and sorts by due date or priority. It covers the
  queue, the finished tasks and every Goal. Dragging sets the order everyone
  sees, so it is off while the list is filtered or sorted.
- **Saved views** keep a set of filters under a name. A view is private unless
  you share it with the workspace; "Me" in a shared view means whoever opens it.

### Planning Pages

- **Tasks** (every workspace) shows all tasks, in and out of Goals, as a
  **Board** or a **Calendar**, with the filters and saved views above.
  - The board's columns are To do, In progress, Blocked and Done. They come from
    the task's status, so dragging a card is the same as pressing Start, Finish
    or Continue, with the same rules: only people on a task may move it, or
    anyone when nobody is assigned. A card that can't be moved says why.
  - The calendar shows a month or a week with due tasks and events. Dragging a
    task to another day changes its due date and keeps its time.
- **Daily Todo** (top of the Personal Workspace's Overview) is a whiteboard: a
  list for today and one for tomorrow. What is not done when the day ends moves
  to the next day by itself; what is done stays on the day it was done. A todo
  can be made into a task, on its own or in a Goal, and finishing that task
  ticks the todo off. One that repeats daily is there again on the day after it
  was done. A new day starts at midnight in the Personal Workspace's timezone,
  or at a time you choose. Only you can see it.
- **Today** (Personal Workspace) lists what is overdue, due today and not
  planned yet, from every workspace you belong to, beside a timeline of the day
  with your events. Drag a task onto the timeline, or across empty time, to set
  time aside. A time block never starts a timer or changes a due date, and only
  you can see it.
- **All my tasks**, the second tab of Today, lists every open task you are on in
  all your workspaces, grouped by due date, workspace or priority.
- **Tasks** shows a workspace's tasks as a board, a list, a calendar, a timeline
  or a workload. In the list, choose many tasks and change their due date,
  priority or person, finish or delete them together. The timeline draws each
  task from its start to its due date; drag a bar to move it. The workload says
  how much planned time each person has left. Timeline and workload are for wide
  screens.
- **Private notes** — a second tab, "Only you", in a task's notes, and loose
  notes on Today. Nobody else can read them, the workspace owner included, and
  they never reach activity, reports, Slack or the AI.
- **Templates** — save a task, or a Goal with its tasks and subtasks, and start
  new ones from it. A template keeps the plan, not the people, exact dates or
  progress; a due date becomes a number of days. Its creator, the Owner, Admins
  and Members allowed to manage templates can rename or delete it.
- **Ctrl+K** (Command+K on a Mac), or the search button, finds tasks, Goals,
  events, ideas and pages by name in all your workspaces, and people, files and
  the text of notes and messages. It also adds a task to the workspace you pick
  and switches workspace. `/` opens it too, and **C** opens the form for a new
  task.

Dragging also works by touch and by keyboard.

### Projects and Clients

A **project** groups Goals of a Shared Workspace. It has a description, dates, a
health (on track, at risk, off track) and its own page.

- **Progress** comes from the tasks in its Goals; nobody types a percentage. The
  page shows tasks done, overdue and blocked, time worked, a bar for each Goal,
  and how much each person has left.
- **People** on a project have a role in it in their own words ("Design lead"),
  and one of them is the lead. The lead, or whoever may create and edit Goals,
  changes the project and its people. A **private** project shows its page only
  to the people on it, the Owner and Admins; its Goals and tasks stay part of
  the workspace.
- **Updates** are posts with a health, and can be marked "Only the team".
  Everybody in the workspace can comment.
- **Clients** are people outside of the workspace, invited by email to one
  project. They get a page of their own at `/projects/<id>` and never see the
  workspace. For each client you choose whether they see the tasks, the team and
  the files, and whether they may comment.

A client is never a row in `workspace_members`, so every other rule keeps
refusing them; they read through one database function
([`20261227120000_projects.sql`](supabase/migrations/20261227120000_projects.sql)).

The team can ask a project's clients to approve something. A client approves it
or says what has to change; the first answer counts and stays on the page. Each
project also has a conversation for the team, opened from its page.

### Messages

One chat, in two places: the **Inbox** in the sidebar, with conversations on the
left, the open one in the middle and its details on the right; and a **round
button** in the corner of every other page of a Shared Workspace, which opens
the same conversations in up to four small windows. The windows stay open from
page to page; on a phone a conversation fills the screen.

- **General** is there in every Shared Workspace. Everybody who joins is in it
  and everybody who leaves is out of it, by triggers in the database. Clients
  never are.
- **Direct messages** are one conversation for two people, however often it is
  started. **Groups** have a name, a description, a picture and administrators,
  who choose who may write, add people and change the group.
- **Messages** can be formatted, answered, continued in a thread, reacted to,
  forwarded, pinned, saved, corrected and deleted. Up to 10 files of 50 MB each,
  pictures and voice messages go with them. A link gets a card with the title of
  its page. One that could not be sent says so and is sent again when the
  connection is back.
- **Taking a message back**: one waits 4 seconds before it goes, or until the
  next one is sent. Until then **Cancel sending** puts its text and files in the
  field again, and nobody has seen it. The same goes for forwarding.
- **Search** covers people and messages, in one conversation or all of them, and
  finds by author, date and what is in a message.
- **Status**: online, away, do not disturb (for a while or until turned off) and
  when somebody was last there. Who is writing and who has read a message shows
  as well.
- **Notifications** for each conversation: every message, only mentions, or
  nothing. There is a sound, which each device can turn off, and none of it
  while the conversation is on screen or during do not disturb.
- **Small things that save time**: what is pinned stands above the conversation;
  a draft shows in the list; a message is read once it was on screen, and a
  button counts what came in below; the "…" of a conversation in the list pins,
  mutes and archives it. `:heart` finds an emoji, Arrow Up in an empty field
  corrects the last message, Alt with Arrow Up or Down changes the conversation.
  On a phone, hold a message for its menu and swipe it right to answer.

**Who can read what** is decided in the database
([`20270102120000_chat.sql`](supabase/migrations/20270102120000_chat.sql)), by
Row Level Security and functions, never by the app:

- Only those in a conversation can read it and its files: not the Owner, not an
  Admin, and no AI feature. Somebody added to a group later sees what is written
  from then on. Leaving the workspace or the project ends access at once.
- Members see each other. They see a **client** only if they are on a project
  that the client follows, and only then can write to them or put them in a
  group.
- A **client** reads their messages at `/projects/<id>/messages`. They see the
  people on their projects and those in groups they were put in, without email
  addresses; no list of members, no other client, and no other conversation.
- Files are in a private bucket, under the id of their conversation. A file is
  opened by a signed address that lasts ten minutes and is given only to
  somebody who can read its message.

### Google Calendar, Meet and Drive

Optional: without its settings (see [Getting Started](#getting-started)) every
Google button stays hidden.

- **Calendar** — connect your own account in Settings → Integrations. Your next
  meetings then show on Today and on the Personal Workspace's Events page. Only
  you see them, they are never stored, and OnTask can't change your calendar.
- **Meet** — an Event can carry a video call link: one press makes a Google Meet
  link, or paste any `https` link. Only whoever made the Event and the people it
  is for get the link; everybody else is told that there is one.
- **Drive** — "Google Drive" in Resources and in a project's files opens
  Google's file picker and lists the chosen files with a link. OnTask doesn't
  copy them, and Drive decides who can open them.

### Task Blockers

A blocker answers _why can't this task move forward?_ It is not a paused task
(stopped on purpose) and not a Goal dependency (a derived link between two
tasks). It is a shared-workspace feature — a Personal Workspace has no one to
wait on.

- The task's assignee marks it **Blocked** with a reason and can `@mention`
  workspace members. Blocking a running task stops its timer and keeps the
  focused time so far; blocked time is never focused time.
- Everyone in the workspace sees the blocker and who was asked. Only the
  **current assignee** or a **member mentioned in it** can resolve it — the
  workspace owner gets no bypass, and reassigning a task moves the right to the
  new assignee. Resolving puts the task back in the queue and never starts a
  timer.
- A **Blocked** panel on the workspace overview lists every blocked task with
  its reason and who was asked.
- A mentioned member gets an in-app notification that opens the task (once per
  new mention, never for a wording edit); the assignee is told when someone else
  resolves their blocker.
- Blockers appear in the activity feed and in the Daily Report as recorded facts
  (the reason, who was asked, who resolved it); the AI narration can only
  describe them.

The rules are enforced in Postgres, not just the UI
([`0041_task_blockers.sql`](supabase/migrations/0041_task_blockers.sql)); check
them with
[`supabase/tests/0041_task_blockers.sql`](supabase/tests/0041_task_blockers.sql)
against a scratch project.

### Notifications

In-app notifications live in one `notifications` table keyed by `workspace_id`
and are scoped by where you are — the bell only appears _inside_ a workspace,
never on the landing page or the `/workspaces` hub:

- **A shared workspace** shows only that workspace's notifications. Another
  shared workspace's never appear, and "Mark all read" only touches its own.
- **The Personal Workspace** shows its own plus every shared workspace's,
  grouped by workspace, with the workspace's name (in its accent colour) on
  every entry.

Access is enforced in Postgres, not just the UI: a user can read a notification
only while they are a member of its workspace, and can update only its read
state
([`0034_notifications_workspace_scoped_access.sql`](supabase/migrations/0034_notifications_workspace_scoped_access.sql)).

Notifications are created by database triggers reacting to workspace activity,
never by a client insert. Each one opens the task, Goal, or page it is about and
is marked read when opened. They cover tasks assigned or reassigned, tasks
completed or reopened, tasks unblocked, new notes, Goals completed, invitation
responses, members joining or leaving, a change to your role or access, a Daily
Report becoming ready, somebody stopping your timer, blocker mentions and
resolutions, Development Task progress, tasks that are due or overdue, and Event
reminders, changes and cancellations.

**Your notification settings** (Settings → Notifications) are per person and the
same in every workspace: each category can be switched off, and "Browser
notifications" also pops a desktop notification while an OnTask tab is open. The
Owner and Admins decide what a workspace sends; members decide what reaches
them. The choice is enforced in one place in the database — a trigger on
`notifications` drops a row whose category the recipient switched off
(`20260926210000_notification_preferences.sql`) — so every sender respects it.
Losing access to a workspace can't be switched off.

**Alerts outside of OnTask.** Push and email are copies of what is in the bell,
so whatever you switch off there reaches neither.

- **Push** is turned on for each device in Settings → Notifications, and then
  works while OnTask is closed. A phone and the installed app ask once, in a
  dialog; a row on the page then offers it until you answer. Signing out turns
  it off on that device. On an iPhone or iPad, OnTask has to be added to the
  Home Screen first. The app's icon shows how many notifications are unread, and
  what you read on one device leaves the others.
- **Email** is on unless you turn it off. It covers work given to you, words
  addressed to you, dates, changes to your access and the Weekly Report, and
  only what is still unread after 15 minutes. Whatever waits goes into one
  email, at most one in 30 minutes.

**As an app.** OnTask can be installed from the browser on a phone or a
computer. Pages you opened before open again without a connection, with the data
last seen; changes can't be saved until you are back online. The landing page
has an **Install OnTask** button, and `/workspaces` suggests it once on a device
that can (hiding it is remembered there; Settings → This device keeps the
button). Signing out removes what was kept on the device. The installed app
opens with an animated start screen, once for each window; a browser tab never
shows it.

A page opened before opens from the copy on the device at once, and the server's
answer replaces that copy for the next time, so the first opening after a
release can still show the previous version. Every page of a workspace is
fetched ahead, a press is answered at once, and a page that takes longer shows a
line at the top and its outline.

### Guided Tours

A short, contextual tour points at the real interface instead of a setup wizard:
the rest of the app is dimmed, the section being explained stays lit, and a
small card says what it is and what to do there.

- **Personal Workspace tour** — daily tasks, goals, resources and settings.
  Opens once as part of initial user onboarding, after the one-time welcome.
- **Shared Workspace tour** — members, who is working now, tasks, goals,
  resources and activity. It does not open automatically when you join or visit
  a shared workspace; use **Settings → Help & guidance** to replay it.
- Every tour has Back, Next, Skip and Close, a progress indicator, Escape to
  skip and Left/Right to step. Skipping or finishing is remembered, so a tour
  never comes back on its own; **Settings → Help & guidance** replays it.
- A step is only shown if the thing it points at is on screen, so a workspace
  without tasks yet simply has no "Task notes" step.

Progress is stored in Supabase per user, workspace and tour
([`0039_user_tour_progress.sql`](supabase/migrations/0039_user_tour_progress.sql)),
so it follows you across devices. The Personal Workspace row is the user's
initial onboarding checkpoint; existing members are backfilled as onboarded when
that migration runs.

### Automatic Daily Report

- A workspace's **Daily Report** is written automatically **at a configured time
  of day (12:00 PM by default) in its own configured timezone**, covering the
  exact previous rolling 24 hours (not a calendar day) — no one has to click
  "Generate," and OnTask doesn't need to be open. The Owner and Admins can
  change both the timezone and the report time per workspace at any time
  (workspace settings). A Supabase `pg_cron` job ticks every 5 minutes, finds
  workspaces whose configured local time has arrived, and calls the Next.js app
  server-side to build and save the report; a secondary "Regenerate" action
  stays available to any workspace member for the current report.
- **Daily Reports can be turned On or Off per workspace** (Settings → Daily
  Reports, Owner and Admins). A Shared Workspace starts **On**; a Personal
  Workspace starts **Off**, so nobody gets an AI report they didn't ask for. Off
  means no new reports are generated (the scheduler skips the workspace, so no
  AI call is made), the Daily Report section is hidden — no empty card, no "no
  reports yet" placeholder — and reports already written are kept. Turning it
  back On resumes future reports; it doesn't back-fill the one missed while it
  was off. It is enforced in the database, not just hidden in the UI.
- The report reads as a **short narrative, not an activity log**: the AI turns
  the verified facts into one short paragraph (Personal) or one to three
  (Shared) about what actually got done — the tasks worked on, by their real
  titles; what was completed, reopened, blocked or resolved — with repetitive
  pausing and resuming folded together. A Personal Workspace's report is about
  the owner's own work, never "1 member". The exact figures stay separate and
  deterministic, straight from the database: focused time, tasks completed
  (distinct tasks still completed at the end), each task's current status, and
  the report period; the AI never states or recalculates them. The details view
  adds the tasks and their status, workspace changes and blockers; the raw event
  list stays in the Activity feed. If AI narration is unavailable the report
  says so and falls back to a short summary written from those same facts.
- Personal Workspaces that have turned reports on get one only on days with
  recorded activity, so idle accounts never trigger an AI call. Shared
  Workspaces get one every day, even if it just says nothing was recorded.
  Members are notified when a report is ready.
- Generation is structured-first: the app aggregates the window's task events
  into a factual snapshot, hands it to the separate [`ontask-llm`](../llm)
  service, and validates the returned narrative against that snapshot before
  saving it — so the AI can narrate the window but can't invent facts.
- Idempotent by construction: a database uniqueness constraint on
  `(workspace_id, report_end)` plus an atomic claim means the scheduler can run
  concurrently with itself without ever producing duplicate reports; a failed
  generation is retried automatically on the next tick.
- `ontask-llm` is a stateless FastAPI service with a multi-provider LLM gateway
  (Gemini, Groq, OpenAI, Mistral, Cerebras via LangChain) with automatic
  failover and a deterministic non-AI fallback if every provider is unavailable.

### Reports and AI

- **The Reports page** shows a day, week, month or any dates in numbers and
  charts, below a **summary**: a headline, a few sentences, what needs attention
  and what to do next. Every task, Goal and project it names is a link.
- **Weekly Report** — on Monday at 9:00 in the workspace's timezone, the summary
  of the week before is ready and members are notified. It is on in Shared and
  off in Personal Workspaces, and is skipped when nothing happened.
- **Ask OnTask** (the button at the top, Ctrl+K, or the Reports page) is a chat
  beside the page; on a phone it fills the screen. It answers questions such as
  "What is late, and why?" from what the person asking can see, and questions
  about OnTask itself ("How can I leave?") from a guide for their role. Tasks
  come as rows that open, and two or three follow-up questions are offered.
  Answers appear line by line, each line checked first, and can be stopped. The
  conversation is kept in the browser for 30 days and removed at log out.
  - It can **prepare** a new task, another due date, who is on a task, or
    finishing one. Nothing is saved before the person presses the button on the
    card, and it is saved with their own permissions.
  - Questions that need weighing up go to the larger model first
    (`GROQ_FALLBACK_MODEL`).
  - The guide is `src/lib/ai/appGuide.ts`. **Renaming or moving a button or page
    means changing it there too**; `answer.test.ts` fails when a place or a
    quoted button name no longer exists.
- **Suggest tasks** on a Goal proposes tasks to pick from, correct and add.
  **Draft it for me** on a project writes an update for you to correct and post.
- **AI features** (Settings → Reports & AI, Owner and Admins) turns all of this
  off for a workspace. Nothing of it is then sent to the AI service, and
  summaries are written from fixed sentences. The Daily Report has its own
  switch.

What needs attention is computed by the database, never written by a model. The
model gets references instead of people's names, and never gets messages, notes,
files or code. A model that is unavailable, or that says something the facts
don't, is replaced by fixed sentences or an honest "not available". Each person
can ask 40 questions and get 20 suggestions and 20 drafts an hour.

### Slack Integration

Connect any Shared Workspace to a Slack workspace to receive real-time updates
and Daily Reports directly inside a chosen Slack channel:

- **Official OAuth 2.0 Integration** — Click **Add to Slack** in workspace
  settings to authorize via Slack's v2 OAuth flow
  (`/api/integrations/slack/oauth/authorize` & `callback`).
- **Real-Time Workspace Event Alerts** — Automatic Slack Block Kit notifications
  dispatched for key workspace events:
  - Task assignments & reassignments (`assigned`, `reassigned`)
  - Task completions & reopens (`completed`, `reopened`)
  - Task blockers created, blocker `@mentions`, resolutions, and unblocks
    (`blockers`, `mentions`, `resolutions`)
  - Automated Daily Team Activity Reports directly to your channel
    (`daily_reports`)
- **Granular Notification Settings** — Owners and admins can toggle specific
  notification categories on or off per workspace.
- **Destination Channel Selection** — Live fetching of accessible public and
  private Slack channels (`conversations.list`) with single-click selection.
- **Workspace-Scoped Initialization & Zero-Flash Loading** — Slack status is
  loaded during workspace initialization (`useWorkspaceSlack` hook) and cached
  per `userId` + `workspaceId` using `SNAPSHOTS.slackStatus`. Navigating between
  workspace pages (Tasks → Settings → Activity) renders the Slack card
  immediately without visual loading or "Not Connected" flashes.
- **Security & Token Isolation** — Only the server can read the Slack bot token
  or change the connection. Browsers, whatever the person's role, get safe
  metadata (`connected`, `slack_team_name`, `channel_name`, `connection_status`)
  from `get_workspace_slack_status`.
- **Rich Slack Block Kit Formatting** — Formatted notification blocks with
  workspace accent headers, direct clickable task/report links, actor display
  names, and blocker reason quotes.

### Development & GitHub

An optional module for Shared Workspaces that connects development work to
OnTask tasks while developers keep working in GitHub as usual. The Owner or an
Admin turns it on in **Settings → Modules**; turning it off hides it and keeps
every Development Task and its tracking.

- **Development Tasks** are always created new, and are ordinary workspace tasks
  underneath (timers, notes, blockers, Goals and Activity all work unchanged).
  Each has a type — Feature, Bug, Hotfix, Improvement, Refactor, Chore or Docs —
  a priority, a task ID, and a generated branch name
  `<type>/<task ID>-<task title>-<assignee>`: task OT-123 "Phase 2 — LLM DM
  Generation" for Abrar Ahmed →
  `feature/OT-123-phase-2-llm-dm-generation-abrar`; a Bug OT-124 "Phase 2 Web UI
  Bugs" for Iqra → `fix/OT-124-phase-2-web-ui-bugs-iqra`. Task IDs are
  sequential per workspace, assigned by the server (never reused), and written
  into the branch name by it. The final name is shown with a copy button once
  the task is created.
- **OnTask never creates the branch.** The developer copies the name and creates
  it themselves; that exact name is how OnTask recognises the branch and the
  Pull Request opened from it.
- **Tracking is automatic:** branch created → In Development; Pull Request
  opened → In Review; Pull Request merged → Completed. A Pull Request closed
  without merging goes back to In Development and never completes the task.
  Commits never change a task's status.
- The **Development** section on the Overview, right after Goals, shows every
  Development Task by stage; each task has a Code Tracking panel with the
  branch, the Pull Request and short "how does tracking work?" help.
- **GitHub connection** (Settings → GitHub, Owner and Admins) installs the
  OnTask GitHub App on the repositories they pick. OnTask stores only the
  installation id and the chosen repository; short-lived tokens are minted on
  the server when needed, and no GitHub credential ever reaches the browser or
  the database. Webhooks are signature-verified and processed idempotently, and
  opening a task re-checks GitHub (at most once a minute) in case a webhook was
  missed.

### Events

Events help people remember what is happening next without turning OnTask into a
calendar: an Event is _what is happening and when_; its reminder is _when before
it people are told_. There is an **Events** page in every workspace (a list
grouped by day, with Upcoming / All / Workspace / Personal / Past filters) — no
month grid.

- **Personal events** are private to their creator — nobody else, not even the
  owner, can see or change them — and remind only them. They can be created in a
  Shared Workspace or the Personal Workspace; the Personal Workspace's Events
  page lists all of them.
- **Workspace events** belong to a Shared Workspace and every member sees them.
  Reminders go to **everyone** or to **selected members**. Every member can
  create them unless that is turned off (Settings → Team access).
- **Timing** — a date and time in a timezone (the workspace's by default), so
  9:00 AM stays 9:00 AM across daylight-saving changes. Repeats: none, daily,
  every weekday, weekly or monthly. Reminders: at event time, 5/10/15/30
  minutes, 1 hour or 1 day before (several allowed).
- **Reminders are sent by the database**, not a browser tab: a `pg_cron` job
  runs every minute, sends what has come due to the notification center, and
  records each send, so nobody is reminded twice. A reminder missed by more than
  ten minutes is dropped rather than sent late. Moving or cancelling an event
  tells the people it's for; cancelling or deleting stops its reminders.
- **Overview** — the next workspace event you're part of, with a live countdown
  that runs in the browser. It shows "Live now" once it starts, then moves on to
  the next occurrence. The Personal Workspace shows your next personal event.
- **Daily Updates** — a workspace event can ask people to have their Daily
  Update ready; its reminder then links to Daily Updates.
- The Owner and Admins control Events per workspace (Settings → Events): on/off,
  the Overview card and its countdown, and event notifications. Creating a
  workspace event, and moving, cancelling or deleting one, appears in Activity.
  Personal events never do, and events never count as Daily Report activity.

### Settings

**Workspaces.** Every Personal and Shared Workspace has its own Settings page:

- **Workspace details** — name, description (Shared Workspaces only), timezone,
  Daily Report time, and accent theme. Only the Owner and Admins can edit them;
  Members see them read-only. A Personal Workspace keeps its fixed name.
- **Team access** — what Members can do, and handing over the workspace (Shared
  Workspaces only; Members see it read-only).
- **Task labels** — add labels; those who manage them can also rename, recolour
  and delete them.
- **Daily Reports** — an On/Off switch for the workspace's automatic Daily
  Report. Only the Owner and Admins can change it; it saves immediately.
- **Modules** — switch the optional Development module on or off (Shared
  Workspaces only, Owner and Admins).
- **Events** — turn Events on or off, show the upcoming event (and its
  countdown) on the Overview, and workspace event notifications (Shared
  Workspaces only, Owner and Admins).
- **Notifications** — your own notification categories and browser
  notifications, saved to your account and applied in every workspace.
- **GitHub** — connect a repository for Development Task tracking (shown while
  Development is on; Owner and Admins).
- **Slack Integration** — connect Slack workspace, select destination channel,
  toggle notification event types, and manage authorization (Shared Workspaces
  only).
- **Your preferences** — appearance (Light, Dark or System) and the completion
  sound, saved on this device.
- **Help & guidance** — replay the workspace's guided tour.

**Appearance.** Everyone starts in Light. Dark and System (which follows the
computer) apply at once to every page and open tab on that device, and don't
affect teammates. Printed reports and emails stay light.

For developers: every colour has a light and a dark value in
[`src/lib/appearance/palette.ts`](src/lib/appearance/palette.ts), so classes
such as `bg-panel` or `text-emerald-700` follow the mode by themselves and need
no `dark:` version. Use `bg-surface` instead of `bg-white`, and `text-on-accent`
instead of `text-white` on an accent, coral or ink background. The tests fail on
a colour that can't follow the mode.

## What OnTask Does Not Include

OnTask is not intended to become a general productivity suite. It does not
include:

- Pomodoro sessions
- Habit tracking or streaks
- Productivity scores or rankings of people
- Budgets, invoices or billing
- Critical-path planning or resource levelling
- Public/social features beyond invited workspace members and clients
- Changes made while offline and sent later

## Technology

**App (this repo)**

- Next.js 15 App Router, React 18, TypeScript
- Tailwind CSS, Lucide React / React Icons
- Redux Toolkit + React Redux for client-side workspace cache/state
- Supabase (Postgres, Auth, Realtime, Storage, Row Level Security, `pg_cron`)
  for accounts, workspaces, tasks, Goals, notes, files, presence, notifications,
  and activity
- Google One Tap for one-click Google Sign-In
- Nodemailer for workspace invitation emails
- Browser `localStorage` for device preferences and a paint-first workspace
  cache
- Vitest for unit and component tests

**AI microservice ([`ontask-llm`](../llm), separate service)**

- Python, FastAPI, LangChain
- Multi-provider LLM gateway with automatic failover between providers

Signing in, workspaces, and the Daily Report require a configured Supabase
project (and, for the Daily Report specifically, a running `ontask-llm` instance
plus the scheduler env vars above).

## Project Structure

```text
src/
├── app/
│   ├── page.tsx                    # Landing page
│   ├── reset-password/             # Where the link in a password reset email leads
│   ├── projects/                   # What an invited client sees of a project
│   ├── workspaces/                 # Workspace hub + per-workspace pages (shared and personal)
│   │   └── [workspaceSlug]/        # Overview, plus members/ and settings/ routes
│   └── api/
│       ├── workspace-invitations/  # Invitation email delivery
│       ├── workspace-summaries/    # Manual "Regenerate" route (secondary to the scheduler)
│       ├── ask/, goal-tasks/, project-update/, workspace-brief/   # AI features
│       ├── integrations/           # Slack, GitHub and Google
│       └── cron/                   # daily-reports, weekly-reports and alerts (pg_cron -> here)
├── middleware.ts                   # Session refresh and sign-in / Personal Workspace redirects
├── components/
│   ├── auth/                       # Sign-in/sign-up, Google One Tap, prompt to save old guest tasks
│   ├── blockers/                   # Task blocker dialogs, badges, and the Blocked panel
│   ├── install/                    # Install button and banner
│   ├── landing/                    # The landing page
│   ├── legal/                      # Shell of the terms, privacy and cookie pages
│   ├── cookies/                    # The card that asks about cookies, and the control to change the answer
│   ├── goals/                      # Goal cards, progress, and the dependency picker
│   ├── layout/                     # Header, footer, account menu, workspace shell
│   ├── mentions/                   # @mention picker for workspace members
│   ├── notifications/              # Notification bell and panel
│   ├── planning/                   # Board, calendar, Today, My Work, templates, Ctrl+K
│   ├── resources/                  # Resource cards, previews, upload queue
│   ├── settings/                   # Workspace settings cards
│   ├── tasks/                      # Task forms, notes panel, and modals
│   ├── tour/                       # Onboarding tour engine (provider, highlight, popover)
│   ├── ui/                         # Shared primitives (Button, Modal, ...)
│   └── workspaces/                 # Workspace cards, members, tasks, activity, Daily Report
├── hooks/                          # useAuth, useTasks, useTimer, useWorkspace*, ...
├── lib/
│   ├── ai/                         # Facts, references, limits and fallbacks of the AI features
│   ├── auth/, email/, goals/, planning/, realtime/, redux/, supabase/, tasks/
│   ├── notifications.ts, storage.ts, time.ts, dailyReportWindow.ts
│   ├── mentions.ts, resources.ts, resourceUploads.ts
│   ├── tour/                       # Tour definitions, layout maths, persistence
│   ├── tourAnchors.ts              # `data-tour` ids the tours point at
│   ├── workspaces.ts               # Personal-workspace alias + row mapping
│   ├── workspaceNotifications.ts   # Notification scoping (personal vs shared) + grouping
│   └── workspaceThemes.ts
└── types/
    ├── index.ts
    └── workspace.ts

supabase/          # SQL migrations (migrations/) and database rule tests (tests/)
../llm/            # Companion AI microservice (its own README, deployed separately)
```

## Getting Started

Run the commands below from this folder (`web/`). To run the app together with
the AI service, use the root scripts in the [monorepo README](../README.md).

Install dependencies:

```bash
npm install
```

Create a `.env` file with at least:

```bash
NEXT_PUBLIC_BASE_URL=http://localhost:3000
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=
NEXT_PUBLIC_GOOGLE_CLIENT_ID=
SMTP_HOST=
SMTP_PORT=
SMTP_SECURE=
SMTP_USER=
SMTP_PASS=
SMTP_FROM_EMAIL=
ONTASK_LLM_SERVICE_URL=
ONTASK_LLM_SERVICE_TOKEN=
SUPABASE_SERVICE_ROLE_KEY=
CRON_SECRET=
```

Supabase variables are required for sign-in and workspaces; the `SMTP_*`
variables are required to send workspace invitation and password reset emails;
`ONTASK_LLM_SERVICE_URL` should point at a running [`ontask-llm`](../llm)
instance to enable the automatic Daily Report. `SUPABASE_SERVICE_ROLE_KEY` (from
your Supabase project's API settings — **server-only, never expose it to the
browser**) and `CRON_SECRET` (any random string you generate) are required for
the automatic scheduler (`/api/cron/daily-reports`); without them the Daily
Report feature falls back to being unavailable rather than insecure.
`SMTP_REPLY_TO` is optional: it sets the reply-to address on those emails and
defaults to `SMTP_FROM_EMAIL`.

`ONTASK_LLM_SERVICE_TOKEN` has to be the same as `SERVICE_TOKEN` in the AI
service, so that nobody else can use it. Both are optional; set them together.

Two more groups of variables are optional, and [`.env.example`](.env.example)
explains each:

- **Google** — `GOOGLE_CLIENT_SECRET` and `INTEGRATION_ENCRYPTION_KEY` turn on
  Calendar and Meet; `NEXT_PUBLIC_GOOGLE_API_KEY` and
  `NEXT_PUBLIC_GOOGLE_PROJECT_NUMBER` turn on Drive.
- **Push** — `NEXT_PUBLIC_VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY`, made once
  with `npx web-push generate-vapid-keys`.

Password reset also needs `SUPABASE_SERVICE_ROLE_KEY`, and in production
`NEXT_PUBLIC_BASE_URL`, which is the address its links point to. Sign-up
confirmation emails are still sent by Supabase: its built-in sender only
delivers to your own Supabase team, so set up custom SMTP in the project's Auth
settings before other people sign up with an email address.

Apply the SQL migrations in [`supabase/migrations`](supabase/migrations), in
order, to your Supabase project before using auth, workspaces, or the Daily
Report — including
[`0018_automatic_daily_reports.sql`](supabase/migrations/0018_automatic_daily_reports.sql),
which also schedules the `pg_cron` job that drives the automatic scheduler.
After applying it (and deploying the app), set the job's target once:

```sql
update public.app_cron_config
set target_url = 'https://<your-deployed-app>/api/cron/daily-reports',
    cron_secret = '<the CRON_SECRET value above>';
```

Migration `0026` also creates the private `workspace-resources` Storage bucket
that Resources uploads go into.

Migrations `0028`–`0032` introduce Personal Workspaces. They give every existing
account a Personal Workspace, add the first-login state and the invitation
display data the sign-in flow needs, and copy existing signed-in users' personal
tasks into their new Personal Workspace (non-destructively — the old
`personal_tasks` table is left untouched). To check them, run
[`supabase/tests/0028_personal_workspaces.sql`](supabase/tests/0028_personal_workspaces.sql)
against a scratch project.

Migration `0043` adds `auto_complete_workspace_task`, the guarded completion
behind a task finishing when its planned time runs out (see Focused Time). The
app works without it — it then re-reads the task and completes it with
`complete_workspace_task`, which does not check that the task is still running
or due — but apply it so the database, not the browser, has the last word. To
check it, run `supabase/tests/0043_guarded_task_auto_completion.sql` against a
scratch project.

The Development module needs migrations `20260926120000_development_module.sql`,
`20260926150000_development_task_types.sql` and
`20260926160000_development_branch_numbering.sql` (in that order), and a GitHub
App: see the `GITHUB_*` variables in `.env.example` for the URLs, permissions
and events to configure. To check the migration, run
`supabase/tests/20260926120000_development_module.sql` against a scratch
project.

Events need migrations `20260926210000_notification_preferences.sql` and
`20260926220000_workspace_events.sql` (in that order). The second schedules the
`workspace-event-reminders` `pg_cron` job, which calls a database function
directly — no URL or secret to configure. To check both, run
`supabase/tests/20260926220000_workspace_events.sql` against a scratch project.

Due dates, reminders, labels, repeating tasks and saved views need migration
`20261224180000_task_planning.sql`. It also schedules the `task-due-alerts`
`pg_cron` job, which calls a database function directly — no URL or secret to
configure. Apply it before deploying the app: without it, labels and saved views
stay hidden and saving a due date fails. To check it, run
`supabase/tests/20261224180000_task_planning.sql` against a scratch project.

The planning pages need two more migrations, after that one and in this order:
`20261225120000_finish_without_starting.sql`, which lets a task be finished that
nobody started, and `20261225130000_planning.sql`, for time blocks, private
notes, templates, My Work and search. Apply both before deploying the app:
without them Today, My Work and search can't load, and templates and private
notes stay hidden. To check them, run
`supabase/tests/20261225120000_finish_task_status.sql` and
`supabase/tests/20261225130000_planning.sql` against a scratch project.

Team access needs two more, after those and in this order:
`20261226120000_membership_gaps.sql`, which closes gaps in the older rules (it
is worth applying on its own), and `20261226130000_team_access.sql`, for Admins,
Member permissions, job titles and handing over. Apply both before deploying the
app: without the second, the app shows only Owner and Member as before. To check
them, run `supabase/tests/20261226120000_membership_gaps.sql` and
`supabase/tests/20261226130000_team_access.sql` against a scratch project.

Then six more, in this order, each before deploying the app that uses it:

| Migration                      | For                                        |
| ------------------------------ | ------------------------------------------ |
| `20261227120000_projects.sql`  | Projects and clients                       |
| `20261228120000_google.sql`    | Google accounts, video call links          |
| `20261229120000_messaging.sql` | Messages                                   |
| `20261230120000_alerts.sql`    | Push and email alerts                      |
| `20261231120000_ai.sql`        | Summaries, Weekly Report and the assistant |
| `20270102120000_chat.sql`      | General, clients, files and groups in chat |

Each has a test of the same name in [`supabase/tests`](supabase/tests). The one
for chat puts everybody who is already in a Shared Workspace into its General
and makes the private `chat-files` bucket. The two before it add the
`alerts-tick` (every minute) and `weekly-reports-tick` (every 15 minutes)
`pg_cron` jobs. They call the site through the same `app_cron_config` row as the
Daily Report, so there is nothing more to configure. **Once that row is set and
the app is deployed, alert emails and Weekly Reports start for everybody who has
not turned them off.**

`20270101120000_slack_dispatch_secret.sql` makes the database send `CRON_SECRET`
with every Slack message, and the app now refuses messages without it. Messages
sent while the two disagree are lost, so keep this order:

1. Check that `CRON_SECRET` is set where the app runs, and that `cron_secret` in
   `app_cron_config` is the same value. Slack used to work without either.
2. Apply the migration. The app that is already running ignores the secret.
3. Deploy the app.

To check it, run `supabase/tests/20270101120000_slack_dispatch_secret.sql`
against a scratch project. If Slack goes quiet after deploying, look for
`[Slack] Refused a dispatch` in the app's log: the two values differ.

`20270104120000_daily_todos.sql` is for Daily Todo, which stays hidden without
it. It schedules the `daily-todos-rollover` `pg_cron` job (every minute), which
calls a database function directly, so there is nothing to configure. To check
it, run `supabase/tests/20270104120000_daily_todos.sql` against a scratch
project. `20270105120000_daily_todo_repeat_and_day_start.sql` adds todos that
come back every day and the time a new day starts; both stay hidden without it.
Its own test is
`supabase/tests/20270105120000_daily_todo_repeat_and_day_start.sql`.

`20270103120000_slack_token_private.sql` stops workspace members from reading
the Slack bot token through the API. It can be applied before or after deploying
the app. Until it is applied, any member can read the token, so treat existing
ones as seen: revoke them in Slack, then connect again. Disconnecting in OnTask
only forgets the token, it does not revoke it.

Start the development server:

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) in your browser.

## Available Scripts

```bash
npm run dev       # Start the development server
npm run build     # Create a production build
npm run start     # Serve the production build
npm run lint      # Run ESLint with the repository configuration
npm run format    # Format project files with Prettier
npm test          # Run the Vitest suite
npm run test:db   # Rebuild the database from its migrations and run its SQL tests
npm run test:e2e  # Walk through whole journeys in a real browser
```

The AI service has its own tests (`uv run pytest` in [`ontask-llm`](../llm)).
The database rules — timers, Personal Workspaces, Daily Reports (including the
On/Off setting), blockers — have SQL tests in
[`supabase/tests`](supabase/tests). They and the browser tests in [`e2e`](e2e)
need no Supabase project and no Docker. GitHub runs all of them on every pull
request and on `main`.

## Local Data

Work lives in Supabase, guarded by Row Level Security. The browser keeps,
besides what is cached for reading offline:

- `ontask-settings-v1`: preferences such as the completion sound.
- `ontask-appearance-v1`: the Light, Dark or System choice.
- `ontask-install-hidden-v1`: that somebody hid the install banner here.
- `ontask-workspace-cache-v1`: a paint-first cache of a signed-in user's
  workspace name, accent, and timezone, so a refresh doesn't flash defaults;
  Supabase overwrites it on every load.
- `ontask-tasks-v2` and `ontask-guest-work-resolved-v2`: tasks from the former
  guest mode, and which of them somebody has answered for. Nothing writes new
  ones.

## Philosophy

> Work when you are ready. Focus on one thing. Track the work you actually do.
> Keep moving toward the bigger goal.

## Status

OnTask is under active development.

## License

OnTask is released under the [MIT License](../LICENSE).

## Author

OnTask is designed and built by **[Abrar Ahmed](https://www.abrarahmed.pro)**.
