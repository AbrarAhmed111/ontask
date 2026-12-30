-- Daily Todo: todos that come back every day, and the time a new day starts.
--
-- A todo that repeats and was not done moves on like any other, so there is
-- never more than one of it. One that was done stays on its day, and the new day
-- gets a new one, which is then the one that repeats.

alter table public.daily_todos
  add column if not exists repeats_daily boolean not null default false;
grant update (repeats_daily) on public.daily_todos to authenticated;

-- No row means midnight.
create table if not exists public.daily_todo_settings (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  day_starts_at time not null default '00:00'
    check (day_starts_at < '24:00' and extract(second from day_starts_at) = 0)
);

alter table public.daily_todo_settings enable row level security;
drop policy if exists "daily_todo_settings_select_own" on public.daily_todo_settings;
create policy "daily_todo_settings_select_own" on public.daily_todo_settings
  for select using (user_id = (select auth.uid()));
-- Changed only by set_daily_todo_day_start, which keeps the lists as they are.
revoke all on public.daily_todo_settings from anon, authenticated;
grant select on public.daily_todo_settings to authenticated;

-- The day somebody's list is on. A day that starts at noon or before is named
-- after the date it starts on: at 2 AM it is still yesterday for whoever starts
-- at 4 AM. One that starts in the afternoon or evening is named after the date
-- most of it falls on, the next. The app has the same rule (todoDay in
-- src/lib/dailyTodos.ts).
create or replace function public.daily_todo_today(p_user_id uuid, p_now timestamptz)
returns date
language plpgsql stable security definer set search_path = public
as $$
declare
  v_timezone text := coalesce((
    select w.timezone from public.workspaces w
    where w.owner_id = p_user_id and w.type = 'personal'
  ), 'UTC');
  v_start time := coalesce((
    select s.day_starts_at from public.daily_todo_settings s where s.user_id = p_user_id
  ), '00:00');
  v_local timestamp;
begin
  begin
    v_local := p_now at time zone v_timezone;
  exception when invalid_parameter_value then
    v_local := p_now at time zone 'UTC';
  end;
  if v_start <= '12:00' then
    return v_local::date - (v_local::time < v_start)::integer;
  end if;
  return v_local::date + (v_local::time >= v_start)::integer;
end;
$$;

revoke all on function public.daily_todo_today(uuid, timestamptz)
  from public, anon, authenticated;

-- One change of day at a time for each person, so that the job below never works
-- with a start that has just been changed.
create or replace function public.lock_daily_todos(p_user_id uuid)
returns void
language sql volatile set search_path = public
as $$
  select pg_advisory_xact_lock(hashtextextended('daily-todos:' || p_user_id::text, 0));
$$;

revoke all on function public.lock_daily_todos(uuid) from public, anon, authenticated;

-- As before, and also: a finished todo that repeats gets its successor on the day
-- after. That one then moves on like the others, so the days that were missed
-- come out as if this had run on each of them.
create or replace function public.roll_over_daily_todos(
  p_user_id uuid default null, p_now timestamptz default now()
)
returns integer
language plpgsql security definer set search_path = public
as $$
declare
  -- No clock on Earth is ahead of this one, and a day can start the evening before.
  v_latest date := (p_now at time zone 'Pacific/Kiritimati')::date + 1;
  v_person uuid;
  v_today date;
  v_count integer;
  v_moved integer := 0;
