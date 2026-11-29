-- Phase 13 (cont.) — Guest → Personal Workspace
-- Run this once in Supabase Dashboard → SQL Editor, after 0030.
--
-- Guests keep their work in the browser (localStorage). When a guest signs
-- up or logs in, the app now offers "Save it to your Personal Workspace?" —
-- this is the function behind "Save My Work". It replaces the old
-- migrate_guest_tasks (0002/0003/0022), which wrote into the legacy
-- personal_tasks table that the Personal Workspace supersedes; that function
-- and table are left in place, untouched and now unused by the app.
--
-- Mapping (guest task -> workspace task):
--   * A standalone guest task becomes an ordinary (flat) workspace task.
--   * A guest task that HAS subtasks becomes a Goal named after it, with the
--     parent task and its subtasks inside that Goal. Workspaces only allow
--     hierarchy inside Goals (0021), and this is the same shape 0021's own
--     backfill gave existing hierarchies — nothing is flattened or lost.
--   * pending -> queued; a task that was running when the guest left
--     (active) is parked as paused — there's no running timer to hand over.
--   * A task with recorded time gets exactly one synthesized, already-closed
--     time entry (guests never recorded granular sessions, so this is a
--     best-effort backfill, not a reconstruction).
--
-- New ids are generated here, never reused from the browser: the same guest
-- device can be imported into more than one account over its life, and reusing
-- client-generated ids would collide on the primary key the second time.
--
-- SECURITY INVOKER on purpose: every insert below goes through the caller's
-- own RLS (member-of-workspace, created_by = auth.uid()), so this function
-- can't write anywhere the caller couldn't already. All-or-nothing: either
-- every task lands or none do, so the client can clear localStorage only on
-- success and safely retry on failure.
--
-- Payload: a JSON array of
--   { id, parent_task_id, title, planned_seconds, actual_seconds, status,
--     progress_label, progress_percentage }
-- Returns the number of tasks imported.

create or replace function public.import_guest_tasks_to_personal_workspace(p_tasks jsonb)
returns integer
language plpgsql security invoker set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_workspace_id uuid;
  v_task jsonb;
  v_old_id text;
  v_old_parent text;
  v_new_id uuid;
  v_parent_id uuid;
  v_goal_id uuid;
  v_title text;
  v_status text;
  v_planned integer;
  v_actual integer;
  v_percentage smallint;
  v_id_map jsonb := '{}'::jsonb;
  v_goal_map jsonb := '{}'::jsonb;
  v_parent_of jsonb := '{}'::jsonb;
  v_count integer := 0;
begin
  if v_user_id is null then
    raise exception 'not authenticated';
  end if;
  if p_tasks is null or jsonb_typeof(p_tasks) <> 'array' then
    raise exception 'p_tasks must be a JSON array';
  end if;
  if jsonb_array_length(p_tasks) > 500 then
    raise exception 'too many tasks to import at once (max 500)';
  end if;

  select id into v_workspace_id from public.workspaces
    where owner_id = v_user_id and type = 'personal';
  if v_workspace_id is null then
    select id into v_workspace_id from public.ensure_personal_workspace();
  end if;

  -- Roots (no parent in this batch) first, then children, each group in the
  -- order the guest had them — so a parent always exists before its subtasks
  -- and the workspace's own position trigger keeps the original ordering.
  for v_task in
    select e.t
    from jsonb_array_elements(p_tasks) with ordinality as e(t, ord)
    order by
      case
        when coalesce(e.t ->> 'parent_task_id', '') <> ''
          and exists (
            select 1 from jsonb_array_elements(p_tasks) as p(pt)
            where p.pt ->> 'id' = e.t ->> 'parent_task_id'
          )
        then 1 else 0
      end,
      e.ord
  loop
    v_old_id := nullif(v_task ->> 'id', '');
    v_old_parent := nullif(v_task ->> 'parent_task_id', '');
    v_title := left(coalesce(nullif(trim(v_task ->> 'title'), ''), 'Untitled task'), 300);
    v_status := case coalesce(v_task ->> 'status', 'pending')
      when 'completed' then 'completed'
      when 'skipped' then 'skipped'
      when 'active' then 'paused'
      when 'working' then 'paused'
      when 'paused' then 'paused'
      else 'queued'
    end;
    v_planned := greatest(0, coalesce((v_task ->> 'planned_seconds')::numeric, 0))::integer;
    v_actual := greatest(0, coalesce((v_task ->> 'actual_seconds')::numeric, 0))::integer;
    v_percentage := case
      when nullif(v_task ->> 'progress_percentage', '') is null then null
      else least(100, greatest(0, round((v_task ->> 'progress_percentage')::numeric)))::smallint
    end;

    v_parent_id := null;
    v_goal_id := null;
    if v_old_parent is not null and v_id_map ? v_old_parent then
      -- Hierarchy is one level deep. If the parent is itself a subtask,
      -- hang this one off the same root instead of nesting deeper.
      if v_parent_of ? v_old_parent then
        v_parent_id := (v_parent_of ->> v_old_parent)::uuid;
      else
        v_parent_id := (v_id_map ->> v_old_parent)::uuid;
      end if;
      v_goal_id := (v_goal_map ->> v_old_parent)::uuid;
    end if;

    -- A guest task that has subtasks in this batch becomes a Goal that holds
    -- it and them.
    if v_parent_id is null and v_old_id is not null and exists (
      select 1 from jsonb_array_elements(p_tasks) as c(ct)
      where c.ct ->> 'parent_task_id' = v_old_id
    ) then
      insert into public.goals (workspace_id, name, description, status, created_by)
      values (
        v_workspace_id, v_title, 'Imported from your guest work.', 'active', v_user_id
      )
      returning id into v_goal_id;
    end if;

    insert into public.workspace_tasks (
      workspace_id, parent_task_id, goal_id, created_by, title,
      planned_seconds, actual_seconds, status,
      progress_label, progress_percentage, completed_at
    ) values (
      v_workspace_id, v_parent_id, v_goal_id, v_user_id, v_title,
      v_planned, v_actual, v_status,
      nullif(v_task ->> 'progress_label', ''), v_percentage,
      case when v_status in ('completed', 'skipped') then now() else null end
    )
    returning id into v_new_id;

    if v_old_id is not null then
      v_id_map := v_id_map || jsonb_build_object(v_old_id, v_new_id);
      if v_goal_id is not null then
        v_goal_map := v_goal_map || jsonb_build_object(v_old_id, v_goal_id);
      end if;
      if v_parent_id is not null then
        v_parent_of := v_parent_of || jsonb_build_object(v_old_id, v_parent_id);
      end if;
    end if;

    if v_actual > 0 then
      insert into public.task_time_entries (
        task_id, task_kind, workspace_id, user_id,
        started_at, ended_at, duration_seconds
      ) values (
        v_new_id, 'workspace', v_workspace_id, v_user_id,
        now() - make_interval(secs => v_actual), now(), v_actual
      );
    end if;

    v_count := v_count + 1;
  end loop;

  return v_count;
end;
$$;

grant execute on function public.import_guest_tasks_to_personal_workspace(jsonb) to authenticated;
