-- Manual verification for migration 20261225130000_planning.sql.
--
--   B   time blocks: owner only, limits, what finishing and leaving do
--   N   private notes: owner only, what leaving and deleting do
--   Q   back to To do: who, the timer, a shared task
--   M   My Work: what is listed, and what is not
--   S   search: words, plain text, order, limit, whose
--   T   templates: what is kept, who manages them, creating from one
--
-- Every check raises on failure (`is not true`, so a NULL fails too).

begin;
create temp table t_ids (name text primary key, id uuid);
grant select, insert, update on t_ids to public;

do $$
declare
  v_owner uuid := gen_random_uuid();
  v_amy uuid := gen_random_uuid();
  v_ben uuid := gen_random_uuid();
  v_former uuid := gen_random_uuid();
  v_out uuid := gen_random_uuid();
  v_ws uuid;
  v_other uuid;
begin
  insert into auth.users (id, email) values
    (v_owner, 'p3.owner@example.com'), (v_amy, 'p3.amy@example.com'),
    (v_ben, 'p3.ben@example.com'), (v_former, 'p3.former@example.com'),
    (v_out, 'p3.outsider@example.com');
  insert into public.workspaces (name, owner_id, timezone)
    values ('Acme', v_owner, 'Asia/Karachi') returning id into v_ws;
  insert into public.workspaces (name, owner_id, timezone)
    values ('Elsewhere', v_out, 'UTC') returning id into v_other;
  insert into public.workspace_members (workspace_id, user_id, role) values
    (v_ws, v_amy, 'member'), (v_ws, v_ben, 'member'), (v_ws, v_former, 'member');
  insert into t_ids values ('owner', v_owner), ('amy', v_amy), ('ben', v_ben),
    ('former', v_former), ('out', v_out), ('ws', v_ws), ('other', v_other);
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
end;
$$;

-- Become someone ('' = signed out).
create or replace function pg_temp.act(p_name text)
returns void language plpgsql as $$
begin
  perform set_config('ontask.timer_write', '', true);
  perform set_config('ontask.defer_task_created_event', '', true);
  if p_name = '' then
    perform set_config('request.jwt.claims', '{"role":"anon"}', true);
    set local role anon;
  else
    perform set_config('request.jwt.claims',
      json_build_object('sub', pg_temp.tid(p_name), 'role', 'authenticated')::text, true);
    set local role authenticated;
  end if;
end;
$$;

-- The statement has to be refused.
create or replace function pg_temp.refused(p_sql text, p_label text)
returns void language plpgsql as $$
begin
  begin
    execute p_sql;
  exception
    when insufficient_privilege or check_violation or raise_exception
      or invalid_parameter_value or object_not_in_prerequisite_state then return;
  end;
  raise exception 'CHECK FAILED: allowed, %', p_label;
end;
$$;

-- How many rows a statement touched.
create or replace function pg_temp.touched(p_sql text)
returns integer language plpgsql as $$
declare v_count integer;
begin
  execute p_sql;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

create or replace function pg_temp.add_task(
  p_name text, p_title text, p_people text[] default '{}', p_goal text default null,
  p_ws text default 'ws', p_parent text default null
)
returns void language plpgsql as $$
declare v_id uuid := gen_random_uuid();
begin
  perform public.create_workspace_task_with_collaborators(
    v_id, pg_temp.tid(p_ws), pg_temp.tid(p_parent), pg_temp.tid(p_goal), null, p_title,
    null, 3600, null, null,
    array(select pg_temp.tid(p) from unnest(p_people) p));
  insert into t_ids values (p_name, v_id);
end;
$$;

grant execute on all functions in schema pg_temp to public;

-- ── setup: tasks ────────────────────────────────────────────────────────────
select pg_temp.act('owner');
insert into t_ids values ('goal', gen_random_uuid()), ('old_goal', gen_random_uuid());
insert into public.goals (id, workspace_id, name, created_by, target_date) values
  (pg_temp.tid('goal'), pg_temp.tid('ws'), 'Launch site', pg_temp.tid('owner'), current_date + 20),
  (pg_temp.tid('old_goal'), pg_temp.tid('ws'), 'Old launch', pg_temp.tid('owner'), null);
