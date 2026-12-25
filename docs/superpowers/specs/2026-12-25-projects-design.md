# Projects and clients: design

Status: built 2026-12-25 without a separate approval step, as the owner asked
for Parts 5 to 9 in one go. Part 5 of the nine-part plan. Builds on Team access
(Part 4).

## Why

Goals group tasks, but a piece of client work is bigger than one Goal: it has a
start and an end, people with a part in it, updates, files, and somebody outside
the team who wants to know how it is going. Today that person either gets a
seat in the workspace, and sees everything, or gets nothing.

## What it is

A **project** belongs to a shared workspace and groups Goals. Its progress is
the progress of the tasks in those Goals; nobody types a percentage.

- **Projects page**: every project with its status, health, dates and progress
- **Project page**: progress in full (tasks done, overdue, blocked, time worked,
  one bar per Goal, who has how much left), updates, people, clients and files
- **People on the project**: members of the workspace, each with a role in the
  project in their own words ("Design lead"). One of them is the lead
- **Clients**: people who are not in the workspace. They are invited by email to
  one project, and see a page of its own at `/projects/<id>`, never the workspace
- **Updates**: a post with a health (on track, at risk, off track). A post can
  be marked "Only the team"
- **Comments** under the updates, from the team and from clients who may comment

## Who may do what

| | Everybody in the workspace | On the project | Lead, or "Create and edit Projects and Goals" | "Invite people" | Client |
|---|---|---|---|---|---|
| See an open project | yes | yes | yes | yes | theirs only |
| See a private project | Owner, Admins | yes | if on it | if on it | theirs only |
| Comment | yes | yes | yes | yes | if allowed |
| Post an update, add files | no | yes | yes | no | no |
| Change it, add people | no | no | yes | no | no |
| Invite clients, change their access | no | no | no | yes | no |

What a client sees is chosen per client. Always: name, description, dates,
health, Goals and their progress, updates that are not "Only the team". With a
switch: the **tasks** (names, status, due dates), the **team** (names, roles),
the project's **files**, and whether they may **comment**.

Files shown to clients are only those added on the project page. Files on a Goal
or in the workspace's Resources stay with the team.

A private project hides its page, updates, people, clients and files. Its Goals
and tasks are still part of the workspace, and the form says so.

## How it is kept safe

- A client is never a row in `workspace_members`, so every existing rule keeps
  refusing them. Nothing that exists is opened up
- They read through one function, `get_client_project()`, which returns only
  what their switches allow, plus the posts they may see and the files, by a
  storage rule that checks the same switch
- Becoming a member of the workspace ends being a client in it
- Invitations are the ones that exist, with the role `client` and a project, so
  email, expiry, declining and cancelling are the same

## Not included

- Projects in the Personal Workspace
- Clients uploading files or changing tasks
- Editing a post (it can be deleted)
- Budgets and invoices
