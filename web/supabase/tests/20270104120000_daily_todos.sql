-- Manual verification for migration 20270104120000_daily_todos.sql.
--
--   O   own todos: add for today and tomorrow, edit, finish, reorder, delete
--   P   nobody else can see or change them, and the day is not yours to set
--   R   a new day: what moves, what stays, twice, several days late
--   Z   everybody's own clock
--   A   opening the app starts the day too
--   T   the task made from a todo: whose, finished, reopened, deleted
--
-- Every check raises on failure (`is not true`, so a NULL fails too).

begin;
create temp table t_ids (name text primary key, id uuid);
grant select, insert, update on t_ids to public;

do $$
declare
  v_amy uuid := gen_random_uuid();
  v_ben uuid := gen_random_uuid();
  v_cat uuid := gen_random_uuid();
begin
  insert into auth.users (id, email) values
    (v_amy, 'dt.amy@example.com'), (v_ben, 'dt.ben@example.com'),
    (v_cat, 'dt.cat@example.com');
  insert into t_ids values ('amy', v_amy), ('ben', v_ben), ('cat', v_cat);
  perform public.create_personal_workspace_for(id, 'UTC') from t_ids;
  update public.workspaces set timezone = case owner_id
      when v_amy then 'Asia/Karachi' when v_ben then 'America/Los_Angeles'
      else 'Not/AZone' end
  where type = 'personal' and owner_id in (v_amy, v_ben, v_cat);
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

create or replace function pg_temp.act(p_name text)
returns void language plpgsql as $$
begin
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

create or replace function pg_temp.refused(p_sql text, p_label text)
returns void language plpgsql as $$
begin
  begin
    execute p_sql;
  exception
    when insufficient_privilege or check_violation then return;
  end;
  raise exception 'CHECK FAILED: allowed, %', p_label;
end;
$$;

create or replace function pg_temp.touched(p_sql text)
returns integer language plpgsql as $$
declare v_count integer;
begin
  execute p_sql;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- A todo of the person who is acting.
create or replace function pg_temp.add_todo(
  p_name text, p_day date, p_position double precision default 1
)
returns void language plpgsql as $$
declare v_id uuid := gen_random_uuid();
begin
  insert into public.daily_todos (id, title, todo_date, position)
    values (v_id, p_name, p_day, p_position);
  insert into t_ids values (p_name, v_id);
end;
$$;

-- The titles on somebody's day, in order.
create or replace function pg_temp.day(p_name text, p_day date)
returns text language sql as $$
  select coalesce(string_agg(title, ', ' order by position, created_at, id), '')
  from public.daily_todos where user_id = pg_temp.tid(p_name) and todo_date = p_day
$$;

grant execute on all functions in schema pg_temp to public;

-- ── O: your own ─────────────────────────────────────────────────────────────
-- 2026-03-02 is a Monday.
select pg_temp.act('amy');
select pg_temp.add_todo('Finish feature', '2026-03-02', 1);
select pg_temp.add_todo('Apply for jobs', '2026-03-02', 2);
select pg_temp.add_todo('Exercise', '2026-03-02', 3);
select pg_temp.add_todo('Call the bank', '2026-03-03', 1);

do $$
begin
  perform pg_temp.check(pg_temp.day('amy', '2026-03-02')
    = 'Finish feature, Apply for jobs, Exercise', 'O1 added for today');
  perform pg_temp.check(pg_temp.day('amy', '2026-03-03') = 'Call the bank',
    'O2 added for tomorrow');
  perform pg_temp.check((select user_id = pg_temp.tid('amy') from public.daily_todos
    where id = pg_temp.tid('Exercise')), 'O3 belongs to whoever adds it');

  perform pg_temp.check(pg_temp.touched(format(
    'update public.daily_todos set title = %L where id = %L', 'Exercise 30 min',
    pg_temp.tid('Exercise'))) = 1, 'O4 edited');
  perform pg_temp.refused(format('update public.daily_todos set title = %L where id = %L',
    '', pg_temp.tid('Exercise')), 'O5 an empty title');
  perform pg_temp.refused(format('update public.daily_todos set title = %L where id = %L',
    repeat('x', 301), pg_temp.tid('Exercise')), 'O6 a title without end');

  update public.daily_todos set completed_at = now() where id = pg_temp.tid('Apply for jobs');
  perform pg_temp.check((select completed_at is not null from public.daily_todos
    where id = pg_temp.tid('Apply for jobs')), 'O7 finished');
  update public.daily_todos set completed_at = null where id = pg_temp.tid('Apply for jobs');
  perform pg_temp.check((select completed_at is null from public.daily_todos
    where id = pg_temp.tid('Apply for jobs')), 'O8 not finished after all');

  perform public.reorder_daily_todos(array[pg_temp.tid('Exercise'),
    pg_temp.tid('Finish feature'), pg_temp.tid('Apply for jobs')]);
  perform pg_temp.check(pg_temp.day('amy', '2026-03-02')
    = 'Exercise 30 min, Finish feature, Apply for jobs', 'O9 reordered');
  perform public.reorder_daily_todos(array[pg_temp.tid('Finish feature'),
    pg_temp.tid('Apply for jobs'), pg_temp.tid('Exercise')]);

  perform pg_temp.add_todo('A mistake', '2026-03-02', 9);
  perform pg_temp.check(pg_temp.touched(format('delete from public.daily_todos where id = %L',
    pg_temp.tid('A mistake'))) = 1, 'O10 deleted');
  update public.daily_todos set completed_at = '2026-03-02 09:00Z'
    where id = pg_temp.tid('Finish feature');
