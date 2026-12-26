-- AI: a written summary of any period, a weekly report, an assistant that
-- answers questions, and drafts (docs/superpowers/specs/2026-12-26-ai-design.md).
--
-- The database gathers the facts and decides what is late, blocked or due. The
-- site sends them to the AI service and keeps what comes back. Two kinds:
--   shared   workspace_brief_facts: read by every member, so without private
--            Projects. For the server only.
--   personal ask_facts, project_update_facts: run as the caller, so they hold
--            what this person may see and nothing else.

-- ── settings ────────────────────────────────────────────────────────────────
alter table public.workspaces
  add column if not exists ai_enabled boolean not null default true;
-- "since" keeps a workspace that turns it on (or gets it with this migration) from
-- being told at once about a week that is long over.
alter table public.workspaces
  add column if not exists weekly_report_enabled_since timestamptz not null default now();
do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'workspaces' and column_name = 'weekly_report_enabled'
  ) then
    alter table public.workspaces add column weekly_report_enabled boolean not null default true;
    update public.workspaces set weekly_report_enabled = false where type = 'personal';
  end if;
end;
$$;
grant update (ai_enabled, weekly_report_enabled) on public.workspaces to authenticated;

-- Off for a personal workspace until its owner wants it, like the Daily Report.
create or replace function public.apply_weekly_report_setting()
returns trigger
language plpgsql set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    if new.type = 'personal' then new.weekly_report_enabled := false; end if;
  elsif new.weekly_report_enabled and not old.weekly_report_enabled then
    new.weekly_report_enabled_since := now();
  end if;
  return new;
end;
$$;
drop trigger if exists trg_workspaces_weekly_report_setting on public.workspaces;
create trigger trg_workspaces_weekly_report_setting
  before insert or update on public.workspaces
  for each row execute function public.apply_weekly_report_setting();

-- ── the tasks behind every fact ─────────────────────────────────────────────
-- As the caller, so row-level security applies unless a function that may see
-- everything asks. "people" are those who still have to do something; "is_open"
-- leaves out what is in a Goal that is over.
create or replace function public.task_facts(p_workspace_id uuid)
returns table (
  id uuid, title text, description text, status text, priority text, progress smallint,
  due_on date, due_time time, goal_id uuid, goal_name text, parent_title text,
  people uuid[], worked_seconds integer, completed_at timestamptz, updated_at timestamptz,
  is_open boolean, is_late boolean, is_soon boolean
)
language sql stable security invoker set search_path = public
as $$
  select t.id, t.title, t.description, t.status, t.priority, t.progress_percentage,
    t.due_on, t.due_time, t.goal_id, g.name, parent.title,
    array(
      select tc.user_id from public.task_collaborators tc
      where tc.task_id = t.id and tc.removed_at is null
        and (not o.is_open or tc.participation_status not in ('completed', 'skipped'))
      order by tc.created_at, tc.user_id
    ),
    t.actual_seconds, t.completed_at, t.updated_at,
    o.is_open,
    o.is_open and coalesce(d.is_late, false),
    o.is_open and coalesce(not d.is_late and t.due_on <= l.today + 7, false)
  from public.workspace_tasks t
  join public.workspaces w on w.id = t.workspace_id
  left join public.goals g on g.id = t.goal_id
  left join public.workspace_tasks parent on parent.id = t.parent_task_id
  cross join lateral (
    select now() at time zone w.timezone as local, (now() at time zone w.timezone)::date as today
  ) l
  cross join lateral (
    select t.status not in ('completed', 'skipped') and (g.id is null or g.status = 'active') as is_open
  ) o
  cross join lateral (
    select case when t.due_time is null then t.due_on < l.today
      else t.due_on + t.due_time < l.local end as is_late
  ) d
  where t.workspace_id = p_workspace_id;
$$;
revoke all on function public.task_facts(uuid) from public, anon;
grant execute on function public.task_facts(uuid) to authenticated, service_role;

create or replace function public.priority_rank(p_priority text)
returns integer
language sql immutable
as $$
  select case p_priority when 'urgent' then 0 when 'high' then 1 when 'medium' then 2
    when 'low' then 4 else 3 end;
