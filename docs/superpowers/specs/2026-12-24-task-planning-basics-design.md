# Task planning basics: design

Status: approved 2026-12-24. Part 1 of the nine-part plan to make OnTask work
for both personal and team use.

## Why

Tasks have time tracking, blockers and GitHub tracking, but no due date, no
label, no repeat, and a priority only on Development Tasks. Calendar views,
Today, My Work, workload and most AI planning need those fields first.

## Goals

In Personal and Shared Workspaces, for flat tasks and tasks inside Goals:

- due date (optional time) in the workspace timezone, with reminders
- priority on every task, using the existing `workspace_tasks.priority`
- coloured labels shared by the workspace
- filters, optional sorting, and saved views
- recurring tasks

## Not included

Board and calendar views, Today, My Work, search across workspaces, email or
push delivery, reminders to Slack. The guest page is unchanged.

## Approaches

| Choice                | Picked                                                 | Not picked, and why                                                                                                       |
| --------------------- | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------- |
| When a repeat appears | Finishing or skipping a task creates the next one      | A fixed schedule piles up overdue copies                                                                                  |
| Where labels live     | `label_ids uuid[]` on the task, validated by a trigger | A join table needs its own subscription and a refetch per change; the array travels with the task's existing realtime row |
| Reminder state        | A small side table, one row per task with a next alert | Columns on the task would send a realtime update to everyone each time the scheduler moves on                             |
| Filtering             | In the browser, over tasks already loaded              | Server queries add latency for lists that are already complete on the page                                                |

## Rules

**Due dates.** A date, or a date and time, on the workspace's clock. Changing
the workspace timezone moves the alerts with it. A task due by date is overdue
the next day; a task due by time is overdue once that time passes.

**Alerts.** Chosen per task: at the due time, 15 minutes, 1 hour, 1 day, 2 days
or 1 week before. Date-only tasks count from 9:00 AM and offer whole days only.
One overdue alert follows: an hour after a timed task, 9:00 AM the next day for
a date-only one. Alerts go to the people assigned who have not finished their
part, or to the creator when nobody is assigned. A reminder more than an hour
late, or an overdue alert more than a day late, is dropped. Each person can
switch them off under Settings, Notifications.

**Repeats.** Daily, every weekday, weekly or monthly, counted from the due date.
The next task is due on the first matching day after both the old due date and
today, so finishing late never creates an overdue copy. Monthly on the 31st uses
the last day of shorter months, then returns to the 31st. The copy keeps the
title, description, plan, people, labels, priority and reminders; it starts with
no recorded time, notes or dependencies. A task creates its next copy once, even
if it is reopened and finished again. Development Tasks, tasks with subtasks and
tasks in a Goal that is not active do not repeat. Automatic copies are not
logged as "created", so they do not fill Activity, Slack or the Daily Report.

**Labels.** Any member can create one. Only the owner can rename, recolour or
delete one. Deleting a label takes it off every task.

**Views.** A view stores filters and a sort. It is private until its creator
shares it with the workspace. The creator can change or delete it; the owner can
delete a shared one.

**Order.** The drag order stays the default. Dragging is off while a filter or a
sort is active, because positions in a partial list are not positions in the
real one.

## Compatibility

The migration can be applied before or after the app is deployed. The create
function keeps accepting the old arguments, and the app sends the new fields
only when they are used. Until the migration is applied, labels and views stay
hidden, and saving a due date fails with a message.

## Verification

SQL rules run against real Postgres (PGlite) with every migration applied. Form,
filter and date logic has unit tests, and components are rendered in tests.
Live delivery (Supabase Realtime, `pg_cron`) needs the hosted project.
