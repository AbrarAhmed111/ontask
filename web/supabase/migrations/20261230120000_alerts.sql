-- Alerts that reach people when no OnTask tab is open: push and email.
--
-- Both are copies of a notification in the bell. See
-- docs/superpowers/specs/2026-12-27-alerts-mobile-design.md.

-- ── devices ─────────────────────────────────────────────────────────────────
create table if not exists public.push_subscriptions (
  -- The address the browser's push service gave this device. It is a secret:
  -- whoever has it and the keys can write to the device.
  endpoint text primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now(),
  constraint push_subscriptions_sizes check (
    endpoint like 'https://%' and char_length(endpoint) <= 2000
    and char_length(p256dh) between 1 and 200 and char_length(auth) between 1 and 100
  )
);
create index if not exists push_subscriptions_user_idx
  on public.push_subscriptions (user_id, created_at);
alter table public.push_subscriptions enable row level security;
-- Reached through the functions below only.
revoke all on public.push_subscriptions from public, anon, authenticated;
grant select, insert, update, delete on public.push_subscriptions to service_role;

-- This device, for whoever is signed in on it now.
create or replace function public.save_push_subscription(
  p_endpoint text, p_p256dh text, p_auth text
)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'not allowed to save this device' using errcode = '42501';
  end if;
  insert into public.push_subscriptions (endpoint, user_id, p256dh, auth)
    values (p_endpoint, auth.uid(), p_p256dh, p_auth)
    on conflict (endpoint) do update
      set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth,
        created_at = now();
  -- Browsers that were reinstalled leave their old address behind.
  delete from public.push_subscriptions s
    where s.user_id = auth.uid() and s.endpoint not in (
      select k.endpoint from public.push_subscriptions k
      where k.user_id = auth.uid() order by k.created_at desc, k.endpoint limit 20
    );
end;
$$;

create or replace function public.remove_push_subscription(p_endpoint text)
returns void
language sql security definer set search_path = public
as $$
  delete from public.push_subscriptions
    where endpoint = p_endpoint and user_id = auth.uid();
$$;

-- ── what waits to be sent ───────────────────────────────────────────────────
create table if not exists public.alert_queue (
  notification_id uuid not null references public.notifications(id) on delete cascade,
  channel text not null check (channel in ('push', 'email')),
  user_id uuid not null references public.profiles(id) on delete cascade,
  due_at timestamptz not null,
  attempts smallint not null default 0,
  primary key (notification_id, channel)
);
create index if not exists alert_queue_due_idx on public.alert_queue (channel, due_at);
create index if not exists alert_queue_user_idx on public.alert_queue (user_id);
alter table public.alert_queue enable row level security;
revoke all on public.alert_queue from public, anon, authenticated;
grant select, insert, update, delete on public.alert_queue to service_role;

create table if not exists public.alert_emails (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  last_sent_at timestamptz not null
);
alter table public.alert_emails enable row level security;
revoke all on public.alert_emails from public, anon, authenticated;
grant select, insert, update, delete on public.alert_emails to service_role;

-- What is worth an email: work given to somebody, words addressed to them,
-- dates, and changes to their access. A reminder of an event would come late.
create or replace function public.notification_emailed(p_type text)
returns boolean
language sql immutable
as $$
  select p_type in (
    'assigned', 'reassigned', 'reopened', 'task_due_reminder', 'task_overdue', 'timer_stopped',
    'note_added', 'blocker_mention', 'daily_update_mention', 'message_received',
    'project_added', 'project_update', 'project_comment',
    'event_updated', 'event_cancelled', 'development_needs_attention',
    'role_changed', 'access_changed', 'ownership_received'
  );
$$;
revoke all on function public.notification_emailed(text) from public, anon, authenticated;