$$;

-- ── a summary of a period ───────────────────────────────────────────────────
-- One for each workspace and pair of days (on the workspace's clock), written by
-- the first person who opens it, or on Monday for the week before.
create table if not exists public.workspace_briefs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  start_on date not null,
  end_on date not null check (end_on >= start_on and end_on - start_on < 93),
  -- What it was written from, as workspace_brief_facts gave it.
  facts jsonb not null default '{}',
  -- { "headline": text, "summary": [text], "next": [text] }
  brief jsonb not null default '{}',
  source text not null default 'rules' check (source in ('ai', 'rules')),
  generated_at timestamptz,
  -- Somebody is writing it.
  claimed_at timestamptz,
  attempts integer not null default 0,
  -- The members were told (weekly report).
  announced_at timestamptz,
  created_at timestamptz not null default now(),
  unique (workspace_id, start_on, end_on)
);
alter table public.workspace_briefs enable row level security;
drop policy if exists "workspace_briefs_select" on public.workspace_briefs;
create policy "workspace_briefs_select" on public.workspace_briefs
  for select to authenticated using (public.is_workspace_member(workspace_id));
revoke all on public.workspace_briefs from public, anon, authenticated;
grant select on public.workspace_briefs to authenticated;
grant select, insert, update, delete on public.workspace_briefs to service_role;

-- What happened from p_start to p_end, and, if that is about now, how things
-- stand ("state"; null for a period that is over for more than three days).
create or replace function public.workspace_brief_facts(p_workspace_id uuid, p_start date, p_end date)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v_ws public.workspaces%rowtype;
  v_from timestamptz;
  v_to timestamptz;
  v_today date;
  v_shared boolean;
  v_facts jsonb;
  v_state jsonb;
