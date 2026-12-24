-- Manual verification for migration 20261224180000_task_planning.sql.
--
--   L   labels: who can create, rename and delete; tasks follow a deletion
--   D   the plan's columns stay consistent
--   C   creating a task with a plan, and with the old eleven arguments
--   R   recurring tasks: next date, what is copied, once only, exceptions
--   A   due alerts: when, wording, late ones, timezone, finished and reopened
--   W   who is alerted; the notification preference
--   V   saved views: private, shared, owner
--
-- Every check raises on failure (`is not true`, so a NULL fails too).

begin;
create temp table t_ids (name text primary key, id uuid);
grant select, insert on t_ids to public;

do $$
declare
  v_owner uuid := gen_random_uuid();
  v_amy uuid := gen_random_uuid();
  v_ben uuid := gen_random_uuid();
  v_out uuid := gen_random_uuid();
  v_ws uuid;
  v_other uuid;
begin
  insert into auth.users (id, email) values
    (v_owner, 'plan.owner@example.com'),
    (v_amy, 'plan.amy@example.com'),
    (v_ben, 'plan.ben@example.com'),
    (v_out, 'plan.outsider@example.com');
  insert into public.workspaces (name, owner_id, timezone)
    values ('Plan WS', v_owner, 'Asia/Karachi') returning id into v_ws;
  insert into public.workspaces (name, owner_id, timezone)
    values ('Other WS', v_out, 'UTC') returning id into v_other;
  insert into public.workspace_members (workspace_id, user_id, role) values
    (v_ws, v_amy, 'member'), (v_ws, v_ben, 'member');
  insert into t_ids values ('owner', v_owner), ('amy', v_amy), ('ben', v_ben),
    ('out', v_out), ('ws', v_ws), ('other', v_other);
end;
$$;

create or replace function pg_temp.tid(p_name text)
returns uuid language sql as $$ select id from t_ids where name = p_name $$;

create or replace function pg_temp.check(p_ok boolean, p_label text)
returns void language plpgsql as $$
begin
  if p_ok is not true then
    raise exception 'CHECK FAILED: %', p_label;
  end if;
  raise notice 'ok  %', p_label;
end;
$$;

