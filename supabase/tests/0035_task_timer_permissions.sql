-- Manual verification for migrations 0035 (Task Timer Permissions) and 0036
-- (the timer_stopped notification).
--
-- Same approach as 0018_daily_reports.sql / 0028_personal_workspaces.sql: this
-- repo has no pgTAP harness, so this is a plain SQL script for the Supabase
-- Dashboard SQL Editor. Run it against a SCRATCH/STAGING project only, after
-- applying migrations 0001-0036. Every block prints a "✓" notice on success and
-- raises on failure.
--
-- Callers are simulated by setting the `request.jwt.claims` GUC (what
-- auth.uid() reads). Blocks that exercise RLS or the direct-write guard also
-- `set local role authenticated` so row-level security really applies -- the
-- SQL Editor's own role bypasses it.
--
-- The whole script may run inside ONE transaction, so now() never advances
-- between calls. Where a block needs measurable elapsed time it backdates the
-- open time entry's started_at instead of sleeping.
--
-- Not covered here (needs two concurrent sessions): the race between
-- start_workspace_task and a simultaneous reassignment. The conditional UPDATE
-- in start_workspace_task is what closes it; see its comment in 0035.
--
-- If a block fails partway through, clean up manually before retrying:
--   delete from auth.users where email like '%@timerperm.test';
--   drop function if exists public.tmp_sqlstate(text);
-- (cascades through profiles -> workspaces/members/tasks/entries/events).

drop table if exists pg_temp._fx;
create temporary table _fx (key text primary key, value text);
grant all on _fx to public;

-- Runs one statement as the current role and returns its SQLSTATE ('' on
-- success), so a block can assert "this must be refused with 42501" without
-- aborting. Dropped again at the bottom.
create or replace function public.tmp_sqlstate(p_sql text) returns text
language plpgsql as $$
begin
  execute p_sql;
  return '';
exception when others then
  return sqlstate;
end;
$$;
grant execute on function public.tmp_sqlstate(text) to public;

-- ── fixtures ────────────────────────────────────────────────────────────────
-- olivia owns a shared workspace; alice and bob are members; carol is an
-- outsider. Tasks: one assigned to alice, one unassigned. alice also has her
-- automatic personal workspace (0028) with an unassigned task in it.
do $$
declare
  v_olivia uuid := gen_random_uuid();
  v_alice uuid := gen_random_uuid();
  v_bob uuid := gen_random_uuid();
  v_carol uuid := gen_random_uuid();
  v_ws uuid;
  v_personal_ws uuid;
  v_t_alice uuid;
  v_t_open uuid;
  v_t_solo uuid;
begin
  insert into auth.users (id, email) values
    (v_olivia, 'olivia@timerperm.test'),
    (v_alice, 'alice@timerperm.test'),
    (v_bob, 'bob@timerperm.test'),
    (v_carol, 'carol@timerperm.test');

  insert into public.workspaces (name, owner_id, timezone)
    values ('Timer Permissions Test', v_olivia, 'UTC')
    returning id into v_ws;
  insert into public.workspace_members (workspace_id, user_id, role) values
    (v_ws, v_alice, 'member'),
    (v_ws, v_bob, 'member');

  insert into public.workspace_tasks (workspace_id, created_by, assigned_to, title, planned_seconds, position)
    values (v_ws, v_olivia, v_alice, 'Alice task', 3600, 1000)
    returning id into v_t_alice;
  insert into public.workspace_tasks (workspace_id, created_by, assigned_to, title, planned_seconds, position)
    values (v_ws, v_olivia, null, 'Open task', 3600, 2000)
    returning id into v_t_open;

  select id into v_personal_ws from public.workspaces where owner_id = v_alice and type = 'personal';
  insert into public.workspace_tasks (workspace_id, created_by, assigned_to, title, planned_seconds, position)
    values (v_personal_ws, v_alice, null, 'Solo task', 3600, 1000)
    returning id into v_t_solo;

  insert into _fx values
    ('olivia', v_olivia::text), ('alice', v_alice::text), ('bob', v_bob::text), ('carol', v_carol::text),
    ('ws', v_ws::text), ('personal_ws', v_personal_ws::text),
    ('t_alice', v_t_alice::text), ('t_open', v_t_open::text), ('t_solo', v_t_solo::text);
  raise notice '✓ fixtures created';
