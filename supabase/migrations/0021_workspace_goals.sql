-- Phase 12 — Workspace Goals
-- Run this once in Supabase Dashboard → SQL Editor, after 0001-0020.
--
-- Introduces Goals: the ONLY place a workspace task may have a subtask or a
-- dependency (see project_document/ontask-evolution2-plan.md, Rules 1-2).
-- Ordinary workspace tasks (goal_id is null) remain permanently flat.
--
-- workspace_tasks already had a one-level parent_task_id hierarchy, used
-- today by ordinary (non-Goal) tasks — that conflicts with the new rule, so
-- this migration also backfills every existing task-with-subtasks into a
-- synthetic Goal (approved product decision: no data loss, existing
-- structure lands in exactly the shape the new model expects) before
-- tightening the hierarchy trigger to require a goal for any nesting at all.

-- ── goals ───────────────────────────────────────────────────────────────────
create table public.goals (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  name text not null,
  description text,
  status text not null default 'active'
    check (status in ('active', 'completed', 'archived')),
  created_by uuid not null references public.profiles(id) on delete cascade,
  target_date date,
  position integer not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  completed_at timestamptz,
  archived_at timestamptz
);

create index goals_workspace_position_idx
  on public.goals (workspace_id, position);

-- Sparse position strategy, scoped per workspace (mirrors 0006's
-- set_workspace_task_position for workspace_tasks).
create or replace function public.set_goal_position()
returns trigger language plpgsql set search_path = public
as $$
begin
  if new.position is null then
    select coalesce(max(position), 0) + 1000 into new.position
    from public.goals where workspace_id = new.workspace_id;
  end if;
  return new;
end;
$$;

create trigger trg_goals_set_position
  before insert on public.goals
  for each row execute function public.set_goal_position();

create trigger trg_goals_updated_at
  before update on public.goals
  for each row execute function public.set_updated_at();

alter table public.goals enable row level security;

create policy "goals_select_member" on public.goals
  for select using (public.is_workspace_member(workspace_id));
create policy "goals_insert_member" on public.goals
  for insert with check (
    created_by = auth.uid() and public.is_workspace_member(workspace_id)
  );
-- Any member can update a goal (name/description/target_date/status) —
-- matches workspace_tasks' "member: create/assign/self-execute" model; this
-- app has no per-item permission system beyond workspace membership.
create policy "goals_update_member" on public.goals
  for update using (public.is_workspace_member(workspace_id))
  with check (public.is_workspace_member(workspace_id));
-- Delete is narrower than update, same split as workspace_tasks: creator or
-- the workspace owner only.
create policy "goals_delete_authorized" on public.goals
  for delete using (
    created_by = auth.uid()
    or exists (
      select 1 from public.workspaces w
      where w.id = workspace_id and w.owner_id = auth.uid()
    )
  );
grant select, insert, update, delete on public.goals to authenticated;

-- ── workspace_tasks: goal_id + hierarchy tightening ─────────────────────────
alter table public.workspace_tasks
  add column goal_id uuid references public.goals(id) on delete cascade;

create index workspace_tasks_goal_idx
  on public.workspace_tasks (goal_id) where goal_id is not null;

-- ── backfill: existing task-with-subtasks -> synthetic Goal ─────────────────
-- Run once, before the CHECK constraint below is added (which requires
-- goal_id whenever parent_task_id is set — existing rows must already
-- satisfy it by the time that constraint is validated).
do $$
declare
  r record;
  v_goal_id uuid;
begin
  for r in
    select * from public.workspace_tasks
    where id in (
      select distinct parent_task_id from public.workspace_tasks
      where parent_task_id is not null
    )
  loop
    insert into public.goals (workspace_id, name, description, created_by, status)
    values (
      r.workspace_id, r.title,
      'Auto-created while migrating existing task hierarchies into Goals.',
      r.created_by, 'active'
    )
    returning id into v_goal_id;

    update public.workspace_tasks set goal_id = v_goal_id where id = r.id;
    update public.workspace_tasks set goal_id = v_goal_id where parent_task_id = r.id;
  end loop;
end;
$$;

