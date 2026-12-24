-- Phase 12 (cont.) — Goal Task Dependencies
-- Run this once in Supabase Dashboard → SQL Editor, after 0021-0022.
--
-- Dependencies exist ONLY inside Goals (project_document/ontask-evolution2-plan.md,
-- Rule 2 + section 8). Kept deliberately simple: "Task A blocks Task B",
-- multiple blockers allowed (AND semantics -- ready only once every blocker
-- is completed/skipped), no graphs/gantt/critical-path machinery. Blocked/
-- ready state is derived at read time from this table + workspace_tasks.status
-- (src/lib/goals/dependencies.ts) rather than stored, so there is nothing to
-- keep in sync.

create table public.task_dependencies (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  goal_id uuid not null references public.goals(id) on delete cascade,
  blocking_task_id uuid not null references public.workspace_tasks(id) on delete cascade,
  blocked_task_id uuid not null references public.workspace_tasks(id) on delete cascade,
  created_by uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  constraint task_dependencies_not_self check (blocking_task_id <> blocked_task_id),
  constraint task_dependencies_unique unique (blocking_task_id, blocked_task_id)
);

create index task_dependencies_blocked_idx on public.task_dependencies (blocked_task_id);
create index task_dependencies_blocking_idx on public.task_dependencies (blocking_task_id);
create index task_dependencies_goal_idx on public.task_dependencies (goal_id);

alter table public.task_dependencies enable row level security;
create policy "task_dependencies_select_member" on public.task_dependencies
  for select using (public.is_workspace_member(workspace_id));
-- No insert/update/delete policy: dependencies are only ever created or
-- removed through add_task_dependency/remove_task_dependency below, so the
-- cycle check and event logging can never be bypassed by a raw client write.
grant select on public.task_dependencies to authenticated;
alter publication supabase_realtime add table public.task_dependencies;

-- Adds a "blocking_task_id blocks blocked_task_id" edge. Both tasks must
-- already belong to the same goal (dependencies never cross goals or reach
-- into flat tasks), and a bounded graph walk rejects anything that would
-- create a cycle.
create or replace function public.add_task_dependency(
  p_blocking_task_id uuid, p_blocked_task_id uuid
)
returns public.task_dependencies
language plpgsql security invoker set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_blocking public.workspace_tasks%rowtype;
  v_blocked public.workspace_tasks%rowtype;
  v_would_cycle boolean;
  v_row public.task_dependencies%rowtype;
begin
  if v_user_id is null then
    raise exception 'not authenticated';
  end if;
  if p_blocking_task_id = p_blocked_task_id then
    raise exception 'a task cannot block itself';
  end if;

  select * into v_blocking from public.workspace_tasks where id = p_blocking_task_id;
  select * into v_blocked from public.workspace_tasks where id = p_blocked_task_id;
  if v_blocking.id is null or v_blocked.id is null then
    raise exception 'task not found';
  end if;
  if v_blocking.goal_id is null or v_blocking.goal_id is distinct from v_blocked.goal_id then
    raise exception 'dependencies are only allowed between tasks in the same goal';
  end if;
  if not exists (
    select 1 from public.workspace_members
    where workspace_id = v_blocking.workspace_id and user_id = v_user_id
  ) then
    raise exception 'not a member of this workspace';
  end if;

  -- Would adding blocking -> blocked create a cycle? True iff blocked_task_id
  -- can already (transitively) reach blocking_task_id as one of ITS
  -- blockers. Goal task counts are small, so a depth-capped recursive walk
  -- is plenty -- no need for a real graph algorithm.
  with recursive upstream(task_id, depth) as (
    select p_blocked_task_id, 0
    union all
    select td.blocking_task_id, upstream.depth + 1
    from public.task_dependencies td
    join upstream on td.blocked_task_id = upstream.task_id
    where upstream.depth < 50
  )
  select exists (select 1 from upstream where task_id = p_blocking_task_id)
    into v_would_cycle;
  if v_would_cycle then
    raise exception 'this would create a circular dependency';
  end if;

  insert into public.task_dependencies (
    workspace_id, goal_id, blocking_task_id, blocked_task_id, created_by
  )
  values (v_blocking.workspace_id, v_blocking.goal_id, p_blocking_task_id, p_blocked_task_id, v_user_id)
  returning * into v_row;

  insert into public.task_events (task_id, workspace_id, goal_id, actor_id, event_type, metadata)
    values (p_blocked_task_id, v_blocking.workspace_id, v_blocking.goal_id, v_user_id, 'dependency_added',
      jsonb_build_object(
        'title', v_blocked.title,
        'blocking_task_id', p_blocking_task_id,
        'blocking_title', v_blocking.title
      ));

  if v_blocking.status not in ('completed', 'skipped') then
    insert into public.task_events (task_id, workspace_id, goal_id, actor_id, event_type, metadata)
      values (p_blocked_task_id, v_blocking.workspace_id, v_blocking.goal_id, v_user_id, 'task_blocked',
        jsonb_build_object(
          'title', v_blocked.title,
          'blocking_task_id', p_blocking_task_id,
          'blocking_title', v_blocking.title
        ));
  end if;

  return v_row;
