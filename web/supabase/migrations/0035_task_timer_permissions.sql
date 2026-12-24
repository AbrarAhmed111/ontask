-- Task Timer Permissions
-- Run this once in Supabase Dashboard → SQL Editor, after 0001-0034.
--
-- A workspace task's timer belongs to the task's CURRENT ASSIGNEE, and to
-- nobody else:
--
--   * Only the assignee can start/resume, pause, or stop (finish/skip) it.
--     Other members can still see the task, its status and recorded time.
--   * Reassigning hands the permission to the new assignee immediately (it is
--     derived from workspace_tasks.assigned_to on every call, never stored).
--   * An unassigned task has no timer controller: it must be assigned first.
--   * Reassigning (or unassigning) a task whose timer is running stops that
--     timer in the same statement -- time already recorded is kept and stays
--     attributed to whoever actually worked it -- so time is never silently
--     recorded under the new assignee. The new assignee then resumes it.
--   * The workspace OWNER (there is no separate admin role) gets a distinct
--     emergency stop for someone else's running timer. It only ever stops: an
--     owner can never start/resume another member's timer, because that would
--     book the work to the wrong person.
--
-- Exception -- personal workspaces: a personal workspace has exactly one
-- member and no assignment step (the UI hides the assignee picker, and the
-- guest import / backfill create its tasks unassigned), so "unassigned" there
-- would otherwise make every task untimeable. Its sole member is treated as
-- the assignee. Everything else follows the rules above unchanged.
--
-- Enforcement is in the database, not the UI: the three timer RPCs check the
-- caller against the task's assigned_to, and the two direct-write paths that
-- would sidestep them (inserting a time entry, or setting status/started_at/
-- actual_seconds on workspace_tasks) are closed below.

-- ── the rule ────────────────────────────────────────────────────────────────
-- SECURITY DEFINER for the same reason as is_workspace_member (0009): it is
-- called from inside RLS policies and must read workspace_members regardless
-- of the caller's own visibility. Takes assigned_to as an argument (rather
-- than looking the task up) so callers can pass the row version they are
-- actually updating -- see the conditional UPDATE in start_workspace_task.
create or replace function public.is_workspace_task_timer_controller(
  p_workspace_id uuid, p_assigned_to uuid, p_user_id uuid
)
returns boolean
language sql security definer stable set search_path = public
as $$
  select coalesce(
    p_user_id is not null
    and exists (
      select 1 from public.workspace_members
      where workspace_id = p_workspace_id and user_id = p_user_id
    )
    and (
      p_assigned_to = p_user_id
      or (p_assigned_to is null and public.is_personal_workspace(p_workspace_id))
    ),
    false
  );
$$;

grant execute on function public.is_workspace_task_timer_controller(uuid, uuid, uuid) to authenticated;

-- 42501 (insufficient_privilege) so PostgREST answers 403 and the client can
-- tell "you may not" apart from "something broke".
create or replace function public.assert_workspace_task_timer_controller(
  p_workspace_id uuid, p_assigned_to uuid, p_user_id uuid
)
returns void
language plpgsql set search_path = public
as $$
begin
  if public.is_workspace_task_timer_controller(p_workspace_id, p_assigned_to, p_user_id) then
    return;
  end if;
  if p_assigned_to is null then
    raise exception 'this task has no assignee -- assign it to a member before using its timer'
      using errcode = '42501';
  end if;
  raise exception 'only the member this task is assigned to can control its timer'
    using errcode = '42501';
end;
$$;

grant execute on function public.assert_workspace_task_timer_controller(uuid, uuid, uuid) to authenticated;