begin
  select * into v_ws from public.workspaces where id = p_workspace_id;
  if not found then return null; end if;
  v_from := p_start::timestamp at time zone v_ws.timezone;
  v_to := (p_end + 1)::timestamp at time zone v_ws.timezone;
  v_today := (now() at time zone v_ws.timezone)::date;
  v_shared := v_ws.type = 'shared';

  select jsonb_build_object(
    'workspace', v_ws.name, 'shared', v_shared, 'today', v_today, 'as_of', now(),
    'active', exists (
      select 1 from public.task_events e
      where e.workspace_id = p_workspace_id and e.created_at >= v_from and e.created_at < v_to
    ),
    'people', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', m.user_id, 'name', coalesce(nullif(btrim(p.full_name), ''), p.email, 'Someone')
      ) order by m.joined_at, m.user_id)
      from public.workspace_members m join public.profiles p on p.id = m.user_id
      where m.workspace_id = p_workspace_id
    ), '[]'),
    'finished_projects', coalesce((
      select jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name) order by x.completed_at)
      from (
        select p.id, p.name, p.completed_at from public.projects p
        where p.workspace_id = p_workspace_id and not p.is_private and p.status = 'completed'
          and p.completed_at >= v_from and p.completed_at < v_to
        order by p.completed_at desc limit 5
      ) x
    ), '[]'),
    'finished_goals', coalesce((
      select jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name) order by x.completed_at)
      from (
        select g.id, g.name, g.completed_at from public.goals g
        where g.workspace_id = p_workspace_id and g.status = 'completed'
          and g.completed_at >= v_from and g.completed_at < v_to
        order by g.completed_at desc limit 5
      ) x
    ), '[]'),
    -- Where the time went.
    'worked_goals', coalesce((
      select jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name) order by x.seconds desc, x.id)
      from (
        select g.id, g.name, sum(extract(epoch from
          least(coalesce(e.ended_at, now()), v_to) - greatest(e.started_at, v_from))) as seconds
        from public.task_time_entries e
        join public.workspace_tasks t on t.id = e.task_id
        join public.goals g on g.id = t.goal_id
        where e.workspace_id = p_workspace_id and e.task_kind = 'workspace'
          and e.started_at < v_to and coalesce(e.ended_at, now()) > v_from
        group by g.id
        order by seconds desc, g.id limit 3
      ) x
    ), '[]')
  ) into v_facts;

  select v_facts || jsonb_build_object(
    'finished_count', count(*),
    'finished_tasks', coalesce(jsonb_agg(jsonb_build_object(
      'id', f.id, 'title', f.title, 'people', f.people, 'goal', f.goal_name
    ) order by f.place) filter (where f.place <= 12), '[]')
  ) into v_facts
  from (
    select t.*, row_number() over (
      order by public.priority_rank(t.priority), t.worked_seconds desc, t.completed_at desc, t.id
    ) as place
    from public.task_facts(p_workspace_id) t
    where t.status = 'completed' and t.completed_at >= v_from and t.completed_at < v_to
  ) f;

  if v_to <= now() - interval '3 days' or v_from > now() then
    return v_facts || jsonb_build_object('state', null);
  end if;

  with t as materialized (select * from public.task_facts(p_workspace_id) x where x.is_open)
  select jsonb_build_object(
    'open_count', (select count(*) from t),
    'late_count', (select count(*) from t where is_late),
    'soon_count', (select count(*) from t where is_soon),
    'late', coalesce((
      select jsonb_agg(jsonb_build_object('id', x.id, 'title', x.title, 'people', x.people, 'due_on', x.due_on)
        order by public.priority_rank(x.priority), x.due_on, x.id)
      from (select * from t where is_late order by public.priority_rank(priority), due_on, id limit 8) x
    ), '[]'),
    'soon', coalesce((
      select jsonb_agg(jsonb_build_object('id', x.id, 'title', x.title, 'people', x.people, 'due_on', x.due_on)
        order by x.due_on, public.priority_rank(x.priority), x.id)
      from (select * from t where is_soon order by due_on, public.priority_rank(priority), id limit 8) x
    ), '[]'),
    -- Nobody is assigned anything in a personal workspace.
    'unassigned', coalesce((
      select jsonb_agg(jsonb_build_object('id', x.id, 'title', x.title, 'due_on', x.due_on) order by x.due_on, x.id)
      from (select * from t where v_shared and is_soon and people = '{}' order by due_on, id limit 5) x
    ), '[]'),
    'blocked_count', (select count(*) from t where status = 'blocked'),
    'blocked', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', x.id, 'title', x.title, 'people', x.people, 'reason', left(x.reason, 200),
        'since', (x.created_at at time zone v_ws.timezone)::date,
        'waiting_for', array(
          select bm.mentioned_user_id from public.task_blocker_mentions bm
          where bm.blocker_id = x.blocker_id and bm.removed_at is null
          order by bm.created_at, bm.mentioned_user_id
        )
      ) order by x.created_at, x.id)
      from (
        select t.id, t.title, t.people, b.reason, b.created_at, b.id as blocker_id
        from t join public.task_blockers b on b.task_id = t.id and b.resolved_at is null
        order by b.created_at, t.id limit 6
      ) x
    ), '[]'),
    'busy', coalesce((
      select jsonb_agg(jsonb_build_object('id', x.user_id, 'count', x.due) order by x.due desc, x.user_id)
      from (
        select u.user_id, count(*) as due
        from t cross join lateral unnest(t.people) as u(user_id)
        where v_shared and (t.is_late or t.is_soon)
        group by u.user_id having count(*) >= 5
        order by due desc, u.user_id limit 3
      ) x
    ), '[]'),
    'projects', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', x.id, 'name', x.name, 'health', x.health, 'due_on', x.due_on, 'late', x.is_late
      ) order by x.is_late desc, x.due_on, x.id)
      from (
        select p.id, p.name, p.health, p.due_on, coalesce(p.due_on < v_today, false) as is_late
        from public.projects p
        where p.workspace_id = p_workspace_id and not p.is_private
          and p.status in ('planned', 'active')
          and (p.health in ('at_risk', 'off_track') or p.due_on < v_today)
        order by is_late desc, p.due_on, p.id limit 5
      ) x
    ), '[]'),
    'goals', coalesce((
      select jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'target_date', x.target_date)
        order by x.target_date, x.id)
      from (
        select g.id, g.name, g.target_date from public.goals g
        where g.workspace_id = p_workspace_id and g.status = 'active' and g.target_date < v_today
        order by g.target_date, g.id limit 5
      ) x
    ), '[]')
  ) into v_state;
  return v_facts || jsonb_build_object('state', v_state);
