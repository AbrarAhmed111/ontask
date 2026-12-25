-- Five gaps in who may be in a workspace and what they may read.
--
-- The app never offered the first four, but the rules allowed them to a
-- signed-in person calling the API directly. Can be applied on its own, before
-- 20261226130000_team_access.sql.

-- 1. A workspace always has exactly one Owner row, and it is workspaces.owner_id.
--
-- The Owner could delete their own membership, which left a workspace nobody
-- can open, or add somebody else as a second Owner. Put any such row right
-- before the index makes it impossible.
update public.workspace_members m
  set role = 'member'
  from public.workspaces w
  where w.id = m.workspace_id and m.role = 'owner' and m.user_id <> w.owner_id;

insert into public.workspace_members (workspace_id, user_id, role)
  select w.id, w.owner_id, 'owner' from public.workspaces w
  on conflict (workspace_id, user_id) do update set role = 'owner'
    where workspace_members.role <> 'owner';

create unique index if not exists workspace_members_one_owner
  on public.workspace_members (workspace_id) where role = 'owner';

drop policy if exists "workspace_members_delete_self_or_owner" on public.workspace_members;
create policy "workspace_members_delete_self_or_owner" on public.workspace_members
  for delete using (
    role <> 'owner'
    and not public.is_personal_workspace(workspace_id)
    and (
      user_id = (select auth.uid())
      or exists (
        select 1 from public.workspaces w
        where w.id = workspace_id and w.owner_id = (select auth.uid())
      )
    )
  );

-- 2. Only an accepted invitation adds somebody.
--
-- handle_new_workspace() and accept_workspace_invitation() are security
-- definer, so they need neither the policy nor the privilege.
drop policy if exists "workspace_members_insert_owner" on public.workspace_members;
revoke insert on public.workspace_members from authenticated, anon;

-- 3. A declined invitation, and the reason given, is for the Owner to read. The
-- page always said so; every Member could fetch it. Everyone in the workspace
-- still sees who has been asked and not answered yet.
drop policy if exists "workspace_invitations_select" on public.workspace_invitations;
create policy "workspace_invitations_select" on public.workspace_invitations
  for select using (
    (status = 'pending' and public.is_workspace_member(workspace_id))
    or exists (
      select 1 from public.workspaces w
      where w.id = workspace_id and w.owner_id = (select auth.uid())
    )
    or invited_user_id = (select auth.uid())
    or lower(invited_email) = lower(coalesce((select auth.jwt()) ->> 'email', ''))
  );

-- 4. An invitation is sent by the person who sends it, and after that only
-- cancelling is left. Answers go through accept_/reject_workspace_invitation().
drop policy if exists "workspace_invitations_insert_owner" on public.workspace_invitations;
create policy "workspace_invitations_insert_owner" on public.workspace_invitations
  for insert with check (
    invited_by = (select auth.uid())
    and status = 'pending'
    and exists (
      select 1 from public.workspaces w
      where w.id = workspace_id and w.owner_id = (select auth.uid())
    )
  );

drop policy if exists "workspace_invitations_update_owner" on public.workspace_invitations;
create policy "workspace_invitations_update_owner" on public.workspace_invitations
  for update using (
    exists (
      select 1 from public.workspaces w
      where w.id = workspace_id and w.owner_id = (select auth.uid())
    )
  )
  with check (status = 'cancelled');
revoke update on public.workspace_invitations from authenticated, anon;
grant update (status) on public.workspace_invitations to authenticated;

-- 5. Deleting a colleague's file.
--
-- Inside the subquery `name` was the workspace's name, not the file's, so the
-- Owner's branch never matched: the row went and the stored file stayed. With a
-- slash in the workspace name it was an error instead.
drop policy if exists "workspace_resources_storage_delete" on storage.objects;
create policy "workspace_resources_storage_delete" on storage.objects
  for delete using (
    bucket_id = 'workspace-resources'
    and public.is_workspace_member(((storage.foldername(objects.name))[1])::uuid)
    and (
      objects.owner_id = (select auth.uid())::text
      or exists (
        select 1 from public.workspaces w
        where w.id = ((storage.foldername(objects.name))[1])::uuid
          and w.owner_id = (select auth.uid())
      )
    )
  );