select pg_temp.add_task('shared', 'Fix login error', '{amy,ben}');
select pg_temp.add_task('amys', 'Amy writes the 100% plan', '{amy}');
select pg_temp.add_task('open', 'Anyone can take this');
select pg_temp.add_task('blocker', 'Choose hosting', '{ben}', 'goal');
select pg_temp.add_task('waiting', 'Deploy', '{amy}', 'goal');
select pg_temp.add_task('parent', 'Write pages', '{amy}', 'goal');
select pg_temp.add_task('child', 'Home page', '{amy}', 'goal', 'ws', 'parent');
select pg_temp.add_task('archived', 'In an archived goal', '{amy}', 'old_goal');
reset role;
insert into public.task_dependencies (workspace_id, goal_id, blocking_task_id, blocked_task_id, created_by)
  values (pg_temp.tid('ws'), pg_temp.tid('goal'), pg_temp.tid('blocker'), pg_temp.tid('waiting'), pg_temp.tid('owner'));
select pg_temp.act('owner');
update public.goals set status = 'archived' where id = pg_temp.tid('old_goal');

-- ── B: time blocks ──────────────────────────────────────────────────────────
select pg_temp.act('amy');
insert into public.time_blocks (task_id, starts_at, ends_at) values
  (pg_temp.tid('shared'), now() - interval '2 hours', now() - interval '1 hour'),
  (pg_temp.tid('shared'), now() + interval '1 hour', now() + interval '2 hours'),
  (pg_temp.tid('amys'), now() + interval '3 hours', now() + interval '4 hours');
insert into public.time_blocks (title, starts_at, ends_at)
  values ('Deep work', now() + interval '1 hour', now() + interval '2 hours');
select pg_temp.check((select count(*) = 4 from public.time_blocks), 'B1 amy sees her four blocks');
select pg_temp.check((select bool_and(user_id = pg_temp.tid('amy')) from public.time_blocks), 'B2 they are hers');

select pg_temp.refused($q$insert into public.time_blocks (starts_at, ends_at) values (now(), now() + interval '1 hour')$q$, 'B3 a block about nothing');
select pg_temp.refused($q$insert into public.time_blocks (title, starts_at, ends_at) values ('x', now(), now() + interval '10 minutes')$q$, 'B4 a ten-minute block');
select pg_temp.refused($q$insert into public.time_blocks (title, starts_at, ends_at) values ('x', now(), now() - interval '1 hour')$q$, 'B5 a block that ends first');
select pg_temp.refused($q$insert into public.time_blocks (title, starts_at, ends_at) values ('x', now(), now() + interval '25 hours')$q$, 'B6 a block over a day');
select pg_temp.refused(format($q$insert into public.time_blocks (user_id, title, starts_at, ends_at) values (%L, 'x', now(), now() + interval '1 hour')$q$, pg_temp.tid('ben')), 'B7 a block for someone else');
select pg_temp.refused($q$update public.time_blocks set user_id = gen_random_uuid()$q$, 'B8 giving a block away');
select pg_temp.refused(format('update public.time_blocks set task_id = %L', pg_temp.tid('open')), 'B8b moving a block to another task');
select pg_temp.check(pg_temp.touched($q$update public.time_blocks set ends_at = ends_at + interval '15 minutes'$q$) = 4, 'B9 resizing her own');

select pg_temp.act('owner');
select pg_temp.check((select count(*) = 0 from public.time_blocks), 'B10 the workspace owner sees none');
select pg_temp.check(pg_temp.touched($q$update public.time_blocks set title = 'seen'$q$) = 0, 'B11 nor changes any');
select pg_temp.check(pg_temp.touched($q$delete from public.time_blocks$q$) = 0, 'B12 nor deletes any');
select pg_temp.act('ben');
select pg_temp.check((select count(*) = 0 from public.time_blocks), 'B13 nor does a colleague on the same task');
insert into public.time_blocks (task_id, starts_at, ends_at)
  values (pg_temp.tid('shared'), now() + interval '1 hour', now() + interval '2 hours');
select pg_temp.act('out');
select pg_temp.refused(format($q$insert into public.time_blocks (task_id, starts_at, ends_at) values (%L, now(), now() + interval '1 hour')$q$, pg_temp.tid('shared')), 'B14 an outsider planning a task they cannot see');
select pg_temp.act('');
select pg_temp.refused($q$select * from public.time_blocks$q$, 'B15 a signed-out visitor reading blocks');
select pg_temp.refused($q$insert into public.time_blocks (title, starts_at, ends_at) values ('x', now(), now() + interval '1 hour')$q$, 'B16 a signed-out visitor adding one');