end;
$$;

-- True for the one caller that should write it now: never written, or older than
-- p_max_age. What a model wrote after the period ended stays.
create or replace function public.claim_workspace_brief(
  p_workspace_id uuid, p_start date, p_end date, p_max_age interval
)
returns boolean
language plpgsql security definer set search_path = public
as $$
begin
  insert into public.workspace_briefs as b (workspace_id, start_on, end_on, claimed_at, attempts)
    values (p_workspace_id, p_start, p_end, now(), 1)
    on conflict (workspace_id, start_on, end_on) do update
      set claimed_at = now(), attempts = b.attempts + 1
      where (b.claimed_at is null or b.claimed_at < now() - interval '2 minutes')
        and (b.generated_at is null or (
          b.generated_at < now() - p_max_age
          and not (b.source = 'ai' and b.generated_at >= (
            select (b.end_on + 1)::timestamp at time zone w.timezone
            from public.workspaces w where w.id = b.workspace_id
          ))
        ));
  return found;
end;
$$;

-- ── the weekly report ───────────────────────────────────────────────────────
-- Monday 9:00 where the workspace is, for the week before, if anything happened
-- in it. Two days late at most.
create or replace function public.weekly_reports_due(p_now timestamptz default now())
returns table (workspace_id uuid, start_on date, end_on date)
language sql stable security definer set search_path = public
as $$
  select w.id, m.monday - 7, m.monday - 1
  from public.workspaces w
  cross join lateral (
    select date_trunc('week', p_now at time zone w.timezone)::date as monday
  ) m
  where w.weekly_report_enabled
    and p_now >= (m.monday + time '09:00') at time zone w.timezone
    and p_now < (m.monday + 2 + time '09:00') at time zone w.timezone
    and (m.monday + time '09:00') at time zone w.timezone > w.weekly_report_enabled_since
    and exists (
      select 1 from public.task_events e
      where e.workspace_id = w.id
        and e.created_at >= (m.monday - 7)::timestamp at time zone w.timezone
        and e.created_at < m.monday::timestamp at time zone w.timezone
    )
    and not exists (
      select 1 from public.workspace_briefs b
      where b.workspace_id = w.id and b.start_on = m.monday - 7 and b.end_on = m.monday - 1
        and (b.announced_at is not null or b.attempts >= 5
          or b.claimed_at > p_now - interval '2 minutes')
    )
  order by w.id;
$$;

-- Tells the members, once, when it is there.
create or replace function public.announce_weekly_report(p_workspace_id uuid, p_start date)
returns boolean
language plpgsql security definer set search_path = public
as $$
declare
  v_brief jsonb;
begin
  update public.workspace_briefs b
    set announced_at = now()
    from public.workspaces w
    where b.workspace_id = p_workspace_id and b.start_on = p_start and b.end_on = p_start + 6
      and b.announced_at is null and b.generated_at is not null
      and w.id = b.workspace_id and w.weekly_report_enabled
    returning b.brief into v_brief;
  if not found then return false; end if;
  insert into public.notifications (
    user_id, workspace_id, notification_type, entity_type, title, body, metadata
  )
    select m.user_id, p_workspace_id, 'weekly_report_ready', 'workspace',
      'Your weekly report is ready', nullif(left(v_brief ->> 'headline', 200), ''),
      jsonb_build_object('week', p_start)
    from public.workspace_members m where m.workspace_id = p_workspace_id;
  return true;
end;
$$;

