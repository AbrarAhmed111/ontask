-- Phase 2 — Persistent Personal OnTask + Time-Entry Foundation
-- Run this entire file once in Supabase Dashboard → SQL Editor.
-- No Supabase CLI is linked to this repo yet; this file is the source of
-- truth until that's set up in a later phase.

create extension if not exists pgcrypto;

-- ── profiles ────────────────────────────────────────────────────────────────
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text,
  email text,
  avatar_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.profiles enable row level security;
create policy "profiles_select_own" on public.profiles
  for select using (auth.uid() = id);
create policy "profiles_update_own" on public.profiles
  for update using (auth.uid() = id) with check (auth.uid() = id);
grant select, update on public.profiles to authenticated;

-- ── personal_tasks ──────────────────────────────────────────────────────────
create table public.personal_tasks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  parent_task_id uuid references public.personal_tasks(id) on delete set null,
  title text not null,
  description text,
  planned_seconds integer not null default 0,
  actual_seconds integer not null default 0,
  status text not null default 'pending'
    check (status in ('pending','working','paused','completed','skipped')),
  goal_name text,
  goal_percentage smallint
    check (goal_percentage is null or (goal_percentage between 0 and 100)),
  position integer not null,
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint personal_tasks_parent_not_self
    check (parent_task_id is null or parent_task_id <> id)
);

create index personal_tasks_user_position_idx
  on public.personal_tasks (user_id, position);

alter table public.personal_tasks enable row level security;
create policy "personal_tasks_select_own" on public.personal_tasks
  for select using (auth.uid() = user_id);
create policy "personal_tasks_insert_own" on public.personal_tasks
  for insert with check (auth.uid() = user_id);
create policy "personal_tasks_update_own" on public.personal_tasks
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "personal_tasks_delete_own" on public.personal_tasks
  for delete using (auth.uid() = user_id);
grant select, insert, update, delete on public.personal_tasks to authenticated;

-- one level of hierarchy only: reject setting parent_task_id to a row that is
-- itself already a child (no grandchildren) — unused until a later phase, but
-- enforced from day one per the Phase 0 schema decision
create or replace function public.enforce_single_level_task_hierarchy()
returns trigger language plpgsql set search_path = public
as $$
begin
  if new.parent_task_id is not null then
    if exists (
      select 1 from public.personal_tasks
      where id = new.parent_task_id and parent_task_id is not null
    ) then
      raise exception
        'personal_tasks.parent_task_id: cannot nest under a task that is itself a child';
    end if;
  end if;
  return new;
end;
$$;

create trigger trg_enforce_single_level_task_hierarchy
  before insert or update of parent_task_id on public.personal_tasks
  for each row execute function public.enforce_single_level_task_hierarchy();

-- sparse position strategy: step 1000, computed server-side so concurrent
-- inserts from multiple tabs never race on a client-computed max()
create or replace function public.set_task_position()
returns trigger language plpgsql set search_path = public
as $$
begin
  if new.position is null then
    select coalesce(max(position), 0) + 1000 into new.position
    from public.personal_tasks where user_id = new.user_id;
  end if;
  return new;
end;
$$;

create trigger trg_personal_tasks_set_position
  before insert on public.personal_tasks
  for each row execute function public.set_task_position();

create or replace function public.set_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create trigger trg_profiles_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();
create trigger trg_personal_tasks_updated_at
  before update on public.personal_tasks
  for each row execute function public.set_updated_at();

-- ── task_time_entries ───────────────────────────────────────────────────────
create table public.task_time_entries (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references public.personal_tasks(id) on delete cascade,
  task_kind text not null default 'personal' check (task_kind in ('personal','workspace')),
  workspace_id uuid,
  user_id uuid not null references auth.users(id) on delete cascade,
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  duration_seconds integer,
  created_at timestamptz not null default now(),
  constraint task_time_entries_duration_nonneg
    check (duration_seconds is null or duration_seconds >= 0),
  constraint task_time_entries_ended_after_started
    check (ended_at is null or ended_at >= started_at)
);

-- the server-verified single-active-timer invariant
create unique index task_time_entries_one_open_per_user
  on public.task_time_entries (user_id) where ended_at is null;

create index task_time_entries_task_id_idx on public.task_time_entries (task_id);
create index task_time_entries_user_started_idx
  on public.task_time_entries (user_id, started_at desc);

alter table public.task_time_entries enable row level security;
create policy "task_time_entries_select_own" on public.task_time_entries
  for select using (auth.uid() = user_id);
create policy "task_time_entries_insert_own" on public.task_time_entries
  for insert with check (auth.uid() = user_id);
