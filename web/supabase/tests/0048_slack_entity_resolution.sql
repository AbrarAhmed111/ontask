-- Manual verification for migration 0048 (Slack entity resolution).
-- Run in a scratch/staging project after migrations 0001-0048.
--
-- 0047's test file asked "does this event reach Slack at all?". This one asks
-- the question that was still being answered wrongly afterwards: "does the
-- payload say WHAT it is about?" -- because every event reaching the
-- dispatcher with entityType absent and taskTitle = 'A task' is exactly what
-- produced one generic "updated A task" message for goals, files, invitations
-- and goal subtasks alike.
--
-- It walks the sequence a person actually performs (create a task, start it,
-- resume it, reassign it, complete it, delete another, make a goal, a goal
-- task, a subtask, a note, upload/update/delete a file, invite/join/remove a
-- member) through the real RPCs and triggers, and after each step asserts the
-- payload's entityType, entityId, resolved names and the snapshot fields that
-- have to survive a deleted row.
--
-- It also CAPTURES every payload into public.slack_pipeline_capture. That
-- table is what scripts/capture-slack-payloads.mjs reads to generate the
-- fixture the TypeScript pipeline test runs on, so the final Slack messages
-- asserted over in Vitest are built from payloads this file really produced,
-- not from payloads hand-written to match.
--
-- Everything raises on the first failed expectation; a clean run ends with the
-- final NOTICE. Test users are removed at the end.

create table if not exists public.slack_pipeline_capture (
  step_order serial primary key,
  step text not null,
  payload jsonb not null
);
truncate public.slack_pipeline_capture restart identity;

do $$
declare
  v_owner uuid := gen_random_uuid();
  v_abrar uuid := gen_random_uuid();
  v_iqra uuid := gen_random_uuid();
  v_ws uuid;
  v_task uuid;
  v_doomed uuid;
  v_goal uuid;
  v_goal_task uuid;
  v_subtask uuid;
  v_resource uuid;
  v_blocker uuid;
  v_goal_name text := 'Launch MVP';
  v_payload jsonb;
  v_count int;