create or replace function public.call_weekly_reports_route()
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_config public.app_cron_config%rowtype;
begin
  select * into v_config from public.app_cron_config limit 1;
  if coalesce(v_config.target_url, '') = '' then return; end if;
  perform net.http_post(
    url := regexp_replace(v_config.target_url, '/api/cron/daily-reports.*$', '/api/cron/weekly-reports'),
    headers := jsonb_build_object(
      'Content-Type', 'application/json', 'x-cron-secret', v_config.cron_secret
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 60000
  );
end;
$$;
revoke all on function public.call_weekly_reports_route() from public, anon, authenticated;

select cron.unschedule(jobid) from cron.job where jobname = 'weekly-reports-tick';
select cron.schedule(
  'weekly-reports-tick',
  '*/15 * * * *',
  $cron$
  select public.call_weekly_reports_route()
  where exists (select 1 from public.weekly_reports_due());
  $cron$
);

-- ── how often ───────────────────────────────────────────────────────────────
create table if not exists public.ai_uses (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null check (kind in ('ask', 'suggest', 'draft')),
  used_at timestamptz not null default now()
);
create index if not exists ai_uses_recent_idx on public.ai_uses (user_id, kind, used_at);
alter table public.ai_uses enable row level security;
revoke all on public.ai_uses from public, anon, authenticated;

-- 'ok' (and counted), 'off' for a workspace without AI, or 'limit'.
create or replace function public.take_ai_use(p_workspace_id uuid, p_kind text)
returns text
language plpgsql security definer set search_path = public
as $$
declare
  v_user uuid := auth.uid();
begin
  if not coalesce(public.is_workspace_member(p_workspace_id), false) then
    raise exception 'not allowed: not a member of this workspace' using errcode = '42501';
  end if;
  if not (select w.ai_enabled from public.workspaces w where w.id = p_workspace_id) then
    return 'off';
  end if;
  -- Two questions at the same moment are counted one after the other.
  perform pg_advisory_xact_lock(hashtextextended('ai_uses:' || v_user::text, 0));
  delete from public.ai_uses where user_id = v_user and used_at < now() - interval '1 hour';
  if (select count(*) from public.ai_uses where user_id = v_user and kind = p_kind)
     >= (case p_kind when 'ask' then 40 else 20 end) then
    return 'limit';
  end if;
  insert into public.ai_uses (user_id, kind) values (v_user, p_kind);
  return 'ok';
end;
$$;

-- ── what a question is answered from ────────────────────────────────────────
-- p_words: the words of the question that say something, in lower case;
-- p_people: the members it names. They decide which tasks come first when there
-- are more than fit.
create or replace function public.ask_facts(p_workspace_id uuid, p_words text[], p_people uuid[])
returns jsonb
language sql stable security invoker set search_path = public
as $$
  with w as (
    select * from public.workspaces where id = p_workspace_id
  ), t as materialized (
    select * from public.task_facts(p_workspace_id)
  ), ranked as (
    select t.*, row_number() over (order by
      8 * s.hits + case when t.people && p_people then 4 else 0 end
        + case when t.is_late or t.status in ('working', 'blocked') then 2 else 0 end
        + case when t.is_soon or public.priority_rank(t.priority) < 2 then 1 else 0 end
        + case when t.is_open then 1 else 0 end desc,
      t.due_on nulls last, t.updated_at desc, t.id
    ) as place
    from t cross join lateral (
      select count(*) as hits from unnest(p_words) word
      where strpos(lower(concat_ws(' ', t.title, t.goal_name, t.description)), word) > 0
    ) s
    where t.is_open or s.hits > 0 or t.completed_at > now() - interval '14 days'
  )
  select jsonb_build_object(
    'workspace', w.name, 'shared', w.type = 'shared', 'timezone', w.timezone,
    'now', to_char(now() at time zone w.timezone, 'YYYY-MM-DD HH24:MI'),
    'totals', (
      select jsonb_build_object(
        'open', count(*) filter (where is_open),
        'late', count(*) filter (where is_late),
        'due_in_7_days', count(*) filter (where is_soon),
        'blocked', count(*) filter (where is_open and status = 'blocked'),
        'being_worked_on', count(*) filter (where is_open and status = 'working'),
        'without_anybody', count(*) filter (where is_open and people = '{}'),
        'finished_last_7_days', count(*) filter (
          where status = 'completed' and completed_at > now() - interval '7 days')
      ) from t
    ),
    'people', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', m.user_id, 'name', coalesce(nullif(btrim(p.full_name), ''), p.email, 'Someone'),
        'role', m.role, 'job_title', m.job_title,
        'open', (select count(*) from t where is_open and m.user_id = any (people)),
        'late', (select count(*) from t where is_late and m.user_id = any (people)),
        'due_in_7_days', (select count(*) from t where is_soon and m.user_id = any (people))
      ) order by m.joined_at, m.user_id)
      from public.workspace_members m join public.profiles p on p.id = m.user_id
      where m.workspace_id = p_workspace_id
    ), '[]'),
    'tasks', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', r.id, 'title', r.title, 'status', r.status, 'priority', r.priority,
        'progress', r.progress, 'due_on', r.due_on, 'due_time', left(r.due_time::text, 5),
        'late', r.is_late, 'goal_id', r.goal_id, 'parent', r.parent_title, 'people', r.people,
        'worked_seconds', r.worked_seconds, 'open', r.is_open,
        'finished_on', (r.completed_at at time zone w.timezone)::date,
        'note', case when r.place <= 25 then nullif(left(btrim(r.description), 200), '') end
      ) order by r.place) from ranked r where r.place <= 120
    ), '[]'),
    'tasks_left_out', (select greatest(count(*) - 120, 0) from ranked),
    'goals', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', g.id, 'name', g.name, 'status', g.status, 'target_date', g.target_date,
        'project_id', g.project_id, 'late', coalesce(g.status = 'active'
          and g.target_date < (now() at time zone w.timezone)::date, false),
        'total', (select count(*) from t where t.goal_id = g.id),
        'done', (select count(*) from t where t.goal_id = g.id and t.status in ('completed', 'skipped'))
      ) order by g.status, g.position, g.id)
      from (
        select * from public.goals where workspace_id = p_workspace_id and status <> 'archived'
        order by status, position, id limit 40
      ) g
    ), '[]'),
    'projects', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', p.id, 'name', p.name, 'status', p.status, 'health', p.health, 'start_on', p.start_on,
        'due_on', p.due_on, 'client', p.client_name,
        'late', coalesce(p.status not in ('completed', 'archived')
          and p.due_on < (now() at time zone w.timezone)::date, false),
        'people', array(
          select pm.user_id from public.project_members pm where pm.project_id = p.id
          order by pm.is_lead desc, pm.added_at, pm.user_id
        ),
        'lead', (select pm.user_id from public.project_members pm where pm.project_id = p.id and pm.is_lead limit 1),
        'last_update', (
          select left(pp.body, 300) from public.project_posts pp
          where pp.project_id = p.id and pp.kind = 'update' order by pp.created_at desc limit 1
        )
      ) order by p.name, p.id)
      from (
        select * from public.projects where workspace_id = p_workspace_id and status <> 'archived'
        order by updated_at desc, id limit 30
      ) p
    ), '[]'),
    'blockers', coalesce((
      select jsonb_agg(jsonb_build_object(
        'task_id', b.task_id, 'reason', left(b.reason, 200), 'by', b.created_by,
        'since', (b.created_at at time zone w.timezone)::date,
        'waiting_for', array(
          select bm.mentioned_user_id from public.task_blocker_mentions bm
          where bm.blocker_id = b.id and bm.removed_at is null
          order by bm.created_at, bm.mentioned_user_id
        )
      ) order by b.created_at, b.id)
      from (
        select b.* from public.task_blockers b join t on t.id = b.task_id and t.is_open
        where b.resolved_at is null order by b.created_at, b.id limit 30
      ) b
    ), '[]'),
    'events', case when w.type = 'personal' or w.events_enabled then coalesce((
      select jsonb_agg(jsonb_build_object(
        'title', e.title, 'at', to_char(e.upcoming_occurrences[1] at time zone w.timezone, 'YYYY-MM-DD HH24:MI'),
        'repeats', e.recurrence, 'personal', e.scope = 'personal'
      ) order by e.upcoming_occurrences[1], e.id)
      from (
        select * from public.list_workspace_events(p_workspace_id) e
        where e.status = 'scheduled' and e.upcoming_occurrences[1] < now() + interval '14 days'
        order by e.upcoming_occurrences[1], e.id limit 20
      ) e
    ), '[]') else '[]' end,
    'updates', coalesce((
      select jsonb_agg(jsonb_build_object(
        'person', u.user_id, 'day', u.report_date, 'kind', u.item_type, 'text', left(u.content, 200)
      ) order by u.report_date desc, u.user_id, u.position)
      from (
        select d.user_id, d.report_date, i.item_type, i.content, i.position
        from public.daily_updates d join public.daily_update_items i on i.daily_update_id = d.id
        where d.workspace_id = p_workspace_id
          and d.report_date > (now() at time zone w.timezone)::date - 4
        order by d.report_date desc, d.user_id, i.position limit 40
      ) u
    ), '[]'),
    'ideas', coalesce((
      select jsonb_agg(jsonb_build_object('title', i.title, 'status', i.status) order by i.created_at desc, i.id)
      from (
        select * from public.ideas where workspace_id = p_workspace_id and archived_at is null
        order by created_at desc, id limit 15
      ) i
    ), '[]')
  )
  from w;
