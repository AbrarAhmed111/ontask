-- Connects the rest of OnTask's real event model to the Slack dispatcher.
--
-- 0045/0046 wired up a working pipeline (task_events -> trigger -> pg_net ->
-- /api/integrations/slack/dispatch) but the trigger only recognised eight of
-- the forty event types the app actually writes, so everything else -- task
-- creation, timers, notes, goals, resources, membership -- was discarded at
-- `if v_slack_event_type is null then return new`, before net.http_post was
-- ever reached. This migration rebuilds that mapping from the event types the
-- code genuinely inserts (verified against every `insert into task_events`
-- call site, not from UI wording), and fills the two holes in the event model
-- that Slack coverage exposed:
--
--   1. Deleting a goal is a plain DELETE from public.goals (useWorkspaceGoals
--      .deleteGoal) with no trigger behind it, so goal deletion has never
--      existed as an event at all -- not in the activity feed, not in the
--      Daily Report, not in Slack. log_goal_deleted() below records it, and
--      carries the goal's id and name in metadata because the row (and the
--      goal_id FK, which is `on delete set null`) is gone by then.
--
--   2. Creating a task with an assignee already chosen writes TWO events
--      ('created' and 'assigned', 0025). In the activity feed that reads as
--      two facts; in Slack it would read as two messages about one action.
--      log_workspace_task_created() now marks the second one `at_creation`
--      and puts the assignee on the first, so Slack sends one message that
--      names the assignee and the in-app notification path (which needs the
--      separate 'assigned' row to know who to tell) is untouched.
--
-- Deliberately NOT dispatched to Slack, though the events exist: 'edited',
-- 'progress_changed', 'parent_changed', 'reordered', task 'deleted',
-- 'note_updated', 'note_deleted', 'goal_updated', 'dependency_added',
-- 'dependency_removed', 'task_blocked', 'task_blocker_updated',
-- 'invitation_accepted', 'invitation_rejected', 'invitation_cancelled'.
-- These are either churn (an edit, a percentage, a reorder), already
-- represented by another message that fires for the same action
-- ('invitation_accepted' always accompanies 'member_joined';
-- 'task_blocked'/'dependency_added' both fire on one dependency change), or
-- deliberately private (a declined or cancelled invitation). 0025 made the
-- same call for in-app notifications.

-- ── goal deletion becomes an event ──────────────────────────────────────────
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
    'task_blocker_resolved'
  )
);

-- The goal_id COLUMN stays null: by the time an AFTER DELETE trigger runs the
-- goals row is gone, and task_events.goal_id references it. Everything a
-- reader (the feed, a Slack message built minutes later) needs to name the
-- deleted goal therefore lives in metadata, which nothing can cascade away.
-- auth.uid() is null when the delete came from a cascade (the workspace
-- itself was deleted) or the service role; actor_id is NOT NULL, and a
-- workspace-wide teardown is not an event anyone wants announced, so skip it
-- -- the same guard log_member_removed (0016) uses.
create or replace function public.log_goal_deleted()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  if auth.uid() is null then
    return old;
  end if;
  insert into public.task_events (task_id, workspace_id, goal_id, actor_id, event_type, metadata)
    values (null, old.workspace_id, null, auth.uid(), 'goal_deleted',
      jsonb_build_object('goal_id', old.id, 'name', old.name));
  return old;
end;
$$;

drop trigger if exists trg_goals_log_deleted on public.goals;
create trigger trg_goals_log_deleted
  after delete on public.goals
  for each row execute function public.log_goal_deleted();

-- ── one action, one Slack message, at task creation ─────────────────────────
-- Same as 0025's version except for the two metadata keys noted in the header.
create or replace function public.log_workspace_task_created()
returns trigger language plpgsql security definer set search_path = public
as $$
declare
  v_event_type text;
  v_goal_name text;
begin
  if new.goal_id is not null then
    select name into v_goal_name from public.goals where id = new.goal_id;
    v_event_type := case when new.parent_task_id is not null
      then 'goal_subtask_created' else 'goal_task_created' end;
  else
    v_event_type := 'created';
  end if;

  insert into public.task_events (task_id, workspace_id, goal_id, actor_id, event_type, metadata)
    values (new.id, new.workspace_id, new.goal_id, new.created_by, v_event_type,
      jsonb_build_object(
        'title', new.title,
        'goal_name', v_goal_name,
        'to_user_id', new.assigned_to
      ));

  if new.assigned_to is not null then
    insert into public.task_events (task_id, workspace_id, goal_id, actor_id, event_type, metadata)
      values (new.id, new.workspace_id, new.goal_id, new.created_by, 'assigned',
        jsonb_build_object(
          'title', new.title,
          'to_user_id', new.assigned_to,
          'at_creation', true
        ));
  end if;

  return new;
end;
$$;

