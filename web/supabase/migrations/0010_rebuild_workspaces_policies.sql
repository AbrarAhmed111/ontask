-- Fix: INSERT into workspaces fails with "new row violates row-level
-- security policy for table \"workspaces\"" even though auth.uid() has
-- been verified (via a fresh supabase.auth.getUser() call immediately
-- before the insert) to exactly equal the owner_id being sent, and the
-- live policy text/type/roles/column types/triggers all checked out
-- correct via pg_policies, information_schema and pg_trigger.
--
-- With every visible angle ruled out, this rebuilds the four workspaces
-- policies from scratch. pg_policies re-resolves column references to
-- names purely for display — if the stored expression's internal
-- reference (attnum) went stale for any reason, the printed text would
-- still look right while evaluation misbehaves. Dropping and recreating
-- forces Postgres to rebuild the check against the table's current state.
drop policy if exists "workspaces_select_member" on public.workspaces;
drop policy if exists "workspaces_insert_self" on public.workspaces;
drop policy if exists "workspaces_update_owner" on public.workspaces;
drop policy if exists "workspaces_delete_owner" on public.workspaces;

create policy "workspaces_select_member" on public.workspaces
  for select using (
    exists (
      select 1 from public.workspace_members
      where workspace_id = workspaces.id and user_id = auth.uid()
    )
  );
create policy "workspaces_insert_self" on public.workspaces
  for insert with check (auth.uid() = owner_id);
create policy "workspaces_update_owner" on public.workspaces
  for update using (auth.uid() = owner_id) with check (auth.uid() = owner_id);
create policy "workspaces_delete_owner" on public.workspaces
  for delete using (auth.uid() = owner_id);
