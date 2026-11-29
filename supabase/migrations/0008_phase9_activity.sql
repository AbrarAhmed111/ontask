-- Phase 9 — Workspace Activity, Queue & "Working Now" (Hierarchy-Aware)
-- Run this once in Supabase Dashboard → SQL Editor, after 0001-0007.
--
-- The activity feed's whole point is sentences like "Iqra started
-- 'Dashboard UI' under 'School Management MVP'" — which needs the PARENT's
-- title captured at event time, same reasoning as capturing the task's own
-- title: history has to survive the task (or its parent) later being
-- deleted or renamed. This redefines the event-emitting functions from
-- 0006 to also look up and store parent_title in metadata.

create or replace function public.log_workspace_task_created()
returns trigger language plpgsql security definer set search_path = public
as $$
declare
  v_parent_title text;
begin
  if new.parent_task_id is not null then
    select title into v_parent_title from public.workspace_tasks
      where id = new.parent_task_id;
  end if;
  insert into public.task_events (task_id, workspace_id, actor_id, event_type, metadata)
    values (new.id, new.workspace_id, new.created_by, 'created',
      jsonb_build_object('title', new.title, 'parent_title', v_parent_title));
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
  v_open_entry public.task_time_entries%rowtype;
  v_duration int;
  v_result public.workspace_tasks%rowtype;
  v_parent_title text;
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

  if v_result.parent_task_id is not null then
    select title into v_parent_title from public.workspace_tasks
      where id = v_result.parent_task_id;
  end if;

  insert into public.task_events (task_id, workspace_id, actor_id, event_type, metadata)
    values (p_task_id, v_workspace_id, v_user_id, 'started',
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
  v_open_entry public.task_time_entries%rowtype;
  v_duration int := 0;
  v_result public.workspace_tasks%rowtype;
  v_parent_title text;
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

  if v_result.parent_task_id is not null then
    select title into v_parent_title from public.workspace_tasks
      where id = v_result.parent_task_id;
  end if;

  insert into public.task_events (task_id, workspace_id, actor_id, event_type, metadata)
    values (p_task_id, v_workspace_id, v_user_id, 'paused',
      jsonb_build_object('title', v_result.title, 'parent_title', v_parent_title));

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
  v_parent_title text;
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

  if v_result.parent_task_id is not null then
    select title into v_parent_title from public.workspace_tasks
      where id = v_result.parent_task_id;
  end if;

  insert into public.task_events (task_id, workspace_id, actor_id, event_type, metadata)
    values (p_task_id, v_workspace_id, v_user_id,
      case when p_skip then 'skipped' else 'completed' end,
      jsonb_build_object('title', v_result.title, 'parent_title', v_parent_title));

  return v_result;
end;
$$;
