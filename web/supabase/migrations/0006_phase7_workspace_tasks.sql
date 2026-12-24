-- Phase 7 — Workspace Tasks & Hierarchy
-- Run this once in Supabase Dashboard → SQL Editor, after 0001-0005.

create table public.workspace_tasks (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  parent_task_id uuid references public.workspace_tasks(id) on delete set null,
  created_by uuid not null references public.profiles(id) on delete cascade,
  assigned_to uuid references public.profiles(id) on delete set null,
  title text not null,
  description text,
  planned_seconds integer not null default 0,
  actual_seconds integer not null default 0,
  status text not null default 'queued'
    check (status in ('queued', 'working', 'paused', 'completed', 'skipped')),
  goal_name text,
  goal_percentage smallint
    check (goal_percentage is null or (goal_percentage between 0 and 100)),
  position integer not null,
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint workspace_tasks_parent_not_self
    check (parent_task_id is null or parent_task_id <> id)
);

create index workspace_tasks_workspace_position_idx
  on public.workspace_tasks (workspace_id, position);
create index workspace_tasks_assigned_to_idx
  on public.workspace_tasks (assigned_to);

create trigger trg_workspace_tasks_updated_at
  before update on public.workspace_tasks
  for each row execute function public.set_updated_at();

-- One level of hierarchy only, and never across workspaces — the same two
-- checks as personal_tasks (0001/0003), plus a cross-workspace guard that
-- has no personal-task equivalent (personal tasks have no workspace_id to
-- mismatch in the first place).
create or replace function public.enforce_single_level_workspace_task_hierarchy()
returns trigger language plpgsql set search_path = public
as $$
begin
  if new.parent_task_id is not null then
    if exists (
      select 1 from public.workspace_tasks
      where id = new.parent_task_id and parent_task_id is not null
    ) then
      raise exception
        'workspace_tasks.parent_task_id: cannot nest under a task that is itself a child';
    end if;
    if exists (
      select 1 from public.workspace_tasks
      where parent_task_id = new.id
    ) then
      raise exception
        'workspace_tasks.parent_task_id: a task with subtasks cannot itself become a subtask';
    end if;
    if exists (
      select 1 from public.workspace_tasks parent
      where parent.id = new.parent_task_id
        and parent.workspace_id <> new.workspace_id
    ) then
      raise exception
        'workspace_tasks.parent_task_id: cannot nest under a task from a different workspace';
    end if;
  end if;
  return new;
end;
$$;

create trigger trg_enforce_single_level_workspace_task_hierarchy
  before insert or update of parent_task_id on public.workspace_tasks
  for each row execute function public.enforce_single_level_workspace_task_hierarchy();

-- Sparse position strategy, scoped per workspace (mirrors 0001's
-- set_task_position for personal_tasks).
create or replace function public.set_workspace_task_position()
returns trigger language plpgsql set search_path = public
as $$
begin
  if new.position is null then
    select coalesce(max(position), 0) + 1000 into new.position
    from public.workspace_tasks where workspace_id = new.workspace_id;
  end if;
  return new;
end;
$$;

create trigger trg_workspace_tasks_set_position
  before insert on public.workspace_tasks
  for each row execute function public.set_workspace_task_position();

alter table public.workspace_tasks enable row level security;

-- Any member sees every task in their workspace, regardless of assignee —
-- the whole point of shared hierarchy is cross-member visibility.
create policy "workspace_tasks_select_member" on public.workspace_tasks
  for select using (
    exists (
      select 1 from public.workspace_members
      where workspace_id = workspace_tasks.workspace_id and user_id = auth.uid()
    )
  );
create policy "workspace_tasks_insert_member" on public.workspace_tasks
  for insert with check (
    created_by = auth.uid()
    and exists (
      select 1 from public.workspace_members
      where workspace_id = workspace_tasks.workspace_id and user_id = auth.uid()
    )
  );
-- Any member can update any task (status, assignment, hierarchy) — matches
-- the "member: create/assign/self-execute" permission model; this app has
-- no per-task permission system beyond workspace membership.
create policy "workspace_tasks_update_member" on public.workspace_tasks
  for update using (
    exists (
      select 1 from public.workspace_members
      where workspace_id = workspace_tasks.workspace_id and user_id = auth.uid()
    )
  ) with check (
    exists (
      select 1 from public.workspace_members
      where workspace_id = workspace_tasks.workspace_id and user_id = auth.uid()
    )
  );