end;
$$;

-- ── P: nobody else ──────────────────────────────────────────────────────────
do $$
begin
  perform pg_temp.refused(format(
    'insert into public.daily_todos (user_id, title, todo_date) values (%L, %L, %L)',
    pg_temp.tid('ben'), 'For Ben', '2026-03-02'), 'P1 adding for somebody else');
  perform pg_temp.refused(format('update public.daily_todos set todo_date = %L where id = %L',
    '2026-03-09', pg_temp.tid('Exercise')), 'P2 moving a todo by hand');
  perform pg_temp.refused(format('update public.daily_todos set carried_from = %L where id = %L',
    '{}', pg_temp.tid('Exercise')), 'P3 changing where it came from');
  perform pg_temp.refused('select public.roll_over_daily_todos()', 'P4 starting everybody''s day');
end;
$$;

select pg_temp.act('ben');
do $$
begin
  perform pg_temp.check((select count(*) = 0 from public.daily_todos), 'P5 reading them');
  perform pg_temp.check((select count(*) = 0 from public.open_daily_todos()), 'P6 opening them');
  perform pg_temp.check(pg_temp.touched(format(
    'update public.daily_todos set title = %L where id = %L', 'Mine now',
    pg_temp.tid('Exercise'))) = 0, 'P7 editing one');
  perform pg_temp.check(pg_temp.touched(format('delete from public.daily_todos where id = %L',
    pg_temp.tid('Exercise'))) = 0, 'P8 deleting one');
  perform public.reorder_daily_todos(array[pg_temp.tid('Exercise')]);
end;
$$;

select pg_temp.act('');
do $$
begin
  perform pg_temp.refused('select * from public.daily_todos', 'P9 reading signed out');
  perform pg_temp.refused('select * from public.open_daily_todos()', 'P10 opening signed out');
end;
$$;

reset role;
do $$
begin
  perform pg_temp.check((select title = 'Exercise 30 min' and position = 3
    from public.daily_todos where id = pg_temp.tid('Exercise')), 'P11 left as it was');
end;
$$;

-- ── R: a new day ────────────────────────────────────────────────────────────
-- Midnight in Karachi is 19:00 UTC.
do $$
declare
  v_created timestamptz := (select created_at from public.daily_todos
    where id = pg_temp.tid('Exercise'));
