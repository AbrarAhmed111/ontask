-- Closes the access gaps found in the 2027-01-01 audit.
--
-- 1. A record never changes workspace. Permission was only ever checked in the
--    workspace a row was going to, so a member could move the team's Goals into
--    their own Personal Workspace.
-- 2. A task's Goal must be in the task's workspace.
-- 3. Functions meant for the server, or for other functions, are closed.
-- 4. Reports, tracked time and history are written by functions, not directly.
-- 5. The dependency loop check walks the right way.

create or replace function public.keep_workspace()
returns trigger language plpgsql set search_path = public
as $$
begin
  raise exception 'a record cannot be moved to another workspace' using errcode = '42501';
end;
$$;

do $$
declare
  v_table text;
begin
  for v_table in
    select c.table_name from information_schema.columns c
    join information_schema.tables t using (table_schema, table_name)
    where c.table_schema = 'public' and c.column_name = 'workspace_id'
      and t.table_type = 'BASE TABLE'
  loop
    execute format('drop trigger if exists trg_aa_keep_workspace on public.%I', v_table);
    execute format(
      'create trigger trg_aa_keep_workspace before update on public.%I for each row
         when (old.workspace_id is distinct from new.workspace_id)
         execute function public.keep_workspace()', v_table);
  end loop;
end;
$$;

CREATE OR REPLACE FUNCTION public.enforce_goal_task_hierarchy()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_parent_goal_id uuid;
begin
  -- Only a Goal of the same workspace: client pages and progress count tasks by
  -- their Goal, so a task from elsewhere would show up in them.
  if new.goal_id is not null
     and (tg_op = 'INSERT' or new.goal_id is distinct from old.goal_id)
     and not exists (
       select 1 from public.goals g
       where g.id = new.goal_id and g.workspace_id = new.workspace_id
     ) then
    raise exception 'this goal is not in the workspace' using errcode = '42501';
  end if;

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
$function$;

CREATE OR REPLACE FUNCTION public.get_client_project(p_project_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select jsonb_build_object(
    'id', p.id, 'name', p.name, 'description', p.description, 'client_name', p.client_name,
    'status', p.status, 'health', p.health, 'start_on', p.start_on, 'due_on', p.due_on,
    'completed_at', p.completed_at,
    'workspace_name', w.name, 'accent', w.accent, 'access', to_jsonb(c.access),
    'goals', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', g.id, 'name', g.name, 'status', g.status, 'target_date', g.target_date,
        'total', (select count(*) from public.workspace_tasks t where t.goal_id = g.id and t.workspace_id = p.workspace_id),
        'done', (select count(*) from public.workspace_tasks t
          where t.goal_id = g.id and t.workspace_id = p.workspace_id and t.status in ('completed', 'skipped'))
      ) order by g.position, g.id)
      from public.goals g where g.project_id = p.id and g.status <> 'archived'
    ), '[]'),
    'tasks', case when 'tasks' = any (c.access) then coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', t.id, 'goal_id', t.goal_id, 'parent_task_id', t.parent_task_id,
        'title', t.title, 'status', t.status, 'due_on', t.due_on,
        'assignee', case when 'team' = any (c.access)
          then (select coalesce(nullif(btrim(a.full_name), ''), 'Someone')
            from public.profiles a where a.id = t.assigned_to) end
      ) order by t.position, t.id)
      from public.workspace_tasks t join public.goals g on g.id = t.goal_id
      where g.project_id = p.id and g.status <> 'archived' and t.workspace_id = p.workspace_id
    ), '[]') end,
    'team', case when 'team' = any (c.access) then coalesce((
      select jsonb_agg(jsonb_build_object(
        'name', coalesce(nullif(btrim(a.full_name), ''), 'Someone'), 'avatar_url', a.avatar_url,
        'role', m.role, 'is_lead', m.is_lead
      ) order by m.is_lead desc, m.added_at, m.user_id)
      from public.project_members m join public.profiles a on a.id = m.user_id
      where m.project_id = p.id
    ), '[]') end,
    'files', case when 'files' = any (c.access) then coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', r.id, 'file_name', r.file_name, 'file_type', r.file_type, 'file_size', r.file_size,
        'storage_path', r.storage_path, 'external_url', r.external_url,
        'created_at', r.created_at
      ) order by r.created_at desc, r.id)
      from public.workspace_resources r where r.project_id = p.id
    ), '[]') end
  )
  from public.project_clients c
  join public.projects p on p.id = c.project_id
  join public.workspaces w on w.id = p.workspace_id
  where c.project_id = p_project_id and c.user_id = auth.uid();
