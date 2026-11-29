-- Events (project_document/events-functionality.md).
--
-- An Event is "what is happening and when"; a reminder is "when before it
-- people are told". Reminders are not rows of their own: an event carries the
-- offsets (minutes before) it reminds at, and the scheduler works out which
-- occurrence each one belongs to.
--
-- Two kinds, one table:
--   * personal  -- private to its creator. It lives in the workspace it was
--                  created in (a shared workspace OR the Personal Workspace),
--                  is visible to nobody else there, and is listed together
--                  with the creator's other personal events on the Personal
--                  Workspace's Events page.
--   * workspace -- belongs to a shared workspace; every member can see it;
--                  reminders go to everyone or to selected members.
--
-- Time. An event is a wall-clock time (starts_on + start_time) in an IANA
-- timezone, never a bare instant: "9:00 in Asia/Karachi" stays 9:00 across
-- DST changes, and Postgres's AT TIME ZONE turns each occurrence into an
-- instant. The event keeps its own timezone (defaulting to the workspace's in
-- the UI), so a later change to the workspace timezone does not move events.
--
-- Recurrence is deliberately small (none/daily/weekdays/weekly/monthly) and
-- computed, never materialised: workspace_event_occurs_on() decides whether a
-- local date has an occurrence, and the next/previous occurrence is found by
-- walking at most ~40 local days. Monthly on the 29th-31st falls on the last
-- day of shorter months.
--
-- Scheduling is server-side and runs whether or not anyone has OnTask open:
-- pg_cron calls process_workspace_event_reminders() every minute, directly in
-- SQL. Each event stores `next_reminder_at` (indexed) so a tick reads only the
-- events that are due, and `reminders_checked_through`, a watermark: a tick
-- sends the reminders that fell due after the watermark (dropping any older
-- than 10 minutes -- a late "starts in 15 minutes" is worse than none), then
-- moves the watermark and next_reminder_at forward. Every send is claimed in
-- workspace_event_reminder_deliveries (event, occurrence, offset, user) first,
-- so a repeated or overlapping tick can never notify anyone twice.
--
-- Effective rule for a reminder: the Events module is on in the workspace AND
-- (for workspace events) the workspace's event notifications are on AND the
-- recipient's own preference allows it (enforced by the notifications trigger
-- from 20260926210000_notification_preferences.sql).
--
-- All writes go through the RPCs below; the tables are read-only to clients.

-- ── workspace settings (owner-only through workspaces_update_owner) ────────
alter table public.workspaces
  add column if not exists events_enabled boolean not null default true,
  add column if not exists events_overview_enabled boolean not null default true,
  add column if not exists events_countdown_enabled boolean not null default true,
  add column if not exists events_notifications_enabled boolean not null default true,
  add column if not exists events_members_can_create boolean not null default true;

-- ── notifications: new types, the event entity, and a metadata column ──────
-- metadata carries what a client needs to render an event notification in the
-- reader's own timezone (the occurrence instant) and which actions to offer.
alter table public.notifications add column if not exists metadata jsonb;

alter table public.notifications drop constraint if exists notifications_notification_type_check;
alter table public.notifications add constraint notifications_notification_type_check check (
  notification_type in (
    'assigned', 'reassigned', 'completed', 'reopened', 'task_unblocked',
    'goal_completed', 'invitation_accepted', 'invitation_rejected',
    'member_joined', 'member_removed', 'note_added', 'daily_report_ready',
    'timer_stopped', 'blocker_mention', 'blocker_resolved',
    'daily_update_mention',
    'development_branch_detected', 'development_pr_opened',
    'development_pr_merged', 'development_needs_attention',
    'event_reminder', 'personal_event_reminder',
    'event_updated', 'event_cancelled'
  )
);

alter table public.notifications drop constraint if exists notifications_entity_type_check;
alter table public.notifications add constraint notifications_entity_type_check check (
  entity_type in ('task', 'goal', 'resource', 'note', 'workspace', 'daily_update', 'event')
);

-- ── Activity: workspace events only (personal events are private) ─────────
alter table public.task_events drop constraint if exists task_events_event_type_check;
alter table public.task_events add constraint task_events_event_type_check check (
  event_type in (
    'created', 'edited', 'deleted',
    'assigned', 'reassigned', 'unassigned',
    'started', 'paused', 'resumed', 'completed', 'skipped', 'reopened',
    'progress_changed', 'parent_changed', 'reordered',
    'member_invited', 'invitation_accepted', 'invitation_rejected',
    'invitation_cancelled', 'member_joined', 'member_removed',
    'goal_created', 'goal_updated', 'goal_completed', 'goal_archived',
    'goal_deleted',
    'goal_task_created', 'goal_subtask_created',
    'dependency_added', 'dependency_removed', 'task_blocked', 'task_unblocked',
    'note_added', 'note_updated', 'note_deleted',
    'resource_uploaded', 'resource_updated', 'resource_deleted',
    'task_blocker_added', 'task_blocker_updated', 'task_blocker_mention',
    'task_blocker_resolved',
    'work_session_started', 'work_session_ended',
    'development_tracking_enabled',
    'development_branch_detected',
    'development_pr_opened',
    'development_pr_closed',
    'development_pr_merged',
    'development_branch_deleted',
    'development_branch_restored',
    'event_created', 'event_updated', 'event_cancelled', 'event_deleted'
  )
);