begin
  perform pg_temp.check(public.roll_over_daily_todos(null, '2026-03-02 18:59:59Z') = 0,
    'R1 not before midnight');
  perform pg_temp.check(public.roll_over_daily_todos(null, '2026-03-02 19:00Z') = 2,
    'R2 at midnight');
  perform pg_temp.check(pg_temp.day('amy', '2026-03-03')
    = 'Apply for jobs, Exercise 30 min, Call the bank',
    'R3 carried over in order, above what was planned');
  perform pg_temp.check(pg_temp.day('amy', '2026-03-02') = 'Finish feature',
    'R4 what was done stays on its day');
  perform pg_temp.check((select todo_date = '2026-03-03' and created_at = v_created
      and carried_from = array['2026-03-02'::date]
    from public.daily_todos where id = pg_temp.tid('Exercise')),
    'R5 the same todo, with where it came from');
  perform pg_temp.check((select carried_from = '{}' from public.daily_todos
    where id = pg_temp.tid('Call the bank')), 'R6 what was planned was not carried');

  perform pg_temp.check(public.roll_over_daily_todos(null, '2026-03-02 19:01Z') = 0
    and public.roll_over_daily_todos(null, '2026-03-03 18:00Z') = 0, 'R7 only once a day');
  perform pg_temp.check((select count(*) = 4 from public.daily_todos
    where user_id = pg_temp.tid('amy')), 'R8 no duplicates');

  -- Nothing ran until Saturday; a todo for Thursday was waiting too.
  insert into public.daily_todos (user_id, title, todo_date, position)
    values (pg_temp.tid('amy'), 'Buy a present', '2026-03-05', 1);
  update public.daily_todos set completed_at = '2026-03-03 10:00Z'
    where id = pg_temp.tid('Call the bank');
  perform pg_temp.check(public.roll_over_daily_todos(null, '2026-03-07 08:00Z') = 3,
    'R9 several days late');
  perform pg_temp.check(pg_temp.day('amy', '2026-03-07')
    = 'Apply for jobs, Exercise 30 min, Buy a present', 'R10 nothing is lost');
  perform pg_temp.check((select carried_from = array['2026-03-02', '2026-03-03',
      '2026-03-04', '2026-03-05', '2026-03-06']::date[]
    from public.daily_todos where id = pg_temp.tid('Exercise')),
    'R11 the missed days count as if it had run on each');
  perform pg_temp.check((select carried_from = array['2026-03-05', '2026-03-06']::date[]
    from public.daily_todos where title = 'Buy a present'), 'R12 from its own day on');
  perform pg_temp.check(pg_temp.day('amy', '2026-03-02') = 'Finish feature'
    and pg_temp.day('amy', '2026-03-03') = 'Call the bank', 'R13 history is kept');
  perform pg_temp.check((select count(*) = 5 from public.daily_todos
    where user_id = pg_temp.tid('amy')), 'R14 still no duplicates');
end;
$$;

-- ── Z: everybody's own clock ────────────────────────────────────────────────
do $$
begin
  delete from public.daily_todos;
  insert into public.daily_todos (user_id, title, todo_date) values
    (pg_temp.tid('amy'), 'Amy', '2026-03-07'), (pg_temp.tid('ben'), 'Ben', '2026-03-07'),
    (pg_temp.tid('cat'), 'Cat', '2026-03-07');
  perform public.roll_over_daily_todos(null, '2026-03-07 19:30Z');
  perform pg_temp.check(pg_temp.day('amy', '2026-03-08') = 'Amy'
    and pg_temp.day('ben', '2026-03-07') = 'Ben' and pg_temp.day('cat', '2026-03-07') = 'Cat',
    'Z1 only where it is past midnight');
  perform public.roll_over_daily_todos(null, '2026-03-08 00:00Z');
  perform pg_temp.check(pg_temp.day('cat', '2026-03-08') = 'Cat',
    'Z2 a timezone that does not exist counts as UTC');
  perform public.roll_over_daily_todos(null, '2026-03-08 07:59Z');
  perform pg_temp.check(pg_temp.day('ben', '2026-03-07') = 'Ben', 'Z3 not yet in Los Angeles');
  perform public.roll_over_daily_todos(null, '2026-03-08 08:00Z');
  perform pg_temp.check(pg_temp.day('ben', '2026-03-08') = 'Ben', 'Z4 midnight in Los Angeles');
  -- Clocks went forward that night, so the next midnight is an hour earlier.
  perform public.roll_over_daily_todos(null, '2026-03-09 06:59Z');
  perform pg_temp.check(pg_temp.day('ben', '2026-03-08') = 'Ben', 'Z5 summer time, not yet');
  perform public.roll_over_daily_todos(null, '2026-03-09 07:00Z');
  perform pg_temp.check(pg_temp.day('ben', '2026-03-09') = 'Ben', 'Z6 summer time');
  perform pg_temp.check(public.roll_over_daily_todos(pg_temp.tid('ben'), '2026-03-12 12:00Z') = 1
    and pg_temp.day('amy', '2026-03-12') = '', 'Z7 one person''s day only');
end;
$$;

-- ── A: opening the app ──────────────────────────────────────────────────────
do $$
declare v_today date := (now() at time zone 'Asia/Karachi')::date;
begin
  delete from public.daily_todos;
  insert into public.daily_todos (user_id, title, todo_date, position, completed_at) values
    (pg_temp.tid('amy'), 'Done before', v_today - 2, 1, now()),
    (pg_temp.tid('amy'), 'Left over', v_today - 2, 2, null),
    (pg_temp.tid('amy'), 'Today', v_today, 1, null),
    (pg_temp.tid('amy'), 'Done today', v_today, 2, now()),
    (pg_temp.tid('amy'), 'Tomorrow', v_today + 1, 1, null),
    (pg_temp.tid('ben'), 'Ben', v_today - 5, 1, null),
    (pg_temp.tid('ben'), 'Ben tomorrow', v_today + 1, 1, null);
