-- Fix: pending invitations show "A workspace" instead of the workspace's
-- real name on the /workspaces list.
--
-- Cause: useMyInvitations.ts embeds the workspace name via
-- .select('*, workspaces(name)') — PostgREST applies workspaces' own
-- SELECT policy to that embed. workspaces_select_member (0010) only
-- allows a user to see a workspace they're already a member of, so for
-- an invited-but-not-yet-a-member user the embedded `workspaces` object
-- comes back null, and rowToInvitation() falls back to
-- workspaceName: null — which the page then renders as "A workspace".
--
-- Fix: same shape as profiles_select_workspace_members (0015) — an
-- additional permissive SELECT policy (OR'd with workspaces_select_member)
-- that also allows seeing a workspace if the current user has a pending
-- invitation to it, matched the same way workspace_invitations_select
-- (0005) matches invitations: by user id or by signed-in email.
create or replace function public.has_pending_invitation_to(p_workspace_id uuid)
returns boolean
language sql security definer stable set search_path = public
as $$
  select exists (
    select 1 from public.workspace_invitations
    where workspace_id = p_workspace_id
      and status = 'pending'
      and (
        invited_user_id = auth.uid()
        or lower(invited_email) = lower(coalesce(auth.jwt() ->> 'email', ''))
      )
  );
$$;

grant execute on function public.has_pending_invitation_to(uuid) to authenticated;

drop policy if exists "workspaces_select_invitee" on public.workspaces;
create policy "workspaces_select_invitee" on public.workspaces
  for select using (
    public.has_pending_invitation_to(id)
  );