-- ── the event ───────────────────────────────────────────────────────────────
-- The reminder choices OnTask offers, each at most once.
create or replace function public.is_valid_event_reminder_offsets(p_offsets integer[])
returns boolean
language sql immutable
as $$
  select coalesce(
    p_offsets <@ array[0, 5, 10, 15, 30, 60, 1440]
    and cardinality(p_offsets) = cardinality(array(select distinct unnest(p_offsets))),
    false
  );
$$;

create table if not exists public.workspace_events (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  scope text not null,
  created_by uuid references public.profiles(id) on delete set null,
  title text not null,
  description text,
  starts_on date not null,
  start_time time not null,
  timezone text not null,
  duration_minutes integer,
  recurrence text not null default 'none',
  -- Minutes before each occurrence to remind at; empty = no reminder.
  reminder_offsets integer[] not null default '{15}',
  audience text not null,
  -- Workspace events only: the reminder also asks people to have their Daily
  -- Update ready and links to it.
  daily_update_prompt boolean not null default false,
  status text not null default 'scheduled',
  cancelled_at timestamptz,
  cancelled_by uuid references public.profiles(id) on delete set null,
  reminders_checked_through timestamptz not null default now(),
  next_reminder_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint workspace_events_scope_check check (scope in ('personal', 'workspace')),
  constraint workspace_events_title_check
    check (char_length(btrim(title)) between 1 and 120),
  constraint workspace_events_description_check
    check (description is null or char_length(description) <= 2000),
  constraint workspace_events_duration_check
    check (duration_minutes is null or duration_minutes between 1 and 1440),
  constraint workspace_events_recurrence_check
    check (recurrence in ('none', 'daily', 'weekdays', 'weekly', 'monthly')),
  constraint workspace_events_reminder_offsets_check
    check (public.is_valid_event_reminder_offsets(reminder_offsets)),
  constraint workspace_events_audience_check check (
    (scope = 'personal' and audience = 'self')
    or (scope = 'workspace' and audience in ('everyone', 'selected'))
  ),
  constraint workspace_events_daily_update_prompt_check
    check (scope = 'workspace' or not daily_update_prompt),
  constraint workspace_events_status_check check (
    (status = 'scheduled' and cancelled_at is null)
    or (status = 'cancelled' and cancelled_at is not null)
  ),
  constraint workspace_events_timezone_check
    check (public.is_valid_timezone_name(timezone))
);

create index if not exists workspace_events_workspace_idx
  on public.workspace_events (workspace_id, scope, status);
create index if not exists workspace_events_creator_idx
  on public.workspace_events (created_by, scope);
create index if not exists workspace_events_due_reminder_idx
  on public.workspace_events (next_reminder_at)
  where status = 'scheduled' and next_reminder_at is not null;