-- ── asking the site to send ─────────────────────────────────────────────────
-- Same address and secret as the reports (app_cron_config, 0018). Nothing is
-- sent before those are set.
create or replace function public.call_alerts_route()
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_config public.app_cron_config%rowtype;
begin
  select * into v_config from public.app_cron_config limit 1;
  if coalesce(v_config.target_url, '') = '' then return; end if;
  perform net.http_post(
    url := regexp_replace(v_config.target_url, '/api/cron/daily-reports.*$', '/api/cron/alerts'),
    headers := jsonb_build_object(
      'Content-Type', 'application/json', 'x-cron-secret', v_config.cron_secret
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 60000
  );
exception when others then
  -- The next tick tries again; the notification itself must not fail.
  null;
end;
$$;
revoke all on function public.call_alerts_route() from public, anon, authenticated;

-- Once per statement, however many notifications it wrote.
create or replace function public.queue_alerts()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  insert into public.alert_queue (notification_id, channel, user_id, due_at)
    select n.id, 'push', n.user_id, now()
    from added n
    where n.read_at is null
      and exists (select 1 from public.push_subscriptions s where s.user_id = n.user_id)
    on conflict do nothing;
  if found then perform public.call_alerts_route(); end if;

  insert into public.alert_queue (notification_id, channel, user_id, due_at)
    select n.id, 'email', n.user_id, now() + interval '15 minutes'
    from added n
    where n.read_at is null
      and public.notification_emailed(n.notification_type)
      and not exists (
        select 1 from public.user_notification_preferences p
        where p.user_id = n.user_id and p.preference_key = 'email' and not p.enabled
      )
    on conflict do nothing;
  return null;
end;
$$;
drop trigger if exists trg_notifications_queue_alerts on public.notifications;
create trigger trg_notifications_queue_alerts
  after insert on public.notifications
  referencing new table as added
  for each statement execute function public.queue_alerts();

select cron.unschedule(jobid) from cron.job where jobname = 'alerts-tick';
select cron.schedule(
  'alerts-tick',
  '* * * * *',
  $cron$
  select public.drop_useless_alerts();
  select public.call_alerts_route()
  where exists (select 1 from public.alert_queue where due_at <= now());
  $cron$
);

-- ── taking and finishing ────────────────────────────────────────────────────
-- Unread, and still theirs to see: the rule of can_read_notification
-- (20261227120000), for a person who is not signed in here.
create or replace function public.may_still_be_alerted(p_notification public.notifications)
returns boolean
language sql stable security definer set search_path = public
as $$
  select p_notification.read_at is null and (
    exists (
      select 1 from public.workspace_members wm
      where wm.workspace_id = p_notification.workspace_id
        and wm.user_id = p_notification.user_id
    )
    or (p_notification.entity_type = 'project' and exists (
      select 1 from public.project_clients pc
      where pc.project_id = p_notification.entity_id
        and pc.user_id = p_notification.user_id
    ))
  );
$$;
revoke all on function public.may_still_be_alerted(public.notifications) from public, anon, authenticated;

-- A row that was taken comes back after five minutes unless it is finished, and
-- three times at most.
create or replace function public.drop_useless_alerts()
returns void
language sql security definer set search_path = public
as $$
  delete from public.alert_queue q
    using public.notifications n
    where n.id = q.notification_id and q.due_at <= now() and (
      q.attempts >= 3
      or not public.may_still_be_alerted(n)
      -- Nobody wants to be woken for what happened an hour ago.
      or (q.channel = 'push' and n.created_at < now() - interval '1 hour')
      or (q.channel = 'email' and n.created_at < now() - interval '2 days')
    );
$$;
revoke all on function public.drop_useless_alerts() from public, anon, authenticated;

create or replace function public.notification_for_alert(p_notification public.notifications)
returns jsonb
language sql stable security definer set search_path = public
as $$
  select to_jsonb(p_notification) || jsonb_build_object('workspaces', (
    -- As the bell gets it: a client is in no workspace.
    select jsonb_build_object('slug', w.slug, 'type', w.type, 'name', w.name, 'accent', w.accent)
    from public.workspaces w
    join public.workspace_members wm on wm.workspace_id = w.id and wm.user_id = p_notification.user_id
    where w.id = p_notification.workspace_id
  ));
$$;
revoke all on function public.notification_for_alert(public.notifications) from public, anon, authenticated;

create or replace function public.claim_push_alerts(p_limit integer default 50)
returns table (notification jsonb, devices jsonb)
language plpgsql security definer set search_path = public
as $$
begin
  perform public.drop_useless_alerts();
  return query
  with taken as (
    update public.alert_queue q
      set attempts = q.attempts + 1, due_at = now() + interval '5 minutes'
      where (q.notification_id, q.channel) in (
        select d.notification_id, d.channel from public.alert_queue d
        where d.channel = 'push' and d.due_at <= now()
        order by d.due_at limit greatest(1, least(p_limit, 200))
        for update skip locked
      )
      returning q.notification_id
  )
  select public.notification_for_alert(n), coalesce((
      select jsonb_agg(jsonb_build_object(
        'endpoint', s.endpoint, 'keys', jsonb_build_object('p256dh', s.p256dh, 'auth', s.auth)
      ))
      from public.push_subscriptions s where s.user_id = n.user_id
    ), '[]'::jsonb)
  from taken t join public.notifications n on n.id = t.notification_id
  order by n.created_at;
end;
$$;

-- One row per person with everything that waits for them, also what came in
-- only a moment ago.
create or replace function public.claim_email_alerts(p_limit integer default 20)
returns table (user_id uuid, email text, notifications jsonb)
language plpgsql security definer set search_path = public
as $$
begin
  perform public.drop_useless_alerts();
  return query
  with people as (
    select d.user_id from public.alert_queue d
    where d.channel = 'email' and d.due_at <= now()
      and not exists (
        select 1 from public.alert_emails e
        where e.user_id = d.user_id and e.last_sent_at > now() - interval '30 minutes'
      )
    group by d.user_id order by min(d.due_at)
    limit greatest(1, least(p_limit, 100))
  ), taken as (
    update public.alert_queue q
      set attempts = q.attempts + 1, due_at = now() + interval '5 minutes'
      where (q.notification_id, q.channel) in (
        select w.notification_id, w.channel from public.alert_queue w
        join public.notifications n on n.id = w.notification_id
        where w.channel = 'email' and w.user_id in (select p.user_id from people p)
          -- Not what another run is sending right now.
          and (w.attempts = 0 or w.due_at <= now())
          and public.may_still_be_alerted(n)
        for update of w skip locked
      )
      returning q.notification_id, q.user_id
  )
  select t.user_id, u.email::text,
    jsonb_agg(public.notification_for_alert(n) order by n.created_at desc)
  from taken t
  join public.notifications n on n.id = t.notification_id
  join auth.users u on u.id = t.user_id
  where u.email is not null
  group by t.user_id, u.email;
end;
$$;

create or replace function public.finish_alerts(p_channel text, p_notification_ids uuid[])
returns void
language sql security definer set search_path = public
as $$
  with done as (
    delete from public.alert_queue q
      where q.channel = p_channel and q.notification_id = any (p_notification_ids)
      returning q.user_id
  )
  insert into public.alert_emails (user_id, last_sent_at)
    select distinct d.user_id, now() from done d where p_channel = 'email'
    on conflict (user_id) do update set last_sent_at = excluded.last_sent_at;
$$;

do $$
declare
  v_function text;
begin
  foreach v_function in array array[
    'save_push_subscription(text, text, text)', 'remove_push_subscription(text)'
  ] loop
    execute format('revoke all on function public.%s from public, anon', v_function);
    execute format('grant execute on function public.%s to authenticated', v_function);
  end loop;
  foreach v_function in array array[
    'claim_push_alerts(integer)', 'claim_email_alerts(integer)', 'finish_alerts(text, uuid[])'
  ] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', v_function);
    execute format('grant execute on function public.%s to service_role', v_function);
  end loop;
end;
$$;

-- ── preferences ─────────────────────────────────────────────────────────────
-- 'email', like 'browser', is a way of delivery and not a kind of notification.
alter table public.user_notification_preferences
  drop constraint if exists user_notification_preferences_key_check;
alter table public.user_notification_preferences
  add constraint user_notification_preferences_key_check check (
    preference_key in (
      'event_personal_reminders', 'event_workspace_reminders',
      'event_changes', 'event_cancellations',
      'task_assigned', 'task_status', 'task_notes', 'task_due',
      'development_branch', 'development_pr_opened', 'development_pr_merged',
      'development_attention',
      'mentions', 'blockers_resolved', 'goals', 'messages', 'projects', 'members', 'daily_reports',
      'browser', 'email'
    )
  );

-- Turned off: what was waiting is not sent either.
create or replace function public.forget_email_alerts()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  delete from public.alert_queue where user_id = new.user_id and channel = 'email';
  return null;
end;
$$;
drop trigger if exists trg_preferences_forget_email on public.user_notification_preferences;
create trigger trg_preferences_forget_email
  after insert or update on public.user_notification_preferences
  for each row when (new.preference_key = 'email' and not new.enabled)
  execute function public.forget_email_alerts();
