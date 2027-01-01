-- Manual verification for migration 0043 (auto_complete_workspace_task).
-- Run in a scratch/staging project after migrations 0001-0043.
--
-- The guarded completion is a compare-and-set: it completes a task only if the
-- task is still WORKING, is still the SAME RUN the caller saw, and is really OUT
-- OF TIME on the database's clock. Otherwise it changes nothing and says why.
-- These checks cover each outcome, and the two things it exists to prevent:
--   1. completing a task that another device paused/extended/restarted
--   2. completing (and logging `completed`) twice for one run
--
-- Cleanup runs at the end; if a check fails, run:
--   delete from auth.users where email like '%@autocomplete.test';

do $$
declare
  v_a uuid := gen_random_uuid();   -- owner of the shared workspace, assignee
  v_b uuid := gen_random_uuid();   -- another member
  v_c uuid := gen_random_uuid();   -- not a member of anything of A's
  v_ws uuid;
  v_personal uuid;
  v_task uuid;
  v_started timestamptz;
  v_out jsonb;
  v_events int;
  v_status text;
  v_open int;
  v_denied boolean;
  v_worked int;
begin
  insert into auth.users (id, email) values
    (v_a, 'a@autocomplete.test'),
    (v_b, 'b@autocomplete.test'),
    (v_c, 'c@autocomplete.test');

  insert into public.workspaces (name, owner_id, timezone)
    values ('Auto Complete', v_a, 'UTC') returning id into v_ws;
  insert into public.workspace_members (workspace_id, user_id, role)
    values (v_ws, v_b, 'member');
  select id into v_personal from public.workspaces
    where owner_id = v_a and type = 'personal';

  perform set_config('request.jwt.claims',
    json_build_object('sub', v_a, 'role', 'authenticated')::text, true);
  set local role authenticated;

  -- ── 1. not due yet: nothing happens ─────────────────────────────────────
  insert into public.workspace_tasks
    (workspace_id, created_by, assigned_to, title, planned_seconds, position)
    values (v_ws, v_a, v_a, 'not due', 3600, 1000) returning id into v_task;
  perform public.start_workspace_task(v_task);
  select started_at into v_started from public.workspace_tasks where id = v_task;

  v_out := public.auto_complete_workspace_task(v_task, v_started);

  if v_out ->> 'outcome' is distinct from 'not_due' then
    raise exception '1: expected not_due, got %', v_out ->> 'outcome';
  end if;
  select status into v_status from public.workspace_tasks where id = v_task;
  select count(*) into v_events from public.task_events
    where task_id = v_task and event_type = 'completed';
  if v_status is distinct from 'working' or v_events is distinct from 0 then
    raise exception '1: a task with time left was touched (%, % completed events)', v_status, v_events;
  end if;
  if v_out -> 'task' ->> 'id' is distinct from v_task::text then
    raise exception '1: the current task was not handed back';
  end if;
  raise notice '1. a task with time left is left alone';

  -- ── 2. due: completed, once, and the time is booked ─────────────────────
  insert into public.workspace_tasks
    (workspace_id, created_by, assigned_to, title, planned_seconds, position)
    values (v_ws, v_a, v_a, 'due', 3600, 2000) returning id into v_task;
  perform public.start_workspace_task(v_task);
  reset role;
  perform set_config('ontask.timer_write', 'on', true);
  update public.workspace_tasks set started_at = now() - interval '2 hours' where id = v_task;
  update public.task_time_entries set started_at = now() - interval '2 hours'
    where task_id = v_task and ended_at is null;
  perform set_config('ontask.timer_write', 'off', true);
  set local role authenticated;
  select started_at into v_started from public.workspace_tasks where id = v_task;

  v_out := public.auto_complete_workspace_task(v_task, v_started);

  if v_out ->> 'outcome' is distinct from 'completed' then
    raise exception '2: expected completed, got %', v_out ->> 'outcome';
  end if;
  select status, actual_seconds into v_status, v_worked
    from public.workspace_tasks where id = v_task;
  select count(*) into v_events from public.task_events
    where task_id = v_task and event_type = 'completed';
  select count(*) into v_open from public.task_time_entries
    where task_id = v_task and ended_at is null;
  if v_status is distinct from 'completed' or v_out -> 'task' ->> 'status' is distinct from 'completed' then
    raise exception '2: not completed (%, returned %)', v_status, v_out -> 'task' ->> 'status';
  end if;
  if v_events is distinct from 1 then
    raise exception '2: expected exactly one completed event, got %', v_events;
  end if;
  if v_open is distinct from 0 then
    raise exception '2: the timer was left running';
  end if;
  if v_worked is null or v_worked < 7200 then
    raise exception '2: the time worked was not booked (%s)', v_worked;
  end if;
  raise notice '2. a due task is completed once, and its time is booked';

  -- ── 3. the same call again: no second completion, no second event ───────
  v_out := public.auto_complete_workspace_task(v_task, v_started);

  if v_out ->> 'outcome' is distinct from 'not_running' then
    raise exception '3: expected not_running on a repeat, got %', v_out ->> 'outcome';
  end if;
  select count(*) into v_events from public.task_events
    where task_id = v_task and event_type = 'completed';
  if v_events is distinct from 1 then
    raise exception '3: a repeated call logged the completion again (% events)', v_events;
  end if;
  if v_out -> 'task' ->> 'status' is distinct from 'completed' then
    raise exception '3: the refusal did not hand back the task as it is now (%)', v_out -> 'task';
  end if;
  raise notice '3. a repeated request does not complete or log twice';

  -- ── 4. a different run is refused (restarted since the caller looked) ───
  insert into public.workspace_tasks
    (workspace_id, created_by, assigned_to, title, planned_seconds, position)
    values (v_ws, v_a, v_a, 'restarted', 3600, 3000) returning id into v_task;
  perform public.start_workspace_task(v_task);
  reset role;
  perform set_config('ontask.timer_write', 'on', true);
  update public.workspace_tasks set started_at = now() - interval '2 hours' where id = v_task;
  update public.task_time_entries set started_at = now() - interval '2 hours'
    where task_id = v_task and ended_at is null;
  perform set_config('ontask.timer_write', 'off', true);
  set local role authenticated;
  select started_at into v_started from public.workspace_tasks where id = v_task;

  v_out := public.auto_complete_workspace_task(v_task, v_started + interval '5 seconds');

  if v_out ->> 'outcome' is distinct from 'different_run' then
    raise exception '4: expected different_run, got %', v_out ->> 'outcome';
  end if;
  select status into v_status from public.workspace_tasks where id = v_task;
  if v_status is distinct from 'working' then
    raise exception '4: a task from a different run was completed';
  end if;
  if v_out -> 'task' ->> 'status' is distinct from 'working'
     or (v_out -> 'task' ->> 'started_at')::timestamptz is distinct from v_started then
    raise exception '4: the refusal did not hand back the current run (%)', v_out -> 'task';
  end if;
  -- ...and the right run, on the same task, still works.
  v_out := public.auto_complete_workspace_task(v_task, v_started);
  if v_out ->> 'outcome' is distinct from 'completed' then
    raise exception '4: the matching run should complete, got %', v_out ->> 'outcome';
  end if;
  raise notice '4. only the run the caller saw can be completed';

  -- ── 5. paused on another device: refused ────────────────────────────────
  insert into public.workspace_tasks
    (workspace_id, created_by, assigned_to, title, planned_seconds, position)
    values (v_ws, v_a, v_a, 'paused elsewhere', 3600, 4000) returning id into v_task;
  perform public.start_workspace_task(v_task);
  select started_at into v_started from public.workspace_tasks where id = v_task;
  perform public.pause_workspace_task(v_task);

  v_out := public.auto_complete_workspace_task(v_task, v_started);

  if v_out ->> 'outcome' is distinct from 'not_running' then
    raise exception '5: expected not_running, got %', v_out ->> 'outcome';
  end if;
  select status into v_status from public.workspace_tasks where id = v_task;
  select count(*) into v_events from public.task_events
    where task_id = v_task and event_type = 'completed';
  if v_status is distinct from 'paused' or v_events is distinct from 0 then
    raise exception '5: a paused task was completed (%, % events)', v_status, v_events;
  end if;
  if v_out -> 'task' ->> 'status' is distinct from 'paused' then
    raise exception '5: the refusal did not hand back the paused task (%)', v_out -> 'task';
  end if;
  raise notice '5. a task paused elsewhere is not completed';

  -- ── 6. time extended since: not due ─────────────────────────────────────
  insert into public.workspace_tasks
    (workspace_id, created_by, assigned_to, title, planned_seconds, position)
    values (v_ws, v_a, v_a, 'extended', 3600, 5000) returning id into v_task;
  perform public.start_workspace_task(v_task);
  reset role;
  perform set_config('ontask.timer_write', 'on', true);
  update public.workspace_tasks set started_at = now() - interval '90 minutes' where id = v_task;
  update public.task_time_entries set started_at = now() - interval '90 minutes'
    where task_id = v_task and ended_at is null;
  perform set_config('ontask.timer_write', 'off', true);
  set local role authenticated;
  select started_at into v_started from public.workspace_tasks where id = v_task;
  update public.workspace_tasks set planned_seconds = 4 * 3600 where id = v_task;

  v_out := public.auto_complete_workspace_task(v_task, v_started);

  if v_out ->> 'outcome' is distinct from 'not_due' then
    raise exception '6: expected not_due after extending, got %', v_out ->> 'outcome';
  end if;
  raise notice '6. extended time is respected';

  -- ── 7. the caller's timestamp only has milliseconds ─────────────────────
  insert into public.workspace_tasks
    (workspace_id, created_by, assigned_to, title, planned_seconds, position)
    values (v_ws, v_a, v_a, 'millis', 3600, 6000) returning id into v_task;
  perform public.start_workspace_task(v_task);
  reset role;
  perform set_config('ontask.timer_write', 'on', true);
  update public.workspace_tasks
    set started_at = date_trunc('milliseconds', now() - interval '2 hours')
                     + interval '456 microseconds'
    where id = v_task;
  update public.task_time_entries set started_at = now() - interval '2 hours'
    where task_id = v_task and ended_at is null;
  perform set_config('ontask.timer_write', 'off', true);
  set local role authenticated;
  select date_trunc('milliseconds', started_at) into v_started
    from public.workspace_tasks where id = v_task;

  v_out := public.auto_complete_workspace_task(v_task, v_started);

  if v_out ->> 'outcome' is distinct from 'completed' then
    raise exception '7: a millisecond-precision timestamp was not accepted (%)', v_out ->> 'outcome';
  end if;
  raise notice '7. a browser''s millisecond timestamp matches the database''s microseconds';

  -- ── 8. only the timer's controller may complete it ──────────────────────
  insert into public.workspace_tasks
    (workspace_id, created_by, assigned_to, title, planned_seconds, position)
    values (v_ws, v_a, v_a, 'not yours', 3600, 7000) returning id into v_task;
  perform public.start_workspace_task(v_task);
  reset role;
  perform set_config('ontask.timer_write', 'on', true);
  update public.workspace_tasks set started_at = now() - interval '2 hours' where id = v_task;
  update public.task_time_entries set started_at = now() - interval '2 hours'
    where task_id = v_task and ended_at is null;
  perform set_config('ontask.timer_write', 'off', true);
  select started_at into v_started from public.workspace_tasks where id = v_task;

  perform set_config('request.jwt.claims',
    json_build_object('sub', v_b, 'role', 'authenticated')::text, true);
  set local role authenticated;
  v_denied := false;
  begin
    perform public.auto_complete_workspace_task(v_task, v_started);
  exception when insufficient_privilege then
    v_denied := true;
  end;
  if not v_denied then
    raise exception '8: another member completed someone else''s timer';
  end if;
  select status into v_status from public.workspace_tasks where id = v_task;
  select count(*) into v_events from public.task_events
    where task_id = v_task and event_type = 'completed';
  if v_status is distinct from 'working' or v_events is distinct from 0 then
    raise exception '8: the refused call changed something (%, % events)', v_status, v_events;
  end if;
  raise notice '8. only the assignee can complete a running timer';

  -- ── 9. someone who cannot see the task learns nothing and changes nothing
  perform set_config('request.jwt.claims',
    json_build_object('sub', v_c, 'role', 'authenticated')::text, true);
  v_out := public.auto_complete_workspace_task(v_task, v_started);
  if v_out ->> 'outcome' is distinct from 'not_found' or v_out -> 'task' is distinct from 'null'::jsonb then
    raise exception '9: an outsider got % / %', v_out ->> 'outcome', v_out -> 'task';
  end if;
  select status into v_status from public.workspace_tasks where id = v_task; -- as C: hidden
  if v_status is not null then
    raise exception '9: an outsider can read the task';
  end if;
  raise notice '9. a non-member cannot see or complete it';

  -- ── 10. a task that does not exist ──────────────────────────────────────
  perform set_config('request.jwt.claims',
    json_build_object('sub', v_a, 'role', 'authenticated')::text, true);
  v_out := public.auto_complete_workspace_task(gen_random_uuid(), now());
  if v_out ->> 'outcome' is distinct from 'not_found' then
    raise exception '10: expected not_found, got %', v_out ->> 'outcome';
  end if;
  raise notice '10. an unknown task is not_found';

  -- ── 11. a blocked task is not running ───────────────────────────────────
  insert into public.workspace_tasks
    (workspace_id, created_by, assigned_to, title, planned_seconds, position)
    values (v_ws, v_a, v_a, 'blocked', 3600, 8000) returning id into v_task;
  reset role;
  perform set_config('ontask.timer_write', 'on', true);
  update public.workspace_tasks set status = 'blocked' where id = v_task;
  perform set_config('ontask.timer_write', 'off', true);
  set local role authenticated;

  v_out := public.auto_complete_workspace_task(v_task, null);
  if v_out ->> 'outcome' is distinct from 'not_running' then
    raise exception '11: expected not_running for a blocked task, got %', v_out ->> 'outcome';
  end if;
  select status into v_status from public.workspace_tasks where id = v_task;
  if v_status is distinct from 'blocked' then
    raise exception '11: a blocked task was completed';
  end if;
  raise notice '11. a blocked task is never auto-completed';

  -- ── 12. a personal workspace's unassigned task: its sole member controls it
  insert into public.workspace_tasks
    (workspace_id, created_by, assigned_to, title, planned_seconds, position)
    values (v_personal, v_a, null, 'personal', 3600, 1000) returning id into v_task;
  perform public.start_workspace_task(v_task);
  reset role;
  perform set_config('ontask.timer_write', 'on', true);
  update public.workspace_tasks set started_at = now() - interval '2 hours' where id = v_task;
  update public.task_time_entries set started_at = now() - interval '2 hours'
    where task_id = v_task and ended_at is null;
  perform set_config('ontask.timer_write', 'off', true);
  set local role authenticated;
  select started_at into v_started from public.workspace_tasks where id = v_task;

  v_out := public.auto_complete_workspace_task(v_task, v_started);
  if v_out ->> 'outcome' is distinct from 'completed' then
    raise exception '12: a personal-workspace task was not completed (%)', v_out ->> 'outcome';
  end if;
  raise notice '12. works in a personal workspace (unassigned task, sole member)';

  -- ── 13. not signed in / anonymous ───────────────────────────────────────
  perform set_config('request.jwt.claims', json_build_object('role', 'authenticated')::text, true);
  v_denied := false;
  begin
    perform public.auto_complete_workspace_task(v_task, v_started);
  exception when others then
    v_denied := sqlerrm = 'not authenticated';
  end;
  if not v_denied then
    raise exception '13: a request with no user was not refused';
  end if;

  perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
  set local role anon;
  v_denied := false;
  begin
    perform public.auto_complete_workspace_task(v_task, v_started);
  exception when insufficient_privilege then
    v_denied := true;
  end;
  if not v_denied then
    raise exception '13: the anon role can call the function';
  end if;
  raise notice '13. signed-out and anonymous callers are refused';

  -- Leave the session the way we found it, so the cleanup below can run.
  reset role;
  perform set_config('request.jwt.claims', '', true);
end;
$$;

-- An account cannot go while it owns a shared workspace.
delete from public.workspaces where owner_id in (select id from auth.users where email like '%@autocomplete.test');
delete from auth.users where email like '%@autocomplete.test';