-- A subtask can only exist inside a Goal — this is the DB-level guarantee
-- behind Rule 1 (ordinary tasks are permanently flat).
alter table public.workspace_tasks
  add constraint workspace_tasks_hierarchy_requires_goal
  check (parent_task_id is null or goal_id is not null);

-- Replaces enforce_single_level_workspace_task_hierarchy (0006): keeps every
-- existing check (one level only, no cross-workspace nesting), and adds two
-- Goal-aware rules — a subtask must share its parent's goal, and a task with
-- subtasks can't be moved to a different goal (would strand them).
drop trigger if exists trg_enforce_single_level_workspace_task_hierarchy
  on public.workspace_tasks;
drop function if exists public.enforce_single_level_workspace_task_hierarchy();

create or replace function public.enforce_goal_task_hierarchy()
returns trigger language plpgsql set search_path = public
as $$
declare
  v_parent_goal_id uuid;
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
      select 1 from public.workspace_tasks where parent_task_id = new.id
    ) then
      raise exception
        'workspace_tasks.parent_task_id: a task with subtasks cannot itself become a subtask';
    end if;

    select goal_id into v_parent_goal_id
      from public.workspace_tasks
      where id = new.parent_task_id and workspace_id = new.workspace_id;
    if not found then
      raise exception
        'workspace_tasks.parent_task_id: cannot nest under a task from a different workspace';
    end if;
    if v_parent_goal_id is distinct from new.goal_id then
      raise exception
        'workspace_tasks.goal_id: a subtask must belong to the same goal as its parent task';
    end if;
  end if;

  if TG_OP = 'UPDATE' and old.goal_id is distinct from new.goal_id then
    if exists (select 1 from public.workspace_tasks where parent_task_id = new.id) then
      raise exception
        'workspace_tasks.goal_id: cannot change the goal of a task that has subtasks';
    end if;
  end if;

  return new;
end;
$$;

create trigger trg_enforce_goal_task_hierarchy
  before insert or update of parent_task_id, goal_id on public.workspace_tasks
  for each row execute function public.enforce_goal_task_hierarchy();

-- ── task_events: goal awareness + new event types ───────────────────────────
alter table public.task_events add column goal_id uuid references public.goals(id) on delete set null;
create index task_events_goal_idx on public.task_events (goal_id, created_at desc);

alter table public.task_events drop constraint if exists task_events_event_type_check;
alter table public.task_events add constraint task_events_event_type_check check (
  event_type in (
    'created', 'edited', 'deleted',
    'assigned', 'reassigned', 'unassigned',
    'started', 'paused', 'resumed', 'completed', 'skipped', 'reopened',
    'progress_changed', 'parent_changed', 'reordered',
    'member_invited', 'invitation_accepted', 'invitation_rejected',
    'invitation_cancelled', 'member_joined', 'member_removed',
    'goal_created', 'goal_updated', 'goal_completed', 'goal_archived',
    'goal_task_created', 'goal_subtask_created',
    'dependency_added', 'dependency_removed', 'task_blocked', 'task_unblocked',
    'note_added', 'note_updated', 'note_deleted',
    'resource_uploaded', 'resource_updated', 'resource_deleted'
  )
);

-- ── goal activity logging ────────────────────────────────────────────────────
create or replace function public.log_goal_created()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  insert into public.task_events (task_id, workspace_id, goal_id, actor_id, event_type, metadata)
    values (null, new.workspace_id, new.id, new.created_by, 'goal_created',
      jsonb_build_object('name', new.name));
  return new;
end;
$$;

create trigger trg_goals_log_created
  after insert on public.goals
  for each row execute function public.log_goal_created();

