-- Phase 4 — Hierarchical Tasks: Personal Today
-- Run this once in Supabase Dashboard → SQL Editor, after 0001 and 0002.
-- parent_task_id and its one-level-only trigger already exist from
-- 0001_phase2_personal_tasks.sql — this migration only strengthens that
-- trigger and updates the guest-migration function to be hierarchy-aware.

-- Extends the existing single-level guard: a task that currently HAS
-- children can't itself become someone else's child (the inverse of the
-- original check, which only stopped nesting under an existing child).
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
    if exists (
      select 1 from public.personal_tasks
      where parent_task_id = new.id
    ) then
      raise exception
        'personal_tasks.parent_task_id: a task with subtasks cannot itself become a subtask';
    end if;
  end if;
  return new;
end;
$$;

-- Replaces 0002's version: now inserts in two passes (root tasks, then
-- subtasks) so a locally-created parent/child relationship survives
-- migration — a subtask's parent_task_id refers to another id in the same
-- batch, which must exist first.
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
      goal_name, goal_percentage, position, completed_at
    ) values (
      coalesce(nullif(v_task->>'id', '')::uuid, gen_random_uuid()),
      v_user_id,
      v_task->>'title',
      greatest(0, coalesce((v_task->>'planned_seconds')::int, 0)),
      v_actual_seconds,
      v_status,
      nullif(v_task->>'goal_name', ''),
      nullif(v_task->>'goal_percentage', '')::smallint,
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
      status, goal_name, goal_percentage, position, completed_at
    ) values (
      coalesce(nullif(v_task->>'id', '')::uuid, gen_random_uuid()),
      v_user_id,
      (v_task->>'parent_task_id')::uuid,
      v_task->>'title',
      greatest(0, coalesce((v_task->>'planned_seconds')::int, 0)),
      v_actual_seconds,
      v_status,
      nullif(v_task->>'goal_name', ''),
      nullif(v_task->>'goal_percentage', '')::smallint,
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
