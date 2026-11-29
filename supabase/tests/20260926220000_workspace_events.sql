-- Manual verification for migrations 20260926210000_notification_preferences.sql
-- and 20260926220000_workspace_events.sql.
--
--   R   recurrence: weekdays, weekly, monthly on the 31st, DST, previous occurrence
--   P   personal events are private (read, list, update, delete)
--   M   non-members see nothing and cannot create
--   W   workspace event creation permission (members by default, owner switch)
--   S   workspace settings are owner-only
--   N   reminders: time, recipients, audience, dedup, stale, recurring advance
--   U   user preference and workspace switch
--   C   update / cancel notices and Activity; reminders stop after cancel
--   X   preferences are per user; required notifications ignore them
--   L   leaving a workspace removes personal events there
--
-- Every check raises on failure (`is not true`, so a NULL fails too).

begin;
create temp table t_ids (name text primary key, id uuid);
grant select on t_ids to public;

do $$
declare
  v_owner uuid := gen_random_uuid();
  v_amy uuid := gen_random_uuid();
  v_ben uuid := gen_random_uuid();
  v_out uuid := gen_random_uuid();
  v_ws uuid;
begin
  insert into auth.users (id, email) values
    (v_owner, 'events.owner@example.com'),
    (v_amy, 'events.amy@example.com'),
    (v_ben, 'events.ben@example.com'),
    (v_out, 'events.outsider@example.com');
  insert into public.workspaces (name, owner_id, timezone)
    values ('Events WS', v_owner, 'UTC') returning id into v_ws;
  insert into public.workspace_members (workspace_id, user_id, role) values
    (v_ws, v_amy, 'member'), (v_ws, v_ben, 'member');
  insert into t_ids values ('owner', v_owner), ('amy', v_amy), ('ben', v_ben),
    ('out', v_out), ('ws', v_ws),
    ('amy_personal_ws', (select id from public.workspaces where owner_id = v_amy and type = 'personal'));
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

-- Creates an event as p_actor; returns its id (or raises).
create or replace function pg_temp.make(
  p_actor text, p_scope text, p_title text, p_day date, p_time time,
  p_recurrence text, p_offsets integer[], p_audience text,
  p_selected uuid[] default '{}', p_ws text default 'ws', p_tz text default 'UTC'
)
returns uuid language plpgsql as $$
declare v_id uuid;
begin
  perform pg_temp.act(p_actor);
  v_id := public.create_workspace_event(pg_temp.tid(p_ws), p_scope, p_title, null,
    p_day, p_time, p_tz, null, p_recurrence, p_offsets, p_audience, p_selected, false);
  perform pg_temp.unact();
  return v_id;
end;
$$;

-- Whether p_actor calling p_sql raises.
create or replace function pg_temp.denied(p_actor text, p_sql text)
returns boolean language plpgsql as $$
begin
  perform pg_temp.act(p_actor);
  begin
    execute p_sql;
  exception when others then
    perform pg_temp.unact();
    return true;
  end;
  perform pg_temp.unact();
  return false;
end;
$$;

create or replace function pg_temp.reminders_for(p_event uuid)
returns table (user_id uuid, notification_type text) language sql as $$
  select n.user_id, n.notification_type from public.notifications n
  where n.entity_id = p_event and n.notification_type in ('event_reminder', 'personal_event_reminder')
$$;