begin
  for v_person in
    select w.owner_id
    from public.workspaces w
    where w.type = 'personal'
      and (p_user_id is null or w.owner_id = p_user_id)
      and exists (
        select 1 from public.daily_todos t
        where t.user_id = w.owner_id and t.todo_date < v_latest
          and (t.completed_at is null or t.repeats_daily)
      )
    order by w.owner_id
  loop
    v_today := public.daily_todo_today(v_person, p_now);
    continue when not exists (
      select 1 from public.daily_todos t
      where t.user_id = v_person and t.todo_date < v_today
        and (t.completed_at is null or t.repeats_daily)
    );
    perform public.lock_daily_todos(v_person);
    v_today := public.daily_todo_today(v_person, p_now);

    with done as (
      update public.daily_todos t
      set repeats_daily = false
      where t.user_id = v_person and t.completed_at is not null
        and t.repeats_daily and t.todo_date < v_today
      returning t.title, t.todo_date, t.position
    )
    insert into public.daily_todos (user_id, title, todo_date, position, repeats_daily)
    select v_person, d.title, d.todo_date + 1, d.position, true from done d;
    get diagnostics v_count = row_count;
    v_moved := v_moved + v_count;

    update public.daily_todos t
    set todo_date = v_today,
        carried_from = t.carried_from || array(
          select t.todo_date + n from generate_series(0, v_today - t.todo_date - 1) n
        ),
        position = due.position
    from (
      select o.id,
        coalesce((
          select min(p.position) from public.daily_todos p
          where p.user_id = v_person and p.todo_date = v_today
        ), 0)
        - count(*) over ()
        + row_number() over (order by o.todo_date, o.position, o.created_at, o.id)
        - 1 as position
      from public.daily_todos o
      where o.user_id = v_person and o.completed_at is null
        and o.todo_date < v_today
    ) due
    where t.id = due.id and t.completed_at is null and t.todo_date < v_today;
    get diagnostics v_count = row_count;
    v_moved := v_moved + v_count;
  end loop;
  return v_moved;
end;
$$;

create index if not exists daily_todos_repeating_idx
  on public.daily_todos (user_id, todo_date) where repeats_daily;

create or replace function public.open_daily_todos()
returns setof public.daily_todos
language plpgsql security definer set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_today date;
begin
  if v_user_id is null then
    raise exception 'Not signed in.' using errcode = '42501';
  end if;
  perform public.roll_over_daily_todos(v_user_id);
  v_today := public.daily_todo_today(v_user_id, now());
  return query
    select t.* from public.daily_todos t
    where t.user_id = v_user_id
      and t.todo_date >= v_today
    order by t.todo_date, t.position, t.created_at, t.id;
end;
$$;

-- Sets when the caller's day starts. Today can become another date by that, for
-- example yesterday for whoever picks noon in the morning. Then the lists go
-- along: what was on today's stays on today's, ticked or not. What was finished
-- on earlier days stays in the past. Returns by how many days they moved.
create or replace function public.set_daily_todo_day_start(p_start time)
returns integer
language plpgsql security definer set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_before date;
  v_today date;
begin
  if v_user_id is null then
    raise exception 'Not signed in.' using errcode = '42501';
  end if;
  perform public.lock_daily_todos(v_user_id);
  perform public.roll_over_daily_todos(v_user_id);
  v_before := public.daily_todo_today(v_user_id, now());

  insert into public.daily_todo_settings (user_id, day_starts_at)
  values (v_user_id, p_start)
  on conflict (user_id) do update set day_starts_at = excluded.day_starts_at;

  v_today := public.daily_todo_today(v_user_id, now());
  if v_today <> v_before then
    update public.daily_todos t
    set todo_date = moved.day,
        carried_from = array(
          select d from unnest(t.carried_from) d where d < moved.day order by d
        )
    from (
      select o.id, case when o.todo_date >= v_before
        then o.todo_date + (v_today - v_before) else v_today - 1 end as day
      from public.daily_todos o
      where o.user_id = v_user_id and o.todo_date >= least(v_today, v_before)
    ) moved
    where t.id = moved.id;
  end if;
  return v_today - v_before;
end;
$$;

revoke all on function public.set_daily_todo_day_start(time) from public, anon;
grant execute on function public.set_daily_todo_day_start(time) to authenticated;

create or replace function public.finish_todo_of_task()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_todo record;
  v_today date;
begin
  for v_todo in
    select t.id, t.user_id from public.daily_todos t
    where t.task_id = new.id
    order by t.user_id
  loop
    v_today := public.daily_todo_today(v_todo.user_id, now());
    if new.status = 'completed' then
      perform public.roll_over_daily_todos(v_todo.user_id);
      update public.daily_todos
      set completed_at = now(), todo_date = v_today
      where id = v_todo.id and completed_at is null;
    else
      update public.daily_todos
      set completed_at = null
      where id = v_todo.id and completed_at is not null and todo_date = v_today;
    end if;
  end loop;
  return null;
end;
$$;

drop function if exists public.date_in_timezone(timestamptz, text);

-- Full, like every table the app listens to by user_id.
alter table public.daily_todo_settings replica identity full;

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public'
      and tablename = 'daily_todo_settings'
  ) then
    alter publication supabase_realtime add table public.daily_todo_settings;
  end if;
end;
$$;