select pg_temp.act('amy');
select public.complete_workspace_task(pg_temp.tid('shared'));
select pg_temp.check((select count(*) = 1 from public.time_blocks where task_id = pg_temp.tid('shared')), 'B17 finishing her part frees the later block and keeps the past one');
select pg_temp.check((select count(*) = 2 from public.time_blocks where task_id is distinct from pg_temp.tid('shared')), 'B18 her other blocks stay');
select pg_temp.act('ben');
select pg_temp.check((select count(*) = 1 from public.time_blocks), 'B19 the colleague still working keeps his');
-- Someone who planned a task without being on it.
select pg_temp.act('owner');
insert into public.time_blocks (task_id, starts_at, ends_at)
  values (pg_temp.tid('shared'), now() + interval '1 hour', now() + interval '2 hours');
select pg_temp.act('ben');
select public.complete_workspace_task(pg_temp.tid('shared'));
select pg_temp.act('owner');
select pg_temp.check((select count(*) = 0 from public.time_blocks), 'B20 the task being done frees everyone''s later blocks');

-- ── N: private notes ────────────────────────────────────────────────────────
select pg_temp.act('amy');
insert into public.private_notes (task_id, content) values (pg_temp.tid('amys'), 'ask about the budget');
insert into public.private_notes (content) values ('buy milk');
select pg_temp.check((select count(*) = 2 from public.private_notes), 'N1 amy sees her two notes');
select pg_temp.refused($q$insert into public.private_notes (content) values ('   ')$q$, 'N2 an empty note');
select pg_temp.refused(format($q$insert into public.private_notes (user_id, content) values (%L, 'hi')$q$, pg_temp.tid('ben')), 'N3 a note in someone else''s name');
select pg_temp.refused(format($q$update public.private_notes set task_id = %L$q$, pg_temp.tid('open')), 'N4 moving a note to another task');
select pg_temp.check(pg_temp.touched($q$update public.private_notes set content = 'buy oat milk' where task_id is null$q$) = 1, 'N5 editing her own');
select pg_temp.act('owner');
select pg_temp.check((select count(*) = 0 from public.private_notes), 'N6 the workspace owner sees none');
select pg_temp.check(pg_temp.touched($q$update public.private_notes set content = 'seen'$q$) = 0, 'N7 nor changes any');
select pg_temp.check(pg_temp.touched($q$delete from public.private_notes$q$) = 0, 'N8 nor deletes any');
select pg_temp.check((select count(*) = 0 from public.task_events where metadata::text ilike '%budget%'), 'N9 nothing in the activity');
select pg_temp.act('out');
select pg_temp.refused(format($q$insert into public.private_notes (task_id, content) values (%L, 'hi')$q$, pg_temp.tid('amys')), 'N10 an outsider noting a task they cannot see');
select pg_temp.act('');
select pg_temp.refused($q$select * from public.private_notes$q$, 'N11 a signed-out visitor reading notes');

select pg_temp.act('former');
insert into public.private_notes (task_id, content) values (pg_temp.tid('open'), 'about the task');
insert into public.private_notes (content) values ('my own');
insert into public.time_blocks (task_id, starts_at, ends_at)
  values (pg_temp.tid('open'), now() - interval '2 hours', now() - interval '1 hour');
insert into public.time_blocks (title, starts_at, ends_at)
  values ('Lunch', now(), now() + interval '1 hour');
select pg_temp.act('owner');
delete from public.workspace_members where user_id = pg_temp.tid('former') and workspace_id = pg_temp.tid('ws');
select pg_temp.act('former');
select pg_temp.check((select array_agg(content) = '{my own}' from public.private_notes), 'N12 leaving deletes the notes on that workspace''s tasks only');
select pg_temp.check((select array_agg(title) = '{Lunch}' from public.time_blocks), 'N13 and the blocks');
select pg_temp.refused(format($q$insert into public.private_notes (task_id, content) values (%L, 'hi')$q$, pg_temp.tid('open')), 'N14 a former member noting a task');
select pg_temp.act('amy');
select pg_temp.check((select count(*) = 2 from public.private_notes), 'N15 someone else leaving changes nothing for amy');

