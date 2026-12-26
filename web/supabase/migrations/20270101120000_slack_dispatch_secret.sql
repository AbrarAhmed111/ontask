-- /api/integrations/slack/dispatch answered anybody who knew a workspace's id.
-- It now asks for the same secret as the /api/cron routes, so the two triggers
-- that call it have to send it.
--
-- Apply this BEFORE deploying the app that asks for the secret: the app before it
-- ignores the header, but the app after it refuses a call without one, and pg_net
-- does not send a refused message again. app_cron_config.cron_secret has to be
-- the app's CRON_SECRET by then (0018).

-- One place that knows the address and the secret, as call_alerts_route() is for
-- alerts. The address is worked out as before.
create or replace function public.call_slack_dispatch_route(p_body jsonb)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_config public.app_cron_config%rowtype;
begin
  select * into v_config from public.app_cron_config limit 1;
  perform net.http_post(
    url := coalesce(
      nullif(regexp_replace(v_config.target_url, '/api/cron/daily-reports.*$', '/api/integrations/slack/dispatch'), ''),
      'http://localhost:3000/api/integrations/slack/dispatch'
    ),
    headers := jsonb_strip_nulls(jsonb_build_object(
      'Content-Type', 'application/json', 'x-cron-secret', v_config.cron_secret
    )),
    body := p_body
  );
exception when others then
  -- What happened in the workspace must not fail because of Slack.
  null;
end;
$$;
-- It sends whatever it is given, with the secret: for the triggers only.
revoke all on function public.call_slack_dispatch_route(jsonb) from public, anon, authenticated;

-- As in 0055, except for how it calls the site.
create or replace function public.dispatch_slack_from_task_event()
returns trigger language plpgsql security definer set search_path = public
as $$
declare
  v_has_conn boolean;
  v_body jsonb;
begin
  select exists (
    select 1 from public.workspace_slack_connections
    where workspace_id = new.workspace_id and channel_id is not null and channel_id <> ''
  ) into v_has_conn;

  if not v_has_conn then
    return new;
  end if;

  if new.event_type in ('work_session_started', 'work_session_ended') then
    v_body := jsonb_build_object(
      'workspaceId', new.workspace_id,
      'eventType', new.event_type,
      'eventId', new.id,
      'entityType', 'work_session',
      'entityId', nullif(new.metadata->>'session_id', ''),
      'actorId', new.actor_id,
      'createdAt', new.created_at
    );
  else
    v_body := public.slack_payload_for_task_event(new);
  end if;

  if v_body is not null then
    perform public.call_slack_dispatch_route(v_body);
  end if;
  return new;
end;
$$;

-- As in 0048, except for how it calls the site.
create or replace function public.dispatch_slack_from_daily_summary()
returns trigger language plpgsql security definer set search_path = public
as $$
declare
  v_has_conn boolean;
  v_body jsonb;
begin
  v_body := public.slack_payload_for_daily_summary(
    new, TG_OP = 'UPDATE',
    case when TG_OP = 'UPDATE' then old.generation_status else null end);
  if v_body is null then
    return new;
  end if;

  select exists (
    select 1 from public.workspace_slack_connections
    where workspace_id = new.workspace_id and channel_id is not null and channel_id <> ''
  ) into v_has_conn;

  if v_has_conn then
    perform public.call_slack_dispatch_route(v_body);
  end if;
  return new;
end;
$$;
