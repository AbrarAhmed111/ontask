# Team access implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Admins, permissions for Members with exceptions per person, job titles and handing over a workspace, all enforced by the database.

**Architecture:** Two SQL functions decide everything (`is_workspace_admin`, `has_workspace_permission`); row-level security, triggers and the existing RPCs ask them. `lib/access.ts` repeats the same rules in the browser so a button hides when the database would refuse. Roles, permissions and ownership change only through three RPCs.

**Tech stack:** Postgres (Supabase), Next.js 15, React 18, TypeScript, Tailwind 3, vitest, PGlite for SQL tests.

**Spec:** `docs/superpowers/specs/2026-12-25-team-access-design.md`

## Global constraints

- Nothing changes for an existing team until somebody changes a setting.
- Permission keys: `invite_members`, `manage_goals`, `assign_others`, `edit_others_tasks`, `delete_others_work`, `manage_library`, `create_events`. On at first: `manage_goals`, `assign_others`, `edit_others_tasks`; `create_events` as `workspaces.events_members_can_create` has it.
- Exactly one Owner. Only the Owner makes, limits or removes Admins.
- Job title: 60 characters at most, trimmed, blank means none.
- Colours come from tokens (`bg-surface`, `bg-panel`, `text-ink`, `text-muted`, `text-coral`, `border-line`, `--ws-accent`); no `dark:` classes.
- Migrations can be run twice, and are not applied to the hosted database here.
- An app version from before this part keeps working after the migrations.

## Review focus

- A Member with "Assign work" off takes themselves off a shared task where they are the main assignee: allowed, and the other person becomes the main one. (Task 2)
- A repeating task assigned to somebody else is finished by a Member with "Assign work" off: the next copy keeps its people. (Task 2)
- The Owner of a workspace called "Design/Dev" deletes a colleague's file: the file goes, without an error. (Task 1)
- Somebody declines an invitation while a plain Member has the Members page open: the pending line disappears. (Task 5)
- A permission is taken away while the edit form is open: the save is refused with one plain sentence, and the form's text is not lost. (Task 4)

## Task 1: the five gaps

**Files:** create `web/supabase/migrations/20261226120000_membership_gaps.sql`, `web/supabase/tests/20261226120000_membership_gaps.sql`

**Produces:** one Owner row per workspace (partial unique index `workspace_members_one_owner`); nobody can insert into `workspace_members` directly; `workspace_invitations` accepts direct updates of `status` only.

- [ ] Test, failing first: Owner cannot delete own membership; Owner cannot insert a member; a Member sees pending invitations but no declined one; `invited_by` must be the caller; Owner deletes a colleague's stored file, also when the workspace name holds a slash; a Member still cannot
- [ ] Migration: repair rows that break "exactly one Owner", then the index, policies and grants
- [ ] Older SQL suites give the same result as before; commit

## Task 2: roles and permissions in the database

**Files:** create `web/supabase/migrations/20261226130000_team_access.sql`, `web/supabase/tests/20261226130000_team_access.sql`

**Produces:**

- `workspace_members.role` in (`owner`, `admin`, `member`), `workspace_members.job_title text`
- `workspaces.member_permissions text[]`, `workspace_invitations.role text`
- `workspace_member_permissions(workspace_id, user_id, permission, allowed, set_by, set_at)`
- `is_workspace_admin(p_workspace_id uuid) boolean`, `has_workspace_permission(p_workspace_id uuid, p_permission text) boolean`, `can_edit_workspace_task(p_task_id uuid) boolean`, all for the caller
- `set_workspace_member_access(p_workspace_id uuid, p_user_id uuid, p_role text, p_exceptions jsonb) void`
- `set_workspace_member_permissions(p_workspace_id uuid, p_permissions text[]) void`
- `transfer_workspace_ownership(p_workspace_id uuid, p_user_id uuid) void`
- events `member_role_changed`, `ownership_transferred`; notifications `role_changed`, `access_changed`, `ownership_received`

- [ ] Test, failing first: the roles table and the permissions table of the spec, each row, on and off, for Owner, Admin, Member, Member with an exception, former Member and outsider
- [ ] Assignment is checked by triggers on `workspace_tasks.assigned_to` and `task_collaborators`, first level only, so the copies a repeating task makes and the collaborator sync stay out of it
- [ ] Policies and functions that compared with the Owner use the two functions; `workspaces` gets column grants without `owner_id`, `type`, `slug` and `member_permissions`
- [ ] Break each rule on purpose, one at a time: every one must fail a test
- [ ] Older SQL suites give the same result as before; commit

## Task 3: the rules in the app

**Files:** create `web/src/lib/access.ts` and its test; modify `types/workspace.ts`, `lib/workspaces.ts`, `hooks/useWorkspace.ts`, `lib/cache/workspaceSnapshots.ts`, `WorkspaceDetailContext.tsx`, `WorkspaceLayoutClient.tsx`

**Produces:**

- `type WorkspacePermission`, `PERMISSIONS: {key, title, off}[]`
- `memberPermissions(workspace, member): Record<WorkspacePermission, boolean>`
- `canChangeAccess(actorRole, target, actorId): boolean`
- `accessErrorMessage(message): string`
- `useWorkspaceDetail()` gains `isAdmin: boolean` and `can(permission): boolean`

- [ ] Test: every role, team setting and exception gives the answer the SQL function gives
- [ ] Load `member_permissions`, `job_title` and the exceptions; keep working when the columns do not exist yet
- [ ] Commit

## Task 4: every check in the app

**Files:** each file that reads `isOwner` or `role === 'owner'`; the GitHub routes through `requireWorkspaceAdmin`

- [ ] Go through them one by one: settings, integrations, labels, templates, views, Goals, tasks, ideas, files, events, timers
- [ ] A refused save says "You no longer have permission to do this."
- [ ] Wording that names only the Owner; tests; commit in groups

## Task 5: Members page

**Files:** modify `WorkspaceMembersSection.tsx`, `WorkspaceMembersClient.tsx`, `InviteMemberModal.tsx`, `useWorkspaceInvitations.ts`; create `components/members/AccessModal.tsx`, `components/members/JobTitle.tsx`

- [ ] Badges, job titles (own row editable), exceptions count, menu with Access and Remove, inviting as Admin (Owner only), leaving hidden for the Owner
- [ ] Job titles in the assign and mention pickers and in Reports
- [ ] Tests; commit

## Task 6: Settings, Team access tab

**Files:** create `components/settings/TeamPermissionsCard.tsx`, `components/settings/TransferOwnershipCard.tsx`; modify `WorkspaceSettingsSection.tsx`, `WorkspaceSettingsClient.tsx`

- [ ] Seven switches, read-only for Members; the Events switch moves here
- [ ] Handing over: choose a person, type the workspace name, confirm
- [ ] Tests; commit

## Task 7: notifications and activity

**Files:** modify the notification and activity wording, `notification_preference_key`

- [ ] The affected person is told; role changes and handovers show in Activity; permission changes do not
- [ ] Tests; commit

## Task 8: proof

- [ ] Browser with three signed-in people against the local stand-in: rights taken away while a page is open, inviting as Admin, handing over, phone width, dark mode
- [ ] README, all unit and SQL tests, type check, lint, production build
