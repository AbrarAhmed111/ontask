# Team access: design

Status: approved 2026-12-25. Part 4 of the nine-part plan to make OnTask work
for both personal and team use. Projects and clients (Part 5) and messaging
(Part 7) build on it.

## Why

A shared workspace has one Owner and everybody else is a Member. Only the Owner
can invite people, change settings or connect Slack and GitHub, so a team stops
when that person is away. At the same time every Member can edit, reassign or
rename any task and any Goal, and nothing can limit that.

The Owner needs to hand out authority, and to hold some back, per person.

## Goals

- **Admins**: people who can run the workspace beside the Owner
- **Permissions**: what Members may do, set for the whole team, with exceptions
  for one person
- **Job titles**: everyone writes their own, such as "Software Engineer"
- **Handing over** a workspace to somebody else
- Rules are enforced by the database, not only by hiding buttons
- Nothing changes for an existing team until somebody changes a setting

## Not included

- Clients, project-only access and a person's role in a project (Part 5)
- Hiding reports or activity from Members. Every Member can read the activity
  that reports are made from, so a switch on the page alone would be a false
  promise
- Roles you name yourself, groups of people, approval steps
- Deleting a workspace: there is no button for it today, and this adds none
- Personal Workspaces: one person, who can already do everything

## Approaches

| Approach                                                          | For                                                         | Against                                                        |
| ----------------------------------------------------------------- | ----------------------------------------------------------- | -------------------------------------------------------------- |
| Three fixed roles only                                            | Smallest                                                    | Cannot give one Member one extra right, or take one away       |
| **Three roles, team permissions, exceptions per person (chosen)** | Gives and limits authority; most teams only touch the roles | One more screen to learn                                       |
| Roles you build yourself                                          | Most flexible                                               | A matrix to maintain and explain; too much for teams this size |

## Roles

|                                                             | Owner | Admin            | Member              |
| ----------------------------------------------------------- | ----- | ---------------- | ------------------- |
| Everything in the permissions list below                    | Yes   | Yes              | As set for the team |
| Workspace settings, Slack, GitHub                           | Yes   | Yes              | No                  |
| Stop somebody else's running timer                          | Yes   | Yes              | No                  |
| Change a Member's permissions, or remove a Member           | Yes   | Yes              | No                  |
| Correct somebody's availability or job title                | Yes   | Members, and own | Own only            |
| Make somebody an Admin, stop them being one, or remove them | Yes   | No               | No                  |
| Hand over the workspace                                     | Yes   | No               | No                  |
| Leave the workspace                                         | No    | Yes              | Yes                 |

There is always exactly one Owner. Only the Owner makes Admins, so two Admins
cannot lock each other out. The Owner cannot leave without handing over first.

## Permissions

| Permission                                | For Members at first        | When it is off                                                                                                                                                                                    |
| ----------------------------------------- | --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Invite people                             | Off                         | Cannot send or cancel invitations. When on, they can invite Members, not Admins                                                                                                                   |
| Create and edit Goals                     | On                          | Can open Goals and add tasks to them, but not change or delete any, their own included                                                                                                            |
| Assign work to other people               | On                          | Can put themselves on a task they may edit, or take themselves off                                                                                                                                |
| Edit other people's tasks                 | On                          | Can edit only tasks they created, are on, or that nobody is on. The same goes for saying what a task waits for. Reordering the list and "Clear completed" are hidden: both touch everyone's tasks |
| Delete other people's work                | Off                         | As today: only tasks they created or are assigned to, and their own Goals, ideas and files                                                                                                        |
| Manage labels, templates and shared views | Off                         | Can add them, and change their own templates and views                                                                                                                                            |
| Create team events                        | As the workspace has it now | Personal events only                                                                                                                                                                              |

The first column matches today's behaviour. The Events switch in Settings moves
to this list and keeps its value.

Always allowed: creating tasks, working on their own tasks, notes, blockers,
ideas, daily updates. What a Member may do is the team setting unless there is
an exception for that person. An exception wins, and stays when the team setting
changes. Making somebody an Admin clears their exceptions.

## Screens

### Members

```text
Members 4                                              [+ Invite]
-----------------------------------------------------------------
(A) Abrar (you)            OWNER
    Product Lead  [edit]                          [availability]
(I) Iqra                   ADMIN
    Software Engineer                      [availability] [ ... ]
(S) Sam                    MEMBER   2 exceptions
    No job title                           [availability] [ ... ]
```