-- ── direct-write guard ──────────────────────────────────────────────────────
-- RLS lets any member UPDATE any workspace_tasks row (0006), so without this a
-- PATCH of {status: 'working'} would start a timer on someone else's task
-- without ever touching the RPCs. Timer state (status / started_at /
-- actual_seconds) may therefore only change inside the timer functions below,
-- which raise the transaction-local flag; a plain API write is rejected.
-- auth.uid() is null for the service role, the SQL Editor, and FK actions, so
-- server-side maintenance is unaffected. Title, planned time, progress,
-- position, parent and assignee edits don't touch these columns and are
-- unchanged.
create or replace function public.guard_workspace_task_timer_fields()
returns trigger
language plpgsql set search_path = public
as $$
begin
  if auth.uid() is not null
     and coalesce(current_setting('ontask.timer_write', true), '') <> 'on'
     and (new.status, new.started_at, new.actual_seconds)
         is distinct from (old.status, old.started_at, old.actual_seconds)
  then
    raise exception 'a task''s timer can only be changed with start/pause/complete_workspace_task'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_workspace_tasks_timer_guard on public.workspace_tasks;
create trigger trg_workspace_tasks_timer_guard
  before update on public.workspace_tasks
  for each row execute function public.guard_workspace_task_timer_fields();

-- ── direct time-entry writes ────────────────────────────────────────────────
-- Same hole one table over: 0001's insert policy only checks user_id, so a
-- member could insert a workspace time entry on a task assigned to someone
-- else and book the hours to themselves. A workspace entry may now only be
-- created -- or left running -- by that task's timer controller. Closing an
-- entry (ended_at set) is always allowed, as before. Personal-kind entries
-- are untouched.
drop policy if exists "task_time_entries_insert_own" on public.task_time_entries;
create policy "task_time_entries_insert_own" on public.task_time_entries
  for insert with check (
    auth.uid() = user_id
    and (
      task_kind <> 'workspace'
      or exists (
        select 1 from public.workspace_tasks wt
        where wt.id = task_time_entries.task_id
          and public.is_workspace_task_timer_controller(wt.workspace_id, wt.assigned_to, auth.uid())
      )
    )
  );

drop policy if exists "task_time_entries_update_own" on public.task_time_entries;
create policy "task_time_entries_update_own" on public.task_time_entries
  for update using (auth.uid() = user_id)
  with check (
    auth.uid() = user_id
    and (
      task_kind <> 'workspace'
      or ended_at is not null
      or exists (
        select 1 from public.workspace_tasks wt
        where wt.id = task_time_entries.task_id
          and public.is_workspace_task_timer_controller(wt.workspace_id, wt.assigned_to, auth.uid())
      )
    )
  );

-- ── reassignment stops a running timer ──────────────────────────────────────
-- BEFORE UPDATE so the pause lands in the very same row write (one realtime
-- event, no window in which the new assignee's name sits on a still-running
-- timer). SECURITY DEFINER because the entry being closed belongs to the
-- PREVIOUS assignee, which the caller's own RLS view of task_time_entries
-- (user_id = auth.uid()) can't touch.
--
-- An entry is closed unless its owner would still be the controller under the
-- new assignment. So A -> B and A -> nobody both stop A's timer, while a
-- no-op for the timer's owner (e.g. filling in the assignee of a task the same
-- person is already running) leaves it running. Closed time is folded into
-- actual_seconds; the entry keeps its original user_id, so attribution stays
-- with whoever did the work.
create or replace function public.stop_workspace_task_timer_on_reassign()
returns trigger
language plpgsql security definer set search_path = public
as $$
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
      and not public.is_workspace_task_timer_controller(new.workspace_id, new.assigned_to, user_id)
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
$$;

drop trigger if exists trg_workspace_tasks_stop_timer_on_reassign on public.workspace_tasks;
create trigger trg_workspace_tasks_stop_timer_on_reassign
  before update of assigned_to on public.workspace_tasks
  for each row
  when (old.assigned_to is distinct from new.assigned_to)
  execute function public.stop_workspace_task_timer_on_reassign();

