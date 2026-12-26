-- Manual verification for migration 20270101120000_slack_dispatch_secret.sql:
-- everything that is sent to Slack goes out with the secret, and only the
-- triggers can send it.
--
-- net.http_post is replaced for the length of this transaction.
-- Every check raises on failure (`is not true`, so a NULL fails too).

begin;

create or replace function pg_temp.check(p_ok boolean, p_label text)
returns void language plpgsql as $$
begin
  if p_ok is not true then raise exception 'CHECK FAILED: %', p_label; end if;
end;
$$;

create table public.t_calls (url text, headers jsonb, body jsonb);
create or replace function net.http_post(
  url text, body jsonb default '{}', params jsonb default '{}', headers jsonb default '{}',
  timeout_milliseconds int default 5000
) returns bigint language sql as $$
  insert into public.t_calls values (url, headers, body) returning 1::bigint
$$;

do $$
declare
  v_owner uuid := gen_random_uuid();
  v_ws uuid;
  v_quiet uuid;
  v_call public.t_calls%rowtype;
begin
  insert into auth.users (id, email) values (v_owner, 'slack.secret@example.com');
  insert into public.workspaces (name, owner_id) values ('Acme', v_owner) returning id into v_ws;
  insert into public.workspaces (name, owner_id) values ('Quiet', v_owner) returning id into v_quiet;
  insert into public.workspace_slack_connections (workspace_id, slack_team_id, slack_team_name, bot_access_token, channel_id)
    values (v_ws, 'T1', 'Acme', 'xoxb-test', 'C1'), (v_quiet, 'T2', 'Quiet', 'xoxb-test', null);
  update public.app_cron_config
    set target_url = 'https://app.example.com/api/cron/daily-reports', cron_secret = 'shh';
  delete from public.t_calls;

  -- An event in the workspace.
  insert into public.task_events (workspace_id, actor_id, event_type, metadata)
    values (v_ws, v_owner, 'work_session_started', '{}');
  perform pg_temp.check((select count(*) = 1 from public.t_calls), 'S1 an event is sent once');
  select * into v_call from public.t_calls;
  perform pg_temp.check(v_call.url = 'https://app.example.com/api/integrations/slack/dispatch', 'S2 to the Slack route');
  perform pg_temp.check(v_call.headers = '{"Content-Type": "application/json", "x-cron-secret": "shh"}', 'S3 with the secret');
  perform pg_temp.check(
    v_call.body ->> 'workspaceId' = v_ws::text and v_call.body ->> 'eventType' = 'work_session_started'
      and v_call.body ->> 'actorId' = v_owner::text and v_call.body ? 'eventId',
    'S4 saying what happened');
  delete from public.t_calls;
  insert into public.task_events (workspace_id, actor_id, event_type, metadata)
    values (v_ws, v_owner, 'member_joined', jsonb_build_object('user_id', v_owner));
  perform pg_temp.check(
    (select count(*) = 1 and bool_and(headers ->> 'x-cron-secret' = 'shh') from public.t_calls),
    'S5 also one whose message is worked out elsewhere');
  delete from public.t_calls;

  -- A Daily Report.
  insert into public.workspace_daily_summaries
    (workspace_id, summary_date, report_start, report_end, report_timezone,
     structured_snapshot, narrative, meta, generated_by, generation_status)
    values (v_ws, current_date, now() - interval '23 hours', now() + interval '1 hour', 'UTC',
      '{"total_focused_seconds": 60}', '{}', '{}', v_owner, 'completed');
  perform pg_temp.check(
    (select count(*) = 1 and bool_and(headers ->> 'x-cron-secret' = 'shh'
        and url = 'https://app.example.com/api/integrations/slack/dispatch'
        and body ->> 'eventType' = 'daily_report_ready') from public.t_calls),
    'S6 a Daily Report is sent with the secret');
  delete from public.t_calls;

  -- Nobody to tell.
  insert into public.task_events (workspace_id, actor_id, event_type, metadata)
    values (v_quiet, v_owner, 'work_session_started', '{}');
  perform pg_temp.check(not exists (select 1 from public.t_calls), 'S7 nothing without a channel');

  -- Not configured: as before, a site on this computer, and no empty header.
  update public.app_cron_config set target_url = null, cron_secret = null;
  insert into public.task_events (workspace_id, actor_id, event_type, metadata)
    values (v_ws, v_owner, 'work_session_ended', '{}');
  perform pg_temp.check(
    (select count(*) = 1 and bool_and(url = 'http://localhost:3000/api/integrations/slack/dispatch'
        and headers = '{"Content-Type": "application/json"}') from public.t_calls),
    'S8 without a configuration');
end;
$$;

-- Who may send: nobody by hand.
select pg_temp.check(
  not has_function_privilege('authenticated', 'public.call_slack_dispatch_route(jsonb)', 'execute')
    and not has_function_privilege('anon', 'public.call_slack_dispatch_route(jsonb)', 'execute'),
  'S9 only the triggers can call it');

-- A call that fails does not undo what happened.
create or replace function net.http_post(
  url text, body jsonb default '{}', params jsonb default '{}', headers jsonb default '{}',
  timeout_milliseconds int default 5000
) returns bigint language plpgsql as $$ begin raise exception 'no network'; end $$;
insert into public.task_events (workspace_id, actor_id, event_type, metadata)
  select c.workspace_id, w.owner_id, 'work_session_ended', '{"after": "failure"}'
  from public.workspace_slack_connections c join public.workspaces w on w.id = c.workspace_id
  where c.slack_team_id = 'T1';
select pg_temp.check(
  exists (select 1 from public.task_events where metadata = '{"after": "failure"}'),
  'S10 the event stays when sending fails');

rollback;
