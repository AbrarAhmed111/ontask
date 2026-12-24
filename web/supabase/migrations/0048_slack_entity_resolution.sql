-- Makes the Slack payload say WHAT was acted on, not just that something was.
--
-- 0047 got every event as far as net.http_post. What it did not do is tell the
-- message builder which KIND of thing each event was about: the payload named
-- an event type and a task title, and everything that was not a task borrowed
-- the task's field. So a goal, a file and an invitation all arrived carrying
--
--     'taskTitle', coalesce(new.metadata->>'title', 'A task')
--
-- and since none of them store a `title` in metadata (goals store `name`,
-- resources `file_name`, invitations `invited_email`), all three arrived as
-- the literal string 'A task'. That is the whole of the "updated A task" bug:
-- not a formatting mistake, a missing entity model. This migration adds one --
-- `entityType`/`entityId` -- so the builder can dispatch on what a thing IS
-- rather than guessing from which fields happen to be filled in, and so a
-- deep link can point at the entity instead of always at the workspace.
--
-- Three more holes 0047 left, fixed here because they are all the same hole:
--
--   1. Task deletion was excluded outright. It is included now. A deleted task
--      is unusual in that every word of its message has to come from the event
--      (the row is gone), which task_events already supports -- task_id has no
--      foreign key to workspace_tasks (0006), so the event outlives the task.
--
--   2. Only 'started'/'resumed' carry `parent_title` in metadata; 'completed',
--      'paused', 'reopened' and 'skipped' do not (0021/0044 build their
--      metadata with just `title`). So a subtask being completed could not say
--      what it was a subtask OF. Rather than widen six RPCs, the parent is
--      resolved here, live, with metadata taking precedence -- which is what a
--      deleted task needs and what everything else can fall back on.
--
--   3. Resource events carry a file name but not the resource's id, so a
--      resource notification had nothing to link to. log_workspace_resource_
--      change() and delete_workspace_resource() now record `resource_id`;
--      deletion records it before the row goes, for the same reason as above.
--
-- Nothing about which events dispatch changes here except the addition of
-- task deletion, and no preference key is renamed: 'deleted' is added
-- alongside the twelve from 0047 rather than folded into 'created', because a
-- workspace that wants to hear about work starting does not necessarily want
-- to hear about work disappearing.

-- ── resources learn their own id ────────────────────────────────────────────
create or replace function public.log_workspace_resource_change()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  insert into public.task_events (task_id, workspace_id, goal_id, actor_id, event_type, metadata)
    values (null, new.workspace_id, new.goal_id, new.uploaded_by,
      case when TG_OP = 'INSERT' then 'resource_uploaded' else 'resource_updated' end,
      jsonb_build_object('file_name', new.file_name, 'resource_id', new.id));
  return new;
end;
$$;

-- Same body as 0038's (which removed 0026's storage.objects delete, leaving
-- the Storage API to do it) with the resource's id captured into the event
-- before the row is deleted.
create or replace function public.delete_workspace_resource(p_resource_id uuid)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_row public.workspace_resources%rowtype;
begin
  if v_user_id is null then
    raise exception 'not authenticated';
  end if;

  select * into v_row from public.workspace_resources where id = p_resource_id;
  if v_row.id is null then
    raise exception 'resource not found';
  end if;
  if v_row.uploaded_by <> v_user_id and not exists (
    select 1 from public.workspaces w where w.id = v_row.workspace_id and w.owner_id = v_user_id
  ) then
    raise exception 'not authorized';
  end if;

  delete from public.workspace_resources where id = p_resource_id;

  insert into public.task_events (task_id, workspace_id, goal_id, actor_id, event_type, metadata)
    values (null, v_row.workspace_id, v_row.goal_id, v_user_id, 'resource_deleted',
      jsonb_build_object('file_name', v_row.file_name, 'resource_id', v_row.id));
end;
$$;

-- ── the payload, with an entity model ───────────────────────────────────────
create or replace function public.slack_payload_for_task_event(
  p_event public.task_events
)
returns jsonb
-- SECURITY INVOKER for the same reason as 0047: called from the trigger it
-- inherits that function's privileges, and called directly by a member (the
-- test file, or anyone asking "why did Slack not mention this?") it can only
-- read what their own RLS already allows.
language plpgsql stable security invoker set search_path = public
as $$
declare
  new public.task_events := p_event;
  v_slack_event_type text;
  v_entity_type text;
  v_entity_id text;
  v_recipient_user_id text;
  v_entity_name text;
  v_goal_id uuid;
  v_goal_name text;
  v_task_title text;
  v_parent_title text;
  v_parent_task_id uuid;