$function$;

CREATE OR REPLACE FUNCTION public.is_workspace_member(p_workspace_id uuid, p_user_id uuid DEFAULT auth.uid())
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select exists (
    select 1 from public.workspace_members
    where workspace_id = p_workspace_id and user_id = p_user_id
      -- Nobody signed out may ask who works where.
      and coalesce(auth.role(), '') <> 'anon'
  );
$function$;

-- Links may now join any two tasks of a workspace; goal_id is the waiting
-- task's Goal, when it has one.
alter table public.task_dependencies alter column goal_id drop not null;

CREATE OR REPLACE FUNCTION public.add_task_dependency(p_blocking_task_id uuid, p_blocked_task_id uuid)
 RETURNS task_dependencies
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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

  select * into v_blocking from public.workspace_tasks
    where id = p_blocking_task_id;
  select * into v_blocked from public.workspace_tasks
    where id = p_blocked_task_id;
  if v_blocking.id is null or v_blocked.id is null then
    raise exception 'task not found';
  end if;
  if v_blocking.workspace_id is distinct from v_blocked.workspace_id then
    raise exception 'dependencies are only allowed between tasks in the same workspace';
  end if;
  if not exists (
    select 1 from public.workspace_members
    where workspace_id = v_blocking.workspace_id and user_id = v_user_id
  ) then
    raise exception 'not a member of this workspace'
      using errcode = '42501';
  end if;

  -- One link at a time per workspace: two people adding A->B and B->A at the
  -- same moment would each find no loop.
  perform pg_advisory_xact_lock(hashtextextended('task_dependencies:' || v_blocking.workspace_id, 0));

  -- Everything the blocking task itself waits for. `union` (not `union all`)
  -- visits each task once, so a loop from before this check cannot run forever.
  with recursive upstream(task_id) as (
    select p_blocking_task_id
    union
    select td.blocking_task_id
    from public.task_dependencies td
    join upstream on td.blocked_task_id = upstream.task_id
  )
  select exists (select 1 from upstream where task_id = p_blocked_task_id)
    into v_would_cycle;
  if v_would_cycle then
    raise exception 'this would create a circular dependency';
  end if;

  insert into public.task_dependencies (
    workspace_id, goal_id, blocking_task_id, blocked_task_id, created_by
  )
  values (
    v_blocking.workspace_id,
    v_blocked.goal_id,
    p_blocking_task_id,
    p_blocked_task_id,
    v_user_id
  )
  returning * into v_row;

  insert into public.task_events (
    task_id, workspace_id, goal_id, actor_id, event_type, metadata
  )
  values (
    p_blocked_task_id,
    v_blocking.workspace_id,
    v_blocked.goal_id,
    v_user_id,
    'dependency_added',
    jsonb_build_object(
      'title', v_blocked.title,
      'blocking_task_id', p_blocking_task_id,
      'blocking_title', v_blocking.title
    )
  );

  if v_blocking.status not in ('completed', 'skipped') then
    insert into public.task_events (
      task_id, workspace_id, goal_id, actor_id, event_type, metadata
    )
    values (
      p_blocked_task_id,
      v_blocking.workspace_id,
      v_blocked.goal_id,
      v_user_id,
      'task_blocked',
      jsonb_build_object(
        'title', v_blocked.title,
        'blocking_task_id', p_blocking_task_id,
        'blocking_title', v_blocking.title
      )
    );
  end if;

  return v_row;
end;
$function$;