-- ── the Slack payload, rebuilt from the real event vocabulary ──────────────
-- The left-hand side of every `when` is a task_events.event_type that some
-- call site in this repo actually inserts; the right-hand side is the
-- Slack-facing name the dispatcher and message builder use. Keeping the two
-- vocabularies separate is 0046's convention (notify_from_task_event uses a
-- third for notifications.notification_type) -- but every string on the left
-- is now checked against the CHECK constraint above, which is what 0046 was
-- fixing when 'blocker_created' turned out never to have been a real one.
--
-- This is a function of its own, not inlined in the trigger, so the decision
-- it makes can be read back: supabase/tests/0047_slack_event_coverage.sql
-- performs real mutations through the real RPCs and calls this on the rows
-- they produce. A whitelist that silently drops an event is exactly the bug
-- 0046 had to debug from the Slack side, and a test that can only reach the
-- message builder would have missed it again. Returns null for an event that
-- is deliberately not dispatched.
create or replace function public.slack_payload_for_task_event(
  p_event public.task_events
)
returns jsonb
-- SECURITY INVOKER on purpose. Called from dispatch_slack_from_task_event()
-- (which IS security definer) it runs with that function's privileges and sees
-- everything it needs; called directly by a member -- the test file, or anyone
-- asking "why did Slack not mention this?" -- it sees only what their own RLS
-- already allows, so the profile lookup below cannot be used to turn an email
-- address into a name for someone they share no workspace with.
language plpgsql stable security invoker set search_path = public
as $$
declare
  new public.task_events := p_event;
  v_slack_event_type text;
  v_recipient_user_id text;
  v_entity_name text;
  v_goal_id uuid;
  v_goal_name text;
begin
  v_slack_event_type := case new.event_type
    -- tasks
    when 'created' then 'task_created'
    when 'assigned' then 'assigned'
    when 'reassigned' then 'reassigned'
    when 'unassigned' then 'unassigned'
    when 'started' then 'started'
    when 'resumed' then 'resumed'
    when 'paused' then 'paused'
    when 'completed' then 'completed'
    when 'skipped' then 'skipped'
    when 'reopened' then 'reopened'
    -- goal tasks and subtasks (distinct types; every other event in their
    -- lifecycle is a plain task event that carries goal_id)
    when 'goal_task_created' then 'goal_task_created'
    when 'goal_subtask_created' then 'goal_subtask_created'
    -- notes
    when 'note_added' then 'note_added'
    -- goals
    when 'goal_created' then 'goal_created'
    when 'goal_completed' then 'goal_completed'
    when 'goal_archived' then 'goal_archived'
    when 'goal_deleted' then 'goal_deleted'
    -- blockers (someone reported something in the way) and Goal dependencies
    when 'task_blocker_added' then 'blocker_created'
    when 'task_blocker_resolved' then 'blocker_resolved'
    when 'task_blocker_mention' then 'mentioned'
    when 'task_unblocked' then 'task_unblocked'
    -- resources
    when 'resource_uploaded' then 'resource_added'
    when 'resource_updated' then 'resource_updated'
    when 'resource_deleted' then 'resource_deleted'
    -- workspace membership
    when 'member_invited' then 'member_invited'
    when 'member_joined' then 'member_joined'
    when 'member_removed' then 'member_removed'
    else null
  end;

  if v_slack_event_type is null then
    return null;
  end if;

  -- Two events, one action: the assignment written alongside a task's
  -- 'created' row (log_workspace_task_created above). The creation message
  -- already names the assignee.
  if v_slack_event_type = 'assigned'
     and coalesce((new.metadata->>'at_creation')::boolean, false) then
    return null;
  end if;

  -- A pause nobody asked for: the automatic timer stop when a running task is
  -- reassigned (0035) and the owner's emergency stop both log 'paused' with a
  -- `reason`. The reassignment is announced by its own 'reassigned' message,
  -- and an emergency stop is a private matter between the owner and the person
  -- whose timer it was -- 0025 already routes that one as a direct
  -- notification, not a workspace-wide announcement.
  if v_slack_event_type = 'paused'
     and coalesce(new.metadata->>'reason', '') <> '' then
    return null;
  end if;

  v_recipient_user_id := coalesce(
    nullif(new.metadata->>'to_user_id', ''),
    nullif(new.metadata->>'mentioned_user_id', ''),
    nullif(new.metadata->>'removed_user_id', '')
  );

  -- What the event is about when it is not about a task: a goal's name, a
  -- file's name, the member who joined or was removed.
  v_entity_name := coalesce(
    nullif(new.metadata->>'name', ''),
    nullif(new.metadata->>'file_name', ''),
    nullif(new.metadata->>'display_name', ''),
    nullif(new.metadata->>'removed_display_name', '')
  );

  -- An invitation only knows an email address. Slack gets the invitee's name
  -- when that address already belongs to a profile, and the address itself
  -- otherwise -- the same thing the workspace's own activity feed shows. The
  -- invitation token is never part of the payload.
  if new.event_type = 'member_invited' then
    select coalesce(nullif(btrim(p.full_name), ''), p.email)
      into v_entity_name
      from public.profiles p
      where lower(p.email) = lower(new.metadata->>'invited_email');
    v_entity_name := coalesce(v_entity_name, nullif(new.metadata->>'invited_email', ''));
  end if;

  -- Goal context for the things that live under one: a Goal's task, a Goal's
  -- resource. Read live rather than from metadata, except for a deleted goal,
  -- whose name only exists in the event.
  v_goal_id := coalesce(new.goal_id, nullif(new.metadata->>'goal_id', '')::uuid);
  v_goal_name := nullif(new.metadata->>'goal_name', '');
  if v_goal_name is null and new.goal_id is not null then
    select name into v_goal_name from public.goals where id = new.goal_id;
  end if;

  return jsonb_build_object(
    'workspaceId', new.workspace_id,
    'eventType', v_slack_event_type,
    'eventId', new.id,
    'taskId', new.task_id,
    'taskTitle', coalesce(new.metadata->>'title', 'A task'),
    'parentTitle', nullif(new.metadata->>'parent_title', ''),
    'goalId', v_goal_id,
    'goalName', v_goal_name,
    'entityName', v_entity_name,
    'actorId', new.actor_id,
    'recipientUserId', v_recipient_user_id,
    'previousAssigneeId', nullif(new.metadata->>'from_user_id', ''),
    'selfRemoved', coalesce((new.metadata->>'self_removed')::boolean, false),
    'blockerReason', nullif(new.metadata->>'reason', '')
  );