-- Selected members of an event whose audience is 'selected'.
create table if not exists public.workspace_event_audience (
  event_id uuid not null references public.workspace_events(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  primary key (event_id, user_id)
);

create index if not exists workspace_event_audience_user_idx
  on public.workspace_event_audience (user_id);

-- One row per reminder actually sent: the idempotency record.
create table if not exists public.workspace_event_reminder_deliveries (
  event_id uuid not null references public.workspace_events(id) on delete cascade,
  occurrence_at timestamptz not null,
  offset_minutes integer not null,
  user_id uuid not null references public.profiles(id) on delete cascade,
  delivered_at timestamptz not null default now(),
  primary key (event_id, occurrence_at, offset_minutes, user_id)
);

create index if not exists workspace_event_reminder_deliveries_user_idx
  on public.workspace_event_reminder_deliveries (user_id);

-- ── RLS ─────────────────────────────────────────────────────────────────────
alter table public.workspace_events enable row level security;
alter table public.workspace_event_audience enable row level security;
alter table public.workspace_event_reminder_deliveries enable row level security;

-- Workspace events: every current member. Personal events: only their creator,
-- and only while still a member of the workspace they live in.
drop policy if exists "workspace_events_select" on public.workspace_events;
create policy "workspace_events_select" on public.workspace_events
  for select using (
    public.is_workspace_member(workspace_id)
    and (scope = 'workspace' or created_by = auth.uid())
  );

-- Whoever can see the event can see who it is for (the subquery goes through
-- workspace_events' own policy).
drop policy if exists "workspace_event_audience_select" on public.workspace_event_audience;
create policy "workspace_event_audience_select" on public.workspace_event_audience
  for select using (
    exists (select 1 from public.workspace_events e where e.id = event_id)
  );

revoke all on public.workspace_events from anon, authenticated;
revoke all on public.workspace_event_audience from anon, authenticated;
revoke all on public.workspace_event_reminder_deliveries from anon, authenticated;
grant select on public.workspace_events to authenticated;
grant select on public.workspace_event_audience to authenticated;

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public'
      and tablename = 'workspace_events'
  ) then
    alter publication supabase_realtime add table public.workspace_events;
  end if;
end;
$$;

-- ── recurrence ──────────────────────────────────────────────────────────────
-- Whether an event starting on p_starts_on and repeating p_recurrence has an
-- occurrence on local date p_day. Mirrored in src/lib/events/recurrence.ts.
create or replace function public.workspace_event_occurs_on(
  p_starts_on date, p_recurrence text, p_day date
)
returns boolean
language sql immutable
as $$
  select p_day >= p_starts_on and case p_recurrence
    when 'none' then p_day = p_starts_on
    when 'daily' then true
    when 'weekdays' then extract(isodow from p_day) < 6
    when 'weekly' then (p_day - p_starts_on) % 7 = 0
    when 'monthly' then extract(day from p_day) = least(
      extract(day from p_starts_on),
      extract(day from (date_trunc('month', p_day) + interval '1 month - 1 day'))
    )
    else false
  end;
$$;

-- The instant a local date + time is in a timezone.
create or replace function public.workspace_event_at(
  p_day date, p_time time, p_timezone text
)
returns timestamptz
language sql stable
as $$
  select (p_day + p_time) at time zone p_timezone;
$$;

-- The first occurrence strictly after p_after, or null (a one-off event that
-- has already happened).
create or replace function public.workspace_event_next_occurrence(
  p_starts_on date, p_start_time time, p_timezone text, p_recurrence text,
  p_after timestamptz
)
returns timestamptz
language plpgsql stable
as $$
declare
  -- A day early: a local date can hold an instant after p_after even when
  -- p_after's own local date has moved on (DST, and occurrences near midnight).
  v_day date := greatest(p_starts_on, (p_after at time zone p_timezone)::date - 1);
  v_at timestamptz;
begin
  if p_recurrence = 'none' then
    v_at := public.workspace_event_at(p_starts_on, p_start_time, p_timezone);
    return case when v_at > p_after then v_at end;
  end if;
  -- The longest gap between two occurrences is a month.
  for i in 0..40 loop
    if public.workspace_event_occurs_on(p_starts_on, p_recurrence, v_day) then
      v_at := public.workspace_event_at(v_day, p_start_time, p_timezone);
      if v_at > p_after then
        return v_at;
      end if;
    end if;
    v_day := v_day + 1;
  end loop;
  return null;
end;
$$;

-- The latest occurrence at or before p_at, or null (not started yet).
create or replace function public.workspace_event_previous_occurrence(
  p_starts_on date, p_start_time time, p_timezone text, p_recurrence text,
  p_at timestamptz
)
returns timestamptz
language plpgsql stable
as $$
declare
  v_day date := (p_at at time zone p_timezone)::date + 1;
  v_at timestamptz;
begin
  if p_recurrence = 'none' then
    v_at := public.workspace_event_at(p_starts_on, p_start_time, p_timezone);
    return case when v_at <= p_at then v_at end;
  end if;
  for i in 0..40 loop
    exit when v_day < p_starts_on;
    if public.workspace_event_occurs_on(p_starts_on, p_recurrence, v_day) then
      v_at := public.workspace_event_at(v_day, p_start_time, p_timezone);
      if v_at <= p_at then
        return v_at;
      end if;
    end if;
    v_day := v_day - 1;
  end loop;
  return null;
end;
$$;

-- The next p_count occurrences strictly after p_after (fewer when the event
-- ends -- a one-off has at most one). What the client counts down through, so
-- the Overview can move on to the next occurrence without asking again.
create or replace function public.workspace_event_upcoming_occurrences(
  p_starts_on date, p_start_time time, p_timezone text, p_recurrence text,
  p_after timestamptz, p_count integer
)
returns timestamptz[]
language plpgsql stable
as $$
declare
  v_result timestamptz[] := '{}';
  v_at timestamptz := p_after;
begin
  for i in 1..least(greatest(p_count, 0), 20) loop
    v_at := public.workspace_event_next_occurrence(
      p_starts_on, p_start_time, p_timezone, p_recurrence, v_at);
    exit when v_at is null;
    v_result := v_result || v_at;
  end loop;
  return v_result;
end;
$$;

-- The earliest reminder of this event strictly after p_after, across all of
-- its offsets. For offset k, the first reminder after p_after belongs to the
-- first occurrence after p_after + k.
create or replace function public.workspace_event_next_reminder(
  p_event public.workspace_events, p_after timestamptz
)
returns timestamptz
language sql stable
as $$
  select min(
    public.workspace_event_next_occurrence(
      p_event.starts_on, p_event.start_time, p_event.timezone,
      p_event.recurrence, p_after + make_interval(mins => o)
    ) - make_interval(mins => o)
  )
  from unnest(p_event.reminder_offsets) as o
  where p_event.status = 'scheduled';
$$;

-- Keeps the schedule right whenever the timing, reminders or status change: a
-- changed event starts checking from now (a reminder whose moment already
-- passed is not sent retroactively) and gets a fresh next_reminder_at. The
-- scheduler's own updates touch neither field, so they don't reset anything.
create or replace function public.schedule_workspace_event()
returns trigger
language plpgsql
as $$
begin
  if tg_op = 'INSERT'
     or new.starts_on is distinct from old.starts_on
     or new.start_time is distinct from old.start_time
     or new.timezone is distinct from old.timezone
     or new.recurrence is distinct from old.recurrence
     or new.reminder_offsets is distinct from old.reminder_offsets
     or new.status is distinct from old.status then
    new.reminders_checked_through := now();
    new.next_reminder_at := public.workspace_event_next_reminder(new, now());
  end if;
  return new;
end;
$$;

drop trigger if exists workspace_events_schedule on public.workspace_events;
create trigger workspace_events_schedule
  before insert or update on public.workspace_events
  for each row execute function public.schedule_workspace_event();

-- ── wording (for notification text; the UI formats in the reader's zone) ───
create or replace function public.workspace_event_clock(p_time time)
returns text
language sql immutable
as $$
  select to_char(date '2000-01-01' + p_time, 'FMHH12:MI AM');
$$;

-- "Every weekday · 9:00 AM", "Mon, Sep 28 · 3:00 PM", "Every month on the 1st · 10:00 AM".
create or replace function public.workspace_event_schedule_label(
  p_starts_on date, p_start_time time, p_recurrence text
)
returns text
language sql immutable
as $$
  select case p_recurrence
    when 'daily' then 'Every day'
    when 'weekdays' then 'Every weekday'
    when 'weekly' then 'Every ' || to_char(p_starts_on, 'FMDay')
    when 'monthly' then 'Every month on the ' || to_char(p_starts_on, 'FMDDth')
    else to_char(p_starts_on, 'Dy, Mon FMDD')
  end || ' · ' || public.workspace_event_clock(p_start_time);
$$;

-- ── who an event is for, right now ──────────────────────────────────────────
-- Personal: its creator. Everyone: every current member. Selected: the chosen
-- members who are still members. Nobody who has left the workspace.
create or replace function public.workspace_event_recipients(p_event_id uuid)
returns setof uuid
language sql stable security definer set search_path = public
as $$
  select m.user_id
  from public.workspace_events e
  join public.workspace_members m on m.workspace_id = e.workspace_id
  where e.id = p_event_id
    and case e.audience
      when 'self' then m.user_id = e.created_by
      when 'everyone' then true
      when 'selected' then exists (
        select 1 from public.workspace_event_audience a
        where a.event_id = e.id and a.user_id = m.user_id
      )
      else false
    end;
$$;

revoke all on function public.workspace_event_recipients(uuid)
  from public, anon, authenticated;

-- ── reminders ───────────────────────────────────────────────────────────────
-- Sends one reminder (one occurrence, one offset) to whoever should get it and
-- hasn't yet. Returns how many notifications were written (after preferences).
create or replace function public.deliver_workspace_event_reminder(
  p_event public.workspace_events, p_occurrence timestamptz, p_offset integer
)
returns integer
language plpgsql security definer set search_path = public
as $$
declare
  v_workspace public.workspaces%rowtype;
  v_title text;
  v_count integer;
begin
  select * into v_workspace from public.workspaces where id = p_event.workspace_id;
  if not found or not v_workspace.events_enabled then
    return 0;
  end if;
  if p_event.scope = 'workspace' and not v_workspace.events_notifications_enabled then
    return 0;
  end if;

  v_title := case
    when p_offset = 0 then p_event.title || ' is starting now.'
    when p_offset = 60 then p_event.title || ' starts in 1 hour.'
    when p_offset = 1440 then p_event.title || ' starts tomorrow.'
    else p_event.title || ' starts in ' || p_offset || ' minutes.'
  end;

  with claimed as (
    insert into public.workspace_event_reminder_deliveries
      (event_id, occurrence_at, offset_minutes, user_id)
    select p_event.id, p_occurrence, p_offset, r
    from public.workspace_event_recipients(p_event.id) as r
    on conflict do nothing
    returning user_id
  )
  insert into public.notifications (
    user_id, workspace_id, notification_type, entity_type, entity_id,
    title, body, metadata
  )
  select
    c.user_id, p_event.workspace_id,
    case when p_event.scope = 'personal' then 'personal_event_reminder' else 'event_reminder' end,
    'event', p_event.id,
    v_title,
    (case when p_event.scope = 'personal' then 'Personal Event' else 'Workspace Event' end)
      || ' · ' || to_char(p_occurrence at time zone p_event.timezone, 'Dy, Mon FMDD')
      || ' · ' || to_char(p_occurrence at time zone p_event.timezone, 'FMHH12:MI AM')
      || case when p_event.daily_update_prompt
           then E'\nMake sure your Daily Update is ready.' else '' end,
    jsonb_build_object(
      'scope', p_event.scope,
      'occurrenceAt', p_occurrence,
      'offsetMinutes', p_offset,
      'timezone', p_event.timezone,
      'dailyUpdatePrompt', p_event.daily_update_prompt
    )
  from claimed c;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.deliver_workspace_event_reminder(public.workspace_events, timestamptz, integer)
  from public, anon, authenticated;

-- The scheduler. p_now exists for tests (now() is frozen inside a
-- transaction); pg_cron calls it with the default.
create or replace function public.process_workspace_event_reminders(
  p_now timestamptz default now()
)
returns integer
language plpgsql security definer set search_path = public
as $$
declare
  v_event public.workspace_events%rowtype;
  v_offset integer;
  v_from timestamptz;
  v_occurrence timestamptz;
  v_sent integer := 0;
  v_guard integer;
begin
  for v_event in
    select * from public.workspace_events
    where status = 'scheduled'
      and next_reminder_at is not null
      and next_reminder_at <= p_now
    order by next_reminder_at
    limit 500
    for update skip locked
  loop
    -- Reminders that fell due since the last check, but none older than ten
    -- minutes (the job was down, or the event was just edited).
    v_from := greatest(v_event.reminders_checked_through, p_now - interval '10 minutes');
    foreach v_offset in array v_event.reminder_offsets loop
      v_occurrence := public.workspace_event_next_occurrence(
        v_event.starts_on, v_event.start_time, v_event.timezone,
        v_event.recurrence, v_from + make_interval(mins => v_offset));
      v_guard := 0;
      while v_occurrence is not null
        and v_occurrence - make_interval(mins => v_offset) <= p_now
        and v_guard < 20
      loop
        v_sent := v_sent + public.deliver_workspace_event_reminder(v_event, v_occurrence, v_offset);
        v_occurrence := public.workspace_event_next_occurrence(
          v_event.starts_on, v_event.start_time, v_event.timezone,
          v_event.recurrence, v_occurrence);
        v_guard := v_guard + 1;
      end loop;
    end loop;

    update public.workspace_events
    set reminders_checked_through = p_now,
        next_reminder_at = public.workspace_event_next_reminder(v_event, p_now)
    where id = v_event.id;
  end loop;
  return v_sent;
end;
$$;

revoke all on function public.process_workspace_event_reminders(timestamptz)
  from public, anon, authenticated;
grant execute on function public.process_workspace_event_reminders(timestamptz) to service_role;

-- ── permissions ─────────────────────────────────────────────────────────────
-- May this user create workspace events here? A member of a shared workspace
-- with Events on, when the owner lets members create them (the default), or
-- the owner.
create or replace function public.can_create_workspace_events(
  p_workspace_id uuid, p_user_id uuid default auth.uid()
)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1
    from public.workspaces w
    join public.workspace_members m
      on m.workspace_id = w.id and m.user_id = p_user_id
    where w.id = p_workspace_id
      and w.type = 'shared'
      and w.events_enabled
      and (m.role = 'owner' or w.events_members_can_create)
  );
$$;

grant execute on function public.can_create_workspace_events(uuid, uuid) to authenticated;

-- May this user edit, cancel or delete this event? A personal event: its
-- creator. A workspace event: the owner, or its creator while members may
-- create workspace events.
create or replace function public.can_manage_workspace_event(
  p_event public.workspace_events, p_user_id uuid
)
returns boolean
language sql stable security definer set search_path = public
as $$
  select case p_event.scope
    when 'personal' then
      p_event.created_by = p_user_id
      and public.is_workspace_member(p_event.workspace_id, p_user_id)
    else exists (
      select 1
      from public.workspaces w
      join public.workspace_members m
        on m.workspace_id = w.id and m.user_id = p_user_id
      where w.id = p_event.workspace_id
        and w.events_enabled
        and (
          m.role = 'owner'
          or (p_event.created_by = p_user_id and w.events_members_can_create)
        )
    )
  end;
$$;

revoke all on function public.can_manage_workspace_event(public.workspace_events, uuid)
  from public, anon, authenticated;

-- ── notifying people about a change ─────────────────────────────────────────
-- Change and cancellation notices go to the people the event is for, never to
-- whoever made the change, and only for workspace events while the workspace's
-- event notifications are on.
create or replace function public.notify_workspace_event_change(
  p_event public.workspace_events, p_user_ids uuid[], p_type text,
  p_title text, p_body text, p_actor_id uuid
)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  if p_event.scope <> 'workspace' or not exists (
    select 1 from public.workspaces
    where id = p_event.workspace_id and events_enabled and events_notifications_enabled
  ) then
    return;
  end if;
  insert into public.notifications (
    user_id, workspace_id, notification_type, entity_type, entity_id,
    title, body, actor_id, metadata
  )
  select distinct u, p_event.workspace_id, p_type, 'event', p_event.id,
    p_title, p_body, p_actor_id,
    jsonb_build_object('scope', p_event.scope)
  from unnest(p_user_ids) as u
  where u is distinct from p_actor_id
    and public.is_workspace_member(p_event.workspace_id, u);
end;
$$;

revoke all on function public.notify_workspace_event_change(public.workspace_events, uuid[], text, text, text, uuid)
  from public, anon, authenticated;

-- Shared input checks for create and update.
create or replace function public.check_workspace_event_input(
  p_title text, p_starts_on date, p_start_time time, p_timezone text,
  p_recurrence text, p_audience text, p_audience_user_ids uuid[]
)
returns void
language plpgsql stable
as $$
begin
  if p_title is null or btrim(p_title) = '' then
    raise exception 'Give the event a title.' using errcode = '22023';
  end if;
  if p_starts_on is null or p_start_time is null then
    raise exception 'Choose a date and time.' using errcode = '22023';
  end if;
  if p_timezone is null then
    raise exception 'Choose a timezone.' using errcode = '22023';
  end if;
  if p_recurrence = 'none'
     and (p_starts_on + p_start_time) at time zone p_timezone <= now() then
    raise exception 'Choose a time in the future.' using errcode = '22023';
  end if;
  if p_audience = 'selected' and coalesce(cardinality(p_audience_user_ids), 0) = 0 then
    raise exception 'Choose at least one member.' using errcode = '22023';
  end if;
end;
$$;

-- ── create ──────────────────────────────────────────────────────────────────
create or replace function public.create_workspace_event(
  p_workspace_id uuid,
  p_scope text,
  p_title text,
  p_description text,
  p_starts_on date,
  p_start_time time,
  p_timezone text,
  p_duration_minutes integer,
  p_recurrence text,
  p_reminder_offsets integer[],
  p_audience text,
  p_audience_user_ids uuid[] default '{}',
  p_daily_update_prompt boolean default false
)
returns uuid
language plpgsql security definer set search_path = public
as $$
declare
  v_actor uuid := auth.uid();
  v_event public.workspace_events%rowtype;
  v_audience text := case when p_scope = 'personal' then 'self' else p_audience end;
begin
  if v_actor is null then
    raise exception 'not authenticated';
  end if;
  if p_scope = 'personal' then
    if not public.is_workspace_member(p_workspace_id, v_actor)
       or not exists (
         select 1 from public.workspaces where id = p_workspace_id and events_enabled
       ) then
      raise exception 'not allowed' using errcode = '42501';
    end if;
  elsif p_scope = 'workspace' then
    if not public.can_create_workspace_events(p_workspace_id, v_actor) then
      raise exception 'You can''t create workspace events here.' using errcode = '42501';
    end if;
  else
    raise exception 'unknown event type' using errcode = '22023';
  end if;

  perform public.check_workspace_event_input(
    p_title, p_starts_on, p_start_time, p_timezone, p_recurrence,
    v_audience, p_audience_user_ids);

  if v_audience = 'selected' and exists (
    select 1 from unnest(p_audience_user_ids) u
    where not public.is_workspace_member(p_workspace_id, u)
  ) then
    raise exception 'Everyone you choose must be a member of this workspace.'
      using errcode = '22023';
  end if;

  insert into public.workspace_events (
    workspace_id, scope, created_by, title, description, starts_on, start_time,
    timezone, duration_minutes, recurrence, reminder_offsets, audience,
    daily_update_prompt
  ) values (
    p_workspace_id, p_scope, v_actor, btrim(p_title),
    nullif(btrim(coalesce(p_description, '')), ''),
    p_starts_on, p_start_time, p_timezone, p_duration_minutes,
    coalesce(p_recurrence, 'none'),
    array(select distinct unnest(coalesce(p_reminder_offsets, '{}')) order by 1 desc),
    v_audience,
    p_scope = 'workspace' and coalesce(p_daily_update_prompt, false)
  )
  returning * into v_event;

  if v_audience = 'selected' then
    insert into public.workspace_event_audience (event_id, user_id)
    select distinct v_event.id, u from unnest(p_audience_user_ids) u;
  end if;

  if p_scope = 'workspace' then
    insert into public.task_events (task_id, workspace_id, actor_id, event_type, metadata)
    values (null, p_workspace_id, v_actor, 'event_created', jsonb_build_object(
      'event_id', v_event.id,
      'title', v_event.title,
      'schedule', public.workspace_event_schedule_label(
        v_event.starts_on, v_event.start_time, v_event.recurrence)
    ));
  end if;

  return v_event.id;
end;
$$;

revoke all on function public.create_workspace_event(uuid, text, text, text, date, time, text, integer, text, integer[], text, uuid[], boolean)
  from public, anon;
grant execute on function public.create_workspace_event(uuid, text, text, text, date, time, text, integer, text, integer[], text, uuid[], boolean)
  to authenticated;

-- ── update ──────────────────────────────────────────────────────────────────
-- The event type (personal/workspace) and its workspace never change.
-- Who is told what:
--   time moved      -> everyone it is still for: "X has been moved."
--   added to it     -> "You were added to X."
--   taken off it    -> "You're no longer in X."
-- A wording-only edit (title, description, reminders) notifies nobody.
create or replace function public.update_workspace_event(
  p_event_id uuid,
  p_title text,
  p_description text,
  p_starts_on date,
  p_start_time time,
  p_timezone text,
  p_duration_minutes integer,
  p_recurrence text,
  p_reminder_offsets integer[],
  p_audience text,
  p_audience_user_ids uuid[] default '{}',
  p_daily_update_prompt boolean default false
)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_actor uuid := auth.uid();
  v_old public.workspace_events%rowtype;
  v_new public.workspace_events%rowtype;
  v_audience text;
  v_before uuid[];
  v_after uuid[];
  v_time_changed boolean;
  v_old_schedule text;
  v_new_schedule text;
begin
  if v_actor is null then
    raise exception 'not authenticated';
  end if;
  select * into v_old from public.workspace_events where id = p_event_id for update;
  if not found or not public.can_manage_workspace_event(v_old, v_actor) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if v_old.status = 'cancelled' then
    raise exception 'This event has been cancelled.' using errcode = '55000';
  end if;

  v_audience := case when v_old.scope = 'personal' then 'self' else p_audience end;
  v_time_changed := p_starts_on is distinct from v_old.starts_on
    or p_start_time is distinct from v_old.start_time
    or p_timezone is distinct from v_old.timezone
    or coalesce(p_recurrence, 'none') is distinct from v_old.recurrence;

  if v_time_changed then
    perform public.check_workspace_event_input(
      p_title, p_starts_on, p_start_time, p_timezone, p_recurrence,
      v_audience, p_audience_user_ids);
  else
    -- Unchanged timing is never re-judged: a past one-off can still be retitled.
    perform public.check_workspace_event_input(
      p_title, p_starts_on, p_start_time, p_timezone, 'daily',
      v_audience, p_audience_user_ids);
  end if;

  if v_audience = 'selected' and exists (
    select 1 from unnest(p_audience_user_ids) u
    where not public.is_workspace_member(v_old.workspace_id, u)
  ) then
    raise exception 'Everyone you choose must be a member of this workspace.'
      using errcode = '22023';
  end if;

  v_before := array(select public.workspace_event_recipients(p_event_id));

  update public.workspace_events set
    title = btrim(p_title),
    description = nullif(btrim(coalesce(p_description, '')), ''),
    starts_on = p_starts_on,
    start_time = p_start_time,
    timezone = p_timezone,
    duration_minutes = p_duration_minutes,
    recurrence = coalesce(p_recurrence, 'none'),
    reminder_offsets = array(
      select distinct unnest(coalesce(p_reminder_offsets, '{}')) order by 1 desc),
    audience = v_audience,
    daily_update_prompt = v_old.scope = 'workspace' and coalesce(p_daily_update_prompt, false),
    updated_at = now()
  where id = p_event_id
  returning * into v_new;

  delete from public.workspace_event_audience where event_id = p_event_id;
  if v_audience = 'selected' then
    insert into public.workspace_event_audience (event_id, user_id)
    select distinct p_event_id, u from unnest(p_audience_user_ids) u;
  end if;

  v_after := array(select public.workspace_event_recipients(p_event_id));

  v_old_schedule := public.workspace_event_schedule_label(
    v_old.starts_on, v_old.start_time, v_old.recurrence);
  v_new_schedule := public.workspace_event_schedule_label(
    v_new.starts_on, v_new.start_time, v_new.recurrence);

  if v_time_changed then
    perform public.notify_workspace_event_change(
      v_new,
      array(select unnest(v_after) intersect select unnest(v_before)),
      'event_updated',
      v_new.title || ' has been moved.',
      'New time: ' || v_new_schedule,
      v_actor);
  end if;
  perform public.notify_workspace_event_change(
    v_new,
    array(select unnest(v_after) except select unnest(v_before)),
    'event_updated',
    'You were added to ' || v_new.title || '.',
    v_new_schedule,
    v_actor);
  perform public.notify_workspace_event_change(
    v_new,
    array(select unnest(v_before) except select unnest(v_after)),
    'event_updated',
    'You''re no longer in ' || v_new.title || '.',
    v_new_schedule,
    v_actor);

  if v_new.scope = 'workspace' then
    insert into public.task_events (task_id, workspace_id, actor_id, event_type, metadata)
    values (null, v_new.workspace_id, v_actor, 'event_updated', jsonb_build_object(
      'event_id', v_new.id,
      'title', v_new.title,
      'previous_title', case when v_old.title <> v_new.title then v_old.title end,
      'previous_schedule', case when v_time_changed then v_old_schedule end,
      'schedule', v_new_schedule,
      'audience_changed', v_before is distinct from v_after
    ));
  end if;
end;
$$;

revoke all on function public.update_workspace_event(uuid, text, text, date, time, text, integer, text, integer[], text, uuid[], boolean)
  from public, anon;
grant execute on function public.update_workspace_event(uuid, text, text, date, time, text, integer, text, integer[], text, uuid[], boolean)
  to authenticated;

-- ── cancel / delete ─────────────────────────────────────────────────────────
-- Cancelling keeps the event (shown as cancelled, under Past) and stops its
-- reminders; deleting removes it. Either way, people it was still coming up
-- for are told it is cancelled. For a recurring event this is the whole series.
create or replace function public.cancel_workspace_event(p_event_id uuid)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_actor uuid := auth.uid();
  v_event public.workspace_events%rowtype;
  v_next timestamptz;
begin
  if v_actor is null then
    raise exception 'not authenticated';
  end if;
  select * into v_event from public.workspace_events where id = p_event_id for update;
  if not found or not public.can_manage_workspace_event(v_event, v_actor) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if v_event.status = 'cancelled' then
    return;
  end if;

  v_next := public.workspace_event_next_occurrence(
    v_event.starts_on, v_event.start_time, v_event.timezone, v_event.recurrence, now());

  update public.workspace_events
  set status = 'cancelled', cancelled_at = now(), cancelled_by = v_actor, updated_at = now()
  where id = p_event_id
  returning * into v_event;

  if v_next is not null then
    perform public.notify_workspace_event_change(
      v_event,
      array(select public.workspace_event_recipients(p_event_id)),
      'event_cancelled',
      v_event.title || ' has been cancelled.',
      public.workspace_event_schedule_label(
        v_event.starts_on, v_event.start_time, v_event.recurrence),
      v_actor);
  end if;

  if v_event.scope = 'workspace' then
    insert into public.task_events (task_id, workspace_id, actor_id, event_type, metadata)
    values (null, v_event.workspace_id, v_actor, 'event_cancelled', jsonb_build_object(
      'event_id', v_event.id, 'title', v_event.title));
  end if;
end;
$$;

revoke all on function public.cancel_workspace_event(uuid) from public, anon;
grant execute on function public.cancel_workspace_event(uuid) to authenticated;

create or replace function public.delete_workspace_event(p_event_id uuid)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_actor uuid := auth.uid();
  v_event public.workspace_events%rowtype;
  v_recipients uuid[];
begin
  if v_actor is null then
    raise exception 'not authenticated';
  end if;
  select * into v_event from public.workspace_events where id = p_event_id for update;
  if not found or not public.can_manage_workspace_event(v_event, v_actor) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  if v_event.status = 'scheduled' and public.workspace_event_next_occurrence(
       v_event.starts_on, v_event.start_time, v_event.timezone,
       v_event.recurrence, now()) is not null then
    v_recipients := array(select public.workspace_event_recipients(p_event_id));
  end if;

  delete from public.workspace_events where id = p_event_id;

  -- entity_id points at a row that no longer exists; the notification still
  -- reads correctly and leads to the Events page.
  if v_recipients is not null then
    perform public.notify_workspace_event_change(
      v_event, v_recipients, 'event_cancelled',
      v_event.title || ' has been cancelled.',
      public.workspace_event_schedule_label(
        v_event.starts_on, v_event.start_time, v_event.recurrence),
      v_actor);
  end if;

  if v_event.scope = 'workspace' then
    insert into public.task_events (task_id, workspace_id, actor_id, event_type, metadata)
    values (null, v_event.workspace_id, v_actor, 'event_deleted', jsonb_build_object(
      'event_id', v_event.id, 'title', v_event.title));
  end if;
end;
$$;

revoke all on function public.delete_workspace_event(uuid) from public, anon;
grant execute on function public.delete_workspace_event(uuid) to authenticated;

-- ── reading ─────────────────────────────────────────────────────────────────
-- The events one workspace's Events page and Overview show, with their next
-- and latest occurrence worked out. SECURITY INVOKER: RLS decides what comes
-- back. The occurrences are the next five after now (none once cancelled or
-- over) plus the latest one that has started. For a shared workspace: its workspace events plus the caller's own
-- personal events there. For the caller's Personal Workspace: every personal
-- event of theirs, wherever it was created (in a workspace with Events on).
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
  updated_at timestamptz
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
    e.created_at, e.updated_at
  from target t
  join public.workspace_events e on (
    (t.type = 'shared' and e.workspace_id = t.id)
    or (t.type = 'personal' and e.scope = 'personal' and e.created_by = auth.uid())
  )
  join public.workspaces w on w.id = e.workspace_id
  where w.events_enabled or w.id = t.id;
$$;

grant execute on function public.list_workspace_events(uuid) to authenticated;

-- ── leaving a workspace ─────────────────────────────────────────────────────
-- Someone who leaves (or is removed) loses their personal events there and is
-- taken off events they were selected for.
create or replace function public.cleanup_workspace_events_for_member()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  delete from public.workspace_events
  where workspace_id = old.workspace_id and scope = 'personal'
    and created_by = old.user_id;
  delete from public.workspace_event_audience a
  using public.workspace_events e
  where a.event_id = e.id and e.workspace_id = old.workspace_id
    and a.user_id = old.user_id;
  return old;
end;
$$;

drop trigger if exists workspace_members_cleanup_events on public.workspace_members;
create trigger workspace_members_cleanup_events
  after delete on public.workspace_members
  for each row execute function public.cleanup_workspace_events_for_member();

-- ── keep events out of the Daily Report ─────────────────────────────────────
-- The report's member timeline takes every task_events type except invitation
-- ones, so event_created/updated/... would reach it as "activity" -- and a day
-- whose only record is someone scheduling a meeting would stop being the
-- no-activity short-circuit and cost a model call with nothing to narrate.
-- Scheduling is not work done, so it is filtered out here: the current
-- top-level function is renamed and wrapped (the same pattern 0049 used),
-- and the wrapper drops event_* entries from each member's events.
do $$
begin
  if not exists (
    select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname = 'generate_workspace_daily_snapshot_with_members'
  ) then
    alter function public.generate_workspace_daily_snapshot(uuid, timestamptz, timestamptz, text)
      rename to generate_workspace_daily_snapshot_with_members;
  end if;
end;
$$;

revoke all on function public.generate_workspace_daily_snapshot_with_members(
  uuid, timestamptz, timestamptz, text
) from public, anon, authenticated, service_role;

create or replace function public.generate_workspace_daily_snapshot(
  p_workspace_id uuid,
  p_report_start timestamptz,
  p_report_end timestamptz,
  p_timezone text
)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_snapshot jsonb;
begin
  -- The wrapped function performs the caller checks (service role, or a member).
  v_snapshot := public.generate_workspace_daily_snapshot_with_members(
    p_workspace_id, p_report_start, p_report_end, p_timezone);
  if v_snapshot ? 'members' then
    v_snapshot := jsonb_set(v_snapshot, '{members}', coalesce((
      select jsonb_agg(
        case when m ? 'events' then jsonb_set(m, '{events}', coalesce((
          select jsonb_agg(e order by ordinality)
          from jsonb_array_elements(m -> 'events') with ordinality as x(e, ordinality)
          where coalesce(e ->> 'type', '') not like 'event\_%'
        ), '[]'::jsonb)) else m end
        order by ordinality
      )
      from jsonb_array_elements(v_snapshot -> 'members') with ordinality as y(m, ordinality)
    ), '[]'::jsonb));
  end if;
  return v_snapshot;
end;
$$;

revoke all on function public.generate_workspace_daily_snapshot(uuid, timestamptz, timestamptz, text)
  from public, anon;
grant execute on function public.generate_workspace_daily_snapshot(uuid, timestamptz, timestamptz, text)
  to authenticated, service_role;

-- ── the scheduler job ───────────────────────────────────────────────────────
-- Every minute, in the database itself: no HTTP hop, no app server needed.
select cron.unschedule(jobid) from cron.job where jobname = 'workspace-event-reminders';

select cron.schedule(
  'workspace-event-reminders',
  '* * * * *',
  $cron$ select public.process_workspace_event_reminders(); $cron$
);