CREATE OR REPLACE FUNCTION public.start_workspace_task(p_task_id uuid)
 RETURNS workspace_tasks
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_user_id uuid := auth.uid();
  v_task public.workspace_tasks%rowtype;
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

  select * into v_task from public.workspace_tasks where id = p_task_id for update;
  if v_task.id is null then
    raise exception 'task not found';
  end if;
  if not public.is_workspace_member(v_task.workspace_id, v_user_id) then
    raise exception 'not a member of this workspace' using errcode = '42501';
  end if;

  perform public.assert_workspace_task_collaborator(p_task_id, v_user_id);

  if v_task.status = 'blocked' then
    raise exception 'this task is blocked -- resolve its blocker first'
      using errcode = '55000';
  end if;

  select exists (
    select 1
    from public.task_dependencies td
    join public.workspace_tasks bt on bt.id = td.blocking_task_id
    where td.blocked_task_id = p_task_id
      and bt.status not in ('completed', 'skipped')
  ) into v_blocked;
  if v_blocked then
    raise exception 'this task is waiting for another task -- finish that one first'
      using errcode = '55000';
  end if;

  select exists (
    select 1 from public.task_time_entries
    where task_id = p_task_id and task_kind = 'workspace'
  ) into v_was_worked_before;

  select * into v_open_entry from public.task_time_entries
    where user_id = v_user_id and ended_at is null
      and task_kind = 'workspace' and workspace_id = v_task.workspace_id
    for update;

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
      perform set_config('ontask.timer_write', 'on', true);
      update public.workspace_tasks
        set actual_seconds = actual_seconds + v_duration
        where id = v_open_entry.task_id;

      update public.task_collaborators
        set participation_status = 'paused',
            started_at = null
        where task_id = v_open_entry.task_id
          and user_id = v_user_id
          and removed_at is null
          and participation_status = 'working';

      perform public.apply_workspace_task_status_resolution(v_open_entry.task_id);
    end if;
  end if;

  insert into public.task_collaborators (
    task_id, workspace_id, user_id, participation_status, started_at
  )
  values (p_task_id, v_task.workspace_id, v_user_id, 'working', now())
  on conflict (task_id, user_id) where removed_at is null
  do update set participation_status = 'working',
                started_at = excluded.started_at,
                completed_at = null;

  insert into public.task_time_entries (task_id, task_kind, workspace_id, user_id, started_at)
    values (p_task_id, 'workspace', v_task.workspace_id, v_user_id, now());

  v_result := public.apply_workspace_task_status_resolution(p_task_id);

  if v_result.parent_task_id is not null then
    select title into v_parent_title from public.workspace_tasks
      where id = v_result.parent_task_id;
  end if;

  insert into public.task_events (task_id, workspace_id, goal_id, actor_id, event_type, metadata)
    values (p_task_id, v_task.workspace_id, v_task.goal_id, v_user_id,
      case when v_was_worked_before then 'resumed' else 'started' end,
      jsonb_build_object('title', v_result.title, 'parent_title', v_parent_title));

  return v_result;
end;
$function$;

CREATE OR REPLACE FUNCTION public.complete_workspace_task(p_task_id uuid, p_skip boolean DEFAULT false)
 RETURNS workspace_tasks
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_user_id uuid := auth.uid();
  v_task public.workspace_tasks%rowtype;
  v_open_entry public.task_time_entries%rowtype;
  v_duration int := 0;
  v_result public.workspace_tasks%rowtype;
  v_dep record;
  v_event_type text;
  v_remaining_user_ids uuid[];