-- ── start / resume ──────────────────────────────────────────────────────────
-- Same as 0023's version (membership, dependency block, close-my-other-timer,
-- events) plus: the caller must be the task's timer controller. The final
-- UPDATE re-checks that against the row version it is actually writing: under
-- READ COMMITTED, if someone reassigns the task after the check above but
-- before this UPDATE, Postgres re-evaluates the WHERE against the new
-- assigned_to, the row no longer matches, and the whole call (including the
-- time entry it just inserted) rolls back -- so a start can never win a race
-- against a reassignment and leave a timer running under the old assignee.
create or replace function public.start_workspace_task(p_task_id uuid)
returns public.workspace_tasks
language plpgsql security invoker set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_workspace_id uuid;
  v_goal_id uuid;
  v_assigned_to uuid;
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

  select workspace_id, goal_id, assigned_to into v_workspace_id, v_goal_id, v_assigned_to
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

  perform public.assert_workspace_task_timer_controller(v_workspace_id, v_assigned_to, v_user_id);
  perform set_config('ontask.timer_write', 'on', true);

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
      and public.is_workspace_task_timer_controller(workspace_id, assigned_to, v_user_id)
    returning * into v_result;

  if not found then
    raise exception 'only the member this task is assigned to can control its timer'
      using errcode = '42501';
  end if;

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

-- ── pause ───────────────────────────────────────────────────────────────────
-- Same as 0021's version plus the controller check. The task row is locked
-- first so every timer path takes locks in one order (task, then its time
-- entry) -- the same order the reassignment trigger uses -- and can't
-- deadlock against it.
create or replace function public.pause_workspace_task(p_task_id uuid)
returns public.workspace_tasks
language plpgsql security invoker set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_workspace_id uuid;
  v_goal_id uuid;
  v_assigned_to uuid;
  v_open_entry public.task_time_entries%rowtype;
  v_duration int := 0;
  v_result public.workspace_tasks%rowtype;
begin
  if v_user_id is null then
    raise exception 'not authenticated';
  end if;

  select workspace_id, goal_id, assigned_to into v_workspace_id, v_goal_id, v_assigned_to
    from public.workspace_tasks where id = p_task_id for update;
  if v_workspace_id is null then
    raise exception 'task not found';
  end if;

  perform public.assert_workspace_task_timer_controller(v_workspace_id, v_assigned_to, v_user_id);
  perform set_config('ontask.timer_write', 'on', true);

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

grant execute on function public.pause_workspace_task(uuid) to authenticated;

-- ── stop (finish / skip) ────────────────────────────────────────────────────
-- Same as 0023's version (including the task_unblocked fan-out) plus: ending
-- a task whose timer is RUNNING is a timer stop, so it needs the controller --
-- an owner who needs to end someone else's running task emergency-stops it
-- first. Finishing or skipping a task that isn't running is task management,
-- not timer control, and stays open to any member as before. "Running" is the
-- task's own status (visible to every member) rather than the time entry,
-- which RLS only shows to its owner.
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
  v_assigned_to uuid;
  v_status text;
  v_open_entry public.task_time_entries%rowtype;
  v_duration int := 0;
  v_result public.workspace_tasks%rowtype;
  v_dep record;
begin
  if v_user_id is null then
    raise exception 'not authenticated';
  end if;

  select workspace_id, goal_id, assigned_to, status
    into v_workspace_id, v_goal_id, v_assigned_to, v_status
    from public.workspace_tasks where id = p_task_id for update;
  if v_workspace_id is null then
    raise exception 'task not found';
  end if;

  if v_status = 'working' then
    perform public.assert_workspace_task_timer_controller(v_workspace_id, v_assigned_to, v_user_id);
  end if;
  perform set_config('ontask.timer_write', 'on', true);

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

