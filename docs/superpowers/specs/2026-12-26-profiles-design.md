# Profiles

Approved in chat on 2026-12-26 ("Build as described"). No database change.

**Why:** clicking a person should say who they are, without looking them up on
the Members page. The same for your own profile.

## What it does

- **Profile panel.** Slides in from the right; on a phone it is a sheet.
  Picture, name, job title, role, live status with the current task; email with
  a copy button; Message; local time, working hours and days, stand-up, minimum
  a day, join date; their open tasks here, each a link to the task.
- **Where.** The people in the top bar, Members, task cards, daily updates,
  activity, chat, projects, ideas and reports. "+N more" still opens Members. In
  a menu that picks somebody, a click still picks.
- **My profile.** In the account menu (and at the top of More on a phone). The
  same panel, where the name, the job title and the hours can be changed. In the
  Personal Workspace and on the list of workspaces: name, email, and the title
  and role in each workspace.
- **Who sees it.** Those who share a workspace, which is what row-level security
  on `profiles` already says. Clients of a project get no way in.

## Not included

Phone number, bio and uploading a picture: they need new columns and storage.

## Approaches

1. A panel over the page (chosen): the reader keeps their place.
2. A page for each member: a link to share, but every click leaves the page.
3. A small card on hover: nothing to hover on a phone, and no room for tasks.

## Decisions

- `ProfileProvider` says whose profile can be opened; `PersonButton` is a button
  there and plain text anywhere else, so shared components need no conditions.
- The name is saved in `profiles` (what the others and the database read) and as
  `display_name` in the account's metadata (what the header reads). Not as
  `full_name`: signing in with Google writes that again.
- People who left and clients have no member row, so they are not clickable.