$$;

-- ── what a project update is drafted from ───────────────────────────────────
-- Since the last update, a month at most. "has_clients": what blocks the work is
-- then not for the draft.
create or replace function public.project_update_facts(p_project_id uuid)
returns jsonb
language sql stable security invoker set search_path = public
as $$
  with p as (
    select pr.*, w.timezone, greatest(now() - interval '30 days', coalesce((
      select max(pp.created_at) from public.project_posts pp
      where pp.project_id = pr.id and pp.kind = 'update'
    ), pr.created_at)) as since
    from public.projects pr join public.workspaces w on w.id = pr.workspace_id
    where pr.id = p_project_id
  ), t as materialized (
    select f.* from p
    cross join lateral public.task_facts(p.workspace_id) f
    join public.goals g on g.id = f.goal_id and g.project_id = p.id and g.status <> 'archived'
  )
  select jsonb_build_object(
    'workspace_id', p.workspace_id, 'name', p.name, 'status', p.status, 'health', p.health,
    'start_on', p.start_on, 'due_on', p.due_on, 'since', p.since,
    'today', (now() at time zone p.timezone)::date,
    'has_clients', exists (select 1 from public.project_clients c where c.project_id = p.id),
    'total', (select count(*) from t),
    'done', (select count(*) from t where status in ('completed', 'skipped')),
    'finished_goals', coalesce((
      select jsonb_agg(g.name order by g.completed_at, g.id) from public.goals g
      where g.project_id = p.id and g.status = 'completed' and g.completed_at >= p.since
    ), '[]'),
    'finished', coalesce((
      select jsonb_agg(x.title order by x.completed_at, x.id) from (
        select * from t where status = 'completed' and completed_at >= p.since
        order by public.priority_rank(priority), worked_seconds desc, completed_at desc, id limit 12
      ) x
    ), '[]'),
    'working', coalesce((
      select jsonb_agg(x.title order by x.updated_at desc, x.id) from (
        select * from t where is_open and status in ('working', 'paused') order by updated_at desc, id limit 6
      ) x
    ), '[]'),
    'late', coalesce((
      select jsonb_agg(x.title order by x.due_on, x.id) from (
        select * from t where is_late order by due_on, id limit 6
      ) x
    ), '[]'),
    'soon', coalesce((
      select jsonb_agg(x.title order by x.due_on, x.id) from (
        select * from t where is_soon order by due_on, id limit 6
      ) x
    ), '[]'),
    'blocked', coalesce((
      select jsonb_agg(jsonb_build_object('title', x.title, 'reason', left(x.reason, 200)) order by x.created_at, x.id)
      from (
        select t.id, t.title, b.reason, b.created_at
        from t join public.task_blockers b on b.task_id = t.id and b.resolved_at is null
        where t.is_open order by b.created_at, t.id limit 5
      ) x
    ), '[]')
  )
  from p;