-- ── owner emergency stop ────────────────────────────────────────────────────
-- Stops -- never starts -- a running timer on any task in a workspace the
-- caller owns. The task is paused, not completed, and stays assigned to the
-- same person; every second already recorded is kept and remains attributed
-- (task_time_entries.user_id) to whoever was actually working it, who can
-- then simply resume. SECURITY DEFINER because the entry being closed
-- belongs to someone else; the owner check below is what gates it.
create or replace function public.emergency_stop_workspace_task(p_task_id uuid)
returns public.workspace_tasks
language plpgsql security definer set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_task public.workspace_tasks%rowtype;
  v_entry public.task_time_entries%rowtype;
  v_duration int;
  v_total int := 0;
  v_stopped_user uuid;
  v_stopped_name text;
  v_result public.workspace_tasks%rowtype;
begin
  if v_user_id is null then
    raise exception 'not authenticated';
  end if;

  select * into v_task from public.workspace_tasks where id = p_task_id for update;
  if v_task.id is null then
    raise exception 'task not found';
  end if;

  if not exists (
    select 1 from public.workspaces
    where id = v_task.workspace_id and owner_id = v_user_id
  ) then
    raise exception 'only the workspace owner can emergency-stop a timer'
      using errcode = '42501';
  end if;

  for v_entry in
    select * from public.task_time_entries
    where task_id = p_task_id and task_kind = 'workspace' and ended_at is null
    for update
  loop
    v_duration := greatest(0, extract(epoch from (now() - v_entry.started_at))::int);
    update public.task_time_entries
      set ended_at = now(), duration_seconds = v_duration
      where id = v_entry.id;
    v_total := v_total + v_duration;
    v_stopped_user := v_entry.user_id;
  end loop;

  if v_stopped_user is null and v_task.status <> 'working' then
    raise exception 'this task''s timer is not running';
  end if;

  v_stopped_user := coalesce(v_stopped_user, v_task.assigned_to);
  select coalesce(nullif(full_name, ''), email) into v_stopped_name
    from public.profiles where id = v_stopped_user;

  perform set_config('ontask.timer_write', 'on', true);
  update public.workspace_tasks
    set actual_seconds = actual_seconds + v_total,
        status = case when status = 'working' then 'paused' else status end,
        started_at = null
    where id = p_task_id
    returning * into v_result;

  insert into public.task_events (task_id, workspace_id, goal_id, actor_id, event_type, metadata)
    values (p_task_id, v_task.workspace_id, v_task.goal_id, v_user_id, 'paused',
      jsonb_build_object(
        'title', v_result.title,
        'reason', 'emergency_stop',
        'stopped_user_id', v_stopped_user,
        'stopped_user_name', v_stopped_name
      ));

  return v_result;
end;
$$;

revoke all on function public.emergency_stop_workspace_task(uuid) from public, anon;
grant execute on function public.emergency_stop_workspace_task(uuid) to authenticated;

-- ── one-time cleanup of timers the old rules allowed ────────────────────────
-- Until now any member could start any task, so running timers may exist that
-- belong to someone who isn't the assignee (or to no assignee at all). Under
-- the new rules nobody could pause those -- the runner isn't the controller
-- and the controller has no entry to close -- so stop them now. Recorded time
-- is folded into the task and stays on the entry's original user_id.
-- Personal workspaces are unaffected (their sole member is the controller).
do $$
declare
  v_entry record;
  v_duration int;
begin
  for v_entry in
    select te.id, te.task_id, te.started_at
    from public.task_time_entries te
    join public.workspace_tasks wt on wt.id = te.task_id
    where te.task_kind = 'workspace' and te.ended_at is null
      and not public.is_workspace_task_timer_controller(wt.workspace_id, wt.assigned_to, te.user_id)
  loop
    v_duration := greatest(0, extract(epoch from (now() - v_entry.started_at))::int);
    update public.task_time_entries
      set ended_at = now(), duration_seconds = v_duration
      where id = v_entry.id;
    update public.workspace_tasks
      set actual_seconds = actual_seconds + v_duration,
          status = case when status = 'working' then 'paused' else status end,
          started_at = null
      where id = v_entry.task_id;
  end loop;
end;
$$;
