-- Reports page: who worked on what, and how much, over any day / week / month.
--
-- One read-only function, get_workspace_activity_report(), aggregates the
-- workspace's own records for a time range -- nothing new is stored for it:
--   - focused time: task_time_entries of workspace tasks, clipped to the range
--     (a timer still running counts up to now);
--   - time at work: work_sessions overlapping the range, minus breaks;
--   - tasks completed: distinct tasks a member completed in the range
--     (task_events 'completed', the member being the actor);
--   - tasks worked on: distinct tasks with focused time in the range;
--   - tasks created: task_events 'created' by the member.
-- Raw time entries stay private behind RLS; members only ever get these
-- aggregates, the same rule as list_workspace_task_focus_totals.
--
-- Plus workspace_ai_insights: AI-written one-liners about members ("Abrar is on
-- a roll this week!") cached per (workspace, range), so the Reports page
-- doesn't call the model on every visit and every member sees the same lines.

create index if not exists task_time_entries_workspace_started_idx
  on public.task_time_entries (workspace_id, started_at)
  where task_kind = 'workspace';

create index if not exists task_events_workspace_type_created_idx
  on public.task_events (workspace_id, event_type, created_at);

create or replace function public.get_workspace_activity_report(
  p_workspace_id uuid,
  p_start timestamptz,
  p_end timestamptz,
  p_timezone text default 'UTC'
)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v_tz text := coalesce(nullif(btrim(p_timezone), ''), 'UTC');
  v_end timestamptz := least(p_end, now());
  v_result jsonb;
begin
  if auth.role() <> 'service_role'
     and not public.is_workspace_member(p_workspace_id, auth.uid()) then
    raise exception 'Not a member of this workspace' using errcode = '42501';
  end if;
  if p_start is null or p_end is null or p_end <= p_start then
    raise exception 'Invalid report range' using errcode = '22023';
  end if;
  if p_end - p_start > interval '93 days' then
    raise exception 'A report covers at most 93 days' using errcode = '22023';
  end if;
  -- An unknown time zone name would raise deep inside; fall back to UTC.
  if not exists (select 1 from pg_timezone_names where name = v_tz) then
    v_tz := 'UTC';
  end if;
  -- A range entirely in the future has nothing yet.
  if v_end < p_start then
    v_end := p_start;
  end if;

  with members as (
    select wm.user_id, wm.role, wm.joined_at,
           coalesce(nullif(btrim(p.full_name), ''), p.email, 'Member') as display_name,
           p.avatar_url
    from public.workspace_members wm
    join public.profiles p on p.id = wm.user_id
    where wm.workspace_id = p_workspace_id
  ),
  -- Each local calendar day the range touches, as [day_start, day_end).
  days as (
    select d::date as day,
           greatest((d::date)::timestamp at time zone v_tz, p_start) as day_start,
           least(((d::date) + 1)::timestamp at time zone v_tz, v_end) as day_end
    from generate_series(
      (p_start at time zone v_tz)::date,
      (greatest(v_end - interval '1 microsecond', p_start) at time zone v_tz)::date,
      interval '1 day'
    ) as d
  ),
  entries as (
    select tte.user_id, tte.task_id, tte.started_at,
           coalesce(tte.ended_at, now()) as ended_at
    from public.task_time_entries tte
    join members m on m.user_id = tte.user_id
    where tte.workspace_id = p_workspace_id
      and tte.task_kind = 'workspace'
      and tte.started_at < v_end
      and coalesce(tte.ended_at, now()) > p_start
  ),
  entry_days as (
    select e.user_id, e.task_id, days.day,
           greatest(0, extract(epoch from (
             least(e.ended_at, days.day_end) - greatest(e.started_at, days.day_start)
           )))::bigint as seconds
    from entries e
    join days on e.started_at < days.day_end and e.ended_at > days.day_start
  ),
  completions as (
    select distinct on (te.actor_id, te.task_id)
           te.actor_id as user_id, te.task_id,
           (te.created_at at time zone v_tz)::date as day,
           te.created_at
    from public.task_events te
    join members m on m.user_id = te.actor_id
    where te.workspace_id = p_workspace_id
      and te.event_type = 'completed'
      and te.created_at >= p_start and te.created_at < v_end
    order by te.actor_id, te.task_id, te.created_at desc
  ),
  creations as (
    select te.actor_id as user_id, count(distinct te.task_id) as created
    from public.task_events te
    join members m on m.user_id = te.actor_id
    where te.workspace_id = p_workspace_id
      and te.event_type = 'created'
      and te.created_at >= p_start and te.created_at < v_end
    group by te.actor_id
  ),
  sessions as (
    select ws.user_id,
           sum(greatest(0, extract(epoch from (
             least(coalesce(ws.ended_at, now()), v_end) - greatest(ws.started_at, p_start)
           ))))::bigint as overlapped_seconds,
           -- Breaks are only stored as a running total per session; it is
           -- counted in full for a session that overlaps the range.
           sum(ws.total_break_seconds
               + case when ws.ended_at is null and ws.current_break_started_at is not null
                      then greatest(0, extract(epoch from (now() - ws.current_break_started_at)))::bigint
                      else 0 end)::bigint as break_seconds,
           count(*) as session_count
    from public.work_sessions ws
    join members m on m.user_id = ws.user_id
    where ws.workspace_id = p_workspace_id
      and ws.started_at < v_end
      and coalesce(ws.ended_at, now()) > p_start
    group by ws.user_id
  ),
  focus_by_member as (
    select user_id, sum(seconds)::bigint as focus_seconds,
           count(distinct task_id) as tasks_worked
    from entry_days
    where seconds > 0
    group by user_id
  ),
  completed_by_member as (
    select user_id, count(*) as tasks_completed
    from completions group by user_id
  ),
  member_rows as (
    select jsonb_build_object(
      'user_id', m.user_id,
      'display_name', m.display_name,
      'avatar_url', m.avatar_url,
      'role', m.role,
      'focus_seconds', coalesce(f.focus_seconds, 0),
      'tasks_worked', coalesce(f.tasks_worked, 0),
      'tasks_completed', coalesce(c.tasks_completed, 0),
      'tasks_created', coalesce(cr.created, 0),
      'session_seconds', greatest(0, coalesce(s.overlapped_seconds, 0) - coalesce(s.break_seconds, 0)),
      'break_seconds', coalesce(s.break_seconds, 0),
      'session_count', coalesce(s.session_count, 0)
    ) as row,
    coalesce(f.focus_seconds, 0) as sort_focus,
    m.display_name
    from members m
    left join focus_by_member f on f.user_id = m.user_id
    left join completed_by_member c on c.user_id = m.user_id
    left join creations cr on cr.user_id = m.user_id
    left join sessions s on s.user_id = m.user_id
  ),
  daily_rows as (
    select jsonb_build_object(
      'day', to_char(x.day, 'YYYY-MM-DD'),
      'user_id', x.user_id,
      'focus_seconds', sum(x.focus_seconds),
      'tasks_completed', sum(x.completed)
    ) as row, x.day, x.user_id
    from (
      select user_id, day, seconds as focus_seconds, 0 as completed from entry_days
      union all
      select user_id, day, 0, 1 from completions
    ) x
    group by x.day, x.user_id
  ),
  task_rows as (
    select jsonb_build_object(
      'task_id', t.task_id,
      'user_id', t.user_id,
      'title', coalesce(wt.title, 'Deleted task'),
      'status', wt.status,
      'goal_name', g.name,
      'focus_seconds', t.seconds,
      'completed', exists (
        select 1 from completions c where c.user_id = t.user_id and c.task_id = t.task_id
      )
    ) as row, t.seconds, t.user_id
    from (
      select user_id, task_id, sum(seconds)::bigint as seconds
      from (
        select user_id, task_id, seconds from entry_days
        union all
        select user_id, task_id, 0 from completions
      ) u
      group by user_id, task_id
    ) t
    left join public.workspace_tasks wt on wt.id = t.task_id
    left join public.goals g on g.id = wt.goal_id
  )
  select jsonb_build_object(
    'workspace_id', p_workspace_id,
    'start', p_start,
    'end', p_end,
    'timezone', v_tz,
    'generated_at', now(),
    'members', coalesce((select jsonb_agg(row order by sort_focus desc, display_name) from member_rows), '[]'::jsonb),
    'daily', coalesce((select jsonb_agg(row order by day, user_id) from daily_rows), '[]'::jsonb),
    'tasks', coalesce((select jsonb_agg(row order by user_id, seconds desc) from task_rows), '[]'::jsonb)
  ) into v_result;

  return v_result;
end;
$$;

revoke all on function public.get_workspace_activity_report(uuid, timestamptz, timestamptz, text)
  from public, anon, authenticated;
grant execute on function public.get_workspace_activity_report(uuid, timestamptz, timestamptz, text)
  to authenticated, service_role;

-- ── AI insights cache ───────────────────────────────────────────────────────
create table if not exists public.workspace_ai_insights (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  -- Which report it was written for: 'day' | 'week' | 'month' | 'custom' and
  -- the exact range, so a different range never reuses it.
  period text not null check (period in ('day', 'week', 'month', 'custom')),
  range_start timestamptz not null,
  range_end timestamptz not null,
  -- [{ "user_id": uuid|null, "kind": "praise"|"workload"|"fun"|"team", "text": "..." }]
  insights jsonb not null default '[]'::jsonb,
  -- 'ai' when a model wrote it, 'rules' for the deterministic fallback.
  source text not null default 'rules' check (source in ('ai', 'rules')),
  generated_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (workspace_id, period, range_start, range_end)
);

alter table public.workspace_ai_insights enable row level security;

drop policy if exists "workspace_ai_insights_select_member" on public.workspace_ai_insights;
create policy "workspace_ai_insights_select_member" on public.workspace_ai_insights
  for select to authenticated
  using (public.is_workspace_member(workspace_id));

-- Written only by the server (service role) after it checked membership.
revoke all on public.workspace_ai_insights from public, anon, authenticated;
grant select on public.workspace_ai_insights to authenticated;

-- ── live AI commentary on the Workspace page ────────────────────────────────
-- One short, friendly line per noteworthy moment ("Iqra is taking a well
-- earned break"), shared by every member watching. Keyed by the moment it is
-- about, so however many browsers see the same event, it is written once:
-- the first one to claim the key generates the line, the others wait for it
-- through realtime.
create table if not exists public.workspace_live_comments (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  -- e.g. 'task_event:<uuid>' or 'work_session:<uuid>:break:<started_at>'.
  source_key text not null,
  -- The member the line is about.
  subject_id uuid references public.profiles(id) on delete cascade,
  -- completed | started | resumed | paused | break | back | clock_in | clock_out | ...
  moment text not null,
  text text,
  status text not null default 'pending' check (status in ('pending', 'ready', 'failed')),
  source text check (source is null or source in ('ai', 'rules')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, source_key)
);

create index if not exists workspace_live_comments_recent_idx
  on public.workspace_live_comments (workspace_id, created_at desc);

drop trigger if exists trg_workspace_live_comments_updated_at on public.workspace_live_comments;
create trigger trg_workspace_live_comments_updated_at
  before update on public.workspace_live_comments
  for each row execute function public.set_updated_at();

alter table public.workspace_live_comments enable row level security;

drop policy if exists "workspace_live_comments_select_member" on public.workspace_live_comments;
create policy "workspace_live_comments_select_member" on public.workspace_live_comments
  for select to authenticated
  using (public.is_workspace_member(workspace_id));

revoke all on public.workspace_live_comments from public, anon, authenticated;
grant select on public.workspace_live_comments to authenticated;

do $$
begin
  begin
    alter publication supabase_realtime add table public.workspace_live_comments;
  exception
    when duplicate_object then null;
    when undefined_object then null;
  end;
end;
$$;

-- Old commentary is only interesting for a moment; keep a day of it.
create or replace function public.prune_workspace_live_comments()
returns integer
language sql security definer set search_path = public
as $$
  with gone as (
    delete from public.workspace_live_comments
    where created_at < now() - interval '1 day'
    returning 1
  )
  select count(*)::integer from gone;
$$;

revoke all on function public.prune_workspace_live_comments() from public, anon, authenticated;
grant execute on function public.prune_workspace_live_comments() to service_role;