-- ── Q: back to To do ────────────────────────────────────────────────────────
select pg_temp.act('owner');
select pg_temp.add_task('duo', 'Two on this', '{amy,ben}');
select pg_temp.act('amy');
select public.start_workspace_task(pg_temp.tid('duo'));
reset role;
update public.task_time_entries set started_at = now() - interval '10 minutes'
  where task_id = pg_temp.tid('duo') and ended_at is null;
select pg_temp.act('owner');
select pg_temp.refused(format('select public.return_workspace_task_to_queue(%L)', pg_temp.tid('duo')), 'Q1 the owner stopping it for amy');
select pg_temp.act('out');
select pg_temp.refused(format('select public.return_workspace_task_to_queue(%L)', pg_temp.tid('duo')), 'Q2 an outsider');
select pg_temp.act('');
select pg_temp.refused(format('select public.return_workspace_task_to_queue(%L)', pg_temp.tid('duo')), 'Q3 a signed-out visitor');
select pg_temp.act('ben');
select public.start_workspace_task(pg_temp.tid('duo'));
select pg_temp.act('amy');
select pg_temp.check((select r.status = 'working' and r.actual_seconds = 600 from public.return_workspace_task_to_queue(pg_temp.tid('duo')) r), 'Q4 ben still works on it; amy''s ten minutes are kept');
select pg_temp.check((select participation_status = 'queued' and started_at is null from public.task_collaborators where task_id = pg_temp.tid('duo') and user_id = pg_temp.tid('amy')), 'Q5 her part is back in the queue');
select pg_temp.check((select count(*) = 1 from public.task_events where task_id = pg_temp.tid('duo') and event_type = 'paused'), 'Q6 logged once, as a pause');
select public.return_workspace_task_to_queue(pg_temp.tid('duo'));
select pg_temp.check((select count(*) = 1 from public.task_events where task_id = pg_temp.tid('duo') and event_type = 'paused'), 'Q7 doing it again is not news');
select pg_temp.act('ben');
select pg_temp.check((select r.status = 'queued' and r.started_at is null from public.return_workspace_task_to_queue(pg_temp.tid('duo')) r), 'Q8 the last one moves the card');
select public.complete_workspace_task(pg_temp.tid('duo'));
do $$ begin
  perform public.return_workspace_task_to_queue(pg_temp.tid('duo'));
  raise exception 'CHECK FAILED: Q9 his part is finished';
exception when object_not_in_prerequisite_state then
  perform pg_temp.check(sqlerrm like 'this task is finished%', 'Q9 says why');
end $$;
reset role;
select pg_temp.check((select count(*) = 0 from public.task_time_entries where task_id = pg_temp.tid('duo') and ended_at is null), 'Q10 no timer left running');
select pg_temp.act('amy');
select public.start_workspace_task(pg_temp.tid('amys'));
select public.pause_workspace_task(pg_temp.tid('amys'));
select pg_temp.check((select r.status = 'queued' from public.return_workspace_task_to_queue(pg_temp.tid('amys')) r), 'Q11 a paused task goes back too');

-- ── M: My Work ──────────────────────────────────────────────────────────────
create or replace function pg_temp.my_titles() returns text language sql as $$
  select string_agg((task).title, ', ' order by (task).title) from public.list_my_work() $$;