$$;

do $$
declare
  v_function text;
begin
  foreach v_function in array array[
    'take_ai_use(uuid, text)', 'ask_facts(uuid, text[], uuid[])', 'project_update_facts(uuid)'
  ] loop
    execute format('revoke all on function public.%s from public, anon', v_function);
    execute format('grant execute on function public.%s to authenticated', v_function);
  end loop;
  foreach v_function in array array[
    'workspace_brief_facts(uuid, date, date)', 'claim_workspace_brief(uuid, date, date, interval)',
    'weekly_reports_due(timestamptz)', 'announce_weekly_report(uuid, date)'
  ] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', v_function);
    execute format('grant execute on function public.%s to service_role', v_function);
  end loop;
end;
$$;

-- ── notifications ───────────────────────────────────────────────────────────
-- Every type there is so far, and the new one.
alter table public.notifications drop constraint if exists notifications_notification_type_check;
alter table public.notifications add constraint notifications_notification_type_check check (
  notification_type in (
    'assigned', 'reassigned', 'completed', 'reopened', 'task_unblocked',
    'goal_completed', 'invitation_accepted', 'invitation_rejected',
    'member_joined', 'member_removed', 'note_added', 'daily_report_ready', 'weekly_report_ready',
    'role_changed', 'access_changed', 'ownership_received',
    'message_received',
    'project_added', 'project_update', 'project_comment', 'project_client_joined',
    'timer_stopped', 'blocker_mention', 'blocker_resolved',
    'daily_update_mention',
    'development_branch_detected', 'development_pr_opened',
    'development_pr_merged', 'development_needs_attention',
    'event_reminder', 'personal_event_reminder',
    'event_updated', 'event_cancelled',
    'task_due_reminder', 'task_overdue'
  )
);