-- ── R: recurrence ───────────────────────────────────────────────────────────
do $$
begin
  -- 2026-10-02 is a Friday. Weekday standup at 9:00 Karachi (UTC+5): after
  -- Friday's 9:00 the next one is Monday 2026-10-05 04:00 UTC.
  perform pg_temp.check(public.workspace_event_next_occurrence(
    date '2026-09-28', time '09:00', 'Asia/Karachi', 'weekdays',
    timestamptz '2026-10-02 05:00+00') = timestamptz '2026-10-05 04:00+00',
    'R1 weekdays skip the weekend');
  perform pg_temp.check(public.workspace_event_next_occurrence(
    date '2026-09-28', time '09:00', 'Asia/Karachi', 'weekdays',
    timestamptz '2026-10-01 03:59+00') = timestamptz '2026-10-01 04:00+00',
    'R2 weekdays: same day when still ahead');
  perform pg_temp.check(public.workspace_event_next_occurrence(
    date '2026-09-28', time '17:00', 'UTC', 'weekly',
    timestamptz '2026-09-28 17:00+00') = timestamptz '2026-10-05 17:00+00',
    'R3 weekly: strictly after, one week on');
  perform pg_temp.check(public.workspace_event_next_occurrence(
    date '2027-01-31', time '10:00', 'UTC', 'monthly',
    timestamptz '2027-02-01 00:00+00') = timestamptz '2027-02-28 10:00+00',
    'R4 monthly on the 31st falls on the last day of February');
  perform pg_temp.check(public.workspace_event_next_occurrence(
    date '2027-01-31', time '10:00', 'UTC', 'monthly',
    timestamptz '2027-02-28 10:00+00') = timestamptz '2027-03-31 10:00+00',
    'R5 ...and back on the 31st in March');
  -- New York leaves DST on 2026-11-01: 9:00 is 13:00 UTC before, 14:00 after.
  perform pg_temp.check(public.workspace_event_next_occurrence(
    date '2026-10-01', time '09:00', 'America/New_York', 'daily',
    timestamptz '2026-10-31 12:00+00') = timestamptz '2026-10-31 13:00+00',
    'R6 DST: 9:00 EDT');
  perform pg_temp.check(public.workspace_event_next_occurrence(
    date '2026-10-01', time '09:00', 'America/New_York', 'daily',
    timestamptz '2026-11-01 12:00+00') = timestamptz '2026-11-01 14:00+00',
    'R7 DST: still 9:00 local after the change (EST)');
  perform pg_temp.check(public.workspace_event_next_occurrence(
    date '2026-10-01', time '09:00', 'UTC', 'none',
    timestamptz '2026-10-01 09:00+00') is null,
    'R8 a one-off has no occurrence after it happened');
  perform pg_temp.check(public.workspace_event_next_occurrence(
    date '2026-10-10', time '09:00', 'UTC', 'daily',
    timestamptz '2026-10-01 00:00+00') = timestamptz '2026-10-10 09:00+00',
    'R9 nothing before the start date');
  perform pg_temp.check(public.workspace_event_previous_occurrence(
    date '2026-09-28', time '09:00', 'UTC', 'weekdays',
    timestamptz '2026-10-04 12:00+00') = timestamptz '2026-10-02 09:00+00',
    'R10 previous occurrence on a Sunday is Friday');
  perform pg_temp.check(public.workspace_event_previous_occurrence(
    date '2026-10-10', time '09:00', 'UTC', 'daily',
    timestamptz '2026-10-01 00:00+00') is null,
    'R11 no previous occurrence before the start');
  perform pg_temp.check(public.workspace_event_schedule_label(
    date '2026-10-01', time '09:30', 'weekdays') = 'Every weekday · 9:30 AM',
    'R12 schedule wording');
end;
$$;

-- ── P, M, W, S: visibility and permissions ─────────────────────────────────
do $$
declare
  v_day date := current_date + 3;
  v_personal uuid;
  v_standup uuid;
  v_n integer;