grant execute on function pg_temp.my_titles() to public;
select pg_temp.act('amy');
select pg_temp.check(pg_temp.my_titles() = 'Amy writes the 100% plan, Deploy, Home page, Two on this, Write pages', 'M1 amy''s open tasks: not the finished one, the unassigned one or the archived Goal''s; got ' || pg_temp.my_titles());
select pg_temp.check((select waiting_on -> 0 ->> 'title' = 'Choose hosting' and goal_name = 'Launch site' and workspace_name = 'Acme' and workspace_timezone = 'Asia/Karachi' from public.list_my_work() where (task).title = 'Deploy'), 'M2 what it waits on, and where it is');
select pg_temp.check((select subtasks = 1 and open_subtasks = 1 from public.list_my_work() where (task).title = 'Write pages'), 'M3 a task counts its subtasks');
savepoint before_child_done;
select public.complete_workspace_task(pg_temp.tid('child'));
select pg_temp.check((select subtasks = 1 and open_subtasks = 0 from public.list_my_work() where (task).title = 'Write pages'), 'M3 and which of them are open');
rollback to before_child_done;
select pg_temp.check((select parent_title = 'Write pages' and subtasks = 0 from public.list_my_work() where (task).title = 'Home page'), 'M4 a subtask names its parent');
select pg_temp.check((select jsonb_array_length(people) = 2 and people @> jsonb_build_array(jsonb_build_object('email', 'p3.ben@example.com', 'participation_status', 'completed')) from public.list_my_work() where (task).title = 'Two on this'), 'M5 each person''s state');
select pg_temp.act('ben');
select pg_temp.check(pg_temp.my_titles() = 'Choose hosting', 'M6 a task whose part he finished is not waiting for ben');
select pg_temp.act('owner');
select pg_temp.check(pg_temp.my_titles() is null, 'M7 the owner is on none of them');
select pg_temp.act('out');
select pg_temp.check(pg_temp.my_titles() is null, 'M8 nor is an outsider');
insert into t_ids select 'personal', (public.ensure_personal_workspace()).id;
select pg_temp.add_task('mine', 'Call mum', '{}', null, 'personal');
select pg_temp.add_task('not_mine', 'Unassigned at Elsewhere', '{}', null, 'other');
select pg_temp.check(pg_temp.my_titles() = 'Call mum', 'M9 an unassigned task counts in your own Personal Workspace only');
select public.complete_workspace_task(pg_temp.tid('mine'));
select pg_temp.check(pg_temp.my_titles() is null, 'M10 until it is done');
-- One finished before tasks kept a list of people.
select pg_temp.add_task('legacy', 'Finished long ago', '{}', null, 'personal');
reset role;
select set_config('ontask.timer_write', 'on', true);
update public.workspace_tasks set status = 'completed', completed_at = now() where id = pg_temp.tid('legacy');
select pg_temp.act('out');
select pg_temp.check(pg_temp.my_titles() is null, 'M10b however it was finished');
select pg_temp.act('');
select pg_temp.refused('select * from public.list_my_work()', 'M11 a signed-out visitor');

-- ── S: search ───────────────────────────────────────────────────────────────
create or replace function pg_temp.found(p_query text) returns text language sql as $$
  select string_agg(kind || ':' || title, ', ' order by n)
  from public.search_my_workspaces(p_query) with ordinality
    as r(kind, id, title, status, goal_id, goal_name, workspace_id, workspace_name, workspace_slug, workspace_type, workspace_accent, n) $$;
grant execute on function pg_temp.found(text) to public;
select pg_temp.act('amy');
insert into public.ideas (workspace_id, title, created_by) values (pg_temp.tid('ws'), 'Relaunch party', pg_temp.tid('amy'));
insert into t_ids select 'event', public.create_workspace_event(
  p_workspace_id => pg_temp.tid('ws'), p_scope => 'personal', p_title => 'Launch dentist',
  p_description => null, p_starts_on => current_date + 3, p_start_time => '09:00',
  p_timezone => 'UTC', p_duration_minutes => null, p_recurrence => 'none',
  p_reminder_offsets => '{15}', p_audience => null, p_audience_user_ids => null,
  p_daily_update_prompt => false);
select pg_temp.check(pg_temp.found('LAUNCH') like 'event:Launch dentist, goal:Launch site, %idea:Relaunch party'
  or pg_temp.found('LAUNCH') like 'goal:Launch site, event:Launch dentist, %idea:Relaunch party', 'S1 any case; the ones that start with it first; got ' || pg_temp.found('LAUNCH'));
