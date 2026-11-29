-- Fixes two bugs in 0045's Slack event dispatch trigger that left it only
-- partially working:
--
--   1. dispatch_slack_from_task_event() whitelisted 'blocker_created' and
--      'blocker_resolved', but those strings are not, and have never been,
--      valid task_events.event_type values -- 0041's check constraint (and
--      block_workspace_task/resolve_task_blocker, which actually insert the
--      rows) use 'task_blocker_added' and 'task_blocker_resolved'. The
--      `if new.event_type not in (...)` guard silently discarded every
--      blocker-created and blocker-resolved row before it ever reached
--      net.http_post, so those two notification types (explicitly required
--      by the Slack integration plan) never fired.
--
--   2. The http_post body never included the task_events row's own id as
--      `eventId`, so slackDispatcher.ts's idempotency check (Phase 11 --
--      insert into workspace_slack_deliveries, skip on unique violation) was
--      always skipped: `if (eventId)` was never true. Duplicate delivery of
--      the same event (a retried trigger, a re-run migration backfill, etc.)
--      was never actually prevented.
--
-- This also adds 'task_blocker_mention' -> 'mentioned', completing the
-- "Relevant member mentioned in a blocker/task event" notification category
-- from the plan's Phase 7 (the notification_settings default already
-- reserved a "mentions" key for this in 0045, but nothing produced the
-- event). The Slack-facing event vocabulary ('blocker_created',
-- 'blocker_resolved', 'mentioned', ...) is kept distinct from
-- task_events.event_type on purpose, mapped here, the same way
-- notify_from_task_event() (0041) already maps task_events.event_type onto
-- a third, different vocabulary for `notifications.notification_type`.
create or replace function public.dispatch_slack_from_task_event()
returns trigger language plpgsql security definer set search_path = public
as $$
declare
  v_target_url text;
  v_has_conn boolean;
  v_slack_event_type text;
  v_recipient_user_id text;
begin
  select exists (
    select 1 from public.workspace_slack_connections
    where workspace_id = new.workspace_id and channel_id is not null and channel_id <> ''
  ) into v_has_conn;

  if not v_has_conn then
    return new;
  end if;

  v_slack_event_type := case new.event_type
    when 'assigned' then 'assigned'
    when 'reassigned' then 'reassigned'
    when 'completed' then 'completed'
    when 'reopened' then 'reopened'
    when 'task_unblocked' then 'task_unblocked'
    when 'task_blocker_added' then 'blocker_created'
    when 'task_blocker_resolved' then 'blocker_resolved'
    when 'task_blocker_mention' then 'mentioned'
    else null
  end;

  if v_slack_event_type is null then
    return new;
  end if;

  v_recipient_user_id := coalesce(
    nullif(new.metadata->>'to_user_id', ''),
    nullif(new.metadata->>'mentioned_user_id', '')
  );

  select target_url into v_target_url from public.app_cron_config limit 1;
  if v_target_url is not null and v_target_url <> '' then
    v_target_url := regexp_replace(v_target_url, '/api/cron/daily-reports.*$', '/api/integrations/slack/dispatch');
  end if;

  if v_target_url is null or v_target_url = '' then
    v_target_url := 'http://localhost:3000/api/integrations/slack/dispatch';
  end if;

  begin
    perform net.http_post(
      url := v_target_url,
      headers := jsonb_build_object('Content-Type', 'application/json'),
      body := jsonb_build_object(
        'workspaceId', new.workspace_id,
        'eventType', v_slack_event_type,
        'eventId', new.id,
        'taskId', new.task_id,
        'taskTitle', coalesce(new.metadata->>'title', 'A task'),
        'actorId', new.actor_id,
        'recipientUserId', v_recipient_user_id,
        'blockerReason', new.metadata->>'reason'
      )
    );
  exception when others then
    null;
  end;

  return new;
end;
$$;
