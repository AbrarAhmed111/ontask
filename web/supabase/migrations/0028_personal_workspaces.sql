-- Phase 13 — Personal Workspaces
-- Run this once in Supabase Dashboard → SQL Editor, after 0001-0027.
--
-- OnTask now has two kinds of workspace on the SAME table (no parallel
-- system): a `shared` workspace (everything that exists today) and a
-- `personal` workspace — exactly one per registered user, private to them,
-- never inviteable, never anyone else's business. Everything downstream
-- (goals, tasks, time tracking, activity, resources, AI Daily Reports,
-- notifications) already keys off workspace_id and membership, so a personal
-- workspace gets all of it for free as a workspace whose only member is its
-- owner.
--
-- The invariants are enforced HERE, in the database, not just in the UI:
--   * one personal workspace per owner      -> partial unique index
--   * type never changes after creation     -> trigger
--   * no members other than the owner       -> trigger
--   * no invitations                        -> trigger
--   * cannot be deleted / abandoned via API -> RLS policies
--   * invisible to everyone else            -> unchanged member-based RLS;
--                                              the owner is the only member
--
-- Also: the URL /workspaces/personal-workspace is the SAME for every user
-- (it's an alias the app resolves to "my personal workspace"), so the literal
-- slug `personal-workspace` is reserved and can never belong to a shared
-- workspace. A personal workspace's own stored slug is derived from its
-- owner's id so the global UNIQUE(slug) constraint still holds.

-- ── workspaces.type ─────────────────────────────────────────────────────────
alter table public.workspaces
  add column if not exists type text not null default 'shared';

alter table public.workspaces drop constraint if exists workspaces_type_check;
alter table public.workspaces
  add constraint workspaces_type_check check (type in ('personal', 'shared'));

-- "Exactly one Personal Workspace per user" — the guarantee behind every
-- client-side "does one exist yet?" check.
create unique index if not exists workspaces_one_personal_per_owner
  on public.workspaces (owner_id) where type = 'personal';

-- ── reserved slug ───────────────────────────────────────────────────────────
-- Same function as 0019, plus: never hand out the reserved alias slug.
create or replace function public.generate_unique_workspace_slug(p_name text)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  base text := public.slugify(p_name);
  candidate text := base;
  suffix int := 1;
begin
  while candidate = 'personal-workspace'
    or exists (select 1 from public.workspaces where slug = candidate) loop
    suffix := suffix + 1;
    candidate := base || '-' || suffix;
  end loop;
  return candidate;
end;
$$;

-- A shared workspace someone already named "Personal Workspace" currently
-- owns the bare slug — move it aside (to personal-workspace-2, ...) before
-- the constraint below is added. Its URL changes; nothing else does.
do $$
declare
  r record;
begin
  for r in
    select id, name from public.workspaces
    where slug = 'personal-workspace' and type = 'shared'
  loop
    update public.workspaces
      set slug = public.generate_unique_workspace_slug(r.name)
      where id = r.id;
  end loop;
end;
$$;

alter table public.workspaces
  drop constraint if exists workspaces_slug_not_reserved;
alter table public.workspaces
  add constraint workspaces_slug_not_reserved
  check (type = 'personal' or slug <> 'personal-workspace');

-- ── helper ──────────────────────────────────────────────────────────────────
-- SECURITY DEFINER for the same reason as is_workspace_member (0009): it must
-- see the workspaces row regardless of the caller's own RLS visibility, and
-- it's called from inside other tables' policies.
create or replace function public.is_personal_workspace(p_workspace_id uuid)
returns boolean
language sql security definer stable set search_path = public
as $$
  select exists (
    select 1 from public.workspaces
    where id = p_workspace_id and type = 'personal'
  );
$$;

grant execute on function public.is_personal_workspace(uuid) to authenticated;

-- ── invariant triggers ──────────────────────────────────────────────────────
-- A workspace never turns into the other kind, and a personal workspace never
-- changes hands.
create or replace function public.enforce_workspace_type_immutable()
returns trigger language plpgsql set search_path = public
as $$
begin
  if new.type is distinct from old.type then
    raise exception 'workspaces.type cannot be changed after creation';
  end if;
  if old.type = 'personal' and new.owner_id is distinct from old.owner_id then
    raise exception 'a personal workspace cannot change owner';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_workspaces_type_immutable on public.workspaces;
create trigger trg_workspaces_type_immutable
  before update on public.workspaces
  for each row execute function public.enforce_workspace_type_immutable();

-- The only member a personal workspace may ever have is its owner. This is
-- the backstop behind accept_workspace_invitation (0005), direct inserts by an
-- owner (workspace_members_insert_owner, 0004), and anything added later.
-- SECURITY DEFINER so the workspaces lookup can't be blinded by the caller's
-- RLS view of the row.
create or replace function public.enforce_personal_workspace_membership()
returns trigger language plpgsql security definer set search_path = public
as $$
declare
  v_type text;
  v_owner_id uuid;
begin
  select type, owner_id into v_type, v_owner_id
    from public.workspaces where id = new.workspace_id;
  if v_type = 'personal' and new.user_id is distinct from v_owner_id then
    raise exception 'a personal workspace cannot have other members';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_workspace_members_personal_guard on public.workspace_members;
create trigger trg_workspace_members_personal_guard
  before insert or update of workspace_id, user_id on public.workspace_members
  for each row execute function public.enforce_personal_workspace_membership();

-- No invitations to a personal workspace, ever.
create or replace function public.enforce_no_invitations_to_personal_workspace()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  if exists (
    select 1 from public.workspaces
    where id = new.workspace_id and type = 'personal'
  ) then
    raise exception 'a personal workspace cannot have invitations';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_workspace_invitations_personal_guard on public.workspace_invitations;
create trigger trg_workspace_invitations_personal_guard
  before insert on public.workspace_invitations
  for each row execute function public.enforce_no_invitations_to_personal_workspace();

-- ── RLS: the API can create/leave/delete shared workspaces only ─────────────
-- Personal workspaces are provisioned by the SECURITY DEFINER functions below
-- and live exactly as long as their owner's account (the ON DELETE CASCADE
-- from profiles is an internal FK action, which RLS does not apply to).
drop policy if exists "workspaces_insert_self" on public.workspaces;
create policy "workspaces_insert_self" on public.workspaces
  for insert with check (auth.uid() = owner_id and type = 'shared');

