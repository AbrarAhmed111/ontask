-- Daily Todo: the whiteboard at the top of the Personal Workspace's Overview.
--
-- A todo is a line of text on a day. One that is not done when its day ends
-- moves to the new day by itself; one that is done stays on the day it was done.
--
-- Todos belong to one person. No policy or function here lets anyone else read
-- one. "Today" is the date on the clock of that person's Personal Workspace, as
-- on the Today page.

create table if not exists public.daily_todos (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  title text not null check (title = btrim(title) and char_length(title) between 1 and 300),
  -- The day it is on now; for a finished one, the day it was finished.
  todo_date date not null,
  position double precision not null default 0,
  completed_at timestamptz,
  -- Every day it was on and was not done, oldest first.
  carried_from date[] not null default '{}',
  -- The task that was made from it. When that is finished, so is this.
  task_id uuid references public.workspace_tasks(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists daily_todos_user_day_idx
  on public.daily_todos (user_id, todo_date);
create index if not exists daily_todos_open_idx
  on public.daily_todos (user_id, todo_date) where completed_at is null;

create index if not exists daily_todos_task_idx
  on public.daily_todos (task_id) where task_id is not null;

drop trigger if exists trg_daily_todos_updated_at on public.daily_todos;
create trigger trg_daily_todos_updated_at
  before update on public.daily_todos
  for each row execute function public.set_updated_at();

alter table public.daily_todos enable row level security;

drop policy if exists "daily_todos_select_own" on public.daily_todos;
create policy "daily_todos_select_own" on public.daily_todos
  for select using (user_id = (select auth.uid()));

drop policy if exists "daily_todos_insert_own" on public.daily_todos;
create policy "daily_todos_insert_own" on public.daily_todos
  for insert with check (user_id = (select auth.uid()));

drop policy if exists "daily_todos_update_own" on public.daily_todos;
create policy "daily_todos_update_own" on public.daily_todos
  for update using (user_id = (select auth.uid()))
  with check (
    user_id = (select auth.uid())
    -- Read through its own policy: only a task the caller can see.
    and (task_id is null or exists (
      select 1 from public.workspace_tasks t where t.id = task_id
    ))
  );

drop policy if exists "daily_todos_delete_own" on public.daily_todos;
create policy "daily_todos_delete_own" on public.daily_todos
  for delete using (user_id = (select auth.uid()));

-- The day of a todo and where it came from are changed only by the functions
-- below.
revoke all on public.daily_todos from anon, authenticated;
grant select, delete on public.daily_todos to authenticated;
grant insert (id, title, todo_date, position) on public.daily_todos to authenticated;
grant update (title, position, completed_at, task_id) on public.daily_todos to authenticated;

-- The date on somebody's clock. A timezone that does not exist counts as UTC:
-- one wrong name must not stop everybody else's day.
create or replace function public.date_in_timezone(p_at timestamptz, p_timezone text)
returns date
language plpgsql stable set search_path = public
as $$
begin
  return (p_at at time zone coalesce(p_timezone, 'UTC'))::date;
exception when invalid_parameter_value then
  return (p_at at time zone 'UTC')::date;
end;
$$;

revoke all on function public.date_in_timezone(timestamptz, text)
  from public, anon, authenticated;

-- ── a new day ───────────────────────────────────────────────────────────────
-- Moves what was not done to the current day, above what was planned for it.
-- Doing it again changes nothing, and it does not matter how late it runs: the
-- days that were missed are recorded as if it had run on each of them. When two
-- run at once, the second waits for the row, sees that it is no longer on an
-- earlier day, and leaves it. Returns how many it moved.
create or replace function public.roll_over_daily_todos(
  p_user_id uuid default null, p_now timestamptz default now()
)
returns integer
language plpgsql security definer set search_path = public
as $$
declare
  -- No clock on Earth is ahead of this one.
  v_latest date := (p_now at time zone 'Pacific/Kiritimati')::date;
  v_person record;
  v_today date;
  v_count integer;
  v_moved integer := 0;
begin
  for v_person in
    select w.owner_id as user_id, w.timezone
    from public.workspaces w
    where w.type = 'personal'
      and (p_user_id is null or w.owner_id = p_user_id)
      and exists (
        select 1 from public.daily_todos t
        where t.user_id = w.owner_id and t.completed_at is null
          and t.todo_date < v_latest
      )
  loop
    v_today := public.date_in_timezone(p_now, v_person.timezone);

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
          where p.user_id = v_person.user_id and p.todo_date = v_today
        ), 0)
        - count(*) over ()
        + row_number() over (order by o.todo_date, o.position, o.created_at, o.id)
        - 1 as position
      from public.daily_todos o
      where o.user_id = v_person.user_id and o.completed_at is null
        and o.todo_date < v_today
    ) due
    where t.id = due.id and t.completed_at is null and t.todo_date < v_today;

    get diagnostics v_count = row_count;
    v_moved := v_moved + v_count;
  end loop;
  return v_moved;