- "..." opens **Access** or **Remove**. It shows only for people you may change.
- "2 exceptions" shows only to the Owner and Admins, and to that person.
- Your own row says "Add your job title" until you do. 60 characters at most.
- Job titles also show in the assign and mention pickers and in Reports.
- **Invite** gets a choice, "Member" or "Admin". Only the Owner sees "Admin".

### Access, for one person

```text
Access for Sam
  Role          (o) Member   ( ) Admin        <- only the Owner can change this
  What Sam can do
    Invite people                      [on ]  Changed for Sam
    Create and edit Goals              [on ]
    Assign work to other people        [off]  Changed for Sam
    Edit other people's tasks          [on ]
    ...
  Reset to team settings               [Cancel] [Save]
```

Saving once sends Sam one notification. An Admin sees the same screen without
the role choice.

### Settings, new "Team access" tab

- **What Members can do**: the seven switches. Members see them, but cannot
  change them.
- **Hand over this workspace** (Owner only): choose a person and type the
  workspace name to confirm. They become the Owner and you become an Admin.
  Only the new Owner can undo it, and the screen says so.

## What people are told

- The person affected gets a notification: made an Admin, no longer an Admin,
  permissions changed, or now the Owner. It follows the existing "Members"
  notification setting.
- Role changes and handovers appear in the workspace activity. Changes to one
  person's permissions do not: nobody needs to see a colleague being limited.
- Changes apply at once in open pages. If a button is pressed just as a right is
  taken away, the database refuses and the page says "You no longer have
  permission to do this."

## Fixed first: gaps in today's rules

Found while reading the rules, and all reproduced on 2026-12-25 against every
migration in a local Postgres. The app does not offer the first four, but a
signed-in person who calls the database directly could do them.

| Gap                                                                     | Effect                                                      | After the fix                             |
| ----------------------------------------------------------------------- | ----------------------------------------------------------- | ----------------------------------------- |
| An Owner can delete their own membership                                | The workspace is left without an Owner who can open it      | Refused                                   |
| An Owner can add any account whose id they know, even as a second Owner | Somebody is in a workspace without accepting an invitation  | Only an accepted invitation adds people   |
| Every Member can read declined invitations and the reasons given        | The page says the reason is shown to the Owner              | Only people who may invite can read them  |
| An invitation can name somebody else as its sender                      | Only the Owner can invite today; it matters once others can | The sender is always the person signed in |
| An Owner deletes a file somebody else uploaded                          | It leaves the list, but the file itself stays in storage    | The file is deleted too                   |

They ship as their own migration and commit, so they can go live before the rest
of this part.

## How it is built

- **Fixes**: `20261226120000_membership_gaps.sql`.
- **Rules**: `20261226130000_team_access.sql`
  - `workspace_members.role` also allows `admin`; new `job_title`
  - `workspaces.member_permissions`: the team settings
  - `workspace_member_permissions`: one row per exception, with who set it and
    when. Readable by that person, the Owner and Admins only
  - `workspace_invitations.role`: `member` or `admin`
  - `is_workspace_admin(workspace)` and `has_workspace_permission(workspace,
permission)`: the only two places that decide. The policies and
    functions that compare with the Owner today use them instead, except for
    what stays with the Owner
  - Roles, permissions and handovers change only through functions. Signed-in
    people get no direct write access to those columns, and `owner_id` cannot
    be updated directly any more
- **App**: `lib/access.ts` answers `can('manage_goals')` with the same rules, so
  a button hides when the database would refuse. `useWorkspaceDetail()` gives
  pages `can` and `isAdmin`; they replace `isOwner` where it means "may do this".
- **Routes**: the GitHub routes accept Admins, as the Slack routes already do.
- **Wording**: "Only the workspace owner can..." becomes "the Owner or an Admin"
  where that is now true.
- An app version from before this part keeps working after the migrations, as
  long as nobody has been made an Admin yet.

## Order of work

1. The five fixes, with SQL tests
2. Roles, permissions and handover in the database, with SQL tests
3. `can` in the app, and every `isOwner` check gone through one by one
4. Members page: badges, job titles, Access, inviting as Admin
5. Settings: Team access tab and handing over
6. Notifications and activity
7. README and the full check

## Checks

- SQL: every permission on and off, for an Owner, an Admin, a Member, a Member
  with an exception, a former Member and an outsider; then each rule broken on
  purpose, one at a time, to prove a test notices
- SQL: an Admin cannot make themselves Owner, make Admins, change another Admin,
  or change their own role by calling the database directly
- Unit: the app's rules and the database's rules give the same answer for every
  role and permission
- Browser, three signed-in people: a permission taken away while the page is
  open, inviting as Admin, handing over, phone width, dark mode