create policy "task_time_entries_update_own" on public.task_time_entries
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
grant select, insert, update on public.task_time_entries to authenticated;
-- deliberately no delete policy/grant: entries are historical record, cleaned
-- up only via ON DELETE CASCADE when their parent task is deleted

-- ── profiles auto-provisioning ──────────────────────────────────────────────
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  insert into public.profiles (id, full_name, email, avatar_url)
  values (
    new.id,
    coalesce(new.raw_user_meta_data->>'full_name', new.raw_user_meta_data->>'name'),
    new.email,
    new.raw_user_meta_data->>'avatar_url'
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- backfill profiles for users created during the earlier auth phase, before
-- this table existed
insert into public.profiles (id, full_name, email, avatar_url)
select id,
       coalesce(raw_user_meta_data->>'full_name', raw_user_meta_data->>'name'),
       email,
       raw_user_meta_data->>'avatar_url'
from auth.users
on conflict (id) do nothing;

-- ── timer RPCs (atomic close-old / open-new) ────────────────────────────────
create or replace function public.start_personal_task(p_task_id uuid)
returns public.personal_tasks
language plpgsql security invoker set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_open_entry public.task_time_entries%rowtype;
  v_duration int;
  v_result public.personal_tasks%rowtype;
begin
  if v_user_id is null then raise exception 'not authenticated'; end if;

  select * into v_open_entry from public.task_time_entries
    where user_id = v_user_id and ended_at is null for update;

  if found then
    v_duration := greatest(0, extract(epoch from (now() - v_open_entry.started_at))::int);
    update public.task_time_entries
      set ended_at = now(), duration_seconds = v_duration
      where id = v_open_entry.id;
    update public.personal_tasks
      set actual_seconds = actual_seconds + v_duration,
          status = case when id = p_task_id then status else 'paused' end,
          started_at = case when id = p_task_id then started_at else null end
      where id = v_open_entry.task_id;
  end if;

  insert into public.task_time_entries (task_id, task_kind, user_id, started_at)
    values (p_task_id, 'personal', v_user_id, now());

  update public.personal_tasks
    set status = 'working', started_at = now()
    where id = p_task_id and user_id = v_user_id
    returning * into v_result;

  if not found then raise exception 'task not found'; end if;
  return v_result;
end;
$$;

create or replace function public.pause_personal_task(p_task_id uuid)
returns public.personal_tasks
language plpgsql security invoker set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_open_entry public.task_time_entries%rowtype;
  v_duration int := 0;
  v_result public.personal_tasks%rowtype;
begin
  select * into v_open_entry from public.task_time_entries
    where user_id = v_user_id and task_id = p_task_id and ended_at is null for update;

  if found then
    v_duration := greatest(0, extract(epoch from (now() - v_open_entry.started_at))::int);
    update public.task_time_entries
      set ended_at = now(), duration_seconds = v_duration
      where id = v_open_entry.id;
  end if;

  update public.personal_tasks
    set actual_seconds = actual_seconds + v_duration,
        status = 'paused', started_at = null
    where id = p_task_id and user_id = v_user_id
    returning * into v_result;

  if not found then raise exception 'task not found'; end if;
  return v_result;
end;
$$;

create or replace function public.complete_personal_task(p_task_id uuid, p_skip boolean default false)
returns public.personal_tasks
language plpgsql security invoker set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_open_entry public.task_time_entries%rowtype;
  v_duration int := 0;
  v_result public.personal_tasks%rowtype;
begin
  select * into v_open_entry from public.task_time_entries
    where user_id = v_user_id and task_id = p_task_id and ended_at is null for update;

  if found then
    v_duration := greatest(0, extract(epoch from (now() - v_open_entry.started_at))::int);
    update public.task_time_entries
      set ended_at = now(), duration_seconds = v_duration
      where id = v_open_entry.id;
  end if;

  update public.personal_tasks
    set actual_seconds = actual_seconds + v_duration,
        status = case when p_skip then 'skipped' else 'completed' end,
        started_at = null,
        completed_at = now()
    where id = p_task_id and user_id = v_user_id
    returning * into v_result;

  if not found then raise exception 'task not found'; end if;
  return v_result;
end;
$$;

create or replace function public.renormalize_positions(p_task_ids uuid[])
returns void
language sql security invoker set search_path = public
as $$
  update public.personal_tasks t
  set position = r.rn * 1000
  from unnest(p_task_ids) with ordinality as r(id, rn)
  where t.id = r.id and t.user_id = auth.uid();
$$;

grant execute on function public.start_personal_task(uuid) to authenticated;
grant execute on function public.pause_personal_task(uuid) to authenticated;
grant execute on function public.complete_personal_task(uuid, boolean) to authenticated;
grant execute on function public.renormalize_positions(uuid[]) to authenticated;