end;
$$;

revoke all on function public.roll_over_daily_todos(uuid, timestamptz)
  from public, anon, authenticated;
grant execute on function public.roll_over_daily_todos(uuid, timestamptz) to service_role;

-- What the app reads: the caller's todos from today on. It starts their new day
-- first, so the list is right even if the job below has not run.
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
  v_today := public.date_in_timezone(now(), (
    select w.timezone from public.workspaces w
    where w.owner_id = v_user_id and w.type = 'personal'
  ));
  return query
    select t.* from public.daily_todos t
    where t.user_id = v_user_id
      and t.todo_date >= v_today
    order by t.todo_date, t.position, t.created_at, t.id;
end;
$$;

revoke all on function public.open_daily_todos() from public, anon;
grant execute on function public.open_daily_todos() to authenticated;

-- The order of a list, top to bottom. Runs as the caller, so the policies above
-- leave anybody else's todos alone.
create or replace function public.reorder_daily_todos(p_ids uuid[])
returns void
language sql security invoker set search_path = public
as $$
  update public.daily_todos t
  set position = o.place
  from unnest(p_ids) with ordinality as o(id, place)
  where t.id = o.id and t.position is distinct from o.place;
$$;

revoke all on function public.reorder_daily_todos(uuid[]) from public, anon;
grant execute on function public.reorder_daily_todos(uuid[]) to authenticated;

-- ── the task made from a todo ───────────────────────────────────────────────
-- Finishing the task ticks the todo off, wherever it was finished, on the day
-- that was. Reopening the task the same day brings the todo back too.
create or replace function public.finish_todo_of_task()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_todo record;
  v_today date;
begin
  for v_todo in
    select t.id, t.user_id, w.timezone
    from public.daily_todos t
    left join public.workspaces w on w.owner_id = t.user_id and w.type = 'personal'
    where t.task_id = new.id
  loop
    v_today := public.date_in_timezone(now(), v_todo.timezone);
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

revoke all on function public.finish_todo_of_task() from public, anon, authenticated;

drop trigger if exists trg_workspace_tasks_finish_todo on public.workspace_tasks;
create trigger trg_workspace_tasks_finish_todo
  after update of status on public.workspace_tasks
  for each row when (
    (new.status = 'completed') is distinct from (old.status = 'completed')
  )
  execute function public.finish_todo_of_task();

-- Every minute, because midnight comes at a different time for everybody.
select cron.unschedule(jobid) from cron.job where jobname = 'daily-todos-rollover';
select cron.schedule(
  'daily-todos-rollover',
  '* * * * *',
  $cron$ select public.roll_over_daily_todos(); $cron$
);

-- ── live updates ────────────────────────────────────────────────────────────
-- Full, so that a deletion reaches a subscription filtered by user_id.
alter table public.daily_todos replica identity full;

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public'
      and tablename = 'daily_todos'
  ) then
    alter publication supabase_realtime add table public.daily_todos;
  end if;
end;
$$;