select pg_temp.check(pg_temp.found('error fix') = 'task:Fix login error', 'S2 words in any order');
select pg_temp.check(pg_temp.found('0% p') = 'task:Amy writes the 100% plan', 'S3 a percent sign is a percent sign');
select pg_temp.check(pg_temp.found('%') = 'task:Amy writes the 100% plan', 'S4 alone too');
select pg_temp.check(pg_temp.found('_') is null and pg_temp.found('\') is null, 'S5 so are the others');
select pg_temp.check(pg_temp.found('nothing like this') is null, 'S6 no match, no rows');
select pg_temp.check((select count(*) between 10 and 20 from public.search_my_workspaces()), 'S7 with no query, recent items');
select pg_temp.check((select count(*) = 2 from public.search_my_workspaces('', 2)), 'S8 the limit');
select pg_temp.check((select count(*) = 1 from public.search_my_workspaces('', -5)), 'S9 a silly limit');
reset role;
insert into public.workspace_tasks (workspace_id, title, status, created_by, completed_at, completed_cleared_at) values
  (pg_temp.tid('ws'), 'Zebra done', 'completed', pg_temp.tid('amy'), now(), null),
  (pg_temp.tid('ws'), 'Zebra cleared', 'completed', pg_temp.tid('amy'), now(), now());
select pg_temp.act('amy');
select pg_temp.check(pg_temp.found('zebra') = 'task:Zebra done', 'S9b a finished task until it is cleared');
select pg_temp.act('ben');
select pg_temp.check(pg_temp.found('dentist') is null, 'S10 amy''s personal event is amy''s');
select pg_temp.act('out');
select pg_temp.check(pg_temp.found('launch') is null, 'S11 an outsider finds nothing');
select pg_temp.act('former');
select pg_temp.check(pg_temp.found('launch') is null, 'S12 nor does a former member');
select pg_temp.act('');
select pg_temp.refused($q$select * from public.search_my_workspaces('launch')$q$, 'S13 a signed-out visitor');

-- ── E: my events ────────────────────────────────────────────────────────────
create or replace function pg_temp.my_events() returns text language sql as $$
  select string_agg(title, ', ' order by title) from public.list_my_events() $$;
grant execute on function pg_temp.my_events() to public;
create or replace function pg_temp.add_event(p_key text, p_title text, p_selected text[]) returns void
language sql as $$
  insert into t_ids select p_key, public.create_workspace_event(
    p_workspace_id => pg_temp.tid('ws'), p_scope => 'workspace', p_title => p_title,
    p_description => null, p_starts_on => current_date + 2, p_start_time => '09:00',
    p_timezone => 'UTC', p_duration_minutes => 30, p_recurrence => 'none', p_reminder_offsets => '{}',
    p_audience => case when p_selected is null then 'everyone' else 'selected' end,
    p_audience_user_ids => array(select pg_temp.tid(u) from unnest(p_selected) u),
    p_daily_update_prompt => false) $$;
grant execute on function pg_temp.add_event(text, text, text[]) to public;
select pg_temp.act('owner');
select pg_temp.add_event('kickoff', 'Kickoff', null);
select pg_temp.add_event('review', 'Review', '{ben}');
select pg_temp.act('amy');
select public.ensure_personal_workspace();
select pg_temp.check(pg_temp.my_events() = 'Kickoff, Launch dentist', 'E1 the ones for everyone and her own, once each; got ' || pg_temp.my_events());
select pg_temp.check((select workspace_name = 'Acme' and duration_minutes = 30 and starts_on = current_date + 2 from public.list_my_events() where title = 'Kickoff'), 'E2 where and when');
select pg_temp.act('ben');
select pg_temp.check(pg_temp.my_events() = 'Kickoff, Review', 'E3 the ones he is invited to, not amy''s own');
select pg_temp.act('out');
select pg_temp.check(pg_temp.my_events() is null, 'E4 none for an outsider');
select pg_temp.act('former');
select pg_temp.check(pg_temp.my_events() is null, 'E5 nor for a former member');
select pg_temp.act('');
select pg_temp.refused('select * from public.list_my_events()', 'E6 a signed-out visitor');
savepoint before_events_off;
select pg_temp.act('owner');
select public.cancel_workspace_event(pg_temp.tid('kickoff'));
select pg_temp.act('ben');
select pg_temp.check(pg_temp.my_events() = 'Review', 'E7 not a cancelled one');
select pg_temp.act('owner');
update public.workspaces set events_enabled = false where id = pg_temp.tid('ws');
select pg_temp.act('ben');
select pg_temp.check(pg_temp.my_events() is null, 'E8 none of a workspace that turned Events off');
select pg_temp.act('owner');
rollback to before_events_off;
select pg_temp.act('owner');
do $$ begin
  for i in 1..25 loop
    insert into public.ideas (workspace_id, title, created_by) values (pg_temp.tid('ws'), 'Bulk ' || i, pg_temp.tid('owner'));
  end loop;
end $$;
select pg_temp.check((select count(*) = 20 from public.search_my_workspaces('bulk', 500)), 'S14 never more than twenty');

-- ── T: templates ────────────────────────────────────────────────────────────
insert into public.workspace_labels (workspace_id, name, color) values
  (pg_temp.tid('ws'), 'Web', 'blue'), (pg_temp.tid('ws'), 'Soon gone', 'red');
reset role;
-- Created ten days ago, so "days after it is created" is not "days from today".
update public.goals set created_at = now() - interval '10 days', description = 'Everything for launch day'
  where id = pg_temp.tid('goal');
update public.workspace_tasks set created_at = now() - interval '10 days'
  where id in (pg_temp.tid('waiting'), pg_temp.tid('amys'));
select pg_temp.act('owner');
update public.workspace_tasks set priority = 'high', due_on = (now() at time zone 'Asia/Karachi')::date - 7,
    due_time = '15:00', reminder_offsets = '{60}', description = 'Push the button',
    label_ids = array(select id from public.workspace_labels where workspace_id = pg_temp.tid('ws'))
  where id in (pg_temp.tid('waiting'), pg_temp.tid('amys'));
-- A repeating line of the plan that has already come round once.
update public.workspace_tasks set due_on = current_date, recurrence = 'daily' where id = pg_temp.tid('blocker');
select pg_temp.act('ben');
select public.complete_workspace_task(pg_temp.tid('blocker'));

select pg_temp.act('amy');
insert into t_ids select 'task_tpl', (public.save_as_template('  ', pg_temp.tid('amys'))).id;
insert into t_ids select 'goal_tpl', (public.save_as_template(' Site launch ', null, pg_temp.tid('goal'))).id;
select pg_temp.check((select name = 'Amy writes the 100% plan' and kind = 'task' and created_by = pg_temp.tid('amy')
    and content @> '{"description":"Push the button","planned_seconds":3600,"priority":"high","due_in_days":3,"due_time":"15:00:00","reminder_offsets":[60]}'
    and jsonb_array_length(content -> 'label_ids') = 2
  from public.task_templates where id = pg_temp.tid('task_tpl')), 'T1 what a task template keeps');
select pg_temp.check((select not (content::text ~ 'assigned|status|actual|started|p3\.') from public.task_templates where id = pg_temp.tid('task_tpl')), 'T2 and nothing about people or progress');
select pg_temp.check((select name = 'Site launch' and (content ->> 'target_in_days')::int between 29 and 31
    and jsonb_array_length(content -> 'tasks') = 3
  from public.task_templates where id = pg_temp.tid('goal_tpl')), 'T3 a Goal template, the repeating task once');
select pg_temp.refused($q$select public.save_as_template('x')$q$, 'T4 a template of nothing');
select pg_temp.refused(format('select public.save_as_template(null, %L, %L)', pg_temp.tid('amys'), pg_temp.tid('goal')), 'T5 a template of two things');
select pg_temp.refused(format($q$insert into public.task_templates (workspace_id, kind, name, content) values (%L, 'task', 'x', '{}')$q$, pg_temp.tid('ws')), 'T6 writing the table directly');
select pg_temp.refused($q$update public.task_templates set content = '{}'$q$, 'T7 changing what a template holds');

select pg_temp.act('ben');
select pg_temp.check((select count(*) = 2 from public.task_templates), 'T8 every member can use them');
select pg_temp.check(pg_temp.touched($q$update public.task_templates set name = 'Mine now'$q$) = 0, 'T9 but not rename someone else''s');
select pg_temp.check(pg_temp.touched($q$delete from public.task_templates$q$) = 0, 'T10 or delete it');
select pg_temp.act('out');
select pg_temp.check((select count(*) = 0 from public.task_templates), 'T11 an outsider sees none');
select pg_temp.refused(format('select public.create_goal_from_template(%L)', pg_temp.tid('goal_tpl')), 'T12 nor uses one');
select pg_temp.refused(format('select public.save_as_template(null, %L)', pg_temp.tid('amys')), 'T13 nor makes one of a task they cannot see');
select pg_temp.act('former');
select pg_temp.refused(format('select public.create_goal_from_template(%L)', pg_temp.tid('goal_tpl')), 'T14 a former member');
select pg_temp.act('');
select pg_temp.refused('select * from public.task_templates', 'T15 a signed-out visitor');
select pg_temp.refused(format('select public.create_goal_from_template(%L)', pg_temp.tid('goal_tpl')), 'T16 using one');

select pg_temp.act('owner');
select pg_temp.check(pg_temp.touched($q$delete from public.workspace_labels where name = 'Soon gone'$q$) = 1, 'T17 (a label is deleted meanwhile)');
select pg_temp.act('ben');
insert into t_ids select 'made', public.create_goal_from_template(pg_temp.tid('goal_tpl'), 'Second launch');
select pg_temp.check(coalesce(current_setting('ontask.defer_task_created_event', true), '') = '', 'T17b logging is back on');
select pg_temp.refused(format('select public.create_goal_from_template(%L)', pg_temp.tid('task_tpl')), 'T18 a Goal from a task template');
select pg_temp.check((select name = 'Second launch' and description = 'Everything for launch day' and created_by = pg_temp.tid('ben')
    and status = 'active' and target_date - (now() at time zone 'Asia/Karachi')::date between 29 and 31
  from public.goals where id = pg_temp.tid('made')), 'T19 the Goal, dated from today');
select pg_temp.check((select string_agg(title, ', ' order by position) from public.workspace_tasks where goal_id = pg_temp.tid('made') and parent_task_id is null) = 'Deploy, Write pages, Choose hosting', 'T20 its tasks in order');
select pg_temp.check((select c.title = 'Home page' from public.workspace_tasks c join public.workspace_tasks p on p.id = c.parent_task_id where p.goal_id = pg_temp.tid('made') and p.title = 'Write pages'), 'T21 the subtask under its parent');
select pg_temp.check((select priority = 'high' and due_time = '15:00' and reminder_offsets = '{60}' and planned_seconds = 3600
    and due_on = (now() at time zone 'Asia/Karachi')::date + 3 and cardinality(label_ids) = 1
    and assigned_to is null and status = 'queued' and actual_seconds = 0
  from public.workspace_tasks where goal_id = pg_temp.tid('made') and title = 'Deploy'), 'T22 the plan, the label that still exists, nobody and no progress');
select pg_temp.check((select array_agg(event_type) = '{goal_created}' from public.task_events where goal_id = pg_temp.tid('made')), 'T23 logged once, as one new Goal');
select pg_temp.add_task('after', 'Added afterwards', '{}', 'made');
select pg_temp.check((select count(*) = 1 from public.task_events where task_id = pg_temp.tid('after')), 'T24 later tasks are logged as usual');

select pg_temp.act('amy');
select pg_temp.check(pg_temp.touched(format($q$update public.task_templates set name = 'Renamed' where id = %L$q$, pg_temp.tid('task_tpl'))) = 1, 'T25 its author renames it');
select pg_temp.act('owner');
select pg_temp.check(pg_temp.touched(format('delete from public.task_templates where id = %L', pg_temp.tid('task_tpl'))) = 1, 'T26 the workspace owner deletes it');
delete from public.workspace_members where user_id = pg_temp.tid('amy') and workspace_id = pg_temp.tid('ws');
select pg_temp.check((select count(*) = 1 from public.task_templates), 'T27 a template outlives its author''s membership');
select pg_temp.act('amy');
select pg_temp.check(pg_temp.touched('delete from public.task_templates') = 0, 'T28 who can no longer manage it');

-- ── nothing internal is callable ────────────────────────────────────────────
reset role;
select pg_temp.check((select count(*) = 0 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname in ('insert_template_task', 'task_template_content',
    'free_time_blocks_of_finished_part', 'free_time_blocks_of_finished_task', 'remove_planning_of_former_member')
  and (has_function_privilege('authenticated', p.oid, 'execute') or has_function_privilege('anon', p.oid, 'execute'))), 'X1 helpers are not exposed');
select pg_temp.check((select count(*) = 0 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname in ('return_workspace_task_to_queue', 'list_my_work', 'list_my_events', 'search_my_workspaces',
    'save_as_template', 'create_goal_from_template', 'can_manage_task_template')
  and has_function_privilege('anon', p.oid, 'execute')), 'X2 nothing for signed-out visitors');

do $$ begin raise notice 'planning: all checks passed'; end; $$;
rollback;