begin
  v_personal := pg_temp.make('amy', 'personal', 'Interview', v_day, '15:00', 'none', '{30}', 'self');
  v_standup := pg_temp.make('amy', 'workspace', 'Daily Standup', v_day, '09:00', 'weekdays', '{15}', 'everyone');
  insert into t_ids values ('personal', v_personal), ('standup', v_standup);

  perform pg_temp.act('ben');
  select count(*) into v_n from public.workspace_events where id = v_personal;
  perform pg_temp.check(v_n = 0, 'P1 another member cannot read a personal event');
  select count(*) into v_n from public.list_workspace_events(pg_temp.tid('ws')) where id = v_personal;
  perform pg_temp.check(v_n = 0, 'P2 ...nor see it in the list');
  select count(*) into v_n from public.list_workspace_events(pg_temp.tid('ws')) where id = v_standup;
  perform pg_temp.check(v_n = 1, 'P3 members see workspace events');
  perform pg_temp.check((select upcoming_occurrences
      from public.list_workspace_events(pg_temp.tid('ws')) where id = v_standup)
    = public.workspace_event_upcoming_occurrences(v_day, '09:00', 'UTC', 'weekdays', now(), 5)
    and (select cardinality(upcoming_occurrences)
      from public.list_workspace_events(pg_temp.tid('ws')) where id = v_standup) = 5,
    'P3b the list carries the next five occurrences');
  perform pg_temp.check(public.workspace_event_upcoming_occurrences(
      date '2026-10-02', '09:00', 'UTC', 'weekdays', timestamptz '2026-10-01 00:00+00', 3)
    = array[timestamptz '2026-10-02 09:00+00', timestamptz '2026-10-05 09:00+00',
            timestamptz '2026-10-06 09:00+00'],
    'P3c occurrences in order, weekend skipped');
  perform pg_temp.check(cardinality(public.workspace_event_upcoming_occurrences(
      date '2026-10-02', '09:00', 'UTC', 'none', timestamptz '2026-10-01 00:00+00', 5)) = 1,
    'P3d a one-off has one');
  perform pg_temp.unact();

  perform pg_temp.act('owner');
  select count(*) into v_n from public.workspace_events where id = v_personal;
  perform pg_temp.check(v_n = 0, 'P4 not even the owner reads a personal event');
  perform pg_temp.unact();

  perform pg_temp.act('amy');
  select count(*) into v_n from public.list_workspace_events(pg_temp.tid('ws')) where id = v_personal;
  perform pg_temp.check(v_n = 1, 'P5 the creator sees it in the workspace list');
  select count(*) into v_n from public.list_workspace_events(pg_temp.tid('amy_personal_ws'))
    where id = v_personal and workspace_name = 'Events WS';
  perform pg_temp.check(v_n = 1, 'P6 ...and in her Personal Workspace list, labelled with its workspace');
  select count(*) into v_n from public.list_workspace_events(pg_temp.tid('amy_personal_ws'))
    where id = v_standup;
  perform pg_temp.check(v_n = 0, 'P7 workspace events are not in the Personal Workspace list');
  perform pg_temp.unact();

  perform pg_temp.check(pg_temp.denied('ben', format(
    $q$select public.update_workspace_event(%L, 'Hijacked', null, %L, '10:00', 'UTC', null, 'none', '{}', 'self')$q$,
    v_personal, v_day)), 'P8 another member cannot edit a personal event');
  perform pg_temp.check(pg_temp.denied('owner', format(
    'select public.delete_workspace_event(%L)', v_personal)),
    'P9 ...nor can the owner delete it');
  perform pg_temp.check(pg_temp.denied('ben', format(
    'select public.cancel_workspace_event(%L)', v_personal)),
    'P10 ...nor cancel it');
  perform pg_temp.check(pg_temp.denied('ben', 'update public.workspace_events set title = ''x'''),
    'P11 no direct writes to events');
  perform pg_temp.check(pg_temp.denied('ben', 'select public.process_workspace_event_reminders()'),
    'P11b members cannot run the scheduler');
  perform pg_temp.check(pg_temp.denied('ben', format(
    'select public.deliver_workspace_event_reminder(e, now(), 0) from public.workspace_events e where e.id = %L',
    v_standup)), 'P11c ...or send reminders themselves');
  perform pg_temp.check(pg_temp.denied('ben', 'select * from public.workspace_event_reminder_deliveries'),
    'P11d ...or read the delivery log');
  perform pg_temp.check((select title from public.workspace_events where id = v_personal) = 'Interview',
    'P12 the personal event is untouched');

  perform pg_temp.act('out');
  select count(*) into v_n from public.workspace_events where workspace_id = pg_temp.tid('ws');
  perform pg_temp.check(v_n = 0, 'M1 a non-member reads no events');
  select count(*) into v_n from public.list_workspace_events(pg_temp.tid('ws'));
  perform pg_temp.check(v_n = 0, 'M2 ...and lists none');
  select count(*) into v_n from public.workspace_event_audience;
  perform pg_temp.check(v_n = 0, 'M3 ...and sees no audience rows');
  perform pg_temp.unact();
  perform pg_temp.check(pg_temp.denied('out', format(
    $q$select public.create_workspace_event(%L, 'personal', 'Sneaky', null, %L, '10:00', 'UTC', null, 'none', '{}', 'self')$q$,
    pg_temp.tid('ws'), v_day)), 'M4 a non-member cannot create a personal event there');
  perform pg_temp.check(pg_temp.denied('out', format(
    $q$select public.create_workspace_event(%L, 'workspace', 'Sneaky', null, %L, '10:00', 'UTC', null, 'none', '{}', 'everyone')$q$,
    pg_temp.tid('ws'), v_day)), 'M5 ...or a workspace event');

  -- W: members may create by default (Amy did above); the owner can stop that.
  perform pg_temp.act('ben');
  update public.workspaces set events_members_can_create = false where id = pg_temp.tid('ws');
  perform pg_temp.unact();
  perform pg_temp.check((select events_members_can_create from public.workspaces
    where id = pg_temp.tid('ws')), 'S1 a member cannot change workspace event settings');

  perform pg_temp.act('owner');
  update public.workspaces set events_members_can_create = false where id = pg_temp.tid('ws');
  perform pg_temp.unact();
  perform pg_temp.check(not (select events_members_can_create from public.workspaces
    where id = pg_temp.tid('ws')), 'S2 the owner can');

  perform pg_temp.check(pg_temp.denied('ben', format(
    $q$select public.create_workspace_event(%L, 'workspace', 'Retro', null, %L, '10:00', 'UTC', null, 'none', '{}', 'everyone')$q$,
    pg_temp.tid('ws'), v_day)), 'W1 members cannot create workspace events once the owner turns it off');
  perform pg_temp.check(pg_temp.denied('amy', format(
    $q$select public.update_workspace_event(%L, 'Standup!', null, %L, '09:00', 'UTC', null, 'weekdays', '{15}', 'everyone')$q$,
    v_standup, v_day)), 'W2 ...nor edit the ones they created');
  perform pg_temp.check(not pg_temp.denied('ben', format(
    $q$select public.create_workspace_event(%L, 'personal', 'Dentist', null, %L, '10:00', 'UTC', null, 'none', '{}', 'self')$q$,
    pg_temp.tid('ws'), v_day)), 'W3 personal events stay allowed');
  perform pg_temp.check(pg_temp.make('owner', 'workspace', 'Sprint Planning', v_day, '14:00', 'none', '{60}', 'everyone') is not null,
    'W4 the owner can still create');
  perform pg_temp.check(pg_temp.denied('amy', format(
    $q$select public.create_workspace_event(%L, 'workspace', 'Mine', null, %L, '10:00', 'UTC', null, 'none', '{}', 'everyone')$q$,
    pg_temp.tid('amy_personal_ws'), v_day)), 'W5 no workspace events in a Personal Workspace');
  perform pg_temp.check(pg_temp.denied('owner', format(
    $q$select public.create_workspace_event(%L, 'workspace', 'Past', null, %L, '10:00', 'UTC', null, 'none', '{}', 'everyone')$q$,
    pg_temp.tid('ws'), current_date - 1)), 'W6 a one-off in the past is refused');
  perform pg_temp.check(pg_temp.denied('owner', format(
    $q$select public.create_workspace_event(%L, 'workspace', 'Nobody', null, %L, '10:00', 'UTC', null, 'none', '{}', 'selected', '{}')$q$,
    pg_temp.tid('ws'), v_day)), 'W7 selected members needs at least one member');
  perform pg_temp.check(pg_temp.denied('owner', format(
    $q$select public.create_workspace_event(%L, 'workspace', 'Stranger', null, %L, '10:00', 'UTC', null, 'none', '{}', 'selected', array[%L]::uuid[])$q$,
    pg_temp.tid('ws'), v_day, pg_temp.tid('out'))), 'W8 selected members must belong to the workspace');

  update public.workspaces set events_members_can_create = true where id = pg_temp.tid('ws');

  -- Activity: workspace events are logged, personal ones never.
  select count(*) into v_n from public.task_events
    where event_type = 'event_created' and metadata->>'event_id' = v_standup::text;
  perform pg_temp.check(v_n = 1, 'A1 creating a workspace event is in Activity');
  select count(*) into v_n from public.task_events where metadata->>'event_id' = v_personal::text;
  perform pg_temp.check(v_n = 0, 'A2 a personal event never is');