begin
  v_slack_event_type := case new.event_type
    -- tasks
    when 'created' then 'task_created'
    when 'deleted' then 'task_deleted'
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
  -- 'created' row (log_workspace_task_created, 0047). The creation message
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

  -- The task this event is about, and the task THAT sits under, if any.
  -- Metadata first in both cases: it is the event-time snapshot, it is the
  -- only source once the task is deleted, and it is what the task was called
  -- when this happened rather than what it has been renamed to since. The
  -- live read is the fallback, and exists because 'completed', 'paused',
  -- 'reopened' and 'skipped' record no parent_title of their own.
  v_task_title := nullif(new.metadata->>'title', '');
  v_parent_title := nullif(new.metadata->>'parent_title', '');

  if new.task_id is not null and (v_task_title is null or v_parent_title is null) then
    select t.title, t.parent_task_id
      into v_task_title, v_parent_task_id
      from public.workspace_tasks t
      where t.id = new.task_id;
    v_task_title := coalesce(nullif(new.metadata->>'title', ''), v_task_title);

    if v_parent_title is null and v_parent_task_id is not null then
      select p.title into v_parent_title
        from public.workspace_tasks p where p.id = v_parent_task_id;
    end if;
  end if;

  -- Goal context for the things that live under one: a Goal's task, a Goal's
  -- resource. Read live rather than from metadata, except for a deleted goal,
  -- whose name only exists in the event.
  v_goal_id := coalesce(new.goal_id, nullif(new.metadata->>'goal_id', '')::uuid);
  v_goal_name := nullif(new.metadata->>'goal_name', '');
  if v_goal_name is null and new.goal_id is not null then
    select name into v_goal_name from public.goals where id = new.goal_id;
  end if;

  -- ── the entity model ──────────────────────────────────────────────────
  -- What kind of thing this event is about, decided once, here, from the row
  -- rather than from which payload fields happen to be non-null downstream.
  -- A task that belongs to a goal is a goal_task; one that also sits under
  -- another task is a goal_subtask. `v_parent_title` stands in for "has a
  -- parent" because it is the one signal that survives the task's deletion.
  if v_slack_event_type in ('goal_created', 'goal_completed', 'goal_archived', 'goal_deleted') then
    v_entity_type := 'goal';
    v_entity_id := v_goal_id::text;
  elsif v_slack_event_type in ('resource_added', 'resource_updated', 'resource_deleted') then
    v_entity_type := 'resource';
    v_entity_id := nullif(new.metadata->>'resource_id', '');
  elsif v_slack_event_type = 'member_invited' then
    -- Deliberately NOT the invitation's id: that id is the invite link (the
    -- notification email carries it as `?invite=`), and this payload is bound
    -- for a channel the whole workspace reads. The invitee's profile id is
    -- what identifies them here, and only once they already have an account.
    v_entity_type := 'invitation';
    select p.id::text into v_entity_id
      from public.profiles p
      where lower(p.email) = lower(new.metadata->>'invited_email');
  elsif v_slack_event_type in ('member_joined', 'member_removed') then
    v_entity_type := 'workspace_member';
    v_entity_id := coalesce(v_recipient_user_id, new.actor_id::text);
  else
    v_entity_type := case
      when v_goal_id is null then 'task'
      when v_slack_event_type = 'goal_subtask_created' then 'goal_subtask'
      when v_slack_event_type = 'goal_task_created' then 'goal_task'
      when v_parent_title is not null then 'goal_subtask'
      else 'goal_task'
    end;
    v_entity_id := new.task_id::text;
  end if;

  return jsonb_build_object(
    'workspaceId', new.workspace_id,
    'eventType', v_slack_event_type,
    'eventId', new.id,
    'entityType', v_entity_type,
    'entityId', v_entity_id,
    'taskId', new.task_id,
    -- No 'A task' literal any more. A task event whose title cannot be
    -- resolved from either the snapshot or the row is a bug worth seeing as
    -- one; the builder labels it, and only for events that are about a task.
    'taskTitle', v_task_title,
    'parentTitle', v_parent_title,
    'goalId', v_goal_id,
    'goalName', v_goal_name,
    'entityName', v_entity_name,
    'actorId', new.actor_id,
    'recipientUserId', v_recipient_user_id,
    'previousAssigneeId', nullif(new.metadata->>'from_user_id', ''),
    'selfRemoved', coalesce((new.metadata->>'self_removed')::boolean, false),
    'blockerReason', nullif(new.metadata->>'reason', ''),
    'createdAt', new.created_at
  );
