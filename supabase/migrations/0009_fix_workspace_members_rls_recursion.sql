-- Fix: infinite recursion in "workspace_members_select_member" (0004).
-- Run this once in Supabase Dashboard → SQL Editor, after 0001-0008.
--
-- That policy's EXISTS subquery reads workspace_members from within
-- workspace_members' own SELECT policy. Postgres re-evaluates the same
-- policy for every row the subquery touches, which re-runs the subquery,
-- which re-triggers the policy — "infinite recursion detected in policy
-- for relation workspace_members". This hit any query that needed to read
-- workspace_members, directly (the workspaces page's member counts) or
-- indirectly (workspaces_select_member, from 0004, EXISTS-checks
-- workspace_members too — so even creating a workspace and reading it
-- back via PostgREST's .select() tripped this).
--
-- Fix: move the membership check into a SECURITY DEFINER function. It
-- still runs as the migration owner, which owns the table and therefore
-- bypasses RLS on it (Postgres never applies RLS to a table's owner
-- unless FORCE ROW LEVEL SECURITY is set, which we don't use) — so the
-- lookup inside the function doesn't re-trigger the policy that calls it.
create or replace function public.is_workspace_member(
  p_workspace_id uuid, p_user_id uuid default auth.uid()
)
returns boolean
language sql security definer stable set search_path = public
as $$
  select exists (
    select 1 from public.workspace_members
    where workspace_id = p_workspace_id and user_id = p_user_id
  );
$$;

grant execute on function public.is_workspace_member(uuid, uuid) to authenticated;

drop policy if exists "workspace_members_select_member" on public.workspace_members;
create policy "workspace_members_select_member" on public.workspace_members
  for select using (
    public.is_workspace_member(workspace_id)
  );
