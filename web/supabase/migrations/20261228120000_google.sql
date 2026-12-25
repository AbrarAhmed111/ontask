-- Google: a person's own connection, video call links on events, and files that
-- live in Google Drive.
--
-- Meetings from Google Calendar are read when a page needs them and never stored.
-- See docs/superpowers/specs/2026-12-25-google-design.md.

-- ── the connection ──────────────────────────────────────────────────────────
-- One per person. The tokens are encrypted by the server before they get here;
-- even so, nobody signed in can read this table. Only the server does.
create table if not exists public.google_connections (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  google_email text not null,
  scopes text[] not null default '{}',
  refresh_token text,
  access_token text,
  access_token_expires_at timestamptz,
  -- 'expired': Google no longer accepts the tokens; the person connects again.
  status text not null default 'connected',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint google_connections_status_check check (status in ('connected', 'expired'))
);
alter table public.google_connections enable row level security;
revoke all on public.google_connections from public, anon, authenticated;
grant select, insert, update, delete on public.google_connections to service_role;

-- ── video call links ────────────────────────────────────────────────────────
-- Not a column of workspace_events: every member can read an event, and a link
-- lets anybody who has it into the call.
create table if not exists public.workspace_event_meetings (
  event_id uuid primary key references public.workspace_events(id) on delete cascade,
  url text not null,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  constraint workspace_event_meetings_url_check
    check (char_length(url) <= 500 and url ~ '^https://[^[:space:]/]+[^[:space:]]*$')
);
create index if not exists workspace_event_meetings_created_by_idx
  on public.workspace_event_meetings (created_by);

-- Whoever made the event and those it is for, while they are in the workspace.
create or replace function public.is_invited_to_event(p_event_id uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.workspace_events e
    where e.id = p_event_id
      and e.created_by = (select auth.uid())
      and public.is_workspace_member(e.workspace_id)
  ) or (select auth.uid()) in (
    select public.workspace_event_recipients(p_event_id)
  );
$$;
revoke all on function public.is_invited_to_event(uuid) from public, anon;
grant execute on function public.is_invited_to_event(uuid) to authenticated;

-- So that those who are not invited are told there is a link for others.
create or replace function public.event_has_meeting(p_event_id uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.workspace_event_meetings m
    join public.workspace_events e on e.id = m.event_id
    where m.event_id = p_event_id
      and public.is_workspace_member(e.workspace_id)
      and (e.scope = 'workspace' or e.created_by = (select auth.uid()))
  );
$$;
revoke all on function public.event_has_meeting(uuid) from public, anon;
grant execute on function public.event_has_meeting(uuid) to authenticated;

alter table public.workspace_event_meetings enable row level security;
revoke all on public.workspace_event_meetings from public, anon, authenticated;
grant select on public.workspace_event_meetings to authenticated;
grant select, insert, update, delete on public.workspace_event_meetings to service_role;
drop policy if exists "workspace_event_meetings_select" on public.workspace_event_meetings;
create policy "workspace_event_meetings_select" on public.workspace_event_meetings
  for select using (public.is_invited_to_event(event_id));

-- Puts a link on an event, changes it, or takes it away (null). Whoever may
-- change the event may do this.
create or replace function public.set_workspace_event_meeting(p_event_id uuid, p_url text)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_event public.workspace_events%rowtype;
  v_url text := nullif(btrim(coalesce(p_url, '')), '');
begin
  select * into v_event from public.workspace_events where id = p_event_id;
  if v_event.id is null
     or not coalesce(public.can_manage_workspace_event(v_event, auth.uid()), false) then
    raise exception 'not allowed to change this event' using errcode = '42501';
  end if;
  if v_url is null then
    delete from public.workspace_event_meetings where event_id = p_event_id;
  else
    begin
      insert into public.workspace_event_meetings (event_id, url, created_by)
        values (p_event_id, v_url, auth.uid())
        on conflict (event_id) do update
          set url = excluded.url, created_by = excluded.created_by;
    exception when check_violation then
      raise exception 'The video call link has to start with https://.' using errcode = '22023';
    end;
  end if;
  -- The pages that show the event listen to the event itself.
  update public.workspace_events set updated_at = now() where id = p_event_id;