end;
$$;

-- Readable by the test file and by anyone debugging "why did Slack not say
-- anything about this" -- it answers that from a task_events row alone. It
-- reads only rows the caller could already reach through the activity feed.
grant execute on function public.slack_payload_for_task_event(public.task_events) to authenticated;

-- The trigger is now only plumbing: decide (above), then post. Nothing about
-- which events matter lives in here any more.
create or replace function public.dispatch_slack_from_task_event()
returns trigger language plpgsql security definer set search_path = public
as $$
declare
  v_target_url text;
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

  v_body := public.slack_payload_for_task_event(new);
  if v_body is null then
    return new;
  end if;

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
      body := v_body
    );
  exception when others then
    null;
  end;

  return new;
end;
$$;

-- ── Daily Report: one message per report, from the database ─────────────────
-- Unchanged except that the payload now carries `eventId`. Without it the
-- dispatcher's idempotency insert is skipped (`if (eventId)`), which mattered
-- more here than anywhere else: the cron route ALSO called
-- dispatchSlackNotification directly after finish_daily_report, so every
-- generated report produced two Slack messages and nothing deduplicated them.
-- That direct call is removed in this change; this trigger is the single path,
-- and the summary row's own id makes a repeated scheduler run (or a retried
-- http_post) a no-op.
--
-- The existing guard already gives the plan's exclusions for free: 'pending'
-- and 'failed' rows never dispatch, and a regeneration (completed ->
-- completed, via regenerate_workspace_daily_report) is skipped by the
-- `old.generation_status = 'completed'` half. A workspace with Daily Reports
-- switched off never reaches 'completed' because no row is ever claimed.
create or replace function public.dispatch_slack_from_daily_summary()
returns trigger language plpgsql security definer set search_path = public
as $$
declare
  v_target_url text;
  v_has_conn boolean;
begin
  if new.generation_status <> 'completed' or (TG_OP = 'UPDATE' and old.generation_status = 'completed') then
    return new;
  end if;

  select exists (
    select 1 from public.workspace_slack_connections
    where workspace_id = new.workspace_id and channel_id is not null and channel_id <> ''
  ) into v_has_conn;

  if not v_has_conn then
    return new;
  end if;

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
        'eventType', 'daily_report_ready',
        'eventId', new.id,
        'reportId', new.id
      )
    );
  exception when others then
    null;
  end;

  return new;
end;
$$;

-- ── notification preferences for the newly reachable categories ─────────────
-- The six keys from 0045 keep their exact meaning; six more join them, one per
-- group of related event types rather than one per event, which is the shape
-- the settings card already renders. A key that is absent still counts as on
-- (the dispatcher tests `!== false`), so connections created before this
-- migration behave the same whether or not the backfill below reached them.
alter table public.workspace_slack_connections
  alter column notification_settings set default '{
    "created": true,
    "assigned": true,
    "started": true,
    "completed": true,
    "notes": true,
    "goals": true,
    "blockers": true,
    "resolutions": true,
    "mentions": true,
    "resources": true,
    "members": true,
    "daily_reports": true
  }'::jsonb;

update public.workspace_slack_connections
  set notification_settings = '{
    "created": true,
    "started": true,
    "notes": true,
    "goals": true,
    "resources": true,
    "members": true
  }'::jsonb || notification_settings
  where not (notification_settings ? 'members');