create or replace function pg_temp.act(p_name text)
returns void language plpgsql as $$
begin
  -- Each call from the app is its own transaction, so these start out unset.
  perform set_config('ontask.timer_write', '', true);
  perform set_config('ontask.defer_task_created_event', '', true);
  perform set_config('request.jwt.claims',
    json_build_object('sub', pg_temp.tid(p_name), 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
end;
$$;

create or replace function pg_temp.unact()
returns void language plpgsql as $$
begin
  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
end;
$$;

-- Runs a statement as someone; true when it was refused or changed no row.
create or replace function pg_temp.refused(p_actor text, p_sql text)
returns boolean language plpgsql as $$
declare v_rows integer;
begin
  perform pg_temp.act(p_actor);
  begin
    execute p_sql;
    get diagnostics v_rows = row_count;
  exception when others then
    v_rows := 0;
  end;
  perform pg_temp.unact();
  return v_rows = 0;
end;
$$;

-- Today on the workspace's clock.
create or replace function pg_temp.today()
returns date language sql as $$ select (now() at time zone 'Asia/Karachi')::date $$;

create or replace function pg_temp.at(p_day date, p_time time)
returns timestamptz language sql as $$ select (p_day + p_time) at time zone 'Asia/Karachi' $$;

create or replace function pg_temp.make(
  p_name text, p_actor text, p_users text[], p_due date, p_time time default null,
  p_offsets integer[] default '{}', p_recurrence text default 'none',
  p_goal uuid default null, p_labels uuid[] default '{}', p_priority text default null
)
returns uuid language plpgsql as $$
declare v_id uuid := gen_random_uuid();
begin
  perform pg_temp.act(p_actor);
  perform public.create_workspace_task_with_collaborators(
    p_id => v_id, p_workspace_id => pg_temp.tid('ws'), p_parent_task_id => null,
    p_goal_id => p_goal, p_idea_id => null, p_title => p_name, p_description => 'details',
    p_planned_seconds => 1800, p_progress_label => null, p_progress_percentage => null,
    p_user_ids => (select coalesce(array_agg(pg_temp.tid(u) order by n), '{}')
      from unnest(p_users) with ordinality as x(u, n)),
    p_priority => p_priority, p_label_ids => p_labels, p_due_on => p_due,
    p_due_time => p_time, p_reminder_offsets => p_offsets, p_recurrence => p_recurrence);
  perform pg_temp.unact();
  insert into t_ids values (p_name, v_id);
  return v_id;
end;
$$;

create or replace function pg_temp.finish(p_actor text, p_task uuid, p_skip boolean default false)
returns void language plpgsql as $$
begin
  perform pg_temp.act(p_actor);
  perform public.complete_workspace_task(p_task, p_skip);
  perform pg_temp.unact();
end;
$$;

create or replace function pg_temp.copies(p_title text)
returns bigint language sql as $$
  select count(*) from public.workspace_tasks where title = p_title
$$;

create or replace function pg_temp.alerts(p_task text, p_type text default null)
returns bigint language sql as $$
  select count(*) from public.notifications
  where entity_id = pg_temp.tid(p_task)
    and notification_type in ('task_due_reminder', 'task_overdue')
    and (p_type is null or notification_type = p_type)
$$;

-- ── L: labels ───────────────────────────────────────────────────────────────
do $$
declare v_bug uuid; v_ops uuid; v_foreign uuid;
begin
  perform pg_temp.act('amy');
  insert into public.workspace_labels (workspace_id, name, color)
    values (pg_temp.tid('ws'), 'bug', 'red') returning id into v_bug;
  insert into public.workspace_labels (workspace_id, name, color)
    values (pg_temp.tid('ws'), 'Ops', 'teal') returning id into v_ops;
  perform pg_temp.unact();
  perform pg_temp.act('out');
  insert into public.workspace_labels (workspace_id, name)
    values (pg_temp.tid('other'), 'foreign') returning id into v_foreign;
  perform pg_temp.unact();
  insert into t_ids values ('bug', v_bug), ('ops', v_ops), ('foreign', v_foreign);
  perform pg_temp.check((select created_by from public.workspace_labels where id = v_bug) = pg_temp.tid('amy'),
    'L1 a member creates a label and is its author');
end;
$$;

select pg_temp.check(pg_temp.refused('out', format(
  'insert into public.workspace_labels (workspace_id, name) values (%L, %L)', pg_temp.tid('ws'), 'x')),
  'L2 an outsider cannot create a label here');
select pg_temp.check(pg_temp.refused('ben', format(
  'insert into public.workspace_labels (workspace_id, name) values (%L, %L)', pg_temp.tid('ws'), 'BUG')),
  'L3 a name is unique whatever its case');
select pg_temp.check(pg_temp.refused('amy', format(
  'update public.workspace_labels set name = %L where id = %L', 'renamed', pg_temp.tid('bug'))),
  'L4 a member cannot rename a label, even their own');
select pg_temp.check(pg_temp.refused('amy', format(
  'delete from public.workspace_labels where id = %L', pg_temp.tid('bug'))),
  'L5 a member cannot delete a label');
select pg_temp.check(not pg_temp.refused('owner', format(
  'update public.workspace_labels set name = %L, color = %L where id = %L', 'Bug', 'orange', pg_temp.tid('bug'))),
  'L6 the owner renames and recolours one');
select pg_temp.check(pg_temp.refused('owner', format(
  'update public.workspace_labels set workspace_id = %L where id = %L', pg_temp.tid('other'), pg_temp.tid('bug'))),
  'L7 a label cannot be moved to another workspace');
select pg_temp.check(pg_temp.refused('owner', format(
  'update public.workspace_labels set created_by = %L where id = %L', pg_temp.tid('owner'), pg_temp.tid('bug'))),
  'L7b nor given another author');

do $$
declare v_seen bigint;
begin
  perform pg_temp.act('out');
  select count(*) into v_seen from public.workspace_labels where workspace_id = pg_temp.tid('ws');
  perform pg_temp.unact();
  perform pg_temp.check(v_seen = 0, 'L8 an outsider sees no labels');
end;
$$;

-- ── C and D: creating, and consistent columns ───────────────────────────────
do $$
declare v_task public.workspace_tasks%rowtype; v_id uuid := gen_random_uuid();
begin
  perform pg_temp.make('planned', 'amy', array['amy', 'ben'], pg_temp.today() + 3, '15:00',
    array[60, 1440, 60], 'none', null,
    array[pg_temp.tid('ops'), pg_temp.tid('bug'), pg_temp.tid('ops'), pg_temp.tid('foreign')], 'urgent');
  select * into v_task from public.workspace_tasks where id = pg_temp.tid('planned');
  perform pg_temp.check(v_task.due_on = pg_temp.today() + 3 and v_task.due_time = '15:00'
    and v_task.priority = 'urgent', 'C1 a task is created with its plan');
  perform pg_temp.check(v_task.reminder_offsets = array[60, 1440], 'D1 reminders are sorted, each once');
  perform pg_temp.check(v_task.label_ids = array[pg_temp.tid('bug'), pg_temp.tid('ops')],
    'D2 labels: each once, and none from another workspace');
  perform pg_temp.check((select count(*) from public.task_collaborators
    where task_id = v_task.id and removed_at is null) = 2, 'C2 both people are assigned');

  -- What an app version from before this migration sends.
  perform pg_temp.act('amy');
  perform public.create_workspace_task_with_collaborators(
    p_id => v_id, p_workspace_id => pg_temp.tid('ws'), p_parent_task_id => null,
    p_goal_id => null, p_idea_id => null, p_title => 'old call', p_description => null,
    p_planned_seconds => null, p_progress_label => null, p_progress_percentage => null,
    p_user_ids => '{}');
  perform pg_temp.unact();
  select * into v_task from public.workspace_tasks where id = v_id;
  perform pg_temp.check(v_task.due_on is null and v_task.recurrence = 'none'
    and v_task.label_ids = '{}' and v_task.reminder_offsets = '{}', 'C3 the old call still works');

  perform pg_temp.act('amy');
  update public.workspace_tasks set due_on = pg_temp.today() + 1, reminder_offsets = array[0, 15, 1440]
    where id = v_id returning * into v_task;
  perform pg_temp.check(v_task.reminder_offsets = array[0, 1440], 'D3 a whole day has no 15-minute reminder');
  update public.workspace_tasks set due_time = '10:00', recurrence = 'weekly'
    where id = v_id returning * into v_task;
  perform pg_temp.check(v_task.recurrence_anchor_on = v_task.due_on, 'D4 a series counts from its due date');
  update public.workspace_tasks set due_on = null where id = v_id returning * into v_task;
  perform pg_temp.check(v_task.due_time is null and v_task.recurrence = 'none'
    and v_task.reminder_offsets = '{}' and v_task.recurrence_anchor_on is null,
    'D5 clearing the due date clears what depends on it');
  perform pg_temp.unact();
  perform pg_temp.check(not exists (select 1 from public.task_due_alerts where task_id = v_id),
    'D6 and its alerts');
end;
$$;

select pg_temp.check(pg_temp.refused('amy', format(
  'update public.workspace_tasks set due_on = current_date, due_time = %L, reminder_offsets = array[7] where id = %L',
  '10:00', pg_temp.tid('planned'))), 'D7 an unknown reminder is refused');
select pg_temp.check(pg_temp.refused('amy', format(
  'update public.workspace_tasks set recurrence = %L where id = %L', 'yearly', pg_temp.tid('planned'))),
  'D8 an unknown repeat is refused');

do $$
begin
  perform pg_temp.act('owner');
  delete from public.workspace_labels where id = pg_temp.tid('ops');
  perform pg_temp.unact();
  perform pg_temp.check((select label_ids from public.workspace_tasks where id = pg_temp.tid('planned'))
    = array[pg_temp.tid('bug')], 'L9 deleting a label takes it off its tasks');
end;
$$;

-- ── R: recurring ────────────────────────────────────────────────────────────
select pg_temp.check(public.next_task_due_on('2026-01-31', 'monthly', '2026-01-31') = '2026-02-28',
  'R1 monthly on the 31st falls on the last day of February');
select pg_temp.check(public.next_task_due_on('2026-01-31', 'monthly', '2026-02-28') = '2026-03-31',
  'R2 and goes back to the 31st');
select pg_temp.check(public.next_task_due_on('2026-12-25', 'weekdays', '2026-12-25') = '2026-12-28',
  'R3 a weekday series skips the weekend');

do $$
declare
  v_old public.workspace_tasks%rowtype;
  v_new public.workspace_tasks%rowtype;
  v_events bigint;
begin
  -- Four days late: the next one must not be late as well.
  perform pg_temp.make('daily', 'owner', array['amy', 'ben'], pg_temp.today() - 4, '09:30',
    array[60], 'daily', null, array[pg_temp.tid('bug')], 'high');
  perform pg_temp.finish('amy', pg_temp.tid('daily'));
  perform pg_temp.check(pg_temp.copies('daily') = 1, 'R4 no next task while someone still has to finish');
  perform pg_temp.finish('ben', pg_temp.tid('daily'));
  perform pg_temp.check(pg_temp.copies('daily') = 2, 'R5 finishing it creates the next one');

  select * into v_old from public.workspace_tasks where id = pg_temp.tid('daily');
  select * into v_new from public.workspace_tasks where title = 'daily' and id <> v_old.id;
  perform pg_temp.check(v_new.due_on = pg_temp.today() + 1, 'R6 the next one is after today');
  perform pg_temp.check(v_new.status = 'queued' and v_new.actual_seconds = 0
    and v_new.started_at is null and v_new.completed_at is null, 'R7 it starts fresh');
  perform pg_temp.check((v_new.description, v_new.planned_seconds, v_new.priority, v_new.label_ids,
      v_new.due_time, v_new.reminder_offsets, v_new.recurrence, v_new.created_by, v_new.assigned_to)
    is not distinct from (v_old.description, v_old.planned_seconds, v_old.priority, v_old.label_ids,
      v_old.due_time, v_old.reminder_offsets, v_old.recurrence, v_old.created_by, v_old.assigned_to),
    'R8 with the same plan and people');
  perform pg_temp.check((select array_agg(user_id order by user_id) from public.task_collaborators
      where task_id = v_new.id and removed_at is null and participation_status = 'queued')
    = (select array_agg(x order by x) from unnest(array[pg_temp.tid('amy'), pg_temp.tid('ben')]) x),
    'R9 everyone assigned is assigned again');
  select count(*) into v_events from public.task_events where task_id = v_new.id;
  perform pg_temp.check(v_events = 0, 'R10 the automatic copy is not logged as someone creating it');
  perform pg_temp.check(coalesce(current_setting('ontask.defer_task_created_event', true), '') = '',
    'R10b and logging is back on afterwards');
  perform pg_temp.check(exists (select 1 from public.task_due_alerts where task_id = v_new.id),
    'R11 it has its own alerts');

  perform pg_temp.act('ben');
  perform public.reopen_workspace_task(v_old.id);
  perform pg_temp.unact();
  perform pg_temp.finish('ben', v_old.id);
  perform pg_temp.check(pg_temp.copies('daily') = 2, 'R12 reopening and finishing again adds nothing');

  -- The task made after it still logs normally.
  perform pg_temp.make('after repeat', 'amy', '{}', null);
  perform pg_temp.check(exists (select 1 from public.task_events
    where task_id = pg_temp.tid('after repeat') and event_type = 'created'),
    'R13 creating a task by hand is still logged');
end;
$$;

do $$
declare v_new public.workspace_tasks%rowtype; v_goal uuid;
begin
  -- Early: a weekly task finished before its day moves on a full week.
  perform pg_temp.make('weekly', 'amy', array['amy'], pg_temp.today() + 2, null, '{0}', 'weekly');
  perform pg_temp.finish('amy', pg_temp.tid('weekly'), true);
  select * into v_new from public.workspace_tasks
    where title = 'weekly' and id <> pg_temp.tid('weekly');
  perform pg_temp.check(v_new.due_on = pg_temp.today() + 9, 'R14 skipping early moves to the next week');

  insert into public.goals (workspace_id, name, created_by)
    values (pg_temp.tid('ws'), 'Active goal', pg_temp.tid('amy')) returning id into v_goal;
  perform pg_temp.make('in goal', 'amy', array['amy'], pg_temp.today(), null, '{}', 'daily', v_goal);
  perform pg_temp.finish('amy', pg_temp.tid('in goal'));
  perform pg_temp.check((select count(*) from public.workspace_tasks
    where title = 'in goal' and goal_id = v_goal) = 2, 'R15 a Goal task repeats inside its Goal');

  perform pg_temp.make('goal over', 'amy', array['amy'], pg_temp.today(), null, '{}', 'daily', v_goal);
  perform pg_temp.act('amy');
  update public.goals set status = 'archived' where id = v_goal;
  perform pg_temp.unact();
  perform pg_temp.finish('amy', pg_temp.tid('goal over'));
  perform pg_temp.check(pg_temp.copies('goal over') = 1, 'R16 but not once the Goal is over');

  perform pg_temp.make('code', 'amy', array['amy'], pg_temp.today(), null, '{}', 'daily');
  insert into public.task_development (task_id, workspace_id, task_number, branch_name, work_type, created_by)
    values (pg_temp.tid('code'), pg_temp.tid('ws'), 9001, 'feature/OT-9001-x', 'feature', pg_temp.tid('amy'));
  perform pg_temp.finish('amy', pg_temp.tid('code'));
  perform pg_temp.check(pg_temp.copies('code') = 1, 'R17 a Development Task does not repeat');

  perform pg_temp.make('once', 'amy', array['amy'], pg_temp.today());
  perform pg_temp.finish('amy', pg_temp.tid('once'));
  perform pg_temp.check(pg_temp.copies('once') = 1, 'R18 nor does an ordinary one');

  -- A client cannot trigger or block the next copy by writing the marker.
  perform pg_temp.make('marker', 'amy', array['amy'], pg_temp.today(), null, '{}', 'daily');
  perform pg_temp.act('amy');
  update public.workspace_tasks set recurrence_next_created_at = now() where id = pg_temp.tid('marker');
  perform pg_temp.unact();
  perform pg_temp.check(pg_temp.copies('marker') = 1 and (select recurrence_next_created_at
    from public.workspace_tasks where id = pg_temp.tid('marker')) is null,
    'R19 the once-only marker is not client-writable');
end;
$$;

-- ── A: due alerts ───────────────────────────────────────────────────────────
do $$
declare v_day date := pg_temp.today() + 5; v_text text;
begin
  delete from public.task_due_alerts;
  perform pg_temp.make('timed', 'owner', array['amy'], v_day, '15:00', array[60, 1440]);
  perform public.process_task_due_alerts(pg_temp.at(v_day - 1, '14:59'));
  perform pg_temp.check(pg_temp.alerts('timed') = 0, 'A1 nothing before the first reminder');
  perform public.process_task_due_alerts(pg_temp.at(v_day - 1, '15:00'));
  select title into v_text from public.notifications
    where entity_id = pg_temp.tid('timed') and notification_type = 'task_due_reminder';
  perform pg_temp.check(v_text = 'timed is due tomorrow at 3:00 PM.', 'A2 one day before: ' || coalesce(v_text, 'none'));
  perform public.process_task_due_alerts(pg_temp.at(v_day - 1, '15:01'));
  perform pg_temp.check(pg_temp.alerts('timed') = 1, 'A3 and only once');
  perform public.process_task_due_alerts(pg_temp.at(v_day, '14:20'));
  perform pg_temp.check(exists (select 1 from public.notifications where entity_id = pg_temp.tid('timed')
    and title = 'timed is due today at 3:00 PM.'), 'A4 a slightly late reminder is still sent, worded for today');
  perform public.process_task_due_alerts(pg_temp.at(v_day, '15:59'));
  perform pg_temp.check(pg_temp.alerts('timed', 'task_overdue') = 0, 'A5 not overdue-alerted within the hour');
  perform public.process_task_due_alerts(pg_temp.at(v_day, '16:00'));
  perform pg_temp.check(pg_temp.alerts('timed', 'task_overdue') = 1, 'A6 one overdue alert after an hour');
  perform pg_temp.check(not exists (select 1 from public.task_due_alerts where task_id = pg_temp.tid('timed')),
    'A7 then nothing more');

  perform pg_temp.make('all day', 'owner', array['amy'], v_day, null, array[0]);
  perform public.process_task_due_alerts(pg_temp.at(v_day, '09:00'));
  perform pg_temp.check((select title from public.notifications
      where entity_id = pg_temp.tid('all day') and notification_type = 'task_due_reminder')
    = 'all day is due today.', 'A8 a date-only task is announced at 9:00 AM');
  perform public.process_task_due_alerts(pg_temp.at(v_day, '23:59'));
  perform pg_temp.check(pg_temp.alerts('all day') = 1, 'A9 it is not overdue on its own day');
  perform public.process_task_due_alerts(pg_temp.at(v_day + 1, '09:00'));
  perform pg_temp.check(pg_temp.alerts('all day', 'task_overdue') = 1, 'A10 it is the next morning');

  -- The job was down.
  perform pg_temp.make('late', 'owner', array['amy'], v_day, '15:00', array[1440]);
  perform public.process_task_due_alerts(pg_temp.at(v_day - 1, '16:30'));
  perform pg_temp.check(pg_temp.alerts('late') = 0, 'A11 a reminder over an hour late is dropped');
  perform public.process_task_due_alerts(pg_temp.at(v_day, '20:00'));
  perform pg_temp.check(pg_temp.alerts('late', 'task_overdue') = 1, 'A12 a late overdue alert is not');
  perform pg_temp.make('very late', 'owner', array['amy'], v_day, '15:00');
  perform public.process_task_due_alerts(pg_temp.at(v_day + 3, '20:00'));
  perform pg_temp.check(pg_temp.alerts('very late') = 0, 'A13 until it is a day old');

  perform pg_temp.make('past', 'owner', array['amy'], pg_temp.today() - 10, null, array[0]);
  perform pg_temp.check(not exists (select 1 from public.task_due_alerts where task_id = pg_temp.tid('past')),
    'A14 a date already long past schedules nothing');
end;
$$;

do $$
declare v_day date := pg_temp.today() + 5; v_before timestamptz; v_after timestamptz;
begin
  perform pg_temp.make('finished', 'amy', array['amy'], v_day, null, array[0]);
  perform pg_temp.finish('amy', pg_temp.tid('finished'));
  perform pg_temp.check(not exists (select 1 from public.task_due_alerts where task_id = pg_temp.tid('finished')),
    'A15 a finished task has no alerts');
  perform pg_temp.act('amy');
  perform public.reopen_workspace_task(pg_temp.tid('finished'));
  perform pg_temp.unact();
  select next_at into v_before from public.task_due_alerts where task_id = pg_temp.tid('finished');
  perform pg_temp.check(v_before = pg_temp.at(v_day, '09:00'), 'A16 reopening brings them back');

  -- Marks the row, so a needless reschedule would show.
  update public.task_due_alerts set checked_through = now() - interval '5 minutes'
    where task_id = pg_temp.tid('finished');
  perform pg_temp.act('amy');
  perform public.start_workspace_task(pg_temp.tid('finished'));
  update public.workspace_tasks set title = 'finished' where id = pg_temp.tid('finished');
  perform pg_temp.unact();
  perform pg_temp.check((select checked_through from public.task_due_alerts
    where task_id = pg_temp.tid('finished')) = now() - interval '5 minutes',
    'A17 starting or renaming a task leaves its alerts alone');

  update public.workspaces set timezone = 'UTC' where id = pg_temp.tid('ws');
  select next_at into v_after from public.task_due_alerts where task_id = pg_temp.tid('finished');
  perform pg_temp.check(v_after = (v_day + time '09:00') at time zone 'UTC',
    'A18 a new workspace timezone moves them');
  update public.workspaces set timezone = 'Asia/Karachi' where id = pg_temp.tid('ws');

  perform pg_temp.check(not has_table_privilege('authenticated', 'public.task_due_alerts', 'select')
    and not has_function_privilege('authenticated', 'public.process_task_due_alerts(timestamptz)', 'execute')
    and not has_function_privilege('authenticated', 'public.reschedule_task_due_alerts(uuid)', 'execute'),
    'A19 the scheduler is not reachable from the app');
end;
$$;

-- ── W: who is alerted ───────────────────────────────────────────────────────
do $$
declare v_day date := pg_temp.today() + 6;
begin
  perform pg_temp.make('pair', 'owner', array['amy', 'ben'], v_day, null, array[0]);
  perform pg_temp.finish('amy', pg_temp.tid('pair'));
  perform pg_temp.make('nobody', 'owner', '{}', v_day, null, array[0]);
  perform pg_temp.make('muted', 'owner', array['ben'], v_day, null, array[0]);
  perform public.process_task_due_alerts(pg_temp.at(v_day, '09:00'));
  perform pg_temp.check((select array_agg(user_id) from public.notifications
      where entity_id = pg_temp.tid('pair') and notification_type = 'task_due_reminder')
    = array[pg_temp.tid('ben')], 'W1 only whoever still has work to do');
  perform pg_temp.check((select array_agg(user_id) from public.notifications
      where entity_id = pg_temp.tid('nobody') and notification_type = 'task_due_reminder')
    = array[pg_temp.tid('owner')], 'W2 the creator when nobody is assigned');

  perform pg_temp.act('ben');
  insert into public.user_notification_preferences (user_id, preference_key, enabled)
    values (pg_temp.tid('ben'), 'task_due', false);
  perform pg_temp.unact();
  perform public.process_task_due_alerts(pg_temp.at(v_day + 1, '09:00'));
  perform pg_temp.check(pg_temp.alerts('muted', 'task_overdue') = 0, 'W3 someone who switched them off gets none');
  perform pg_temp.check(pg_temp.alerts('nobody', 'task_overdue') = 1, 'W4 and nobody else is affected');
end;
$$;

-- ── V: saved views ──────────────────────────────────────────────────────────
do $$
declare v_view uuid; v_seen bigint;
begin
  perform pg_temp.act('amy');
  insert into public.task_views (workspace_id, name, filters)
    values (pg_temp.tid('ws'), 'My urgent', '{"priorities":["urgent"]}') returning id into v_view;
  perform pg_temp.unact();
  insert into t_ids values ('view', v_view);
  perform pg_temp.act('ben');
  select count(*) into v_seen from public.task_views;
  perform pg_temp.unact();
  perform pg_temp.check(v_seen = 0, 'V1 a view is private at first');
  perform pg_temp.check(pg_temp.refused('owner', format('delete from public.task_views where id = %L', v_view)),
    'V2 even from the owner');
  perform pg_temp.act('amy');
  update public.task_views set shared = true where id = v_view;
  perform pg_temp.unact();
  perform pg_temp.act('ben');
  select count(*) into v_seen from public.task_views;
  perform pg_temp.unact();
  perform pg_temp.check(v_seen = 1, 'V3 sharing it shows it to the workspace');
  perform pg_temp.act('out');
  select count(*) into v_seen from public.task_views;
  perform pg_temp.unact();
  perform pg_temp.check(v_seen = 0, 'V4 and to nobody outside it');
end;
$$;

select pg_temp.check(pg_temp.refused('ben', format(
  'update public.task_views set name = %L where id = %L', 'x', pg_temp.tid('view'))),
  'V5 only its creator changes it');
select pg_temp.check(pg_temp.refused('ben', format(
  'delete from public.task_views where id = %L', pg_temp.tid('view'))), 'V6 a member cannot delete it');
select pg_temp.check(pg_temp.refused('ben', format(
  'insert into public.task_views (workspace_id, created_by, name, filters) values (%L, %L, %L, %L)',
  pg_temp.tid('ws'), pg_temp.tid('amy'), 'x', '{}')), 'V7 nobody saves a view as someone else');
select pg_temp.check(pg_temp.refused('ben', format(
  'insert into public.task_views (workspace_id, name, filters) values (%L, %L, %L)',
  pg_temp.tid('ws'), 'x', '[]')), 'V8 filters must be an object');
select pg_temp.check(not pg_temp.refused('owner', format(
  'delete from public.task_views where id = %L', pg_temp.tid('view'))), 'V9 the owner can delete a shared one');

rollback;