begin
  insert into auth.users (id, email) values
    (v_owner, 'slack.ent.owner@example.com'),
    (v_abrar, 'slack.ent.abrar@example.com'),
    (v_iqra, 'slack.ent.iqra@example.com');

  update public.profiles set full_name = 'Abrar Ahmed' where id = v_abrar;
  update public.profiles set full_name = 'Iqra Nadeem' where id = v_iqra;
  update public.profiles set full_name = 'Workspace Owner' where id = v_owner;

  insert into public.workspaces (name, owner_id, timezone)
    values ('Products & AI Solutions', v_owner, 'UTC') returning id into v_ws;
  insert into public.workspace_members (workspace_id, user_id, role) values
    (v_ws, v_abrar, 'member'), (v_ws, v_iqra, 'member');

  insert into public.workspace_slack_connections
    (workspace_id, slack_team_id, slack_team_name, bot_access_token, channel_id, channel_name, connected_by)
    values (v_ws, 'T-TEST', 'Test Team', 'xoxb-not-a-real-token', 'C-TEST', 'general', v_owner);

  perform set_config('request.jwt.claims',
    json_build_object('sub', v_abrar, 'role', 'authenticated')::text, true);
  set local role authenticated;

  -- ── 1. a normal task is created ──────────────────────────────────────────
  insert into public.workspace_tasks (workspace_id, created_by, title, assigned_to)
    values (v_ws, v_abrar, 'OnTask Integration to Slack', v_abrar) returning id into v_task;

  select public.slack_payload_for_task_event(e) into v_payload
    from public.task_events e where e.task_id = v_task and e.event_type = 'created';
  if v_payload->>'entityType' is distinct from 'task' then
    raise exception 'a plain task is not entityType task: %', v_payload;
  end if;
  if v_payload->>'entityId' is distinct from v_task::text then
    raise exception 'the task payload does not identify the task: %', v_payload;
  end if;
  if v_payload->>'taskTitle' is distinct from 'OnTask Integration to Slack' then
    raise exception 'the task payload lost the title: %', v_payload;
  end if;
  if v_payload->>'recipientUserId' is distinct from v_abrar::text then
    raise exception 'a task created with an assignee did not name them: %', v_payload;
  end if;
  -- ...and the companion 'assigned' row that log_workspace_task_created writes
  -- alongside it dispatches nothing, so one action stays one message.
  if exists (
    select 1 from public.task_events e
    where e.task_id = v_task and e.event_type = 'assigned'
      and public.slack_payload_for_task_event(e) is not null
  ) then
    raise exception 'creating a task with an assignee produced a second Slack message';
  end if;
  insert into public.slack_pipeline_capture (step, payload) values ('task created + assigned', v_payload);

  -- ── 2-4. started, paused, resumed ────────────────────────────────────────
  perform public.start_workspace_task(v_task);
  select public.slack_payload_for_task_event(e) into v_payload
    from public.task_events e where e.task_id = v_task and e.event_type = 'started';
  if v_payload->>'eventType' is distinct from 'started'
     or v_payload->>'entityType' is distinct from 'task'
     or v_payload->>'taskTitle' is distinct from 'OnTask Integration to Slack' then
    raise exception 'starting a task did not describe the task: %', v_payload;
  end if;
  insert into public.slack_pipeline_capture (step, payload) values ('task started', v_payload);

  perform public.pause_workspace_task(v_task);
  select public.slack_payload_for_task_event(e) into v_payload
    from public.task_events e
    where e.task_id = v_task and e.event_type = 'paused' and e.metadata->>'reason' is null;
  if v_payload->>'eventType' is distinct from 'paused' then
    raise exception 'pausing a task did not reach Slack: %', v_payload;
  end if;
  insert into public.slack_pipeline_capture (step, payload) values ('task paused', v_payload);

  -- start_workspace_task only logs 'resumed' once the task has banked time,
  -- and a test starts and pauses in the same frozen instant (0047's note).
  reset role;
  perform set_config('ontask.timer_write', 'on', true);
  update public.workspace_tasks set actual_seconds = 600 where id = v_task;
  perform set_config('ontask.timer_write', 'off', true);
  set local role authenticated;

  perform public.start_workspace_task(v_task);
  select public.slack_payload_for_task_event(e) into v_payload
    from public.task_events e where e.task_id = v_task and e.event_type = 'resumed';
  if v_payload->>'eventType' is distinct from 'resumed'
     or v_payload->>'taskTitle' is distinct from 'OnTask Integration to Slack' then
    raise exception 'resuming a task did not describe the task: %', v_payload;
  end if;
  insert into public.slack_pipeline_capture (step, payload) values ('task resumed', v_payload);

  -- ── 5. reassigned, keeping BOTH ends of the move ─────────────────────────
  update public.workspace_tasks set assigned_to = v_iqra where id = v_task;
  reset role;
  insert into public.task_events (task_id, workspace_id, actor_id, event_type, metadata)
    values (v_task, v_ws, v_abrar, 'reassigned',
      jsonb_build_object('title', 'OnTask Integration to Slack',
        'from_user_id', v_abrar, 'to_user_id', v_iqra));
  set local role authenticated;

  select public.slack_payload_for_task_event(e) into v_payload
    from public.task_events e where e.task_id = v_task and e.event_type = 'reassigned';
  if v_payload->>'previousAssigneeId' is distinct from v_abrar::text then
    raise exception 'reassignment lost who it came FROM: %', v_payload;
  end if;
  if v_payload->>'recipientUserId' is distinct from v_iqra::text then
    raise exception 'reassignment lost who it went TO: %', v_payload;
  end if;
  -- The task row now holds only the new assignee, which is exactly why the
  -- previous one has to come from the event rather than a lookup.
  if exists (
    select 1 from public.workspace_tasks where id = v_task and assigned_to = v_abrar
  ) then
    raise exception 'the task still holds the old assignee -- this check proves nothing';
  end if;
  insert into public.slack_pipeline_capture (step, payload) values ('task reassigned', v_payload);

  -- ── 6. completed ─────────────────────────────────────────────────────────
  update public.workspace_tasks set assigned_to = v_abrar where id = v_task;
  perform public.complete_workspace_task(v_task, false);
  select public.slack_payload_for_task_event(e) into v_payload
    from public.task_events e where e.task_id = v_task and e.event_type = 'completed';
  if v_payload->>'eventType' is distinct from 'completed'
     or v_payload->>'taskTitle' is distinct from 'OnTask Integration to Slack' then
    raise exception 'completing a task did not describe the task: %', v_payload;
  end if;
  insert into public.slack_pipeline_capture (step, payload) values ('task completed', v_payload);

  -- ── 7. another task is DELETED ───────────────────────────────────────────
  -- New in 0048. The app deletes the row and logs the event itself
  -- (useWorkspaceTaskActions.deleteTask), so the test does exactly that.
  insert into public.workspace_tasks (workspace_id, created_by, title)
    values (v_ws, v_abrar, 'Old Integration Task') returning id into v_doomed;
  delete from public.workspace_tasks where id = v_doomed;
  reset role;
  insert into public.task_events (task_id, workspace_id, actor_id, event_type, metadata)
    values (v_doomed, v_ws, v_abrar, 'deleted',
      jsonb_build_object('title', 'Old Integration Task'));
  set local role authenticated;

  select public.slack_payload_for_task_event(e) into v_payload
    from public.task_events e where e.task_id = v_doomed and e.event_type = 'deleted';
  if v_payload is null then
    raise exception 'deleting a task produced no Slack payload';
  end if;
  if v_payload->>'eventType' is distinct from 'task_deleted' then
    raise exception 'task deletion mapped to %, expected task_deleted', v_payload->>'eventType';
  end if;
  -- The row is gone; every word has to have come from the event.
  if exists (select 1 from public.workspace_tasks where id = v_doomed) then
    raise exception 'the task was not actually deleted -- this check proves nothing';
  end if;
  if v_payload->>'taskTitle' is distinct from 'Old Integration Task' then
    raise exception 'a deleted task could not be named from its own event: %', v_payload;
  end if;
  insert into public.slack_pipeline_capture (step, payload) values ('task deleted', v_payload);

  -- ── 8. a goal ────────────────────────────────────────────────────────────
  insert into public.goals (workspace_id, name, created_by)
    values (v_ws, v_goal_name, v_abrar) returning id into v_goal;

  select public.slack_payload_for_task_event(e) into v_payload
    from public.task_events e where e.goal_id = v_goal and e.event_type = 'goal_created';
  if v_payload->>'entityType' is distinct from 'goal' then
    raise exception 'a goal is not entityType goal: %', v_payload;
  end if;
  if v_payload->>'entityId' is distinct from v_goal::text then
    raise exception 'the goal payload cannot link to the goal: %', v_payload;
  end if;
  if v_payload->>'entityName' is distinct from v_goal_name then
    raise exception 'the goal payload lost the goal name: %', v_payload;
  end if;
  -- The specific regression this migration exists for.
  if v_payload->>'taskTitle' = 'A task' then
    raise exception 'a goal is still being described as a task: %', v_payload;
  end if;
  insert into public.slack_pipeline_capture (step, payload) values ('goal created', v_payload);

  -- ── 9. a goal task ───────────────────────────────────────────────────────
  insert into public.workspace_tasks (workspace_id, created_by, title, goal_id)
    values (v_ws, v_abrar, 'Build Authentication', v_goal) returning id into v_goal_task;

  select public.slack_payload_for_task_event(e) into v_payload
    from public.task_events e where e.task_id = v_goal_task and e.event_type = 'goal_task_created';
  if v_payload->>'entityType' is distinct from 'goal_task' then
    raise exception 'a goal task is not entityType goal_task: %', v_payload;
  end if;
  if v_payload->>'goalName' is distinct from v_goal_name
     or v_payload->>'taskTitle' is distinct from 'Build Authentication' then
    raise exception 'a goal task cannot name itself or its goal: %', v_payload;
  end if;
  insert into public.slack_pipeline_capture (step, payload) values ('goal task created', v_payload);

  -- ── 10. a goal subtask ───────────────────────────────────────────────────
  insert into public.workspace_tasks (workspace_id, created_by, title, goal_id, parent_task_id)
    values (v_ws, v_abrar, 'Create OAuth callback', v_goal, v_goal_task) returning id into v_subtask;

  select public.slack_payload_for_task_event(e) into v_payload
    from public.task_events e where e.task_id = v_subtask and e.event_type = 'goal_subtask_created';
  if v_payload->>'entityType' is distinct from 'goal_subtask' then
    raise exception 'a goal subtask is not entityType goal_subtask: %', v_payload;
  end if;
  if v_payload->>'goalName' is distinct from v_goal_name then
    raise exception 'a goal subtask cannot name its goal: %', v_payload;
  end if;
  insert into public.slack_pipeline_capture (step, payload) values ('goal subtask created', v_payload);

  -- ── 11. the goal task and subtask move through their lifecycle ───────────
  update public.workspace_tasks set assigned_to = v_abrar where id = v_goal_task;
  perform public.start_workspace_task(v_goal_task);
  select public.slack_payload_for_task_event(e) into v_payload
    from public.task_events e where e.task_id = v_goal_task and e.event_type = 'started';
  if v_payload->>'entityType' is distinct from 'goal_task'
     or v_payload->>'goalName' is distinct from v_goal_name then
    raise exception 'starting a goal task lost its goal: %', v_payload;
  end if;
  insert into public.slack_pipeline_capture (step, payload) values ('goal task started', v_payload);

  perform public.complete_workspace_task(v_goal_task, false);
  select public.slack_payload_for_task_event(e) into v_payload
    from public.task_events e where e.task_id = v_goal_task and e.event_type = 'completed';
  if v_payload->>'entityType' is distinct from 'goal_task'
     or v_payload->>'goalName' is distinct from v_goal_name then
    raise exception 'completing a goal task lost its goal: %', v_payload;
  end if;
  insert into public.slack_pipeline_capture (step, payload) values ('goal task completed', v_payload);

  -- The subtask case 0048 exists for: complete_workspace_task records only a
  -- title, so "under Build Authentication" has to be resolved rather than read
  -- out of the event's metadata.
  update public.workspace_tasks set assigned_to = v_abrar where id = v_subtask;
  perform public.complete_workspace_task(v_subtask, false);
  select public.slack_payload_for_task_event(e) into v_payload
    from public.task_events e where e.task_id = v_subtask and e.event_type = 'completed';
  if v_payload->>'entityType' is distinct from 'goal_subtask' then
    raise exception 'a completed subtask is not entityType goal_subtask: %', v_payload;
  end if;
  if v_payload->>'parentTitle' is distinct from 'Build Authentication' then
    raise exception 'a completed subtask cannot name its parent task: %', v_payload;
  end if;
  if v_payload->>'goalName' is distinct from v_goal_name then
    raise exception 'a completed subtask cannot name its goal: %', v_payload;
  end if;
  insert into public.slack_pipeline_capture (step, payload) values ('goal subtask completed', v_payload);

  -- ── the other assignment states, each distinguishable ──────────────
  -- Assigning an existing task is not the same message as creating one with
  -- an assignee, and unassigning is not a reassignment to nobody.
  update public.workspace_tasks set assigned_to = v_iqra where id = v_task;
  reset role;
  insert into public.task_events (task_id, workspace_id, actor_id, event_type, metadata)
    values (v_task, v_ws, v_abrar, 'assigned',
      jsonb_build_object('title', 'OnTask Integration to Slack', 'to_user_id', v_iqra));
  set local role authenticated;
  select public.slack_payload_for_task_event(e) into v_payload
    from public.task_events e
    where e.task_id = v_task and e.event_type = 'assigned'
      and e.metadata->>'at_creation' is null;
  if v_payload->>'eventType' is distinct from 'assigned' then
    raise exception 'assigning an existing task did not reach Slack: %', v_payload;
  end if;
  insert into public.slack_pipeline_capture (step, payload) values ('task assigned', v_payload);

  update public.workspace_tasks set assigned_to = null where id = v_task;
  reset role;
  insert into public.task_events (task_id, workspace_id, actor_id, event_type, metadata)
    values (v_task, v_ws, v_abrar, 'unassigned',
      jsonb_build_object('title', 'OnTask Integration to Slack', 'from_user_id', v_iqra));
  set local role authenticated;
  select public.slack_payload_for_task_event(e) into v_payload
    from public.task_events e where e.task_id = v_task and e.event_type = 'unassigned';
  if v_payload->>'previousAssigneeId' is distinct from v_iqra::text then
    raise exception 'unassignment lost who it was taken from: %', v_payload;
  end if;
  insert into public.slack_pipeline_capture (step, payload) values ('task unassigned', v_payload);

  -- ── reopened and skipped ────────────────────────────────────
  update public.workspace_tasks set assigned_to = v_abrar where id = v_task;
  perform public.reopen_workspace_task(v_task);
  select public.slack_payload_for_task_event(e) into v_payload
    from public.task_events e where e.task_id = v_task and e.event_type = 'reopened';
  if v_payload->>'eventType' is distinct from 'reopened' then
    raise exception 'reopening a task did not reach Slack: %', v_payload;
  end if;
  insert into public.slack_pipeline_capture (step, payload) values ('task reopened', v_payload);

  perform public.complete_workspace_task(v_task, true);
  select public.slack_payload_for_task_event(e) into v_payload
    from public.task_events e where e.task_id = v_task and e.event_type = 'skipped';
  if v_payload->>'eventType' is distinct from 'skipped' then
    raise exception 'skipping a task did not reach Slack: %', v_payload;
  end if;
  insert into public.slack_pipeline_capture (step, payload) values ('task skipped', v_payload);

  -- ── blockers: working before this change, and still working ─────────
  update public.workspace_tasks set assigned_to = v_abrar, status = 'queued' where id = v_task;
  select (public.block_workspace_task(
    v_task, 'Waiting for Stripe credentials', array[v_iqra]::uuid[])).id
    into v_blocker;

  select public.slack_payload_for_task_event(e) into v_payload
    from public.task_events e where e.task_id = v_task and e.event_type = 'task_blocker_added';
  if v_payload->>'eventType' is distinct from 'blocker_created' then
    raise exception 'REGRESSION: blocker creation no longer reaches Slack: %', v_payload;
  end if;
  if v_payload->>'blockerReason' is distinct from 'Waiting for Stripe credentials' then
    raise exception 'REGRESSION: the blocker reason is missing: %', v_payload;
  end if;
  insert into public.slack_pipeline_capture (step, payload) values ('blocker created', v_payload);

  select public.slack_payload_for_task_event(e) into v_payload
    from public.task_events e where e.task_id = v_task and e.event_type = 'task_blocker_mention';
  if v_payload->>'eventType' is distinct from 'mentioned'
     or v_payload->>'recipientUserId' is distinct from v_iqra::text then
    raise exception 'REGRESSION: blocker mentions no longer name who was mentioned: %', v_payload;
  end if;
  insert into public.slack_pipeline_capture (step, payload) values ('blocker mention', v_payload);

  perform public.resolve_task_blocker(v_blocker, 'Credentials arrived.');
  select public.slack_payload_for_task_event(e) into v_payload
    from public.task_events e where e.task_id = v_task and e.event_type = 'task_blocker_resolved';
  if v_payload->>'eventType' is distinct from 'blocker_resolved' then
    raise exception 'REGRESSION: blocker resolution no longer reaches Slack: %', v_payload;
  end if;
  insert into public.slack_pipeline_capture (step, payload) values ('blocker resolved', v_payload);

  -- ── 12. a note ───────────────────────────────────────────────────────────
  insert into public.task_notes (task_id, author_id, content)
    values (v_task, v_abrar, 'Waiting on the Slack app review.');
  select public.slack_payload_for_task_event(e) into v_payload
    from public.task_events e where e.task_id = v_task and e.event_type = 'note_added';
  if v_payload->>'eventType' is distinct from 'note_added'
     or v_payload->>'taskTitle' is distinct from 'OnTask Integration to Slack' then
    raise exception 'a note did not name the task it is on: %', v_payload;
  end if;
  if v_payload::text like '%Slack app review%' then
    raise exception 'the note payload carries what the note SAID: %', v_payload;
  end if;
  insert into public.slack_pipeline_capture (step, payload) values ('note added', v_payload);

  -- ── 13-15. a resource is uploaded, updated, deleted ──────────────────────
  insert into public.workspace_resources
    (workspace_id, uploaded_by, file_name, file_type, file_size, storage_path)
    values (v_ws, v_abrar, 'Architecture.pdf', 'application/pdf', 2048,
      v_ws::text || '/architecture.pdf')
    returning id into v_resource;

  select public.slack_payload_for_task_event(e) into v_payload
    from public.task_events e where e.workspace_id = v_ws and e.event_type = 'resource_uploaded';
  if v_payload->>'entityType' is distinct from 'resource' then
    raise exception 'a resource is not entityType resource: %', v_payload;
  end if;
  if v_payload->>'entityId' is distinct from v_resource::text then
    raise exception 'the resource payload cannot identify the file: %', v_payload;
  end if;
  if v_payload->>'entityName' is distinct from 'Architecture.pdf' then
    raise exception 'the resource payload lost the file name: %', v_payload;
  end if;
  if v_payload->>'taskTitle' = 'A task' then
    raise exception 'a resource is still being described as a task: %', v_payload;
  end if;
  insert into public.slack_pipeline_capture (step, payload) values ('resource uploaded', v_payload);

  update public.workspace_resources set description = 'Reviewed.' where id = v_resource;
  select public.slack_payload_for_task_event(e) into v_payload
    from public.task_events e where e.workspace_id = v_ws and e.event_type = 'resource_updated';
  if v_payload->>'entityName' is distinct from 'Architecture.pdf' then
    raise exception 'updating a resource lost the file name: %', v_payload;
  end if;
  insert into public.slack_pipeline_capture (step, payload) values ('resource updated', v_payload);

  perform public.delete_workspace_resource(v_resource);
  select public.slack_payload_for_task_event(e) into v_payload
    from public.task_events e where e.workspace_id = v_ws and e.event_type = 'resource_deleted';
  if exists (select 1 from public.workspace_resources where id = v_resource) then
    raise exception 'the resource was not actually deleted -- this check proves nothing';
  end if;
  if v_payload->>'entityName' is distinct from 'Architecture.pdf' then
    raise exception 'a deleted resource could not be named from its own event: %', v_payload;
  end if;
  if v_payload->>'entityId' is distinct from v_resource::text then
    raise exception 'a deleted resource lost its id snapshot: %', v_payload;
  end if;
  insert into public.slack_pipeline_capture (step, payload) values ('resource deleted', v_payload);

  -- ── 16-18. invite, join, remove ──────────────────────────────────────────
  reset role;
  perform set_config('request.jwt.claims',
    json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
  set local role authenticated;

  declare
    v_invitation uuid;
  begin
    insert into public.workspace_invitations (workspace_id, invited_email, invited_by)
      values (v_ws, 'newcomer@example.com', v_owner) returning id into v_invitation;

    select public.slack_payload_for_task_event(e) into v_payload
      from public.task_events e where e.workspace_id = v_ws and e.event_type = 'member_invited';
    if v_payload->>'entityType' is distinct from 'invitation' then
      raise exception 'an invitation is not entityType invitation: %', v_payload;
    end if;
    -- No profile for this address yet, so the address itself is the name.
    if v_payload->>'entityName' is distinct from 'newcomer@example.com' then
      raise exception 'the invitation payload names nobody: %', v_payload;
    end if;
    if v_payload->>'taskTitle' = 'A task' then
      raise exception 'an invitation is still being described as a task: %', v_payload;
    end if;
    -- The invitation id IS the invite link (the email carries it as ?invite=),
    -- and this payload goes to a channel the whole workspace reads.
    if v_payload::text like '%' || v_invitation::text || '%' then
      raise exception 'the invitation payload exposes the invite link: %', v_payload;
    end if;
    insert into public.slack_pipeline_capture (step, payload) values ('member invited', v_payload);
  end;

  -- Joining: accept_workspace_invitation runs as the person joining.
  declare
    v_join uuid;
  begin
    insert into public.workspace_invitations (workspace_id, invited_email, invited_by)
      values (v_ws, 'slack.ent.iqra@example.com', v_owner) returning id into v_join;
    delete from public.workspace_members where workspace_id = v_ws and user_id = v_iqra;

    reset role;
    perform set_config('request.jwt.claims',
      json_build_object('sub', v_iqra, 'role', 'authenticated',
        'email', 'slack.ent.iqra@example.com')::text, true);
    set local role authenticated;
    perform public.accept_workspace_invitation(v_join);

    select public.slack_payload_for_task_event(e) into v_payload
      from public.task_events e where e.workspace_id = v_ws and e.event_type = 'member_joined';
    if v_payload->>'entityType' is distinct from 'workspace_member' then
      raise exception 'a join is not entityType workspace_member: %', v_payload;
    end if;
    if v_payload->>'entityName' is distinct from 'Iqra Nadeem' then
      raise exception 'the join payload names nobody: %', v_payload;
    end if;
    insert into public.slack_pipeline_capture (step, payload) values ('member joined', v_payload);
  end;

  reset role;
  perform set_config('request.jwt.claims',
    json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
  set local role authenticated;

  delete from public.workspace_members where workspace_id = v_ws and user_id = v_iqra;
  select public.slack_payload_for_task_event(e) into v_payload
    from public.task_events e
    where e.workspace_id = v_ws and e.event_type = 'member_removed'
    order by e.created_at desc limit 1;
  if v_payload->>'entityType' is distinct from 'workspace_member' then
    raise exception 'a removal is not entityType workspace_member: %', v_payload;
  end if;
  -- The membership row is gone; the name has to be the event's own snapshot.
  if v_payload->>'entityName' is distinct from 'Iqra Nadeem' then
    raise exception 'a removed member could not be named from the event: %', v_payload;
  end if;
  if (v_payload->>'selfRemoved')::boolean is distinct from false then
    raise exception 'a removal by someone else was recorded as leaving: %', v_payload;
  end if;
  insert into public.slack_pipeline_capture (step, payload) values ('member removed', v_payload);

  -- ── nothing dispatched still says "A task" ───────────────────────────────
  select count(*) into v_count
    from public.task_events e
    where e.workspace_id = v_ws
      and public.slack_payload_for_task_event(e) is not null
      and (public.slack_payload_for_task_event(e))->>'taskTitle' = 'A task';
  if v_count <> 0 then
    raise exception '% payloads still describe their subject as "A task"', v_count;
  end if;

  -- ── every dispatched payload knows what kind of thing it is ──────────────
  select count(*) into v_count
    from public.task_events e
    where e.workspace_id = v_ws
      and public.slack_payload_for_task_event(e) is not null
      and (public.slack_payload_for_task_event(e))->>'entityType' is null;
  if v_count <> 0 then
    raise exception '% dispatched payloads carry no entityType', v_count;
  end if;

  -- ── and can be linked to ─────────────────────────────────────────────────
  -- An invitation is the documented exception: its only id is the invite link.
  select count(*) into v_count
    from public.task_events e
    where e.workspace_id = v_ws
      and public.slack_payload_for_task_event(e) is not null
      and (public.slack_payload_for_task_event(e))->>'entityType' <> 'invitation'
      and (public.slack_payload_for_task_event(e))->>'entityId' is null;
  if v_count <> 0 then
    raise exception '% dispatched payloads carry no entityId', v_count;
  end if;

  -- ── goal completed / archived / deleted, for the fixture ─────────────────
  reset role;
  perform set_config('request.jwt.claims',
    json_build_object('sub', v_abrar, 'role', 'authenticated')::text, true);
  set local role authenticated;

  update public.goals set status = 'completed' where id = v_goal;
  select public.slack_payload_for_task_event(e) into v_payload
    from public.task_events e where e.goal_id = v_goal and e.event_type = 'goal_completed';
  if v_payload->>'entityName' is distinct from v_goal_name then
    raise exception 'completing a goal lost its name: %', v_payload;
  end if;
  insert into public.slack_pipeline_capture (step, payload) values ('goal completed', v_payload);

  update public.goals set status = 'archived' where id = v_goal;
  select public.slack_payload_for_task_event(e) into v_payload
    from public.task_events e where e.goal_id = v_goal and e.event_type = 'goal_archived';
  insert into public.slack_pipeline_capture (step, payload) values ('goal archived', v_payload);

  delete from public.goals where id = v_goal;
  select public.slack_payload_for_task_event(e) into v_payload
    from public.task_events e where e.workspace_id = v_ws and e.event_type = 'goal_deleted';
  if v_payload->>'entityType' is distinct from 'goal' then
    raise exception 'a deleted goal is not entityType goal: %', v_payload;
  end if;
  if v_payload->>'entityName' is distinct from v_goal_name then
    raise exception 'a deleted goal could not be named from its own event: %', v_payload;
  end if;
  insert into public.slack_pipeline_capture (step, payload) values ('goal deleted', v_payload);

  -- task_events.goal_id is `on delete set null` (0021), so once a goal is
  -- gone its own earlier events can no longer point at it. That is correct and
  -- unavoidable -- what matters is that it degrades to NO id (the message
  -- builder then links to the workspace) rather than to a goal URL for a goal
  -- that is not there. Nothing else is lost: the name still comes from the
  -- event.
  select public.slack_payload_for_task_event(e) into v_payload
    from public.task_events e
    where e.event_type = 'goal_created' and e.workspace_id = v_ws;
  if v_payload->>'entityId' is not null then
    raise exception 'a deleted goal still yields a goal id to link to: %', v_payload;
  end if;
  if v_payload->>'entityName' is distinct from v_goal_name then
    raise exception 'a deleted goal lost its name from the historical event: %', v_payload;
  end if;

  -- ── the Daily Report: exactly one message, for a report worth sending ──
  -- Not a task_events row at all — workspace_daily_summaries has its own
  -- trigger — so it is asked the same question through its own decision
  -- function. The point of each case is which ones return NOTHING.
  declare
    -- A complete report snapshot, in the shape generate_workspace_daily_snapshot()
    -- really produces -- this one is modelled field for field on what that
    -- function returns for the scenario above, with its ids and its titles.
    --
    -- It is written out rather than captured because everything here happens in
    -- ONE transaction, so every event carries the same created_at, and the
    -- snapshot rebuilds a deleted task's final status with
    -- `order by created_at desc, id desc` -- a random uuid tie-break. The real
    -- function is therefore not reproducible on this scenario (tasks_completed
    -- came back 1, then 0, on identical runs), and a captured fixture would go
    -- red at random in CI. Real events minutes apart have no such tie.
    v_busy jsonb := jsonb_build_object(
      'workspace_id', v_ws,
      'workspace_name', 'Products & AI Solutions',
      'workspace_type', 'shared',
      'report_start', now() - interval '23 hours',
      'report_end', now() + interval '1 hour',
      'timezone', 'UTC',
      'total_focused_seconds', 19800,
      'metrics', jsonb_build_object('tasks_worked_on', 3, 'tasks_completed', 1),
      'members', jsonb_build_array(
        jsonb_build_object(
          'user_id', v_abrar, 'display_name', 'Abrar Ahmed',
          'focused_seconds', 13200,
          'events', jsonb_build_array(
            jsonb_build_object(
              'type', 'completed', 'timestamp', now(), 'task_id', v_task,
              'task_title', 'OnTask Integration to Slack', 'parent_title', null,
              'actor_user_id', v_abrar, 'actor_name', 'Abrar Ahmed',
              'metadata', jsonb_build_object('title', 'OnTask Integration to Slack'))),
          'task_activity', jsonb_build_array(
            jsonb_build_object(
              'task_id', v_task, 'title', 'OnTask Integration to Slack',
              'parent_task_id', null, 'parent_title', null,
              'goal_id', null, 'goal_name', null,
              'focused_seconds', 13200, 'progress_start', null, 'progress_end', null,
              'status_end', 'completed', 'current_status', 'completed'))),
        jsonb_build_object(
          'user_id', v_owner, 'display_name', 'Workspace Owner',
          'focused_seconds', 6600,
          'events', jsonb_build_array(
            jsonb_build_object(
              'type', 'invitation_sent', 'timestamp', now(), 'task_id', null,
              'task_title', null, 'parent_title', null,
              'subject', 'newcomer@example.com',
              'actor_user_id', v_owner, 'actor_name', 'Workspace Owner',
              'metadata', jsonb_build_object(
                'invited_email', 'newcomer@example.com', 'status', 'pending'))),
          'task_activity', '[]'::jsonb)),
      'blockers', jsonb_build_array(
        jsonb_build_object(
          'blocker_id', v_blocker, 'task_id', v_task,
          'task_title', 'OnTask Integration to Slack', 'parent_title', null,
          'goal_id', null, 'goal_name', null,
          'reason', 'Waiting for Stripe credentials',
          'blocked_by_user_id', v_abrar, 'blocked_by_name', 'Abrar Ahmed',
          'blocked_at', now(),
          'mentioned', jsonb_build_array(jsonb_build_object(
            'user_id', v_iqra, 'display_name', 'Iqra Nadeem')),
          'resolved_at', now(), 'resolved_by_user_id', v_abrar,
          'resolved_by_name', 'Abrar Ahmed',
          'resolution_note', 'Credentials arrived.',
          'still_blocked_at_report_end', false, 'blocked_seconds', 0)),
      'workspace_changes', jsonb_build_object(
        'invitations', jsonb_build_array(jsonb_build_object(
          'invited_email', 'newcomer@example.com', 'invited_by_user_id', v_owner,
          'invited_by_name', 'Workspace Owner', 'status', 'pending',
          'responded_at', null)),
        'members_joined', jsonb_build_array(jsonb_build_object(
          'user_id', v_iqra, 'display_name', 'Iqra Nadeem')),
        'members_removed', '[]'::jsonb,
        'tasks_created', 2, 'tasks_completed', 3,
        'tasks_skipped', 1, 'tasks_deleted', 1));
    -- The narration a completed report stores. An AI wrote the real ones; this
    -- one is fixed text so the pipeline test can assert, word for word, that
    -- Slack repeats what was stored rather than composing its own. It is
    -- deliberately longer than Slack is meant to carry.
    v_narrative jsonb := jsonb_build_object(
      'overall_summary', $narr$Products & AI Solutions logged 5h 30m of focused work over the previous 24 hours, nearly all of it on the Slack integration.

Abrar Ahmed carried that work on "OnTask Integration to Slack", starting, pausing and resuming it through the period before handing it to Iqra Nadeem. The task was completed once inside the window and reopened afterwards, so it ends the period back in the queue rather than finished.

The single blocker raised during the period, waiting on Stripe credentials, was also resolved inside it once Iqra Nadeem was asked to help.

Alongside that work two tasks were created, one was skipped and one was deleted, and the goal "Launch MVP" was completed and archived before being removed entirely.

Two invitations went out over the same period: one was accepted and one is still pending at the end of it.$narr$,
      'members', '[]'::jsonb,
      'workspace_changes_summary', '',
      'highlights', '[]'::jsonb);
    v_quiet jsonb := jsonb_build_object(
      'total_focused_seconds', 0,
      'members', jsonb_build_array(jsonb_build_object(
        'user_id', v_abrar, 'events', '[]'::jsonb, 'task_activity', '[]'::jsonb)),
      'blockers', '[]'::jsonb,
      'workspace_changes', jsonb_build_object(
        'invitations', '[]'::jsonb, 'members_joined', '[]'::jsonb,
        'members_removed', '[]'::jsonb, 'tasks_created', 0,
        'tasks_completed', 0, 'tasks_skipped', 0, 'tasks_deleted', 0));
    v_report public.workspace_daily_summaries;
  begin
    reset role;
    insert into public.workspace_daily_summaries
      (workspace_id, summary_date, report_start, report_end, report_timezone,
       structured_snapshot, narrative, meta, generated_by, generation_status)
      values (v_ws, current_date, now() - interval '23 hours', now() + interval '1 hour', 'UTC',
              v_busy, v_narrative,
              '{}'::jsonb, v_abrar, 'completed')
      returning * into v_report;

    v_payload := public.slack_payload_for_daily_summary(v_report, false, null);
    if v_payload is null then
      raise exception 'a completed Daily Report produced no Slack message';
    end if;
    if v_payload->>'reportId' is distinct from v_report.id::text then
      raise exception 'the Daily Report message links to the wrong report: %', v_payload;
    end if;
    if v_payload->>'eventId' is distinct from v_report.id::text then
      raise exception 'the Daily Report message has no stable idempotency key: %', v_payload;
    end if;
    if v_payload->>'entityType' is distinct from 'daily_report' then
      raise exception 'the Daily Report is not entityType daily_report: %', v_payload;
    end if;
    insert into public.slack_pipeline_capture (step, payload) values ('daily report ready', v_payload);

    -- Regenerating one (completed -> completed) must NOT announce it again.
    if public.slack_payload_for_daily_summary(v_report, true, 'completed') is not null then
      raise exception 'regenerating a Daily Report sent a second Slack message';
    end if;
    -- But the transition INTO completed is the one message it does get.
    if public.slack_payload_for_daily_summary(v_report, true, 'pending') is null then
      raise exception 'a report finishing generation sent no Slack message';
    end if;

    v_report.generation_status := 'pending';
    if public.slack_payload_for_daily_summary(v_report, false, null) is not null then
      raise exception 'a pending Daily Report was announced before it existed';
    end if;
    v_report.generation_status := 'failed';
    if public.slack_payload_for_daily_summary(v_report, false, null) is not null then
      raise exception 'a failed Daily Report was announced as ready';
    end if;

    -- A day on which nothing happened is still a report, but not news.
    v_report.generation_status := 'completed';
    v_report.structured_snapshot := v_quiet;
    if public.slack_payload_for_daily_summary(v_report, false, null) is not null then
      raise exception 'an empty Daily Report was announced to Slack';
    end if;
  end;

  raise notice 'Slack entity resolution: all checks passed.';

  reset role;
  perform set_config('request.jwt.claims', '', true);
  perform set_config('ontask.timer_write', 'off', true);
end;
$$;

-- An account cannot go while it owns a shared workspace.
delete from public.workspaces where owner_id in (select id from auth.users where email like 'slack.ent.%@example.com');
delete from auth.users where email like 'slack.ent.%@example.com';
