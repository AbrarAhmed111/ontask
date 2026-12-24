-- Phase 13 (cont.) — First-login routing state + invitation display data
-- Run this once in Supabase Dashboard → SQL Editor, after 0028.
--
-- Two small, related pieces the new sign-in flow needs:
--
-- 1. profiles.personal_welcome_seen_at — "has this user been shown the
--    one-time Personal Workspace welcome yet?". Stored on the profile (not in
--    the browser) so it holds across devices and after clearing site data.
--    It doubles as the "is this a first login?" signal: a user who hasn't
--    seen it yet is a brand-new user. Everyone who already has an account
--    when this migration runs is treated as already onboarded, so existing
--    users never get a "welcome" popup and keep landing on /workspaces.
--
-- 2. Two RPCs for the sign-in/hub screens:
--      get_post_login_state()       -> where should this user land?
--      list_my_pending_invitations() -> the invitation cards on /workspaces,
--                                       now including WHO invited you.
--    The second replaces a client-side join that couldn't show the inviter's
--    name (an invitee can't read the inviter's profile row — profiles RLS only
--    exposes co-members — and widening profiles visibility just for this
--    would leak more than a display name).

-- Guarded so re-running this file later can't mark genuinely-new users as
-- already onboarded: the backfill only runs on the run that adds the column.
do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public'
      and table_name = 'profiles'
      and column_name = 'personal_welcome_seen_at'
  ) then
    alter table public.profiles add column personal_welcome_seen_at timestamptz;
    update public.profiles set personal_welcome_seen_at = now();
  end if;
end;
$$;

-- Records that the welcome was shown. First call wins; later calls are no-ops
-- (the original timestamp is kept), so it's safe to call from a retry or from
-- two tabs at once.
create or replace function public.mark_personal_welcome_seen()
returns timestamptz
language plpgsql security definer set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_seen timestamptz;
begin
  if v_user_id is null then
    raise exception 'not authenticated';
  end if;

  update public.profiles
    set personal_welcome_seen_at = coalesce(personal_welcome_seen_at, now())
    where id = v_user_id
    returning personal_welcome_seen_at into v_seen;

  return v_seen;
end;
$$;

grant execute on function public.mark_personal_welcome_seen() to authenticated;

-- One round trip for the sign-in redirect decision. A missing profile row is
-- reported as "seen" so an odd account falls back to the ordinary /workspaces
-- landing instead of a welcome popup it can never dismiss.
create or replace function public.get_post_login_state()
returns table (personal_welcome_seen boolean, pending_invitation_count integer)
language plpgsql security definer stable set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'not authenticated';
  end if;

  return query
  select
    coalesce(
      (select p.personal_welcome_seen_at is not null
         from public.profiles p where p.id = auth.uid()),
      true
    ),
    (
      select count(*)::integer
      from public.workspace_invitations i
      join public.workspaces w on w.id = i.workspace_id
      where i.status = 'pending'
        and i.expires_at > now()
        and w.type = 'shared'
        and (
          i.invited_user_id = auth.uid()
          or lower(i.invited_email) = lower(coalesce(auth.jwt() ->> 'email', ''))
        )
    );
end;
$$;

grant execute on function public.get_post_login_state() to authenticated;

-- Pending, unexpired invitations addressed to the caller — matched by user id
-- or by their signed-in email, exactly like workspace_invitations_select
-- (0005) and accept/reject_workspace_invitation. Expired-but-still-'pending'
-- rows are hidden rather than shown with an Accept button that can only fail.
create or replace function public.list_my_pending_invitations()
returns table (
  id uuid,
  workspace_id uuid,
  workspace_name text,
  invited_by uuid,
  inviter_name text,
  invited_email text,
  invited_user_id uuid,
  message text,
  status text,
  rejection_reason text,
  created_at timestamptz,
  responded_at timestamptz,
  expires_at timestamptz
)
language sql security definer stable set search_path = public
as $$
  select
    i.id,
    i.workspace_id,
    w.name,
    i.invited_by,
    coalesce(nullif(p.full_name, ''), p.email),
    i.invited_email,
    i.invited_user_id,
    i.message,
    i.status,
    i.rejection_reason,
    i.created_at,
    i.responded_at,
    i.expires_at
  from public.workspace_invitations i
  join public.workspaces w on w.id = i.workspace_id
  left join public.profiles p on p.id = i.invited_by
  where auth.uid() is not null
    and i.status = 'pending'
    and i.expires_at > now()
    and w.type = 'shared'
    and (
      i.invited_user_id = auth.uid()
      or lower(i.invited_email) = lower(coalesce(auth.jwt() ->> 'email', ''))
    )
  order by i.created_at desc;
$$;

grant execute on function public.list_my_pending_invitations() to authenticated;