drop policy if exists "workspaces_delete_owner" on public.workspaces;
create policy "workspaces_delete_owner" on public.workspaces
  for delete using (auth.uid() = owner_id and type = 'shared');

-- Same as 0004's policy, but nobody can walk out of (or be removed from) their
-- own personal workspace and orphan it.
drop policy if exists "workspace_members_delete_self_or_owner" on public.workspace_members;
create policy "workspace_members_delete_self_or_owner" on public.workspace_members
  for delete using (
    not public.is_personal_workspace(workspace_id)
    and (
      user_id = auth.uid()
      or exists (
        select 1 from public.workspaces w
        where w.id = workspace_id and w.owner_id = auth.uid()
      )
    )
  );

-- ── provisioning ────────────────────────────────────────────────────────────
-- Idempotent: returns the user's personal workspace, creating it first if it
-- doesn't exist yet. Internal only (see the REVOKE below) — it takes an
-- arbitrary user id, so it must never be callable straight from the API.
-- handle_new_workspace (0004) adds the owner as the workspace's only member.
create or replace function public.create_personal_workspace_for(
  p_user_id uuid, p_timezone text default 'UTC'
)
returns public.workspaces
language plpgsql security definer set search_path = public
as $$
declare
  v_result public.workspaces%rowtype;
begin
  insert into public.workspaces (name, description, owner_id, timezone, type, slug)
  values (
    'Personal Workspace',
    null,
    p_user_id,
    case
      when p_timezone is not null
        and exists (select 1 from pg_timezone_names where name = p_timezone)
      then p_timezone
      else 'UTC'
    end,
    'personal',
    'personal-' || replace(p_user_id::text, '-', '')
  )
  on conflict (owner_id) where type = 'personal' do nothing
  returning * into v_result;

  if not found then
    select * into v_result from public.workspaces
      where owner_id = p_user_id and type = 'personal';
  end if;

  return v_result;
end;
$$;

revoke all on function public.create_personal_workspace_for(uuid, text)
  from public, anon, authenticated;

-- The client-callable safety net: a signed-in user asks for "my personal
-- workspace" and always gets exactly one, even if the signup trigger below
-- somehow didn't run for their account.
create or replace function public.ensure_personal_workspace(
  p_timezone text default null
)
returns public.workspaces
language plpgsql security definer set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_result public.workspaces%rowtype;
begin
  if v_user_id is null then
    raise exception 'not authenticated';
  end if;

  select * into v_result from public.workspaces
    where owner_id = v_user_id and type = 'personal';
  if found then
    return v_result;
  end if;

  if not exists (select 1 from public.profiles where id = v_user_id) then
    raise exception 'profile not found';
  end if;

  return public.create_personal_workspace_for(v_user_id, p_timezone);
end;
$$;

grant execute on function public.ensure_personal_workspace(text) to authenticated;

-- Every new account gets its personal workspace the moment its profile row
-- exists (handle_new_user, 0001, creates the profile on auth.users insert).
-- A failure here must NEVER block signup — the warning is logged and
-- ensure_personal_workspace() above fills the gap on the user's first visit.
create or replace function public.handle_new_profile_personal_workspace()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  begin
    perform public.create_personal_workspace_for(new.id);
  exception when others then
    raise warning 'personal workspace provisioning failed for %: %', new.id, sqlerrm;
  end;
  return new;
end;
$$;

drop trigger if exists on_profile_created_personal_workspace on public.profiles;
create trigger on_profile_created_personal_workspace
  after insert on public.profiles
  for each row execute function public.handle_new_profile_personal_workspace();

-- ── backfill ────────────────────────────────────────────────────────────────
-- Everyone who already has an account gets theirs now. Set-based so it's a
-- single statement; handle_new_workspace adds each owner's membership row.
insert into public.workspaces (name, owner_id, timezone, type, slug)
select
  'Personal Workspace',
  p.id,
  'UTC',
  'personal',
  'personal-' || replace(p.id::text, '-', '')
from public.profiles p
where not exists (
  select 1 from public.workspaces w
  where w.owner_id = p.id and w.type = 'personal'
)
on conflict do nothing;
