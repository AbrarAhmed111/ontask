-- Phase 12 (cont.) — Rename the free-text goal_name/goal_percentage columns
-- Run this once in Supabase Dashboard → SQL Editor, after 0021.
--
-- goal_name/goal_percentage (0001/0006) are a per-task free-text label + a
-- manual percent — unrelated to the real `goals` entity just introduced in
-- 0021. Keeping the name "goal" on both would put two unrelated concepts
-- called "goal" in the same UI. Approved product decision: rename to
-- progress_label/progress_percentage on both task tables; no data is lost,
-- only the column names (and their check constraint) change.

-- Renaming a column leaves any CHECK constraint on it intact (Postgres
-- auto-adjusts the constraint body, but not its name) — rather than assume
-- the exact auto-generated name Postgres originally picked (which "rename
-- constraint" would fail hard on if wrong), drop it defensively by its
-- expected default name and add a freshly-named one.
--
-- Each rename is also guarded by an information_schema check so this whole
-- file is safe to re-run: if an earlier run already renamed one table's
-- columns but failed on a later statement (or this is simply run twice),
-- "rename column goal_name ..." would otherwise error with "column
-- goal_name does not exist" instead of silently skipping what's already done.
do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'workspace_tasks' and column_name = 'goal_name'
  ) then
    alter table public.workspace_tasks rename column goal_name to progress_label;
  end if;
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'workspace_tasks' and column_name = 'goal_percentage'
  ) then
    alter table public.workspace_tasks rename column goal_percentage to progress_percentage;
  end if;
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'personal_tasks' and column_name = 'goal_name'
  ) then
    alter table public.personal_tasks rename column goal_name to progress_label;
  end if;
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'personal_tasks' and column_name = 'goal_percentage'
  ) then
    alter table public.personal_tasks rename column goal_percentage to progress_percentage;
  end if;
end;
$$;

alter table public.workspace_tasks
  drop constraint if exists workspace_tasks_goal_percentage_check;
alter table public.workspace_tasks
  drop constraint if exists workspace_tasks_progress_percentage_check;
alter table public.workspace_tasks
  add constraint workspace_tasks_progress_percentage_check
  check (progress_percentage is null or (progress_percentage between 0 and 100));

alter table public.personal_tasks
  drop constraint if exists personal_tasks_goal_percentage_check;
alter table public.personal_tasks
  drop constraint if exists personal_tasks_progress_percentage_check;
alter table public.personal_tasks
  add constraint personal_tasks_progress_percentage_check
  check (progress_percentage is null or (progress_percentage between 0 and 100));

-- migrate_guest_tasks (0003) reads/writes the renamed columns and the JSON
-- keys the client now sends (src/lib/tasks/migration.ts).
create or replace function public.migrate_guest_tasks(p_tasks jsonb)
returns setof public.personal_tasks
language plpgsql security invoker set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_position integer;
  v_task jsonb;
  v_status text;
  v_actual_seconds integer;
  v_row public.personal_tasks%rowtype;
begin
  if v_user_id is null then
    raise exception 'not authenticated';
  end if;

  select coalesce(max(position), 0) into v_position
    from public.personal_tasks where user_id = v_user_id;

  -- pass 1: standalone tasks and parent containers (no parent_task_id)
  for v_task in
    select value from jsonb_array_elements(p_tasks) as value
    where coalesce(value->>'parent_task_id', '') = ''
  loop
    v_position := v_position + 1000;
    v_status := coalesce(v_task->>'status', 'pending');
    v_actual_seconds := greatest(0, coalesce((v_task->>'actual_seconds')::int, 0));

    insert into public.personal_tasks (
      id, user_id, title, planned_seconds, actual_seconds, status,
      progress_label, progress_percentage, position, completed_at
    ) values (
      coalesce(nullif(v_task->>'id', '')::uuid, gen_random_uuid()),
      v_user_id,
      v_task->>'title',
      greatest(0, coalesce((v_task->>'planned_seconds')::int, 0)),
      v_actual_seconds,
      v_status,
      nullif(v_task->>'progress_label', ''),
      nullif(v_task->>'progress_percentage', '')::smallint,
      v_position,
      case when v_status in ('completed', 'skipped') then now() else null end
    )
    returning * into v_row;

    if v_actual_seconds > 0 then
      insert into public.task_time_entries (
        task_id, task_kind, user_id, started_at, ended_at, duration_seconds
      ) values (
        v_row.id, 'personal', v_user_id,
        now() - make_interval(secs => v_actual_seconds),
        now(),
        v_actual_seconds
      );
    end if;

    return next v_row;
  end loop;

  -- pass 2: subtasks — their parent now exists, inserted above with the
  -- same client-generated id it was referenced by
  for v_task in
    select value from jsonb_array_elements(p_tasks) as value
    where coalesce(value->>'parent_task_id', '') <> ''
  loop
    v_position := v_position + 1000;
    v_status := coalesce(v_task->>'status', 'pending');
    v_actual_seconds := greatest(0, coalesce((v_task->>'actual_seconds')::int, 0));

    insert into public.personal_tasks (
      id, user_id, parent_task_id, title, planned_seconds, actual_seconds,
      status, progress_label, progress_percentage, position, completed_at
    ) values (
      coalesce(nullif(v_task->>'id', '')::uuid, gen_random_uuid()),
      v_user_id,
      (v_task->>'parent_task_id')::uuid,
      v_task->>'title',
      greatest(0, coalesce((v_task->>'planned_seconds')::int, 0)),
      v_actual_seconds,
      v_status,
      nullif(v_task->>'progress_label', ''),
      nullif(v_task->>'progress_percentage', '')::smallint,
      v_position,
      case when v_status in ('completed', 'skipped') then now() else null end
    )
    returning * into v_row;

    if v_actual_seconds > 0 then
      insert into public.task_time_entries (
        task_id, task_kind, user_id, started_at, ended_at, duration_seconds
      ) values (
        v_row.id, 'personal', v_user_id,
        now() - make_interval(secs => v_actual_seconds),
        now(),
        v_actual_seconds
      );
    end if;

    return next v_row;
  end loop;

  return;
end;
$$;