begin
  if v_user_id is null then
    raise exception 'not authenticated';
  end if;

  select * into v_task from public.workspace_tasks where id = p_task_id for update;
  if v_task.id is null then
    raise exception 'task not found';
  end if;

  if v_task.status = 'blocked' then
    raise exception 'this task is blocked -- resolve its blocker before finishing it'
      using errcode = '55000';
  end if;
  perform public.assert_workspace_task_collaborator(p_task_id, v_user_id);

  select * into v_open_entry from public.task_time_entries
    where user_id = v_user_id and task_id = p_task_id and task_kind = 'workspace'
      and ended_at is null for update;

  if found then
    v_duration := greatest(0, extract(epoch from (now() - v_open_entry.started_at))::int);
    update public.task_time_entries
      set ended_at = now(), duration_seconds = v_duration
      where id = v_open_entry.id;
  end if;

  perform set_config('ontask.timer_write', 'on', true);
  update public.workspace_tasks
    set actual_seconds = actual_seconds + v_duration
    where id = p_task_id;

  -- Nobody assigned and never started: there is no row to update yet, so add
  -- one, as start_workspace_task does.
  insert into public.task_collaborators (
    task_id, workspace_id, user_id, participation_status, completed_at
  )
  values (
    p_task_id, v_task.workspace_id, v_user_id,
    case when p_skip then 'skipped' else 'completed' end, now()
  )
  on conflict (task_id, user_id) where removed_at is null
  do update set participation_status = excluded.participation_status,
                started_at = null,
                completed_at = excluded.completed_at;

  v_result := public.apply_workspace_task_status_resolution(p_task_id);

  select coalesce(array_agg(tc.user_id order by tc.created_at, tc.user_id), array[]::uuid[])
    into v_remaining_user_ids
    from public.task_collaborators tc
    where tc.task_id = p_task_id
      and tc.removed_at is null
      and tc.user_id <> v_user_id
      and tc.participation_status not in ('completed', 'skipped');

  v_event_type := case
    when v_result.status in ('completed', 'skipped') then v_result.status
    when p_skip then 'skipped'
    else 'completed'
  end;

  insert into public.task_events (task_id, workspace_id, goal_id, actor_id, event_type, metadata)
    values (p_task_id, v_task.workspace_id, v_task.goal_id, v_user_id,
      v_event_type,
      jsonb_build_object(
        'title', v_result.title,
        'collaborator_user_id', v_user_id,
        'task_overall_status', v_result.status,
        'remaining_user_ids', to_jsonb(v_remaining_user_ids)
      ));

  if v_result.status in ('completed', 'skipped') then
    for v_dep in
      select td.blocked_task_id, wt.title, wt.workspace_id, wt.goal_id
      from public.task_dependencies td
      join public.workspace_tasks wt on wt.id = td.blocked_task_id
      where td.blocking_task_id = p_task_id
    loop
      if not exists (
        select 1
        from public.task_dependencies td2
        join public.workspace_tasks bt on bt.id = td2.blocking_task_id
        where td2.blocked_task_id = v_dep.blocked_task_id
          and bt.status not in ('completed', 'skipped')
      ) then
        insert into public.task_events (task_id, workspace_id, goal_id, actor_id, event_type, metadata)
          values (v_dep.blocked_task_id, v_dep.workspace_id, v_dep.goal_id, v_user_id, 'task_unblocked',
            jsonb_build_object('title', v_dep.title));
      end if;
    end loop;
  end if;

  return v_result;
end;
$function$;

-- Only the server saves a rewritten report: the text used to come from whoever
-- called this. The route checks who asks and passes them on.
CREATE OR REPLACE FUNCTION public.store_regenerated_daily_report(p_user_id uuid, p_workspace_id uuid, p_report_end timestamp with time zone, p_structured_snapshot jsonb, p_narrative jsonb, p_meta jsonb)
 RETURNS workspace_daily_summaries
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_user_id uuid := p_user_id;
  v_row public.workspace_daily_summaries;
begin
  if v_user_id is null then
    raise exception 'not authenticated';
  end if;
  if not exists (
    select 1 from public.workspace_members
    where workspace_id = p_workspace_id and user_id = v_user_id
  ) then
    raise exception 'not a member of this workspace';
  end if;
  if not exists (
    select 1 from public.workspaces w
    where w.id = p_workspace_id and w.daily_reports_enabled
  ) then
    raise exception 'daily reports are turned off for this workspace';
  end if;

  update public.workspace_daily_summaries
    set version = version + 1,
        structured_snapshot = p_structured_snapshot,
        narrative = p_narrative,
        meta = p_meta,
        generation_status = 'completed',
        error_message = null,
        regenerated_by = v_user_id,
        regenerated_at = now(),
        updated_at = now()
    where workspace_id = p_workspace_id and report_end = p_report_end
    returning * into v_row;

  if not found then
    raise exception 'no existing report for this workspace/window to regenerate';
  end if;

  return v_row;
end;
$function$;

create or replace function public.stamp_direct_task_event()
returns trigger language plpgsql set search_path = public
as $$
begin
  -- current_user is the caller's own role only for a direct write; inside our
  -- functions it is their owner.
  if current_user = 'authenticated' then
    new.created_at := now();
  end if;
  return new;
end;
$$;
drop trigger if exists trg_aa_stamp_direct_event on public.task_events;
create trigger trg_aa_stamp_direct_event before insert on public.task_events
  for each row execute function public.stamp_direct_task_event();