end;
$$;

create or replace function public.remove_task_dependency(p_dependency_id uuid)
returns void
language plpgsql security invoker set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_row public.task_dependencies%rowtype;
  v_blocked_title text;
begin
  if v_user_id is null then
    raise exception 'not authenticated';
  end if;

  select * into v_row from public.task_dependencies where id = p_dependency_id;
  if v_row.id is null then
    raise exception 'dependency not found';
  end if;
  if not exists (
    select 1 from public.workspace_members
    where workspace_id = v_row.workspace_id and user_id = v_user_id
  ) then
    raise exception 'not a member of this workspace';
  end if;

  select title into v_blocked_title from public.workspace_tasks where id = v_row.blocked_task_id;

  delete from public.task_dependencies where id = p_dependency_id;

  insert into public.task_events (task_id, workspace_id, goal_id, actor_id, event_type, metadata)
    values (v_row.blocked_task_id, v_row.workspace_id, v_row.goal_id, v_user_id, 'dependency_removed',
      jsonb_build_object('title', v_blocked_title));
end;
$$;

grant execute on function public.add_task_dependency(uuid, uuid) to authenticated;
grant execute on function public.remove_task_dependency(uuid) to authenticated;

-- Defense in depth: a blocked goal task can't be started even if the UI
-- somehow lets a click through (stale client state, a second browser tab).
-- Ready/blocked itself is still derived, not stored -- this just re-derives
-- it once more at the one point where starting a blocked task would matter.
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
  v_blocked boolean;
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

  if v_goal_id is not null then
    select exists (
      select 1
      from public.task_dependencies td
      join public.workspace_tasks bt on bt.id = td.blocking_task_id
      where td.blocked_task_id = p_task_id
        and bt.status not in ('completed', 'skipped')
    ) into v_blocked;
    if v_blocked then
      raise exception 'this task is blocked by an incomplete dependency';
    end if;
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

grant execute on function public.start_workspace_task(uuid) to authenticated;

-- Notify newly-unblocked dependents when a blocker finishes. Embedded in the
-- same atomic transition completing/skipping already uses, rather than a
-- separate trigger on workspace_tasks.status -- this is the one place both
-- "completed" and "skipped" (either satisfies a dependency) already meet.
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
  v_dep record;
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

  if v_goal_id is not null then
    for v_dep in
      select wt.id as task_id, wt.title
      from public.task_dependencies td
      join public.workspace_tasks wt on wt.id = td.blocked_task_id
      where td.blocking_task_id = p_task_id
        and not exists (
          select 1
          from public.task_dependencies td2
          join public.workspace_tasks bt2 on bt2.id = td2.blocking_task_id
          where td2.blocked_task_id = wt.id
            and bt2.id <> p_task_id
            and bt2.status not in ('completed', 'skipped')
        )
    loop
      insert into public.task_events (task_id, workspace_id, goal_id, actor_id, event_type, metadata)
        values (v_dep.task_id, v_workspace_id, v_goal_id, v_user_id, 'task_unblocked',
          jsonb_build_object(
            'title', v_dep.title,
            'unblocked_by_task_id', p_task_id,
            'unblocked_by_title', v_result.title
          ));
    end loop;
  end if;

  return v_result;
end;
$$;

grant execute on function public.complete_workspace_task(uuid, boolean) to authenticated;