-- Maintains completed_at/archived_at alongside status, and logs the
-- meaningful change — combined into one BEFORE trigger since both need the
-- same old/new comparison and the timestamp half must run before the write.
create or replace function public.handle_goal_update()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  if new.status = 'completed' and old.status is distinct from 'completed' then
    new.completed_at := now();
  elsif new.status <> 'completed' then
    new.completed_at := null;
  end if;
  if new.status = 'archived' and old.status is distinct from 'archived' then
    new.archived_at := now();
  elsif new.status <> 'archived' then
    new.archived_at := null;
  end if;

  if new.status = 'completed' and old.status is distinct from 'completed' then
    insert into public.task_events (task_id, workspace_id, goal_id, actor_id, event_type, metadata)
      values (null, new.workspace_id, new.id, auth.uid(), 'goal_completed',
        jsonb_build_object('name', new.name));
  elsif new.status = 'archived' and old.status is distinct from 'archived' then
    insert into public.task_events (task_id, workspace_id, goal_id, actor_id, event_type, metadata)
      values (null, new.workspace_id, new.id, auth.uid(), 'goal_archived',
        jsonb_build_object('name', new.name));
  elsif new.name is distinct from old.name
     or new.description is distinct from old.description
     or new.target_date is distinct from old.target_date then
    insert into public.task_events (task_id, workspace_id, goal_id, actor_id, event_type, metadata)
      values (null, new.workspace_id, new.id, auth.uid(), 'goal_updated',
        jsonb_build_object('name', new.name));
  end if;

  return new;
end;
$$;

create trigger trg_goals_before_update
  before update on public.goals
  for each row execute function public.handle_goal_update();

-- ── goal-aware task creation/timer events ───────────────────────────────────
create or replace function public.log_workspace_task_created()
returns trigger language plpgsql security definer set search_path = public
as $$
declare
  v_event_type text;
  v_goal_name text;
begin
  if new.goal_id is not null then
    select name into v_goal_name from public.goals where id = new.goal_id;
    v_event_type := case when new.parent_task_id is not null
      then 'goal_subtask_created' else 'goal_task_created' end;
  else
    v_event_type := 'created';
  end if;

  insert into public.task_events (task_id, workspace_id, goal_id, actor_id, event_type, metadata)
    values (new.id, new.workspace_id, new.goal_id, new.created_by, v_event_type,
      jsonb_build_object('title', new.title, 'goal_name', v_goal_name));
  return new;
end;
$$;

create or replace function public.start_workspace_task(p_task_id uuid)
returns public.workspace_tasks
language plpgsql security invoker set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_workspace_id uuid;
  v_goal_id uuid;
  v_open_entry public.task_time_entries%rowtype;
  v_duration int;
  v_result public.workspace_tasks%rowtype;
  v_parent_title text;
  v_was_worked_before boolean;
begin
  if v_user_id is null then
    raise exception 'not authenticated';
  end if;

  select workspace_id, goal_id into v_workspace_id, v_goal_id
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

  select (actual_seconds > 0) into v_was_worked_before
    from public.workspace_tasks where id = p_task_id;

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

  if v_result.parent_task_id is not null then
    select title into v_parent_title from public.workspace_tasks
      where id = v_result.parent_task_id;
  end if;

  insert into public.task_events (task_id, workspace_id, goal_id, actor_id, event_type, metadata)
    values (p_task_id, v_workspace_id, v_goal_id, v_user_id,
      case when v_was_worked_before then 'resumed' else 'started' end,
      jsonb_build_object('title', v_result.title, 'parent_title', v_parent_title));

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
  v_goal_id uuid;
  v_open_entry public.task_time_entries%rowtype;
  v_duration int := 0;
  v_result public.workspace_tasks%rowtype;
begin
  if v_user_id is null then
    raise exception 'not authenticated';
  end if;

  select workspace_id, goal_id into v_workspace_id, v_goal_id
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

  insert into public.task_events (task_id, workspace_id, goal_id, actor_id, event_type, metadata)
    values (p_task_id, v_workspace_id, v_goal_id, v_user_id, 'paused',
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
  v_goal_id uuid;
  v_open_entry public.task_time_entries%rowtype;
  v_duration int := 0;
  v_result public.workspace_tasks%rowtype;
begin
  if v_user_id is null then
    raise exception 'not authenticated';
  end if;

  select workspace_id, goal_id into v_workspace_id, v_goal_id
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

  insert into public.task_events (task_id, workspace_id, goal_id, actor_id, event_type, metadata)
    values (p_task_id, v_workspace_id, v_goal_id, v_user_id,
      case when p_skip then 'skipped' else 'completed' end,
      jsonb_build_object('title', v_result.title));

  return v_result;
end;
$$;

alter publication supabase_realtime add table public.goals;