-- Handing a task to somebody reports itself.
CREATE OR REPLACE FUNCTION public.set_workspace_task_collaborators(p_task_id uuid, p_user_ids uuid[])
 RETURNS workspace_tasks
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_actor_id uuid := auth.uid();
  v_task public.workspace_tasks%rowtype;
  v_user_ids uuid[];
  v_primary_user_id uuid;
  v_invalid_user_id uuid;
  v_added_seconds int := 0;
  v_result public.workspace_tasks%rowtype;
  v_before uuid[];
  v_from_name text;
  v_to_name text;
begin
  if v_actor_id is null then
    raise exception 'not authenticated';
  end if;

  select * into v_task
  from public.workspace_tasks
  where id = p_task_id
  for update;

  if v_task.id is null then
    raise exception 'task not found';
  end if;

  if not public.is_workspace_member(v_task.workspace_id, v_actor_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  select coalesce(array_agg(user_id order by ordinality), array[]::uuid[])
  into v_user_ids
  from (
    select distinct on (user_id) user_id, ordinality
    from unnest(coalesce(p_user_ids, array[]::uuid[])) with ordinality
      as selected(user_id, ordinality)
    where user_id is not null
    order by user_id, ordinality
  ) deduped;

  select selected.user_id
  into v_invalid_user_id
  from unnest(v_user_ids) as selected(user_id)
  where not exists (
    select 1
    from public.workspace_members wm
    where wm.workspace_id = v_task.workspace_id
      and wm.user_id = selected.user_id
  )
  limit 1;

  if v_invalid_user_id is not null then
    raise exception 'assignee must be a current workspace member'
      using errcode = '42501';
  end if;

  if v_task.status = 'blocked' and array_length(v_user_ids, 1) is null then
    raise exception 'a blocked task must keep at least one assignee'
      using errcode = '55000';
  end if;

  v_primary_user_id := v_user_ids[1];

  select coalesce(array_agg(tc.user_id order by tc.user_id <> v_task.assigned_to, tc.created_at, tc.user_id), '{}')
  into v_before
  from public.task_collaborators tc
  where tc.task_id = p_task_id and tc.removed_at is null;

  with closed_entries as (
    update public.task_time_entries tte
    set ended_at = now(),
        duration_seconds = greatest(
          0,
          extract(epoch from (now() - tte.started_at))::int
        )
    where tte.task_id = p_task_id
      and tte.task_kind = 'workspace'
      and tte.ended_at is null
      and not (tte.user_id = any(v_user_ids))
    returning duration_seconds
  )
  select coalesce(sum(duration_seconds), 0)::int
  into v_added_seconds
  from closed_entries;

  perform set_config('ontask.timer_write', 'on', true);
  perform set_config('ontask.skip_assignee_collaborator_sync', 'on', true);

  update public.workspace_tasks
  set assigned_to = v_primary_user_id,
      actual_seconds = actual_seconds + v_added_seconds
  where id = p_task_id;

  update public.task_collaborators tc
  set removed_at = now(),
      removed_by = v_actor_id,
      participation_status = case
        when tc.participation_status = 'working' then 'paused'
        else tc.participation_status
      end,
      started_at = null
  where tc.task_id = p_task_id
    and tc.removed_at is null
    and not (tc.user_id = any(v_user_ids));

  insert into public.task_collaborators (
    task_id,
    workspace_id,
    user_id,
    participation_status
  )
  select p_task_id, v_task.workspace_id, selected.user_id, 'queued'
  from unnest(v_user_ids) as selected(user_id)
  on conflict (task_id, user_id) where removed_at is null do nothing;

  v_result := public.apply_workspace_task_status_resolution(p_task_id);

  -- Logged here rather than by the app: whoever is told "you were assigned" can
  -- trust that they were.
  if v_primary_user_id is distinct from v_task.assigned_to
     or not (v_before @> v_user_ids and v_before <@ v_user_ids) then
    select coalesce(nullif(btrim(full_name), ''), email) into v_from_name
      from public.profiles where id = v_task.assigned_to;
    select coalesce(nullif(btrim(full_name), ''), email) into v_to_name
      from public.profiles where id = v_primary_user_id;
    insert into public.task_events (task_id, workspace_id, goal_id, actor_id, event_type, metadata)
    values (p_task_id, v_task.workspace_id, v_task.goal_id, v_actor_id,
      case when v_primary_user_id is null then 'unassigned'
           when v_task.assigned_to is null then 'assigned'
           else 'reassigned' end,
      jsonb_strip_nulls(jsonb_build_object(
        'title', v_task.title,
        'from', coalesce(v_from_name, 'Someone'),
        'to', case when cardinality(v_user_ids) > 1 then cardinality(v_user_ids) || ' collaborators'
                   when v_primary_user_id is null then 'Unassigned'
                   else coalesce(v_to_name, 'Someone') end,
        'from_user_id', v_task.assigned_to,
        'to_user_id', v_primary_user_id,
        'from_user_ids', to_jsonb(v_before),
        'to_user_ids', to_jsonb(v_user_ids),
        'parent_title', (select p.title from public.workspace_tasks p where p.id = v_task.parent_task_id))));
  end if;

  return v_result;
end;
$function$;

-- The four changes the app itself reports (useWorkspaceTaskActions.ts).
drop policy if exists task_events_insert_member on public.task_events;
create policy task_events_insert_member on public.task_events for insert
  with check (
    actor_id = (select auth.uid())
    and workspace_id is not null
    and public.is_workspace_member(workspace_id)
    and event_type in ('edited', 'deleted', 'parent_changed', 'progress_changed')
  );

drop policy if exists workspace_daily_summaries_insert_member on public.workspace_daily_summaries;
drop policy if exists workspace_daily_summaries_update_member on public.workspace_daily_summaries;
drop policy if exists task_time_entries_insert_own on public.task_time_entries;
drop policy if exists task_time_entries_update_own on public.task_time_entries;

-- The email on a profile is the one the person signs in with.
revoke update on public.profiles from anon, authenticated;
grant update (full_name, avatar_url) on public.profiles to authenticated;

-- Functions. First: nothing that runs with the owner's rights is open to
-- visitors, unless a row rule needs it to answer "no".
do $$
declare
  v_fn record;
begin
  for v_fn in
    select p.oid::regprocedure as sig, p.proname,
      has_function_privilege('authenticated', p.oid, 'execute') as open
    from pg_proc p
    where p.pronamespace = 'public'::regnamespace and p.prosecdef
      and has_function_privilege('anon', p.oid, 'execute')
      and not exists (
        select 1 from pg_policies po
        where coalesce(po.qual, '') || coalesce(po.with_check, '') ~ ('\m' || p.proname || '\(')
      )
  loop
    execute format('revoke execute on function %s from public, anon', v_fn.sig);
    if v_fn.open then
      execute format('grant execute on function %s to authenticated', v_fn.sig);
    end if;
    execute format('grant execute on function %s to service_role', v_fn.sig);
  end loop;
end;
$$;

revoke execute on function public.apply_workspace_task_status_resolution(uuid) from public, anon, authenticated;
revoke execute on function public.resolve_workspace_task_status(uuid) from public, anon, authenticated;
revoke execute on function public.claim_daily_report(uuid, timestamptz, timestamptz, text) from public, anon, authenticated;
revoke execute on function public.finish_daily_report(uuid, timestamptz, jsonb, jsonb, jsonb) from public, anon, authenticated;
revoke execute on function public.fail_daily_report(uuid, timestamptz, text) from public, anon, authenticated;
revoke execute on function public.list_workspaces_due_for_daily_report(timestamptz) from public, anon, authenticated;
drop function if exists public.regenerate_workspace_daily_report(uuid, timestamptz, jsonb, jsonb, jsonb);
revoke execute on function public.store_regenerated_daily_report(uuid, uuid, timestamptz, jsonb, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.store_regenerated_daily_report(uuid, uuid, timestamptz, jsonb, jsonb, jsonb) to service_role;

-- Sizes. Not checked against old rows, so nothing already saved is refused
-- until somebody edits it.
alter table public.workspace_tasks add constraint workspace_tasks_title_length
  check (char_length(title) <= 500) not valid;
alter table public.workspace_tasks add constraint workspace_tasks_description_length
  check (char_length(description) <= 100000) not valid;
alter table public.goals add constraint goals_name_length
  check (char_length(name) <= 300 and char_length(description) <= 100000) not valid;
alter table public.ideas add constraint ideas_length
  check (char_length(title) <= 500 and char_length(description) <= 100000) not valid;
alter table public.workspaces add constraint workspaces_name_length
  check (char_length(name) <= 120 and char_length(description) <= 2000) not valid;

create or replace function public.limit_new_workspaces()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  if auth.uid() is not null and new.type = 'shared' then
    perform pg_advisory_xact_lock(hashtextextended('new_workspace:' || auth.uid(), 0));
    if (select count(*) from public.workspaces
        where owner_id = auth.uid() and type = 'shared'
          and created_at > now() - interval '1 day') >= 10 then
      raise exception 'You made 10 workspaces today. Try again tomorrow.' using errcode = '54000';
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists trg_limit_new_workspaces on public.workspaces;
create trigger trg_limit_new_workspaces before insert on public.workspaces
  for each row execute function public.limit_new_workspaces();

update storage.buckets set file_size_limit = 52428800
  where id = 'workspace-resources' and file_size_limit is null;

-- ── a running timer stops when its task is given to nobody ─────────────────
-- Anybody may start a task without an assignee, so the check above answered
-- yes for the person just taken off it, and their timer ran on.
CREATE OR REPLACE FUNCTION public.stop_workspace_task_timer_on_reassign()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_entry public.task_time_entries%rowtype;
  v_duration int;
  v_total int := 0;
  v_stopped_user uuid;
  v_actor uuid := auth.uid();
begin
  for v_entry in
    select * from public.task_time_entries
    where task_id = old.id and task_kind = 'workspace' and ended_at is null
      and (new.assigned_to is null
           or not public.is_workspace_task_timer_controller(new.workspace_id, new.assigned_to, user_id))
    for update
  loop
    v_duration := greatest(0, extract(epoch from (now() - v_entry.started_at))::int);
    update public.task_time_entries
      set ended_at = now(), duration_seconds = v_duration
      where id = v_entry.id;
    v_total := v_total + v_duration;
    v_stopped_user := v_entry.user_id;
  end loop;

  if v_stopped_user is null then
    return new;
  end if;

  perform set_config('ontask.timer_write', 'on', true);
  new.actual_seconds := new.actual_seconds + v_total;
  if new.status = 'working' then
    new.status := 'paused';
  end if;
  new.started_at := null;

  -- actor_id is NOT NULL: skip the log line for service-role/FK-driven changes.
  if v_actor is not null then
    insert into public.task_events (task_id, workspace_id, goal_id, actor_id, event_type, metadata)
      values (new.id, new.workspace_id, new.goal_id, v_actor, 'paused',
        jsonb_build_object(
          'title', new.title,
          'reason', 'reassigned',
          'stopped_user_id', v_stopped_user
        ));
  end if;

  return new;
end;
$function$;

-- ── AI limits: writing a Daily Report again counts too ─────────────────────
alter table public.ai_uses drop constraint if exists ai_uses_kind_check;
alter table public.ai_uses add constraint ai_uses_kind_check
  check (kind in ('ask', 'suggest', 'draft', 'report', 'live'));
CREATE OR REPLACE FUNCTION public.take_ai_use(p_workspace_id uuid, p_kind text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_user uuid := auth.uid();
begin
  if not coalesce(public.is_workspace_member(p_workspace_id), false) then
    raise exception 'not allowed: not a member of this workspace' using errcode = '42501';
  end if;
  -- The Daily Report has its own switch on the workspace.
  if p_kind <> 'report' and not (select w.ai_enabled from public.workspaces w where w.id = p_workspace_id) then
    return 'off';
  end if;
  -- Two questions at the same moment are counted one after the other.
  perform pg_advisory_xact_lock(hashtextextended('ai_uses:' || v_user::text, 0));
  delete from public.ai_uses where user_id = v_user and used_at < now() - interval '1 hour';
  if (select count(*) from public.ai_uses where user_id = v_user and kind = p_kind)
     >= (case p_kind when 'ask' then 40 when 'report' then 10 when 'live' then 120 else 20 end) then
    return 'limit';
  end if;
  insert into public.ai_uses (user_id, kind) values (v_user, p_kind);
  return 'ok';
end;
$function$;