end $$;

-- ── 1. only the assignee can start / pause / stop ──────────────────────────
do $$
declare
  v_alice uuid := (select value::uuid from _fx where key = 'alice');
  v_bob uuid := (select value::uuid from _fx where key = 'bob');
  v_olivia uuid := (select value::uuid from _fx where key = 'olivia');
  v_carol uuid := (select value::uuid from _fx where key = 'carol');
  v_t uuid := (select value::uuid from _fx where key = 't_alice');
  v_status text;
  v_open int;
begin
  -- Assigned member starts it.
  perform set_config('request.jwt.claims', json_build_object('sub', v_alice, 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform public.start_workspace_task(v_t);
  reset role;
  select status into v_status from public.workspace_tasks where id = v_t;
  if v_status <> 'working' then
    raise exception 'the assignee could not start their own task (status %)', v_status;
  end if;
  raise notice '✓ the assignee can start their task';

  -- Another member: can see it, cannot pause or stop it.
  perform set_config('request.jwt.claims', json_build_object('sub', v_bob, 'role', 'authenticated')::text, true);
  set local role authenticated;
  if public.tmp_sqlstate(format('select public.pause_workspace_task(%L)', v_t)) <> '42501' then
    raise exception 'a non-assignee was able to pause someone else''s timer';
  end if;
  if public.tmp_sqlstate(format('select public.complete_workspace_task(%L, false)', v_t)) <> '42501' then
    raise exception 'a non-assignee was able to finish a task whose timer is running';
  end if;
  if public.tmp_sqlstate(format('select public.complete_workspace_task(%L, true)', v_t)) <> '42501' then
    raise exception 'a non-assignee was able to skip a task whose timer is running';
  end if;
  if (select count(*) from public.workspace_tasks where id = v_t) <> 1 then
    raise exception 'a non-assignee can no longer see the task';
  end if;
  reset role;
  raise notice '✓ another member can see the task but cannot pause or stop its timer';

  -- The owner is not the assignee either.
  perform set_config('request.jwt.claims', json_build_object('sub', v_olivia, 'role', 'authenticated')::text, true);
  set local role authenticated;
  if public.tmp_sqlstate(format('select public.pause_workspace_task(%L)', v_t)) <> '42501' then
    raise exception 'the workspace owner was able to pause another member''s timer through the normal path';
  end if;
  reset role;
  raise notice '✓ the owner has no normal pause/stop on someone else''s timer';

  -- An outsider is refused too (the task is invisible to them).
  perform set_config('request.jwt.claims', json_build_object('sub', v_carol, 'role', 'authenticated')::text, true);
  set local role authenticated;
  if public.tmp_sqlstate(format('select public.pause_workspace_task(%L)', v_t)) = '' then
    raise exception 'an outsider was able to pause a workspace timer';
  end if;
  reset role;

  -- The assignee pauses; time is folded in and the entry is closed.
  perform set_config('request.jwt.claims', json_build_object('sub', v_alice, 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform public.pause_workspace_task(v_t);
  reset role;
  select status into v_status from public.workspace_tasks where id = v_t;
  select count(*) into v_open from public.task_time_entries where task_id = v_t and ended_at is null;
  if v_status <> 'paused' or v_open <> 0 then
    raise exception 'assignee pause did not stop the timer (status %, open entries %)', v_status, v_open;
  end if;
  raise notice '✓ the assignee can pause; the entry is closed';
end $$;

-- ── 2. a paused task can't be resumed by anyone but the assignee ───────────
do $$
declare
  v_bob uuid := (select value::uuid from _fx where key = 'bob');
  v_olivia uuid := (select value::uuid from _fx where key = 'olivia');
  v_t uuid := (select value::uuid from _fx where key = 't_alice');
begin
  perform set_config('request.jwt.claims', json_build_object('sub', v_bob, 'role', 'authenticated')::text, true);
  set local role authenticated;
  if public.tmp_sqlstate(format('select public.start_workspace_task(%L)', v_t)) <> '42501' then
    raise exception 'a non-assignee was able to start/resume another member''s task';
  end if;
  reset role;

  perform set_config('request.jwt.claims', json_build_object('sub', v_olivia, 'role', 'authenticated')::text, true);
  set local role authenticated;
  if public.tmp_sqlstate(format('select public.start_workspace_task(%L)', v_t)) <> '42501' then
    raise exception 'the owner was able to start/resume another member''s task';
  end if;
  reset role;
  raise notice '✓ nobody but the assignee can start or resume (owner included)';
end $$;

-- ── 3. an unassigned task can't be started by anyone ───────────────────────
do $$
declare
  v_alice uuid := (select value::uuid from _fx where key = 'alice');
  v_olivia uuid := (select value::uuid from _fx where key = 'olivia');
  v_t uuid := (select value::uuid from _fx where key = 't_open');
begin
  perform set_config('request.jwt.claims', json_build_object('sub', v_alice, 'role', 'authenticated')::text, true);
  set local role authenticated;
  if public.tmp_sqlstate(format('select public.start_workspace_task(%L)', v_t)) <> '42501' then
    raise exception 'a member was able to start an unassigned task';
  end if;
  reset role;

  perform set_config('request.jwt.claims', json_build_object('sub', v_olivia, 'role', 'authenticated')::text, true);
  set local role authenticated;
  if public.tmp_sqlstate(format('select public.start_workspace_task(%L)', v_t)) <> '42501' then
    raise exception 'the owner was able to start an unassigned task';
  end if;
  reset role;
  raise notice '✓ an unassigned task cannot be started by anyone';
end $$;

-- ── 4. reassigning a running task stops the timer and keeps the time ───────
do $$
declare
  v_alice uuid := (select value::uuid from _fx where key = 'alice');
  v_bob uuid := (select value::uuid from _fx where key = 'bob');
  v_olivia uuid := (select value::uuid from _fx where key = 'olivia');
  v_t uuid := (select value::uuid from _fx where key = 't_alice');
  v_status text;
  v_actual int;
  v_started timestamptz;
  v_entry_id uuid;
  v_entry public.task_time_entries;
begin
  -- alice runs the task; backdate so the elapsed time is measurable. The open
  -- entry is tracked by id: every entry created in one transaction shares the
  -- same created_at, so "the latest one" would be ambiguous.
  perform set_config('request.jwt.claims', json_build_object('sub', v_alice, 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform public.start_workspace_task(v_t);
  reset role;
  update public.task_time_entries set started_at = now() - interval '10 minutes'
    where task_id = v_t and ended_at is null
    returning id into v_entry_id;

  -- bob (a plain member) reassigns it with an ordinary table update.
  perform set_config('request.jwt.claims', json_build_object('sub', v_bob, 'role', 'authenticated')::text, true);
  set local role authenticated;
  update public.workspace_tasks set assigned_to = v_bob where id = v_t;
  reset role;

  select status, actual_seconds, started_at into v_status, v_actual, v_started
    from public.workspace_tasks where id = v_t;
  if v_status <> 'paused' or v_started is not null then
    raise exception 'reassigning a running task did not stop its timer (status %, started_at %)', v_status, v_started;
  end if;
  if v_actual < 600 then
    raise exception 'time already recorded was lost on reassignment (actual_seconds %)', v_actual;
  end if;
  select * into v_entry from public.task_time_entries where id = v_entry_id;
  if v_entry.ended_at is null or v_entry.user_id <> v_alice or v_entry.duration_seconds < 600 then
    raise exception 'the previous assignee''s entry was not closed under their own name';
  end if;
  if not exists (
    select 1 from public.task_events
    where task_id = v_t and event_type = 'paused'
      and metadata ->> 'reason' = 'reassigned' and actor_id = v_bob
  ) then
    raise exception 'no paused/reassigned event was logged';
  end if;
  raise notice '✓ reassigning stops the running timer, keeps % recorded seconds, and leaves them on the old assignee', v_actual;

  -- permission moved immediately: alice is locked out, bob is in.
  perform set_config('request.jwt.claims', json_build_object('sub', v_alice, 'role', 'authenticated')::text, true);
  set local role authenticated;
  if public.tmp_sqlstate(format('select public.start_workspace_task(%L)', v_t)) <> '42501' then
    raise exception 'the previous assignee could still start the task';
  end if;
  if public.tmp_sqlstate(format('select public.pause_workspace_task(%L)', v_t)) <> '42501' then
    raise exception 'the previous assignee could still pause the task';
  end if;
  reset role;

  perform set_config('request.jwt.claims', json_build_object('sub', v_bob, 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform public.start_workspace_task(v_t);
  reset role;
  if (select user_id from public.task_time_entries where task_id = v_t and ended_at is null) <> v_bob then
    raise exception 'the new assignee''s timer was not recorded under their own name';
  end if;
  raise notice '✓ control moved to the new assignee immediately; the previous assignee lost it';

  -- unassigning a running task stops it too (no controller remains).
  perform set_config('request.jwt.claims', json_build_object('sub', v_olivia, 'role', 'authenticated')::text, true);
  set local role authenticated;
  update public.workspace_tasks set assigned_to = null where id = v_t;
  reset role;
  select status into v_status from public.workspace_tasks where id = v_t;
  if v_status <> 'paused'
     or exists (select 1 from public.task_time_entries where task_id = v_t and ended_at is null) then
    raise exception 'unassigning a running task left its timer running';
  end if;
  raise notice '✓ unassigning a running task stops its timer';

  -- hand it back to alice for the next blocks (no open entry, so nothing to stop).
  update public.workspace_tasks set assigned_to = v_alice where id = v_t;
end $$;

-- ── 5. owner emergency stop: stops, never starts ───────────────────────────
do $$
declare
  v_alice uuid := (select value::uuid from _fx where key = 'alice');
  v_bob uuid := (select value::uuid from _fx where key = 'bob');
  v_olivia uuid := (select value::uuid from _fx where key = 'olivia');
  v_t uuid := (select value::uuid from _fx where key = 't_alice');
  v_status text;
  v_assigned uuid;
  v_actual int;
  v_entry_id uuid;
  v_entry public.task_time_entries;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', v_alice, 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform public.start_workspace_task(v_t);
  reset role;
  update public.task_time_entries set started_at = now() - interval '5 minutes'
    where task_id = v_t and ended_at is null
    returning id into v_entry_id;

  -- Not the owner -> refused, whether a plain member or the assignee themself.
  perform set_config('request.jwt.claims', json_build_object('sub', v_bob, 'role', 'authenticated')::text, true);
  set local role authenticated;
  if public.tmp_sqlstate(format('select public.emergency_stop_workspace_task(%L)', v_t)) <> '42501' then
    raise exception 'a non-owner member was able to emergency-stop a timer';
  end if;
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', v_alice, 'role', 'authenticated')::text, true);
  set local role authenticated;
  if public.tmp_sqlstate(format('select public.emergency_stop_workspace_task(%L)', v_t)) <> '42501' then
    raise exception 'emergency stop was usable by a non-owner';
  end if;
  reset role;

  -- Nothing has stopped alice's timer by an owner override yet: the automatic
  -- stop when block 4 reassigned this task, and the refused attempts above,
  -- must not have produced a timer_stopped notification.
  if exists (
    select 1 from public.notifications
    where notification_type = 'timer_stopped' and entity_id = v_t
  ) then
    raise exception 'a timer_stopped notification exists before any owner emergency stop';
  end if;

  -- The owner stops it.
  perform set_config('request.jwt.claims', json_build_object('sub', v_olivia, 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform public.emergency_stop_workspace_task(v_t);
  reset role;

  select status, assigned_to, actual_seconds into v_status, v_assigned, v_actual
    from public.workspace_tasks where id = v_t;
  if v_status <> 'paused' then
    raise exception 'emergency stop did not pause the task (status %)', v_status;
  end if;
  if v_assigned <> v_alice then
    raise exception 'emergency stop changed the assignee';
  end if;
  if v_actual < 300 then
    raise exception 'emergency stop lost recorded time (actual_seconds %)', v_actual;
  end if;
  select * into v_entry from public.task_time_entries where id = v_entry_id;
  if v_entry.ended_at is null or v_entry.user_id <> v_alice or v_entry.duration_seconds < 300 then
    raise exception 'the stopped entry was not closed under the assignee''s name';
  end if;
  if not exists (
    select 1 from public.task_events
    where task_id = v_t and event_type = 'paused'
      and metadata ->> 'reason' = 'emergency_stop' and actor_id = v_olivia
      and (metadata ->> 'stopped_user_id')::uuid = v_alice
  ) then
    raise exception 'no emergency_stop event was logged';
  end if;
  raise notice '✓ the owner can emergency-stop; time kept (% s), still attributed to and assigned to alice', v_actual;

  -- 0036: alice -- and only alice -- is told, once, and can read it herself.
  if (select count(*) from public.notifications
        where notification_type = 'timer_stopped' and entity_id = v_t) <> 1 then
    raise exception 'expected exactly one timer_stopped notification for the emergency stop';
  end if;
  if not exists (
    select 1 from public.notifications n
    join public.task_events e on e.id = n.event_id
    where n.notification_type = 'timer_stopped' and n.entity_type = 'task' and n.entity_id = v_t
      and n.user_id = v_alice and n.actor_id = v_olivia
      and n.workspace_id = (select workspace_id from public.workspace_tasks where id = v_t)
      and n.title = 'The workspace owner stopped your timer'
      and n.body = 'Alice task' and n.read_at is null
      and e.metadata ->> 'reason' = 'emergency_stop'
  ) then
    raise exception 'the timer_stopped notification is missing, addressed to the wrong person, or has the wrong content';
  end if;

  perform set_config('request.jwt.claims', json_build_object('sub', v_alice, 'role', 'authenticated')::text, true);
  set local role authenticated;
  if (select count(*) from public.notifications
        where notification_type = 'timer_stopped' and entity_id = v_t) <> 1 then
    raise exception 'the stopped member cannot read their own timer_stopped notification';
  end if;
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', v_olivia, 'role', 'authenticated')::text, true);
  set local role authenticated;
  if exists (select 1 from public.notifications where notification_type = 'timer_stopped' and entity_id = v_t) then
    raise exception 'the owner who stopped the timer was notified about their own action';
  end if;
  reset role;
  raise notice '✓ the stopped member gets one timer_stopped notification; the owner who did it does not';

  -- ...but can never resume it, and has nothing to stop once it's paused.
  perform set_config('request.jwt.claims', json_build_object('sub', v_olivia, 'role', 'authenticated')::text, true);
  set local role authenticated;
  if public.tmp_sqlstate(format('select public.start_workspace_task(%L)', v_t)) <> '42501' then
    raise exception 'the owner was able to resume another member''s timer after an emergency stop';
  end if;
  if public.tmp_sqlstate(format('select public.emergency_stop_workspace_task(%L)', v_t)) <> 'P0001' then
    raise exception 'emergency stop on a task that is not running should be a plain error';
  end if;
  reset role;
  raise notice '✓ the owner cannot resume, and emergency stop needs a running timer';
end $$;

-- ── 6. the direct-write bypasses are closed ────────────────────────────────
do $$
declare
  v_bob uuid := (select value::uuid from _fx where key = 'bob');
  v_ws uuid := (select value::uuid from _fx where key = 'ws');
  v_t uuid := (select value::uuid from _fx where key = 't_alice');
begin
  -- The timer functions raise a transaction-local flag; clear it so this block
  -- tests the guard even if the script is running as one transaction.
  perform set_config('ontask.timer_write', '', true);

  perform set_config('request.jwt.claims', json_build_object('sub', v_bob, 'role', 'authenticated')::text, true);
  set local role authenticated;

  if public.tmp_sqlstate(format('update public.workspace_tasks set status = %L, started_at = now() where id = %L', 'working', v_t)) <> '42501' then
    raise exception 'a member could start a timer with a plain table update';
  end if;
  if public.tmp_sqlstate(format('update public.workspace_tasks set actual_seconds = 99999 where id = %L', v_t)) <> '42501' then
    raise exception 'a member could rewrite recorded time with a plain table update';
  end if;
  -- Everything else about task editing is unchanged.
  if public.tmp_sqlstate(format('update public.workspace_tasks set title = %L where id = %L', 'Renamed by bob', v_t)) <> '' then
    raise exception 'ordinary task edits were blocked by the timer guard';
  end if;
  raise notice '✓ status / started_at / actual_seconds can no longer be written directly; other edits still work';

  -- Booking hours to yourself on a task assigned to someone else.
  if public.tmp_sqlstate(format(
       'insert into public.task_time_entries (task_id, task_kind, workspace_id, user_id, started_at) values (%L, %L, %L, %L, now())',
       v_t, 'workspace', v_ws, v_bob)) <> '42501' then
    raise exception 'a member could open a time entry on someone else''s task';
  end if;
  if public.tmp_sqlstate(format(
       'insert into public.task_time_entries (task_id, task_kind, workspace_id, user_id, started_at, ended_at, duration_seconds) values (%L, %L, %L, %L, now() - interval ''1 hour'', now(), 3600)',
       v_t, 'workspace', v_ws, v_bob)) <> '42501' then
    raise exception 'a member could forge a closed time entry on someone else''s task';
  end if;
  reset role;
  raise notice '✓ time entries cannot be inserted directly for a task you do not control';
end $$;

-- ── 7. finishing: only a RUNNING task needs the assignee ───────────────────
do $$
declare
  v_alice uuid := (select value::uuid from _fx where key = 'alice');
  v_bob uuid := (select value::uuid from _fx where key = 'bob');
  v_open uuid := (select value::uuid from _fx where key = 't_open');
  v_t uuid := (select value::uuid from _fx where key = 't_alice');
  v_status text;
begin
  -- Idle, unassigned task: any member can still finish it (task management).
  perform set_config('request.jwt.claims', json_build_object('sub', v_bob, 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform public.complete_workspace_task(v_open, false);
  reset role;
  select status into v_status from public.workspace_tasks where id = v_open;
  if v_status <> 'completed' then
    raise exception 'a member could not finish an idle task (status %)', v_status;
  end if;
  raise notice '✓ any member can still finish a task whose timer is not running';

  -- Running task: bob can't, the assignee can and the timer closes.
  perform set_config('request.jwt.claims', json_build_object('sub', v_alice, 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform public.start_workspace_task(v_t);
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', v_bob, 'role', 'authenticated')::text, true);
  set local role authenticated;
  if public.tmp_sqlstate(format('select public.complete_workspace_task(%L, false)', v_t)) <> '42501' then
    raise exception 'a non-assignee finished a task whose timer was running';
  end if;
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', v_alice, 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform public.complete_workspace_task(v_t, false);
  reset role;
  if exists (select 1 from public.task_time_entries where task_id = v_t and ended_at is null) then
    raise exception 'finishing a running task left its time entry open';
  end if;
  raise notice '✓ finishing a running task is the assignee''s call and closes the timer';
end $$;

-- ── 8. personal workspace: the sole member is the implicit assignee ────────
do $$
declare
  v_alice uuid := (select value::uuid from _fx where key = 'alice');
  v_bob uuid := (select value::uuid from _fx where key = 'bob');
  v_solo uuid := (select value::uuid from _fx where key = 't_solo');
  v_status text;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', v_alice, 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform public.start_workspace_task(v_solo);
  reset role;
  select status into v_status from public.workspace_tasks where id = v_solo;
  if v_status <> 'working' then
    raise exception 'the owner could not time an unassigned task in their personal workspace (status %)', v_status;
  end if;
  if not exists (
    select 1 from public.task_time_entries where task_id = v_solo and ended_at is null and user_id = v_alice
  ) then
    raise exception 'the personal-workspace timer was not recorded against its owner';
  end if;

  perform set_config('request.jwt.claims', json_build_object('sub', v_alice, 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform public.pause_workspace_task(v_solo);
  reset role;
  raise notice '✓ personal workspace: unassigned tasks are timeable by their sole member';

  perform set_config('request.jwt.claims', json_build_object('sub', v_bob, 'role', 'authenticated')::text, true);
  set local role authenticated;
  if public.tmp_sqlstate(format('select public.start_workspace_task(%L)', v_solo)) = '' then
    raise exception 'another user was able to start a timer in someone''s personal workspace';
  end if;
  reset role;
  raise notice '✓ personal workspace: nobody else can touch the timer';
end $$;

-- ── cleanup ─────────────────────────────────────────────────────────────────
delete from auth.users where email like '%@timerperm.test';
drop function if exists public.tmp_sqlstate(text);
drop table if exists pg_temp._fx;
do $$ begin raise notice '✓ cleaned up; all task timer permission checks passed'; end $$;