end;
$$;
revoke all on function public.set_workspace_event_meeting(uuid, text) from public, anon;
grant execute on function public.set_workspace_event_meeting(uuid, text) to authenticated;

-- Both lists of events, now with the link. The return type changes, so they are
-- dropped first.
drop function if exists public.list_my_events();
drop function if exists public.list_workspace_events(uuid);
create or replace function public.list_workspace_events(p_workspace_id uuid)
returns table (
  id uuid,
  workspace_id uuid,
  workspace_name text,
  workspace_slug text,
  workspace_type text,
  scope text,
  created_by uuid,
  title text,
  description text,
  starts_on date,
  start_time time,
  timezone text,
  duration_minutes integer,
  recurrence text,
  reminder_offsets integer[],
  audience text,
  audience_user_ids uuid[],
  daily_update_prompt boolean,
  status text,
  cancelled_at timestamptz,
  upcoming_occurrences timestamptz[],
  last_occurrence_at timestamptz,
  created_at timestamptz,
  updated_at timestamptz,
  meeting_url text,
  has_meeting boolean
)
language sql stable security invoker set search_path = public
as $$
  with target as (
    select w.id, w.type from public.workspaces w where w.id = p_workspace_id
  )
  select
    e.id, e.workspace_id, w.name, w.slug, w.type, e.scope, e.created_by,
    e.title, e.description, e.starts_on, e.start_time, e.timezone,
    e.duration_minutes, e.recurrence, e.reminder_offsets, e.audience,
    coalesce(array(
      select a.user_id from public.workspace_event_audience a
      where a.event_id = e.id order by a.user_id
    ), '{}'),
    e.daily_update_prompt, e.status, e.cancelled_at,
    case when e.status = 'scheduled' then public.workspace_event_upcoming_occurrences(
      e.starts_on, e.start_time, e.timezone, e.recurrence, now(), 5)
    else '{}'::timestamptz[] end,
    public.workspace_event_previous_occurrence(
      e.starts_on, e.start_time, e.timezone, e.recurrence, now()),
    e.created_at, e.updated_at,
    -- Its row rule leaves the link out for whoever is not invited.
    m.url, public.event_has_meeting(e.id)
  from target t
  join public.workspace_events e on (
    (t.type = 'shared' and e.workspace_id = t.id)
    or (t.type = 'personal' and e.scope = 'personal' and e.created_by = auth.uid())
  )
  join public.workspaces w on w.id = e.workspace_id
  left join public.workspace_event_meetings m on m.event_id = e.id
  where w.events_enabled or w.id = t.id;
$$;
revoke all on function public.list_workspace_events(uuid) from public, anon;
grant execute on function public.list_workspace_events(uuid) to authenticated;

create or replace function public.list_my_events()
returns table (
  id uuid,
  workspace_id uuid,
  workspace_name text,
  workspace_slug text,
  workspace_type text,
  scope text,
  created_by uuid,
  title text,
  description text,
  starts_on date,
  start_time time,
  timezone text,
  duration_minutes integer,
  recurrence text,
  reminder_offsets integer[],
  audience text,
  audience_user_ids uuid[],
  daily_update_prompt boolean,
  status text,
  cancelled_at timestamptz,
  upcoming_occurrences timestamptz[],
  last_occurrence_at timestamptz,
  created_at timestamptz,
  updated_at timestamptz,
  meeting_url text,
  has_meeting boolean
)
language sql stable security invoker set search_path = public
as $$
  -- A personal event made in a shared workspace is in that workspace's list and
  -- in the Personal Workspace's.
  select distinct on (e.id) e.*
  from public.workspace_members m
  join public.workspaces w on w.id = m.workspace_id
  cross join lateral public.list_workspace_events(w.id) e
  where m.user_id = (select auth.uid())
    and (w.type = 'personal' or w.events_enabled)
    and e.status = 'scheduled'
    and (
      e.scope = 'personal' or e.audience = 'everyone'
      or (select auth.uid()) = any (e.audience_user_ids)
    )
  order by e.id;
