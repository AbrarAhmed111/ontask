-- Phase 6 — Invitation System
-- Run this once in Supabase Dashboard → SQL Editor, after 0001-0004.
--
-- Note: this project has no transactional email service wired up (that
-- would need a separate third-party integration with its own API keys).
-- "Invite by email" here means the invitation is targeted by email address,
-- and surfaces in-app — on the Shared Workspaces list page — the next time
-- the invited person is signed in, per the product spec's own requirement.
-- No email is actually sent.
--
-- Also: the product spec says "invite by email with optional message" but
-- the Phase 0 ERD omitted a message column — added here as `message text`,
-- the same kind of small, deliberate schema gap-fix as `goal_name` in 0001.

create table public.workspace_invitations (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  invited_by uuid not null references public.profiles(id) on delete cascade,
  invited_email text not null,
  invited_user_id uuid references public.profiles(id) on delete cascade,
  message text,
  status text not null default 'pending'
    check (status in ('pending', 'accepted', 'rejected', 'expired', 'cancelled')),
  rejection_reason text,
  created_at timestamptz not null default now(),
  responded_at timestamptz,
  expires_at timestamptz not null default (now() + interval '14 days')
);

create index workspace_invitations_workspace_idx
  on public.workspace_invitations (workspace_id);
create index workspace_invitations_invited_user_idx
  on public.workspace_invitations (invited_user_id);
create index workspace_invitations_invited_email_idx
  on public.workspace_invitations (lower(invited_email));

alter table public.workspace_invitations enable row level security;

-- Visible to: members of the workspace (so an owner/member can see who's
-- been invited and how they responded) OR the invited person themselves,
-- matched by user id (once known) or by their signed-in email — the latter
-- is what makes an invitation sent before someone had an account still
-- surface once they sign up.
create policy "workspace_invitations_select" on public.workspace_invitations
  for select using (
    exists (
      select 1 from public.workspace_members
      where workspace_id = workspace_invitations.workspace_id
        and user_id = auth.uid()
    )
    or invited_user_id = auth.uid()
    or lower(invited_email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  );

create policy "workspace_invitations_insert_owner" on public.workspace_invitations
  for insert with check (
    exists (
      select 1 from public.workspaces w
      where w.id = workspace_id and w.owner_id = auth.uid()
    )
  );

-- Owners can update their own workspace's invitations directly (e.g. to
-- cancel a pending one). Accept/reject by the invited person go through the
-- SECURITY DEFINER functions below instead, since accepting also has to
-- insert a workspace_members row — something this policy alone can't do,
-- and something the invited person has no standing INSERT policy for
-- (workspace_members inserts are owner-only, per 0004).
create policy "workspace_invitations_update_owner" on public.workspace_invitations
  for update using (
    exists (
      select 1 from public.workspaces w
      where w.id = workspace_id and w.owner_id = auth.uid()
    )
  ) with check (
    exists (
      select 1 from public.workspaces w
      where w.id = workspace_id and w.owner_id = auth.uid()
    )
  );

grant select, insert, update on public.workspace_invitations to authenticated;

create or replace function public.accept_workspace_invitation(p_invitation_id uuid)
returns public.workspace_invitations
language plpgsql security definer set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
  v_invitation public.workspace_invitations%rowtype;
begin
  if v_user_id is null then
    raise exception 'not authenticated';
  end if;

  select * into v_invitation from public.workspace_invitations
    where id = p_invitation_id
    for update;

  if not found then
    raise exception 'invitation not found';
  end if;

  if v_invitation.invited_user_id is distinct from v_user_id
     and lower(v_invitation.invited_email) is distinct from v_email then
    raise exception 'this invitation is not addressed to you';
  end if;

  if v_invitation.status <> 'pending' then
    raise exception 'this invitation is no longer pending';
  end if;

  if v_invitation.expires_at < now() then
    update public.workspace_invitations
      set status = 'expired'
      where id = p_invitation_id;
    raise exception 'this invitation has expired';
  end if;

  insert into public.workspace_members (workspace_id, user_id, role)
    values (v_invitation.workspace_id, v_user_id, 'member')
    on conflict (workspace_id, user_id) do nothing;

  update public.workspace_invitations
    set status = 'accepted', responded_at = now(), invited_user_id = v_user_id
    where id = p_invitation_id
    returning * into v_invitation;

  return v_invitation;
end;
$$;

create or replace function public.reject_workspace_invitation(
  p_invitation_id uuid, p_reason text default null
)
returns public.workspace_invitations
language plpgsql security definer set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
  v_invitation public.workspace_invitations%rowtype;
begin
  if v_user_id is null then
    raise exception 'not authenticated';
  end if;

  select * into v_invitation from public.workspace_invitations
    where id = p_invitation_id
    for update;

  if not found then
    raise exception 'invitation not found';
  end if;

  if v_invitation.invited_user_id is distinct from v_user_id
     and lower(v_invitation.invited_email) is distinct from v_email then
    raise exception 'this invitation is not addressed to you';
  end if;

  if v_invitation.status <> 'pending' then
    raise exception 'this invitation is no longer pending';
  end if;

  update public.workspace_invitations
    set status = 'rejected',
        responded_at = now(),
        rejection_reason = nullif(p_reason, ''),
        invited_user_id = v_user_id
    where id = p_invitation_id
    returning * into v_invitation;

  return v_invitation;
end;
$$;

grant execute on function public.accept_workspace_invitation(uuid) to authenticated;
grant execute on function public.reject_workspace_invitation(uuid, text) to authenticated;