-- Delete is narrower than update: creator, current assignee, or the
-- workspace owner — not just any member.
create policy "workspace_tasks_delete_authorized" on public.workspace_tasks
  for delete using (
    created_by = auth.uid()
    or assigned_to = auth.uid()
    or exists (
      select 1 from public.workspaces w
      where w.id = workspace_id and w.owner_id = auth.uid()
    )
  );
grant select, insert, update, delete on public.workspace_tasks to authenticated;

-- ── task_events ─────────────────────────────────────────────────────────────
-- No FK on task_id: a "deleted" event must survive after its task is gone,
-- so referential integrity to workspace_tasks would fight the log's own
-- purpose. Anything the feed needs to render stays in `metadata`.
create table public.task_events (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null,
  workspace_id uuid references public.workspaces(id) on delete cascade,
  actor_id uuid not null references public.profiles(id) on delete cascade,
  event_type text not null check (event_type in (
    'created', 'assigned', 'reassigned', 'started', 'paused', 'resumed',
    'completed', 'skipped', 'deleted', 'parent_changed', 'reordered'
  )),
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index task_events_workspace_created_idx
  on public.task_events (workspace_id, created_at desc);
create index task_events_task_idx on public.task_events (task_id);

alter table public.task_events enable row level security;
create policy "task_events_select_member" on public.task_events
  for select using (
    workspace_id is not null and exists (
      select 1 from public.workspace_members
      where workspace_id = task_events.workspace_id and user_id = auth.uid()
    )
  );
create policy "task_events_insert_member" on public.task_events
  for insert with check (
    actor_id = auth.uid()
    and workspace_id is not null
    and exists (
      select 1 from public.workspace_members
      where workspace_id = task_events.workspace_id and user_id = auth.uid()
    )
  );
grant select, insert on public.task_events to authenticated;

-- Logs "created" atomically with the insert itself — more robust than a
-- second client-side call, which could succeed on the task and fail on the
-- event (or vice versa). Other event types (reassigned, parent_changed,
-- deleted) are logged by the client right alongside their own mutation,
-- since by then it already has the display names it needs (from the
-- workspace's already-loaded member list) without an extra round trip.
create or replace function public.log_workspace_task_created()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  insert into public.task_events (task_id, workspace_id, actor_id, event_type, metadata)
    values (new.id, new.workspace_id, new.created_by, 'created',
      jsonb_build_object('title', new.title));
  return new;
end;
$$;

create trigger trg_workspace_tasks_log_created
  after insert on public.workspace_tasks
  for each row execute function public.log_workspace_task_created();

-- ── timer RPCs (atomic close-old / open-new, task-kind aware) ──────────────
-- Personal and workspace tasks share one unique-open-entry-per-user index
-- (task_time_entries_one_open_per_user, from 0001) — so "single active
-- timer" already spans both contexts for free. The one thing that needs
-- care here vs. start_personal_task: the previously-open entry being
-- closed might belong to a PERSONAL task, not a workspace one, so the
-- "park the old task" step has to update whichever table it actually
-- belongs to.
create or replace function public.start_workspace_task(p_task_id uuid)
returns public.workspace_tasks
language plpgsql security invoker set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_workspace_id uuid;
  v_open_entry public.task_time_entries%rowtype;
  v_duration int;
  v_result public.workspace_tasks%rowtype;
begin
  if v_user_id is null then
    raise exception 'not authenticated';
  end if;

  select workspace_id into v_workspace_id
    from public.workspace_tasks where id = p_task_id;
  if v_workspace_id is null then
    raise exception 'task not found';
  end if;
  if not exists (
    select 1 from public.workspace_members
    where workspace_id = v_workspace_id and user_id = v_user_id
  ) then
    raise exception 'not a member of this workspace';
  end if;

  select * into v_open_entry from public.task_time_entries
    where user_id = v_user_id and ended_at is null for update;

  if found then
    v_duration := greatest(0, extract(epoch from (now() - v_open_entry.started_at))::int);
    update public.task_time_entries
      set ended_at = now(), duration_seconds = v_duration
      where id = v_open_entry.id;

    if v_open_entry.task_kind = 'personal' then
      update public.personal_tasks
        set actual_seconds = actual_seconds + v_duration,
            status = case when id = p_task_id then status else 'paused' end,
            started_at = case when id = p_task_id then started_at else null end
        where id = v_open_entry.task_id;
    else
      update public.workspace_tasks
        set actual_seconds = actual_seconds + v_duration,
            status = case when id = p_task_id then status else 'paused' end,
            started_at = case when id = p_task_id then started_at else null end
        where id = v_open_entry.task_id;
    end if;
  end if;

  insert into public.task_time_entries (task_id, task_kind, workspace_id, user_id, started_at)
    values (p_task_id, 'workspace', v_workspace_id, v_user_id, now());

  update public.workspace_tasks
    set status = 'working', started_at = now()
    where id = p_task_id
    returning * into v_result;

  insert into public.task_events (task_id, workspace_id, actor_id, event_type, metadata)
    values (p_task_id, v_workspace_id, v_user_id, 'started',
      jsonb_build_object('title', v_result.title));

  return v_result;
end;
$$;

create or replace function public.pause_workspace_task(p_task_id uuid)
returns public.workspace_tasks
language plpgsql security invoker set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_workspace_id uuid;
  v_open_entry public.task_time_entries%rowtype;
  v_duration int := 0;
  v_result public.workspace_tasks%rowtype;
begin
  if v_user_id is null then
    raise exception 'not authenticated';
  end if;

  select workspace_id into v_workspace_id
    from public.workspace_tasks where id = p_task_id;
  if v_workspace_id is null then
    raise exception 'task not found';
  end if;

  select * into v_open_entry from public.task_time_entries
    where user_id = v_user_id and task_id = p_task_id and task_kind = 'workspace'
      and ended_at is null for update;

  if found then
    v_duration := greatest(0, extract(epoch from (now() - v_open_entry.started_at))::int);
    update public.task_time_entries
      set ended_at = now(), duration_seconds = v_duration
      where id = v_open_entry.id;
  end if;

  update public.workspace_tasks
    set actual_seconds = actual_seconds + v_duration,
        status = 'paused', started_at = null
    where id = p_task_id
    returning * into v_result;

  if not found then
    raise exception 'task not found';
  end if;

  insert into public.task_events (task_id, workspace_id, actor_id, event_type, metadata)
    values (p_task_id, v_workspace_id, v_user_id, 'paused',
      jsonb_build_object('title', v_result.title));

  return v_result;
end;
$$;

create or replace function public.complete_workspace_task(
  p_task_id uuid, p_skip boolean default false
)
returns public.workspace_tasks
language plpgsql security invoker set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_workspace_id uuid;
  v_open_entry public.task_time_entries%rowtype;
  v_duration int := 0;
  v_result public.workspace_tasks%rowtype;
begin
  if v_user_id is null then
    raise exception 'not authenticated';
  end if;

  select workspace_id into v_workspace_id
    from public.workspace_tasks where id = p_task_id;
  if v_workspace_id is null then
    raise exception 'task not found';
  end if;

  select * into v_open_entry from public.task_time_entries
    where user_id = v_user_id and task_id = p_task_id and task_kind = 'workspace'
      and ended_at is null for update;

  if found then
    v_duration := greatest(0, extract(epoch from (now() - v_open_entry.started_at))::int);
    update public.task_time_entries
      set ended_at = now(), duration_seconds = v_duration
      where id = v_open_entry.id;
  end if;

  update public.workspace_tasks
    set actual_seconds = actual_seconds + v_duration,
        status = case when p_skip then 'skipped' else 'completed' end,
        started_at = null,
        completed_at = now()
    where id = p_task_id
    returning * into v_result;

  if not found then
    raise exception 'task not found';
  end if;

  insert into public.task_events (task_id, workspace_id, actor_id, event_type, metadata)
    values (p_task_id, v_workspace_id, v_user_id,
      case when p_skip then 'skipped' else 'completed' end,
      jsonb_build_object('title', v_result.title));

  return v_result;
end;
$$;

grant execute on function public.start_workspace_task(uuid) to authenticated;
grant execute on function public.pause_workspace_task(uuid) to authenticated;
grant execute on function public.complete_workspace_task(uuid, boolean) to authenticated;