end;
$$;

-- ── N, U: reminders ─────────────────────────────────────────────────────────
do $$
declare
  v_day date := current_date + 3;
  v_at timestamptz;
  v_all uuid;
  v_selected uuid;
  v_personal uuid := pg_temp.tid('personal');
  v_daily uuid;
  v_n integer;
begin
  v_at := (v_day + time '10:00') at time zone 'UTC';
  v_all := pg_temp.make('owner', 'workspace', 'All Hands', v_day, '10:00', 'none', '{15}', 'everyone');
  v_selected := pg_temp.make('owner', 'workspace', 'Client Demo', v_day, '16:00', 'none', '{60}', 'selected',
    array[pg_temp.tid('amy'), pg_temp.tid('owner')]);

  perform pg_temp.check((select next_reminder_at from public.workspace_events where id = v_all)
    = v_at - interval '15 minutes', 'N1 next reminder is 15 minutes before');

  perform public.process_workspace_event_reminders(v_at - interval '16 minutes');
  select count(*) into v_n from pg_temp.reminders_for(v_all);
  perform pg_temp.check(v_n = 0, 'N2 nothing before the reminder time');

  -- Ben turns workspace event reminders off for himself.
  perform pg_temp.act('ben');
  insert into public.user_notification_preferences (user_id, preference_key, enabled)
    values (pg_temp.tid('ben'), 'event_workspace_reminders', false);
  perform pg_temp.unact();

  perform public.process_workspace_event_reminders(v_at - interval '15 minutes');
  select count(*) into v_n from pg_temp.reminders_for(v_all);
  perform pg_temp.check(v_n = 2, 'N3 everyone who allows it is reminded at 9:45');
  select count(*) into v_n from pg_temp.reminders_for(v_all) where user_id = pg_temp.tid('ben');
  perform pg_temp.check(v_n = 0, 'U1 ...except Ben, who turned workspace reminders off');
  perform pg_temp.check((select title from public.notifications
      where entity_id = v_all and user_id = pg_temp.tid('amy'))
    = 'All Hands starts in 15 minutes.', 'N4 reminder wording');
  perform pg_temp.check((select (metadata->>'occurrenceAt')::timestamptz from public.notifications
      where entity_id = v_all and user_id = pg_temp.tid('amy')) = v_at,
    'N5 the notification carries the occurrence instant');

  perform public.process_workspace_event_reminders(v_at - interval '14 minutes');
  perform public.process_workspace_event_reminders(v_at - interval '15 minutes');
  select count(*) into v_n from pg_temp.reminders_for(v_all);
  perform pg_temp.check(v_n = 2, 'N6 repeated ticks send nothing twice');
  perform public.deliver_workspace_event_reminder(
    (select e from public.workspace_events e where e.id = v_all), v_at, 15);
  select count(*) into v_n from pg_temp.reminders_for(v_all);
  perform pg_temp.check(v_n = 2, 'N7 re-delivering the same reminder directly is a no-op');
  -- Since 20260927140000_event_start_alert.sql every event also alerts at its
  -- start, on top of the reminders chosen for it.
  perform pg_temp.check((select next_reminder_at from public.workspace_events where id = v_all) = v_at,
    'N8 after its only reminder, a one-off still has its start alert scheduled');
  perform public.process_workspace_event_reminders(v_at - interval '1 minute');
  select count(*) into v_n from pg_temp.reminders_for(v_all);
  perform pg_temp.check(v_n = 2, 'T1 no start alert before the start');
  perform public.process_workspace_event_reminders(v_at);
  select count(*) into v_n from public.notifications
    where entity_id = v_all and notification_type = 'event_reminder'
      and title = 'All Hands is starting now.' and (metadata->>'offsetMinutes')::int = 0;
  perform pg_temp.check(v_n = 2, 'T2 everyone who allows it is alerted at the start');
  perform public.process_workspace_event_reminders(v_at + interval '1 minute');
  select count(*) into v_n from pg_temp.reminders_for(v_all);
  perform pg_temp.check(v_n = 4, 'T3 the start alert is sent once');
  perform pg_temp.check((select next_reminder_at from public.workspace_events where id = v_all) is null,
    'T4 then a one-off has nothing left to schedule');
  perform pg_temp.check((select reminder_offsets from public.workspace_events where id = v_all) = '{15}',
    'T5 the start alert is never stored among the chosen reminders');

  -- Personal (Amy's Interview at 15:00, 30 minutes before): only Amy, typed personal.
  perform public.process_workspace_event_reminders((v_day + time '14:30') at time zone 'UTC');
  select count(*) into v_n from pg_temp.reminders_for(v_personal);
  perform pg_temp.check(v_n = 1 and exists (select 1 from pg_temp.reminders_for(v_personal)
      where user_id = pg_temp.tid('amy') and notification_type = 'personal_event_reminder'),
    'N10 a personal reminder reaches its creator only');

  -- Selected members (Client Demo at 16:00, an hour before): only Amy and the owner.
  perform public.process_workspace_event_reminders((v_day + time '15:00') at time zone 'UTC');
  select count(*) into v_n from pg_temp.reminders_for(v_selected);
  perform pg_temp.check(v_n = 2
    and not exists (select 1 from pg_temp.reminders_for(v_selected) where user_id = pg_temp.tid('ben')),
    'N9 selected members only');

  -- Stale: the job was down; a reminder more than 10 minutes late is dropped.
  v_n := (select count(*) from public.notifications);
  perform pg_temp.check(public.process_workspace_event_reminders(
    (v_day + time '14:00') at time zone 'UTC' + interval '2 days') >= 0, 'N11a late tick runs');
  -- (Sprint Planning at 14:00 on v_day had a 60-minute reminder at 13:00.)
  select count(*) into v_n from public.notifications n join public.workspace_events e on e.id = n.entity_id
    where e.title = 'Sprint Planning';
  perform pg_temp.check(v_n = 0, 'N11 a reminder the job missed by hours is not sent late');

  -- Recurring: a daily event moves on to the next day after each reminder.
  v_daily := pg_temp.make('owner', 'workspace', 'Daily Sync', v_day, '09:00', 'daily', '{15,5}', 'everyone');
  perform pg_temp.check((select next_reminder_at from public.workspace_events where id = v_daily)
    = (v_day + time '08:45') at time zone 'UTC', 'N12 the earliest of several reminders comes first');
  perform public.process_workspace_event_reminders((v_day + time '08:45') at time zone 'UTC');
  perform pg_temp.check((select next_reminder_at from public.workspace_events where id = v_daily)
    = (v_day + time '08:55') at time zone 'UTC', 'N13 then the 5-minute one');
  perform public.process_workspace_event_reminders((v_day + time '08:55') at time zone 'UTC');
  perform pg_temp.check((select next_reminder_at from public.workspace_events where id = v_daily)
    = (v_day + time '09:00') at time zone 'UTC', 'N14a then the start alert');
  perform public.process_workspace_event_reminders((v_day + time '09:00') at time zone 'UTC');
  perform pg_temp.check((select next_reminder_at from public.workspace_events where id = v_daily)
    = (v_day + 1 + time '08:45') at time zone 'UTC', 'N14 then tomorrow''s');
  select count(*) into v_n from pg_temp.reminders_for(v_daily);
  perform pg_temp.check(v_n = 6, 'N15 two reminders and the start alert each for Owner and Amy (Ben opted out)');

  -- Workspace switch: event notifications off -> no workspace reminders, but
  -- personal ones in the same workspace still arrive.
  update public.workspaces set events_notifications_enabled = false where id = pg_temp.tid('ws');
  perform public.process_workspace_event_reminders((v_day + 1 + time '08:45') at time zone 'UTC');
  select count(*) into v_n from pg_temp.reminders_for(v_daily);
  perform pg_temp.check(v_n = 6, 'U2 no workspace reminders while the workspace has them off');
  insert into t_ids values ('daily', v_daily);
  update public.workspaces set events_notifications_enabled = true where id = pg_temp.tid('ws');
end;
$$;

do $$
declare
  v_day date := current_date + 5;
  v_personal uuid;
  v_n integer;
begin
  update public.workspaces set events_notifications_enabled = false where id = pg_temp.tid('ws');
  v_personal := pg_temp.make('amy', 'personal', 'Portfolio Review', v_day, '18:00', 'none', '{0}', 'self');
  perform public.process_workspace_event_reminders((v_day + time '18:00') at time zone 'UTC');
  select count(*) into v_n from pg_temp.reminders_for(v_personal);
  perform pg_temp.check(v_n = 1, 'U3 personal reminders ignore the workspace notification switch');
  perform pg_temp.check((select title from public.notifications where entity_id = v_personal)
    = 'Portfolio Review is starting now.', 'U4 at-event-time wording');
  update public.workspaces set events_notifications_enabled = true where id = pg_temp.tid('ws');

  -- Events off entirely: nothing at all.
  update public.workspaces set events_enabled = false where id = pg_temp.tid('ws');
  v_personal := null;
  insert into public.workspace_events (workspace_id, scope, created_by, title, starts_on,
    start_time, timezone, recurrence, reminder_offsets, audience)
  values (pg_temp.tid('ws'), 'personal', pg_temp.tid('amy'), 'Hidden', v_day, '19:00', 'UTC', 'none', '{0}', 'self')
  returning id into v_personal;
  perform public.process_workspace_event_reminders((v_day + time '19:00') at time zone 'UTC');
  select count(*) into v_n from pg_temp.reminders_for(v_personal);
  perform pg_temp.check(v_n = 0, 'U5 no reminders at all while Events is off in the workspace');
  update public.workspaces set events_enabled = true where id = pg_temp.tid('ws');
end;
$$;

-- ── C: changes, cancellation, Activity ─────────────────────────────────────
do $$
declare
  v_day date := current_date + 7;
  v_demo uuid;
  v_n integer;
begin
  v_demo := pg_temp.make('owner', 'workspace', 'Review', v_day, '09:00', 'weekdays', '{15}', 'selected',
    array[pg_temp.tid('amy'), pg_temp.tid('ben')]);

  -- Retitle only: nobody is told.
  perform pg_temp.act('owner');
  perform public.update_workspace_event(v_demo, 'Team Review', null, v_day, '09:00', 'UTC', null,
    'weekdays', '{15}', 'selected', array[pg_temp.tid('amy'), pg_temp.tid('ben')]);
  perform pg_temp.unact();
  select count(*) into v_n from public.notifications where entity_id = v_demo;
  perform pg_temp.check(v_n = 0, 'C1 a wording-only edit notifies nobody');

  -- Move it and swap Ben for the owner.
  perform pg_temp.act('owner');
  perform public.update_workspace_event(v_demo, 'Team Review', null, v_day, '09:30', 'UTC', null,
    'weekdays', '{15}', 'selected', array[pg_temp.tid('amy'), pg_temp.tid('owner')]);
  perform pg_temp.unact();
  perform pg_temp.check(exists (select 1 from public.notifications where entity_id = v_demo
      and user_id = pg_temp.tid('amy') and notification_type = 'event_updated'
      and title = 'Team Review has been moved.' and body = 'New time: Every weekday · 9:30 AM'),
    'C2 the moved notice reaches those still in it');
  perform pg_temp.check(exists (select 1 from public.notifications where entity_id = v_demo
      and user_id = pg_temp.tid('ben') and title = 'You''re no longer in Team Review.'),
    'C3 whoever was taken off is told');
  perform pg_temp.check(not exists (select 1 from public.notifications where entity_id = v_demo
      and user_id = pg_temp.tid('owner')),
    'C4 the person making the change is not notified');
  perform pg_temp.check((select next_reminder_at from public.workspace_events where id = v_demo)
    = public.workspace_event_next_occurrence(v_day, '09:30', 'UTC', 'weekdays', now()) - interval '15 minutes',
    'C5 the reminder follows the new time');
  perform pg_temp.check(exists (select 1 from public.task_events where event_type = 'event_updated'
      and metadata->>'event_id' = v_demo::text and metadata->>'previous_schedule' = 'Every weekday · 9:00 AM'
      and metadata->>'schedule' = 'Every weekday · 9:30 AM'),
    'C6 Activity records the move from and to');

  -- Ben turns off change notices; add him back -> no notice for him.
  perform pg_temp.act('ben');
  insert into public.user_notification_preferences (user_id, preference_key, enabled)
    values (pg_temp.tid('ben'), 'event_changes', false);
  perform pg_temp.unact();
  perform pg_temp.act('owner');
  perform public.update_workspace_event(v_demo, 'Team Review', null, v_day, '09:30', 'UTC', null,
    'weekdays', '{15}', 'everyone');
  perform pg_temp.unact();
  select count(*) into v_n from public.notifications where entity_id = v_demo
    and user_id = pg_temp.tid('ben') and title like 'You were added%';
  perform pg_temp.check(v_n = 0, 'C7 change notices respect the preference');

  -- Cancel: everyone it is for (not the owner) is told; reminders stop.
  perform pg_temp.act('owner');
  perform public.cancel_workspace_event(v_demo);
  perform pg_temp.unact();
  select count(*) into v_n from public.notifications where entity_id = v_demo
    and notification_type = 'event_cancelled';
  perform pg_temp.check(v_n = 2, 'C8 cancellation reaches Amy and Ben (Ben still allows cancellations)');
  perform pg_temp.check((select next_reminder_at from public.workspace_events where id = v_demo) is null,
    'C9 a cancelled event has no next reminder');
  perform public.process_workspace_event_reminders((v_day + time '09:15') at time zone 'UTC');
  select count(*) into v_n from pg_temp.reminders_for(v_demo);
  perform pg_temp.check(v_n = 0, 'C10 no reminders after cancelling');
  perform pg_temp.check(pg_temp.denied('owner', format(
    $q$select public.update_workspace_event(%L, 'Back', null, %L, '09:30', 'UTC', null, 'weekdays', '{15}', 'everyone')$q$,
    v_demo, v_day)), 'C11 a cancelled event cannot be edited');
  select count(*) into v_n from public.list_workspace_events(pg_temp.tid('ws'))
    where id = v_demo and status = 'cancelled' and cardinality(upcoming_occurrences) = 0;
  perform pg_temp.check(v_n = 1, 'C12 it is listed as cancelled with no upcoming occurrence');

  -- Delete of the daily sync: its audience is told it's cancelled; row is gone.
  perform pg_temp.act('owner');
  perform public.delete_workspace_event(pg_temp.tid('daily'));
  perform pg_temp.unact();
  perform pg_temp.check(not exists (select 1 from public.workspace_events where id = pg_temp.tid('daily')),
    'C13 delete removes the event');
  select count(*) into v_n from public.notifications where entity_id = pg_temp.tid('daily')
    and notification_type = 'event_cancelled';
  perform pg_temp.check(v_n = 2, 'C14 ...and tells Amy and Ben it is cancelled');
  perform pg_temp.check(exists (select 1 from public.task_events where event_type = 'event_deleted'
    and metadata->>'event_id' = pg_temp.tid('daily')::text), 'C15 deletion is in Activity');
  perform pg_temp.check(not exists (select 1 from public.task_events
    where event_type like 'event_%' and metadata->>'event_id' in (
      select id::text from public.workspace_events where scope = 'personal')),
    'C16 no personal event ever reaches Activity');
end;
$$;

-- ── X: preferences and read state are per user ─────────────────────────────
do $$
declare v_n integer;
begin
  perform pg_temp.check(pg_temp.denied('amy', format(
    $q$insert into public.user_notification_preferences (user_id, preference_key, enabled) values (%L, 'mentions', false)$q$,
    pg_temp.tid('ben'))), 'X1 nobody can set another user''s preferences');
  perform pg_temp.act('amy');
  select count(*) into v_n from public.user_notification_preferences;
  perform pg_temp.check(v_n = 0, 'X2 nor read them');
  update public.user_notification_preferences set enabled = true;
  get diagnostics v_n = row_count;
  perform pg_temp.check(v_n = 0, 'X3 nor change them');
  update public.notifications set read_at = now() where user_id = pg_temp.tid('ben');
  get diagnostics v_n = row_count;
  perform pg_temp.check(v_n = 0, 'X4 nor mark another user''s notifications read');
  update public.notifications set read_at = now() where user_id = pg_temp.tid('amy');
  get diagnostics v_n = row_count;
  perform pg_temp.check(v_n > 0, 'X5 but can mark all of her own read');
  perform pg_temp.unact();

  perform pg_temp.check(pg_temp.denied('amy', format(
    $q$insert into public.user_notification_preferences (user_id, preference_key, enabled) values (%L, 'removals', false)$q$,
    pg_temp.tid('amy'))), 'X6 there is no preference for required notifications');
  perform pg_temp.check(public.notification_allowed(pg_temp.tid('ben'), 'member_removed'),
    'X7 required notifications are always allowed');
  perform pg_temp.check(not public.notification_allowed(pg_temp.tid('ben'), 'event_reminder'),
    'X8 an opted-out category is not');
  perform pg_temp.check(public.notification_allowed(pg_temp.tid('amy'), 'event_reminder'),
    'X9 everything is on by default');
end;
$$;

-- ── D: the Daily Report never sees event activity ──────────────────────────
do $$
declare
  v_snapshot jsonb;
  v_raw jsonb;
begin
  perform set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
  v_raw := public.generate_workspace_daily_snapshot_with_members(
    pg_temp.tid('ws'), now() - interval '1 hour', now() + interval '1 hour', 'UTC');
  v_snapshot := public.generate_workspace_daily_snapshot(
    pg_temp.tid('ws'), now() - interval '1 hour', now() + interval '1 hour', 'UTC');
  perform set_config('request.jwt.claims', '', true);
  perform pg_temp.check(exists (
      select 1 from jsonb_array_elements(v_raw -> 'members') m,
        jsonb_array_elements(m -> 'events') e
      where e ->> 'type' like 'event\_%'),
    'D1 (the underlying snapshot does contain event activity)');
  perform pg_temp.check(not exists (
      select 1 from jsonb_array_elements(v_snapshot -> 'members') m,
        jsonb_array_elements(m -> 'events') e
      where e ->> 'type' like 'event\_%'),
    'D2 the Daily Report snapshot has none');
  perform pg_temp.check(
    jsonb_array_length(v_snapshot -> 'members') = jsonb_array_length(v_raw -> 'members')
    and (v_snapshot - 'members') = (v_raw - 'members'),
    'D3 ...and is otherwise unchanged');
end;
$$;

-- ── L: leaving a workspace ──────────────────────────────────────────────────
do $$
declare v_n integer;
begin
  delete from public.workspace_members where workspace_id = pg_temp.tid('ws') and user_id = pg_temp.tid('amy');
  select count(*) into v_n from public.workspace_events
    where workspace_id = pg_temp.tid('ws') and scope = 'personal' and created_by = pg_temp.tid('amy');
  perform pg_temp.check(v_n = 0, 'L1 leaving removes your personal events there');
  select count(*) into v_n from public.workspace_event_audience where user_id = pg_temp.tid('amy');
  perform pg_temp.check(v_n = 0, 'L2 ...and takes you off selected audiences');
end;
$$;

select 'workspace events test passed' as result;
rollback;
