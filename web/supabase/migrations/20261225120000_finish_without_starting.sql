-- Two ways of finishing a task left it in the queue:
--   * Finish or Skip on a task nobody is assigned to and nobody had started.
--     The event was logged, but there was no task_collaborators row to update.
--   * One person finishing and the other skipping. No rule covered the mix.
-- Both functions are otherwise unchanged. src/lib/tasks/participation.ts mirrors
-- the status rule in the browser.

create or replace function public.resolve_workspace_task_status(p_task_id uuid)
returns text
language plpgsql security definer stable set search_path = public
as $$
declare
  v_has_active_blocker boolean;
  v_total integer;
  v_working integer;
  v_blocked integer;
  v_paused integer;
  v_completed integer;
  v_skipped integer;
begin
  select exists (
    select 1 from public.task_blockers
    where task_id = p_task_id and status = 'active'
  ) into v_has_active_blocker;
  if v_has_active_blocker then
    return 'blocked';
  end if;

  select
    count(*)::integer,
    count(*) filter (where participation_status = 'working')::integer,
    count(*) filter (where participation_status = 'blocked')::integer,
    count(*) filter (where participation_status = 'paused')::integer,
    count(*) filter (where participation_status = 'completed')::integer,
    count(*) filter (where participation_status = 'skipped')::integer
  into v_total, v_working, v_blocked, v_paused, v_completed, v_skipped
  from public.task_collaborators
  where task_id = p_task_id and removed_at is null;

  if coalesce(v_total, 0) = 0 then
    return coalesce((select status from public.workspace_tasks where id = p_task_id), 'queued');
  end if;
  if v_blocked > 0 then return 'blocked'; end if;
  if v_completed = v_total then return 'completed'; end if;
  if v_skipped = v_total then return 'skipped'; end if;
  -- Some finished, the rest skipped: nobody has anything left to do.
  if v_completed + v_skipped = v_total then return 'completed'; end if;
  if v_working > 0 then return 'working'; end if;
  if v_paused > 0 then return 'paused'; end if;
  return 'queued';
end;
$$;

revoke all on function public.resolve_workspace_task_status(uuid) from public, anon;
grant execute on function public.resolve_workspace_task_status(uuid) to authenticated;

create or replace function public.complete_workspace_task(
  p_task_id uuid, p_skip boolean default false
)
returns public.workspace_tasks
language plpgsql security definer set search_path = public
as $$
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

  if v_task.goal_id is not null and v_result.status in ('completed', 'skipped') then
    for v_dep in
      select td.blocked_task_id, wt.title, wt.workspace_id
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
          values (v_dep.blocked_task_id, v_dep.workspace_id, v_task.goal_id, v_user_id, 'task_unblocked',
            jsonb_build_object('title', v_dep.title));
      end if;
    end loop;
  end if;

  return v_result;
end;
$$;

revoke all on function public.complete_workspace_task(uuid, boolean) from public, anon;
grant execute on function public.complete_workspace_task(uuid, boolean) to authenticated;
