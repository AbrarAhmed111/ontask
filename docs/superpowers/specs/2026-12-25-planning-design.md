# Planning: design

Status: approved 2026-12-25. Part 3 of the nine-part plan to make OnTask work for
both personal and team use. It builds on Part 1 (due dates, labels, filters).

## Why

Tasks now have due dates and priorities, but the only way to see them is a list
in one workspace at a time. Someone with a Personal Workspace and two teams
cannot answer "what do I do today?" on one page. A team cannot see at a glance
what is waiting, moving or stuck.

## Goals

- Personal Workspace: a **Today** page and a **My Work** page
- Every workspace: a **Tasks** page with a **Board** and a **Calendar**
- **Time blocking** on Today
- **Private notes**, linked to a task or on their own
- **Templates** for a task, or for a Goal with its tasks
- **Ctrl+K** (Cmd+K on a Mac) to search and act from anywhere

## Not included

Google Calendar (Part 6), sharing time blocks with a team, workload charts,
clients and projects (Part 5), full-text search inside notes, any change to the
guest page. The Overview page keeps its task list.

## Fixed first: finishing a task

The board depends on "Finish" always working. Two cases do not today. Both were
reproduced on 2026-12-25 against every migration in a local Postgres.

| Case                                                                               | What happens now                                                   | After the fix |
| ---------------------------------------------------------------------------------- | ------------------------------------------------------------------ | ------------- |
| Nobody is assigned and the timer was never started, then Finish or Skip is pressed | The activity log says "completed", but the task stays in the queue | It is done    |
| Two people are on a task; one finishes and the other skips                         | The task goes back to the queue                                    | It is done    |

Cause: `complete_workspace_task` updates the caller's row in
`task_collaborators`, and in the first case there is no row. In the second,
`resolve_workspace_task_status` has no rule for a mix of finished and skipped.
The fix adds the caller's row, as starting a task already does, and the missing
rule. The browser's copy of the rule in `useWorkspaceTaskActions.ts` changes
with it. It ships as its own migration and its own commit, with a SQL test, so
it can go live before the rest of this part.

## Screens

### Today (Personal Workspace)

```text
Today                              Friday 25 December
+--------------------------------+  +----------------------+
| 09:00  [Fix login error      ] |  | Overdue (1)          |
| 10:30                          |  |  :: Send invoice     |
| 11:00  (Team standup, Acme)    |  | Due today (2)        |
| 13:00  . . drop a task here . .|  |  :: Review designs   |
| 15:00  [Deep work, no task   ] |  |  :: Pay rent         |
+--------------------------------+  | Private notes        |
                                    +----------------------+
```

- Shows tasks you are on, from every workspace you belong to, plus unassigned
  tasks in your Personal Workspace, plus the events meant for you.
- Overdue, then due today, then "not planned yet". Each task names its workspace.
- On a phone the lists come first and the timeline is below them.

### My Work (Personal Workspace)

Every open task you are on, in all workspaces, grouped by due date, workspace or
priority. It uses the Part 1 filters. Start, finish and edit work from here.

### Tasks (every workspace)

```text
Tasks    [Board] Calendar                      Filter  Views
To do (2)        In progress (2)    Blocked (1)      Done (1)
+-------------+  +-------------+    +-------------+  +-------------+
| Notes  Sara |  | Login   You |    | Payments    |  | Contract    |
+-------------+  +-------------+    +-------------+  +-------------+
```

- Includes flat tasks and Goal tasks. A Goal task names its Goal; a subtask
  names its parent.
- **Calendar**: month or week, with due tasks and the workspace's events.
  Dragging a task to another day changes its due date and keeps its time.
- Development Tasks appear like any other task. Their pull request state is
  still handled only by the Development section.

## Who can move a card

These follow rules the database already enforces, so nobody gains access.

| Action                         | Who                                              | What it does                                                    |
| ------------------------------ | ------------------------------------------------ | --------------------------------------------------------------- |
| Drag to In progress            | People on the task; anyone if nobody is assigned | Same as Start, so it stops your other running timer             |
| Drag to Done                   | Same                                             | Finishes your part; the card moves when everyone's part is done |
| Drag from Done to To do        | Same                                             | Same as Continue                                                |
| Drag from In progress to To do | Same                                             | Stops your timer, keeps the time worked (new, small function)   |
| Drag into or out of Blocked    | Nobody                                           | Blocking needs a reason, so it stays a button on the card       |
| Drag on the calendar           | Any member                                       | Changes the due date, as the edit form does                     |
| Reorder inside a column        | Nobody                                           | Cards sort by the chosen order: my order, due date or priority  |

A card you may not move has no handle and says why. A task waiting on another
task, or one with subtasks, cannot be dragged to In progress, as today. Done
shows tasks until "Clear completed" is used. When more than one person is on a
task, the card shows each person's own state.

## Time blocking

Drag a task onto the timeline, or drag across empty time for a free block. Move
and resize in 15-minute steps. A block never starts a timer and never changes a
due date. Only its owner can see it, workspace owners included. Finishing a task
leaves its past blocks and removes its future ones. Two blocks may overlap and
then sit side by side.

## Private notes

A task's notes panel gets a second tab, "Only you", beside the shared notes.
Loose notes live on Today. No one else can read them, including the workspace
owner, and they never appear in activity, reports, Slack or AI summaries. They
are deleted with the task. Leaving a workspace also deletes your private notes
and blocks on its tasks.

## Templates

Any member can save a task, or a Goal with its tasks, as a template and create
from it. The creator or the workspace owner can rename or delete it. A template
keeps the name, description, planned time, priority, labels and reminders. It
does not keep people, exact dates or progress. A due date is stored as "days
after it is created".

## Ctrl+K

Searches tasks, Goals, events, ideas and pages in every workspace you belong to,
by name. With nothing typed it lists recent items. Actions: add a task (you pick
the workspace), switch workspace, open Today or My Work. It works fully by
keyboard, and there is a search button for phones.

## How it is built

| Choice          | Picked                                                                        | Not picked, and why                                                                      |
| --------------- | ----------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| Loading My Work | One database function that returns only tasks you are on                      | One query per workspace is slow for people in many, and each page would rebuild the rule |
| Board columns   | Worked out from the task's existing status                                    | A separate column field could disagree with the timer                                    |
| Private notes   | Their own table, readable only by the author                                  | A "private" flag on shared notes is one wrong query away from a leak                     |
| Search          | A database function with name matching, capped at 20 results                  | Loading every workspace into the browser is heavy; a search service is not needed yet    |
| Dragging        | One small, maintained library with touch and keyboard support                 | The browser's own drag and drop does not work on phones or from the keyboard             |
| Today's date    | Your device's clock for the page; each task's due time on its workspace clock | One clock for all would move other teams' deadlines                                      |

Database: the finishing fix is migration one. Migration two adds `time_blocks`,
`private_notes` and `task_templates`, each with row-level security, and the
functions for My Work, search, moving a card back to To do, and creating a Goal
from a template. Live updates reach only the owner for blocks and notes.

## Order of work

Branch `feat/planning`, one or more commits per step:

1. Finishing fix
2. Tasks page with Board
3. Calendar
4. My Work and Today
5. Time blocking
6. Private notes
7. Templates
8. Ctrl+K

## Checks

- SQL tests for every table and function: another member, the workspace owner, a
  former member and a signed-out visitor each try to read and change what is not
  theirs.
- Unit tests for columns, date moves, time zones and each row of the card table.
- Browser check at desktop and phone width, in light and dark, by mouse and by
  keyboard.
- Signed-in use and live updates between two people need the hosted project, so
  they stay unverified until the migrations are applied.
