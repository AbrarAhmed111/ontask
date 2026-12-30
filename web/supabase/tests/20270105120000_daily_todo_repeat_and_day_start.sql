-- Manual verification for migration 20270105120000_daily_todo_repeat_and_day_start.sql.
--
--   E   every day: done, not done, twice, several days late, no longer
--   D   the day starts when its owner says
--   C   changing that keeps the lists as they are
--   P   nobody else can see or change it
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

create or replace function pg_temp.start_at(p_name text, p_start time)
returns void language sql as $$
  insert into public.daily_todo_settings values (pg_temp.tid(p_name), p_start)
  on conflict (user_id) do update set day_starts_at = excluded.day_starts_at
$$;
create or replace function pg_temp.today(p_name text, p_at timestamptz)
returns date language sql as $$ select public.daily_todo_today(pg_temp.tid(p_name), p_at) $$;

-- ── E: every day ────────────────────────────────────────────────────────────
-- Midnight in Karachi is 19:00 UTC.
select pg_temp.act('amy');
select pg_temp.add_todo('Exercise', '2026-03-02', 1);
select pg_temp.add_todo('Read', '2026-03-02', 2);
select pg_temp.add_todo('Once', '2026-03-02', 3);
update public.daily_todos set repeats_daily = true where title in ('Exercise', 'Read');
update public.daily_todos set completed_at = '2026-03-02 09:00Z' where title in ('Exercise', 'Once');
reset role;
do $$
begin
  perform pg_temp.check(public.roll_over_daily_todos(null, '2026-03-02 18:59Z') = 0
    and pg_temp.day('amy', '2026-03-03') = '', 'E1 not before the day ends');
  perform public.roll_over_daily_todos(null, '2026-03-02 19:00Z');
  perform pg_temp.check((select string_agg(title, ', ' order by title) = 'Exercise, Read'
      and bool_and(completed_at is null and repeats_daily)
    from public.daily_todos where todo_date = '2026-03-03'), 'E2 both are there again');
  perform pg_temp.check((select completed_at is not null and todo_date = '2026-03-02'
      and not repeats_daily
    from public.daily_todos where id = pg_temp.tid('Exercise')), 'E3 the finished one is history');
  perform pg_temp.check((select carried_from = '{}' from public.daily_todos
    where title = 'Exercise' and todo_date = '2026-03-03'), 'E4 the new one was not left over');
  perform pg_temp.check((select todo_date = '2026-03-03' and carried_from = array['2026-03-02'::date]
    from public.daily_todos where id = pg_temp.tid('Read')), 'E5 one that was not done is the same one');
  perform pg_temp.check(public.roll_over_daily_todos(null, '2026-03-02 19:01Z') = 0
    and (select count(*) = 4 from public.daily_todos), 'E6 only once');

  update public.daily_todos set completed_at = '2026-03-03 09:00Z'
    where title = 'Exercise' and todo_date = '2026-03-03';
  perform public.roll_over_daily_todos(null, '2026-03-06 08:00Z');
  perform pg_temp.check((select count(*) = 1 and bool_and(repeats_daily
      and carried_from = array['2026-03-04', '2026-03-05']::date[])
    from public.daily_todos where title = 'Exercise' and todo_date = '2026-03-06'),
    'E7 several days late');
  perform pg_temp.check((select count(*) = 5 from public.daily_todos), 'E8 no duplicates');

  update public.daily_todos set completed_at = '2026-03-06 09:00Z', repeats_daily = false
    where title = 'Exercise' and todo_date = '2026-03-06';
  perform public.roll_over_daily_todos(null, '2026-03-07 08:00Z');
  perform pg_temp.check(pg_temp.day('amy', '2026-03-07') = 'Read', 'E9 no longer');
end;
$$;

-- ── D: when the day starts ──────────────────────────────────────────────────
do $$
begin
  perform pg_temp.check(pg_temp.today('amy', '2026-03-02 18:59Z') = '2026-03-02'
    and pg_temp.today('amy', '2026-03-02 19:00Z') = '2026-03-03', 'D1 midnight');
  perform pg_temp.start_at('amy', '04:00');
  perform pg_temp.check(pg_temp.today('amy', '2026-03-02 22:59Z') = '2026-03-02'
    and pg_temp.today('amy', '2026-03-02 23:00Z') = '2026-03-03', 'D2 4 AM');
  perform pg_temp.start_at('amy', '12:00');
  perform pg_temp.check(pg_temp.today('amy', '2026-03-03 06:59Z') = '2026-03-02'
    and pg_temp.today('amy', '2026-03-03 07:00Z') = '2026-03-03', 'D3 noon');
  perform pg_temp.start_at('amy', '22:00');
  perform pg_temp.check(pg_temp.today('amy', '2026-03-02 16:59Z') = '2026-03-02'
    and pg_temp.today('amy', '2026-03-02 17:00Z') = '2026-03-03', 'D4 the evening before');
  perform pg_temp.start_at('cat', '04:00');
  perform pg_temp.check(pg_temp.today('cat', '2026-03-03 03:59Z') = '2026-03-02',
    'D5 a timezone that does not exist counts as UTC');

  delete from public.daily_todos;
  perform pg_temp.start_at('amy', '12:00');
  insert into public.daily_todos (user_id, title, todo_date)
    values (pg_temp.tid('amy'), 'Amy', '2026-03-02');
  perform public.roll_over_daily_todos(null, '2026-03-03 06:59Z');
  perform pg_temp.check(pg_temp.day('amy', '2026-03-02') = 'Amy', 'D6 stays until noon');
  perform public.roll_over_daily_todos(null, '2026-03-03 07:00Z');
  perform pg_temp.check(pg_temp.day('amy', '2026-03-03') = 'Amy', 'D7 moves at noon');
  -- The easternmost clock, with a day that starts the evening before, is the
  -- furthest ahead there is.
  update public.workspaces set timezone = 'Pacific/Kiritimati'
    where type = 'personal' and owner_id = pg_temp.tid('amy');
  perform pg_temp.start_at('amy', '22:00');
  perform public.roll_over_daily_todos(null, '2026-03-03 08:00Z');
  perform pg_temp.check(pg_temp.day('amy', '2026-03-04') = 'Amy', 'D8 furthest ahead');