end;
$$;
select pg_temp.act('amy');
do $$
declare v_todos text;
begin
  select string_agg(title, ', ') into v_todos from public.open_daily_todos();
  perform pg_temp.check(v_todos = 'Left over, Today, Done today, Tomorrow',
    'A1 starts the day and lists it: ' || coalesce(v_todos, 'nothing'));
  perform pg_temp.check((select count(*) = 4 from public.open_daily_todos()), 'A2 again');
  perform pg_temp.check((select count(*) = 5 from public.daily_todos), 'A3 history is still there');
end;
$$;
reset role;
do $$
begin
  perform pg_temp.check((select carried_from = '{}' from public.daily_todos where title = 'Ben'),
    'A4 only for whoever opens it');
end;
$$;

-- ── T: the task made from a todo ────────────────────────────────────────────
create or replace function pg_temp.set_status(p_name text, p_status text)
returns void language plpgsql as $$
begin
  perform set_config('ontask.timer_write', 'on', true);
  update public.workspace_tasks set status = p_status where id = pg_temp.tid(p_name);
end;
$$;
insert into t_ids select 'home ' || i.name, w.id from t_ids i
  join public.workspaces w on w.owner_id = i.id and w.type = 'personal';
insert into t_ids values ('task', gen_random_uuid()), ('task 2', gen_random_uuid()),
  ('bens task', gen_random_uuid());
select pg_temp.act('ben');
select public.create_workspace_task_with_collaborators(pg_temp.tid('bens task'),
  pg_temp.tid('home ben'), null, null, null, 'Secret', null, null, null, null, '{}');
select pg_temp.act('amy');
select public.create_workspace_task_with_collaborators(pg_temp.tid(n), pg_temp.tid('home amy'),
  null, null, null, n, null, null, null, null, '{}') from unnest(array['task', 'task 2']) n;
do $$
begin
  perform pg_temp.refused(format('update public.daily_todos set task_id = %L where title = %L',
    pg_temp.tid('bens task'), 'Today'), 'T1 a task the caller cannot see');
  update public.daily_todos set task_id = pg_temp.tid('task') where title = 'Today';
  update public.daily_todos set task_id = pg_temp.tid('task 2') where title = 'Tomorrow';
end;
$$;
reset role;
do $$
declare v_today date := (now() at time zone 'Asia/Karachi')::date;
begin
  perform pg_temp.set_status('task', 'working');
  perform pg_temp.check((select completed_at is null from public.daily_todos where title = 'Today'),
    'T2 not when it is started');
  perform pg_temp.set_status('task', 'completed');
  perform pg_temp.check((select completed_at is not null and todo_date = v_today
    from public.daily_todos where title = 'Today'), 'T3 finished with the task');
  perform pg_temp.check((select completed_at is null from public.daily_todos
    where title = 'Left over'), 'T4 and no other');
  perform pg_temp.set_status('task', 'queued');
  perform pg_temp.check((select completed_at is null from public.daily_todos where title = 'Today'),
    'T5 reopened with the task');
  perform pg_temp.set_status('task 2', 'completed');
  perform pg_temp.check((select completed_at is not null and todo_date = v_today
    from public.daily_todos where title = 'Tomorrow'), 'T6 planned for tomorrow, finished today');

  -- Not finished on its day, and the new day has not been started yet.
  update public.daily_todos set todo_date = v_today - 1 where title = 'Today';
  perform pg_temp.set_status('task', 'completed');
  perform pg_temp.check((select completed_at is not null and todo_date = v_today
      and carried_from = array[v_today - 1]
    from public.daily_todos where title = 'Today'), 'T7 finished on the day it was finished');
  update public.daily_todos set todo_date = v_today - 1 where title = 'Today';
  perform pg_temp.set_status('task', 'queued');
  perform pg_temp.check((select completed_at is not null from public.daily_todos
    where title = 'Today'), 'T8 history is not reopened');

  delete from public.workspace_tasks where id = pg_temp.tid('task');
  perform pg_temp.check((select task_id is null from public.daily_todos where title = 'Today'),
    'T9 the todo outlives its task');
end;
$$;

rollback;