$$;
revoke all on function public.list_my_events() from public, anon;
grant execute on function public.list_my_events() to authenticated;

-- ── files in Google Drive ───────────────────────────────────────────────────
-- A row with a link instead of a stored file. Drive decides who can open it.
alter table public.workspace_resources add column if not exists external_url text;
alter table public.workspace_resources alter column storage_path drop not null;
alter table public.workspace_resources drop constraint if exists workspace_resources_place_check;
alter table public.workspace_resources add constraint workspace_resources_place_check check (
  (storage_path is null) <> (external_url is null)
  and (external_url is null or (
    char_length(external_url) <= 2000
    and external_url ~ '^https://(docs|drive|sheets|slides)\.google\.com/[^[:space:]]*$'
  ))
);

-- What a client reads, now with the link of a file in Drive.
create or replace function public.get_client_project(p_project_id uuid)
returns jsonb
language sql stable security definer set search_path = public
as $$
  select jsonb_build_object(
    'id', p.id, 'name', p.name, 'description', p.description, 'client_name', p.client_name,
    'status', p.status, 'health', p.health, 'start_on', p.start_on, 'due_on', p.due_on,
    'completed_at', p.completed_at,
    'workspace_name', w.name, 'accent', w.accent, 'access', to_jsonb(c.access),
    'goals', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', g.id, 'name', g.name, 'status', g.status, 'target_date', g.target_date,
        'total', (select count(*) from public.workspace_tasks t where t.goal_id = g.id),
        'done', (select count(*) from public.workspace_tasks t
          where t.goal_id = g.id and t.status in ('completed', 'skipped'))
      ) order by g.position, g.id)
      from public.goals g where g.project_id = p.id and g.status <> 'archived'
    ), '[]'),
    'tasks', case when 'tasks' = any (c.access) then coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', t.id, 'goal_id', t.goal_id, 'parent_task_id', t.parent_task_id,
        'title', t.title, 'status', t.status, 'due_on', t.due_on,
        'assignee', case when 'team' = any (c.access)
          then (select coalesce(nullif(btrim(a.full_name), ''), 'Someone')
            from public.profiles a where a.id = t.assigned_to) end
      ) order by t.position, t.id)
      from public.workspace_tasks t join public.goals g on g.id = t.goal_id
      where g.project_id = p.id and g.status <> 'archived'
    ), '[]') end,
    'team', case when 'team' = any (c.access) then coalesce((
      select jsonb_agg(jsonb_build_object(
        'name', coalesce(nullif(btrim(a.full_name), ''), 'Someone'), 'avatar_url', a.avatar_url,
        'role', m.role, 'is_lead', m.is_lead
      ) order by m.is_lead desc, m.added_at, m.user_id)
      from public.project_members m join public.profiles a on a.id = m.user_id
      where m.project_id = p.id
    ), '[]') end,
    'files', case when 'files' = any (c.access) then coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', r.id, 'file_name', r.file_name, 'file_type', r.file_type, 'file_size', r.file_size,
        'storage_path', r.storage_path, 'external_url', r.external_url,
        'created_at', r.created_at
      ) order by r.created_at desc, r.id)
      from public.workspace_resources r where r.project_id = p.id
    ), '[]') end
  )
  from public.project_clients c
  join public.projects p on p.id = c.project_id
  join public.workspaces w on w.id = p.workspace_id
  where c.project_id = p_project_id and c.user_id = auth.uid();
$$;
revoke all on function public.get_client_project(uuid) from public, anon;
grant execute on function public.get_client_project(uuid) to authenticated;