end;
$$;

-- ── C: changing it ──────────────────────────────────────────────────────────
-- now() can't be set, so the timezone is one where it is between 9 and 10 AM.
do $$
declare
  v_hour integer := extract(hour from now() at time zone 'UTC');
  v_ahead integer := case when v_hour > 20 then 33 - v_hour else 9 - v_hour end;
begin
  delete from public.daily_todos;
  delete from public.daily_todo_settings;
  update public.workspaces
    set timezone = 'Etc/GMT' || case when v_ahead > 0 then '-' else '+' end || abs(v_ahead)
    where type = 'personal' and owner_id = pg_temp.tid('amy');
end;
$$;
create temp table t_day as select pg_temp.today('amy', now()) as today;
grant select on t_day to public;
do $$
declare d date := (select today from t_day);
begin
  insert into public.daily_todos (user_id, title, todo_date, position, completed_at, carried_from) values
    (pg_temp.tid('amy'), 'Older', d - 2, 1, now(), '{}'),
    (pg_temp.tid('amy'), 'Yesterday', d - 1, 2, now(), '{}'),
    (pg_temp.tid('amy'), 'Open', d, 1, null, array[d - 2, d - 1]),
    (pg_temp.tid('amy'), 'Done', d, 2, now(), '{}'),
    (pg_temp.tid('amy'), 'Tomorrow', d + 1, 1, null, '{}'),
    (pg_temp.tid('ben'), 'Ben', d, 1, null, '{}');
end;
$$;
select pg_temp.act('amy');
do $$
declare d date := (select today from t_day);
begin
  perform pg_temp.check(public.set_daily_todo_day_start('12:00') = -1, 'C1 noon, at nine');
  perform pg_temp.check((select string_agg(title || ' ' || (todo_date - d), ', ')
    = 'Open -1, Done -1, Tomorrow 0' from public.open_daily_todos()), 'C2 the lists are the same');
  perform pg_temp.check((select carried_from = array[d - 2] from public.daily_todos
    where title = 'Open'), 'C3 not left over from today');
  perform pg_temp.check(pg_temp.day('amy', d - 2) = 'Older, Yesterday', 'C4 what is past stays past');
  perform pg_temp.check(public.set_daily_todo_day_start('00:00') = 1
    and (select string_agg(title || ' ' || (todo_date - d), ', ')
      = 'Open 0, Done 0, Tomorrow 1' from public.open_daily_todos()), 'C5 and back');
  perform pg_temp.check(public.set_daily_todo_day_start('04:00') = 0,
    'C6 same day, nothing moves');
  perform pg_temp.check((select day_starts_at = '04:00' from public.daily_todo_settings), 'C6 saved');
  perform pg_temp.refused('select public.set_daily_todo_day_start(''24:00'')', 'C7 no such time');
end;
$$;

-- ── P: nobody else ──────────────────────────────────────────────────────────
do $$
begin
  perform pg_temp.refused('update public.daily_todo_settings set day_starts_at = ''05:00''',
    'P1 past the function');
  perform pg_temp.refused('select public.daily_todo_today(auth.uid(), now())', 'P2 asking for a day');
end;
$$;
select pg_temp.act('ben');
do $$
begin
  perform pg_temp.check((select count(*) = 0 from public.daily_todo_settings), 'P3 reading it');
  perform public.set_daily_todo_day_start('06:00');
end;
$$;
select pg_temp.act('');
do $$
begin
  perform pg_temp.refused('select public.set_daily_todo_day_start(''05:00'')', 'P4 signed out');
end;
$$;
reset role;
do $$
begin
  perform pg_temp.check((select day_starts_at = '04:00' from public.daily_todo_settings
    where user_id = pg_temp.tid('amy')), 'P5 left as it was');
  perform pg_temp.check((select user_id = pg_temp.tid('ben') from public.daily_todos
    where title = 'Ben'), 'P6 and Ben''s todo is his');
end;
$$;

rollback;