end;
$$;

grant execute on function public.slack_payload_for_task_event(public.task_events) to authenticated;

-- ── task deletion becomes a Slack-visible category ──────────────────────────
-- A key that is absent counts as on (the dispatcher tests `!== false`), so
-- connections that predate this migration start announcing deletions; the
-- backfill only matters for rows that already carry an explicit map.
alter table public.workspace_slack_connections
  alter column notification_settings set default '{
    "created": true,
    "assigned": true,
    "started": true,
    "completed": true,
    "deleted": true,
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
  set notification_settings = jsonb_build_object('deleted', true) || notification_settings
  where not (notification_settings ? 'deleted');

-- ── the Daily Report's dispatch decision, made readable ─────────────────────
-- Same shape as slack_payload_for_task_event(): the decision moves out of the
-- trigger into a function that can be called on a row and asked what it would
-- have done, so supabase/tests/0048_slack_entity_resolution.sql can verify the
-- exclusions rather than trusting them. Returns null for a report that must
-- NOT be announced.
--
-- The three existing exclusions are unchanged -- 'pending' and 'failed' never
-- reach it, and a regeneration (completed -> completed, via
-- regenerate_workspace_daily_report) is skipped by the second half, which is
-- what keeps one report to one message. A fourth is added: a report covering a
-- day on which nothing happened. Those are still generated and still readable
-- in the app; what changes is that a workspace does not get a Slack message
-- every night saying nothing happened. The condition mirrors
-- hasReportActivity() in src/lib/dailyReportMetrics.ts, which is what the app
-- itself uses to decide a report has nothing in it.
create or replace function public.slack_payload_for_daily_summary(
  p_summary public.workspace_daily_summaries,
  p_is_update boolean,
  p_previous_status text
)
returns jsonb
language plpgsql stable security invoker set search_path = public
as $$
declare
  s jsonb;
  v_changes jsonb;
begin
  if p_summary.generation_status <> 'completed' then
    return null;
  end if;
  if p_is_update and p_previous_status = 'completed' then
    return null;
  end if;

  s := coalesce(p_summary.structured_snapshot, '{}'::jsonb);
  v_changes := coalesce(s->'workspace_changes', '{}'::jsonb);

  if coalesce((s->>'total_focused_seconds')::numeric, 0) <= 0
     and not exists (
       select 1 from jsonb_array_elements(coalesce(s->'members', '[]'::jsonb)) m
       where jsonb_array_length(coalesce(m->'events', '[]'::jsonb)) > 0
          or jsonb_array_length(coalesce(m->'task_activity', '[]'::jsonb)) > 0
     )
     and jsonb_array_length(coalesce(s->'blockers', '[]'::jsonb)) = 0
     and jsonb_array_length(coalesce(v_changes->'invitations', '[]'::jsonb)) = 0
     and jsonb_array_length(coalesce(v_changes->'members_joined', '[]'::jsonb)) = 0
     and jsonb_array_length(coalesce(v_changes->'members_removed', '[]'::jsonb)) = 0
     and coalesce((v_changes->>'tasks_created')::numeric, 0) = 0
     and coalesce((v_changes->>'tasks_completed')::numeric, 0) = 0
     and coalesce((v_changes->>'tasks_skipped')::numeric, 0) = 0
     and coalesce((v_changes->>'tasks_deleted')::numeric, 0) = 0
  then
    return null;
  end if;

  return jsonb_build_object(
    'workspaceId', p_summary.workspace_id,
    'eventType', 'daily_report_ready',
    'entityType', 'daily_report',
    'entityId', p_summary.id,
    -- The summary row's own id, so a repeated scheduler run or a retried
    -- http_post deduplicates against workspace_slack_deliveries.
    'eventId', p_summary.id,
    'reportId', p_summary.id
  );
end;
$$;

grant execute on function public.slack_payload_for_daily_summary(
  public.workspace_daily_summaries, boolean, text) to authenticated;

-- The trigger becomes plumbing, like dispatch_slack_from_task_event().
create or replace function public.dispatch_slack_from_daily_summary()
returns trigger language plpgsql security definer set search_path = public
as $$
declare
  v_target_url text;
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
      body := v_body
    );
  exception when others then
    null;
  end;

  return new;
end;
$$;
