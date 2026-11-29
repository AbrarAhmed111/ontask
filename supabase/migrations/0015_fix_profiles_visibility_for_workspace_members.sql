-- Fix: every workspace member other than yourself shows up as "Member"
-- with a "?" avatar, everywhere (members list, task assignees, activity
-- feed, AI summary attribution, workspace header avatars).
--
-- Cause: `profiles_select_own` (0001) only lets a user SELECT their own
-- profiles row (`auth.uid() = id`). useWorkspace.ts's member fetch embeds
-- profiles via `workspace_members.select('*, profiles(full_name, email,
-- avatar_url)')` — PostgREST applies the *joined* table's RLS per row too,
-- so for every member besides yourself, that embedded profiles object
-- came back null, and rowToMember() fell back to "Member"/"?".
--
-- Fix: an additional permissive SELECT policy (combined with
-- profiles_select_own via OR, per Postgres's default policy semantics —
-- this doesn't touch or replace that policy) that allows seeing a
-- profile if its owner shares at least one workspace with you. Scoped to
-- workspace co-membership, not a blanket "any authenticated user can read
-- any profile" policy.
--
-- Follows the same SECURITY DEFINER pattern as is_workspace_member()
-- (0009) rather than a raw correlated subquery against workspace_members,
-- for the same reason: it keeps this policy's own evaluation from ever
-- being subject to workspace_members' RLS recursing back through it.
create or replace function public.shares_workspace_with(p_other_user_id uuid)
returns boolean
language sql security definer stable set search_path = public
as $$
  select exists (
    select 1
    from public.workspace_members mine
    join public.workspace_members theirs
      on theirs.workspace_id = mine.workspace_id
    where mine.user_id = auth.uid()
      and theirs.user_id = p_other_user_id
  );
$$;

grant execute on function public.shares_workspace_with(uuid) to authenticated;

drop policy if exists "profiles_select_workspace_members" on public.profiles;
create policy "profiles_select_workspace_members" on public.profiles
  for select using (
    public.shares_workspace_with(id)
  );