create or replace function public.notification_preference_key(p_type text)
returns text
language sql immutable
as $$
  select case p_type
    when 'personal_event_reminder' then 'event_personal_reminders'
    when 'event_reminder' then 'event_workspace_reminders'
    when 'event_updated' then 'event_changes'
    when 'event_cancelled' then 'event_cancellations'
    when 'assigned' then 'task_assigned'
    when 'reassigned' then 'task_assigned'
    when 'completed' then 'task_status'
    when 'reopened' then 'task_status'
    when 'task_unblocked' then 'task_status'
    when 'timer_stopped' then 'task_status'
    when 'task_due_reminder' then 'task_due'
    when 'task_overdue' then 'task_due'
    when 'note_added' then 'task_notes'
    when 'development_branch_detected' then 'development_branch'
    when 'development_pr_opened' then 'development_pr_opened'
    when 'development_pr_merged' then 'development_pr_merged'
    when 'development_needs_attention' then 'development_attention'
    when 'blocker_mention' then 'mentions'
    when 'daily_update_mention' then 'mentions'
    when 'blocker_resolved' then 'blockers_resolved'
    when 'goal_completed' then 'goals'
    when 'message_received' then 'messages'
    when 'project_added' then 'projects'
    when 'project_update' then 'projects'
    when 'project_comment' then 'projects'
    when 'project_client_joined' then 'projects'
    when 'member_joined' then 'members'
    when 'role_changed' then 'members'
    when 'access_changed' then 'members'
    when 'ownership_received' then 'members'
    when 'invitation_accepted' then 'members'
    when 'invitation_rejected' then 'members'
    when 'daily_report_ready' then 'daily_reports'
    when 'weekly_report_ready' then 'daily_reports'
    else null
  end;
$$;

create or replace function public.notification_emailed(p_type text)
returns boolean
language sql immutable
as $$
  select p_type in (
    'assigned', 'reassigned', 'reopened', 'task_due_reminder', 'task_overdue', 'timer_stopped',
    'note_added', 'blocker_mention', 'daily_update_mention', 'message_received',
    'project_added', 'project_update', 'project_comment',
    'event_updated', 'event_cancelled', 'development_needs_attention',
    'role_changed', 'access_changed', 'ownership_received', 'weekly_report_ready'
  );
$$;
