-- Manual verification for migration 0047 (Slack event coverage).
-- Run in a scratch/staging project after migrations 0001-0047.
--
-- The point of this file is the thing isolated tests could not catch in 0045:
-- a message builder can be perfect while the database quietly drops the event
-- before it ever leaves Postgres. So every case here performs the REAL
-- mutation (the RPC or the plain write the app actually makes), lets the real
-- triggers write the real task_events row, and then asks
-- slack_payload_for_task_event() -- the same function
-- dispatch_slack_from_task_event() calls -- what would have been posted.
--
-- It covers: which events reach Slack and which are deliberately dropped,
-- that one user action produces exactly one message, that every payload
-- carries eventId and the right workspaceId, and that deletion events still
-- describe something that no longer exists. The blocker cases from 0046 are
-- re-checked here so they cannot regress.
--
-- Everything raises on the first failed expectation; a clean run ends with the
-- final NOTICE. Test users are removed at the end.

do $$
declare
  v_owner uuid := gen_random_uuid();
  v_abrar uuid := gen_random_uuid();
  v_iqra uuid := gen_random_uuid();
  v_ws uuid;
  v_other_ws uuid;
  v_task uuid;
  v_goal uuid;
  v_goal_task uuid;
  v_subtask uuid;
  v_blocker uuid;
  v_resource uuid;
  v_invitation uuid;
  v_goal_name text := 'School Management MVP';
  v_payload jsonb;
  v_count int;
begin
  insert into auth.users (id, email) values
    (v_owner, 'slack.cov.owner@example.com'),
    (v_abrar, 'slack.cov.abrar@example.com'),
    (v_iqra, 'slack.cov.iqra@example.com');

  insert into public.workspaces (name, owner_id, timezone)
    values ('DevAbby', v_owner, 'UTC') returning id into v_ws;
  insert into public.workspaces (name, owner_id, timezone)
    values ('Other Co', v_owner, 'UTC') returning id into v_other_ws;
  insert into public.workspace_members (workspace_id, user_id, role) values
    (v_ws, v_abrar, 'member'), (v_ws, v_iqra, 'member');

  -- A connected Slack workspace, so dispatch_slack_from_task_event() takes its
  -- real path rather than returning early. The channel is never posted to in a
  -- test project: net.http_post's failure is swallowed by the trigger.
  insert into public.workspace_slack_connections
    (workspace_id, slack_team_id, slack_team_name, bot_access_token, channel_id, channel_name, connected_by)
    values (v_ws, 'T-TEST', 'Test Team', 'xoxb-not-a-real-token', 'C-TEST', 'general', v_owner);

  -- ── 1. task created, with and without an assignee ────────────────────────
  perform set_config('request.jwt.claims',
    json_build_object('sub', v_abrar, 'role', 'authenticated')::text, true);
  set local role authenticated;

  insert into public.workspace_tasks (workspace_id, created_by, title)
    values (v_ws, v_abrar, 'Student CRUD API') returning id into v_task;

  select public.slack_payload_for_task_event(e) into v_payload
    from public.task_events e
    where e.task_id = v_task and e.event_type = 'created';

  if v_payload is null then
    raise exception 'task creation produced no Slack payload -- the event exists but the trigger drops it';
  end if;
  if v_payload->>'eventType' is distinct from 'task_created' then
    raise exception 'task creation mapped to % , expected task_created', v_payload->>'eventType';
  end if;
  if v_payload->>'taskTitle' is distinct from 'Student CRUD API' then
    raise exception 'task creation payload lost the title: %', v_payload;
  end if;
  if v_payload->>'workspaceId' is distinct from v_ws::text then
    raise exception 'task creation payload has the wrong workspace: %', v_payload;
  end if;
  if nullif(v_payload->>'eventId', '') is null then
    raise exception 'task creation payload has no eventId -- idempotency cannot work';
  end if;
  if v_payload->>'recipientUserId' is not null then
    raise exception 'an unassigned new task should name no assignee: %', v_payload;
  end if;

  -- ── 2. created + assigned in one action is ONE message ───────────────────
  declare
    v_task2 uuid;
    v_created jsonb;
    v_assigned jsonb;
  begin
    insert into public.workspace_tasks (workspace_id, created_by, title, assigned_to)
      values (v_ws, v_abrar, 'Payment Integration', v_iqra) returning id into v_task2;

    select count(*) into v_count from public.task_events
      where task_id = v_task2 and event_type in ('created', 'assigned');
    if v_count <> 2 then
      raise exception 'expected the usual two events for create-with-assignee, got %', v_count;
    end if;

    select public.slack_payload_for_task_event(e) into v_created
      from public.task_events e where e.task_id = v_task2 and e.event_type = 'created';
    select public.slack_payload_for_task_event(e) into v_assigned
      from public.task_events e where e.task_id = v_task2 and e.event_type = 'assigned';

    if v_created is null then
      raise exception 'create-with-assignee produced no creation message';
    end if;
    if v_created->>'recipientUserId' is distinct from v_iqra::text then
      raise exception 'the creation message should name the assignee: %', v_created;
    end if;
    if v_assigned is not null then
      raise exception 'create-with-assignee produced a SECOND Slack message: %', v_assigned;
    end if;
  end;

  -- ── 3. assign / reassign / unassign an existing task ─────────────────────
  -- The app updates the row and logs the event itself (useWorkspaceTaskActions
  -- .updateAssignee), so the test does exactly that.
  update public.workspace_tasks set assigned_to = v_abrar where id = v_task;
  reset role;
  insert into public.task_events (task_id, workspace_id, actor_id, event_type, metadata)
    values (v_task, v_ws, v_abrar, 'assigned',
      jsonb_build_object('title', 'Student CRUD API', 'to_user_id', v_abrar));
  set local role authenticated;

  select public.slack_payload_for_task_event(e) into v_payload
    from public.task_events e
    where e.task_id = v_task and e.event_type = 'assigned'
      and e.metadata->>'at_creation' is null;
  if v_payload is null or v_payload->>'eventType' is distinct from 'assigned' then
    raise exception 'assigning an existing task did not reach Slack: %', v_payload;
  end if;
  if v_payload->>'recipientUserId' is distinct from v_abrar::text then
    raise exception 'assignment payload lost the assignee: %', v_payload;
  end if;

  update public.workspace_tasks set assigned_to = v_iqra where id = v_task;
  reset role;
  insert into public.task_events (task_id, workspace_id, actor_id, event_type, metadata)
    values (v_task, v_ws, v_abrar, 'reassigned',
      jsonb_build_object('title', 'Student CRUD API',
        'from_user_id', v_abrar, 'to_user_id', v_iqra));
  set local role authenticated;

  select public.slack_payload_for_task_event(e) into v_payload
    from public.task_events e where e.task_id = v_task and e.event_type = 'reassigned';
  if v_payload is null or v_payload->>'eventType' is distinct from 'reassigned' then
    raise exception 'reassignment did not reach Slack: %', v_payload;
  end if;
  if v_payload->>'previousAssigneeId' is distinct from v_abrar::text then
    raise exception 'reassignment payload lost the previous assignee: %', v_payload;
  end if;

  update public.workspace_tasks set assigned_to = null where id = v_task;
  reset role;
  insert into public.task_events (task_id, workspace_id, actor_id, event_type, metadata)
    values (v_task, v_ws, v_abrar, 'unassigned',
      jsonb_build_object('title', 'Student CRUD API', 'from_user_id', v_iqra));
  set local role authenticated;

  select public.slack_payload_for_task_event(e) into v_payload
    from public.task_events e where e.task_id = v_task and e.event_type = 'unassigned';
  if v_payload is null or v_payload->>'previousAssigneeId' is distinct from v_iqra::text then
    raise exception 'unassignment did not reach Slack with the previous assignee: %', v_payload;
  end if;

  -- ── 4. timers: started, paused, resumed ──────────────────────────────────
  update public.workspace_tasks set assigned_to = v_abrar where id = v_task;
  perform public.start_workspace_task(v_task);

  select public.slack_payload_for_task_event(e) into v_payload
    from public.task_events e where e.task_id = v_task and e.event_type = 'started';
  if v_payload is null or v_payload->>'eventType' is distinct from 'started' then
    raise exception 'starting a task did not reach Slack: %', v_payload;
  end if;

  perform public.pause_workspace_task(v_task);
  select public.slack_payload_for_task_event(e) into v_payload
    from public.task_events e
    where e.task_id = v_task and e.event_type = 'paused'
      and e.metadata->>'reason' is null;
  if v_payload is null or v_payload->>'eventType' is distinct from 'paused' then
    raise exception 'pausing a task did not reach Slack: %', v_payload;
  end if;

  -- start_workspace_task only logs 'resumed' for a task with time already on
  -- it (actual_seconds > 0), and a test starts and pauses within the same
  -- instant, so the pause above banked nothing. Put time on the task directly,
  -- as the owner with the timer-write guard (0035) lifted.
  reset role;
  perform set_config('ontask.timer_write', 'on', true);
  update public.workspace_tasks set actual_seconds = 600 where id = v_task;
  perform set_config('ontask.timer_write', 'off', true);
  set local role authenticated;

  perform public.start_workspace_task(v_task);
  select public.slack_payload_for_task_event(e) into v_payload
    from public.task_events e where e.task_id = v_task and e.event_type = 'resumed';
  if v_payload is null or v_payload->>'eventType' is distinct from 'resumed' then
    raise exception 'resuming a task did not reach Slack (start_workspace_task logs resumed, not started): %', v_payload;
  end if;

  -- A pause that is a side effect of something already announced carries a
  -- `reason` and must NOT produce its own message. Reassigning a task whose
  -- timer is running makes one for real (stop_workspace_task_timer_on_reassign,
  -- 0035), so the check below cannot pass just because nothing happened.
  perform public.start_workspace_task(v_task);
  update public.workspace_tasks set assigned_to = v_iqra where id = v_task;

  declare
    v_side_effect jsonb;
    v_side_effects int;
  begin
    select count(*) into v_side_effects
      from public.task_events e
      where e.workspace_id = v_ws and e.event_type = 'paused'
        and e.metadata->>'reason' = 'reassigned';
    if v_side_effects = 0 then
      raise exception 'reassigning a running task logged no automatic pause -- this check would pass vacuously';
    end if;

    select public.slack_payload_for_task_event(e) into v_side_effect
      from public.task_events e
      where e.workspace_id = v_ws and e.event_type = 'paused'
        and e.metadata->>'reason' is not null
      limit 1;
    if v_side_effect is not null then
      raise exception 'a pause caused by something already announced produced its own message: %', v_side_effect;
    end if;
  end;

  -- Hand the task back so the lifecycle checks below can drive its timer.
  update public.workspace_tasks set assigned_to = v_abrar where id = v_task;

  -- ── 5. completed, skipped, reopened ──────────────────────────────────────
  perform public.complete_workspace_task(v_task, false);
  select public.slack_payload_for_task_event(e) into v_payload
    from public.task_events e where e.task_id = v_task and e.event_type = 'completed';
  if v_payload is null or v_payload->>'eventType' is distinct from 'completed' then
    raise exception 'completing a task did not reach Slack: %', v_payload;
  end if;

  perform public.reopen_workspace_task(v_task);
  select public.slack_payload_for_task_event(e) into v_payload
    from public.task_events e where e.task_id = v_task and e.event_type = 'reopened';
  if v_payload is null or v_payload->>'eventType' is distinct from 'reopened' then
    raise exception 'reopening a task did not reach Slack: %', v_payload;
  end if;

  perform public.complete_workspace_task(v_task, true);
  select public.slack_payload_for_task_event(e) into v_payload
    from public.task_events e where e.task_id = v_task and e.event_type = 'skipped';
  if v_payload is null or v_payload->>'eventType' is distinct from 'skipped' then
    raise exception 'skipping a task did not reach Slack: %', v_payload;
  end if;

  -- ── 6. notes ─────────────────────────────────────────────────────────────
  declare
    v_note uuid;
  begin
    insert into public.task_notes (task_id, author_id, content)
      values (v_task, v_abrar, 'Blocked on the schema review.') returning id into v_note;

    select public.slack_payload_for_task_event(e) into v_payload
      from public.task_events e where e.task_id = v_task and e.event_type = 'note_added';
    if v_payload is null or v_payload->>'eventType' is distinct from 'note_added' then
      raise exception 'adding a note did not reach Slack: %', v_payload;
    end if;
    if v_payload::text like '%schema review%' then
      raise exception 'the note payload carries the note body: %', v_payload;
    end if;

    -- Edits and deletions of a note are deliberately not announced.
    update public.task_notes set content = 'Updated.' where id = v_note;
    select public.slack_payload_for_task_event(e) into v_payload
      from public.task_events e where e.task_id = v_task and e.event_type = 'note_updated';
    if v_payload is not null then
      raise exception 'note edits should not reach Slack: %', v_payload;
    end if;
  end;

  -- ── 7. goals ─────────────────────────────────────────────────────────────
  insert into public.goals (workspace_id, name, created_by)
    values (v_ws, v_goal_name, v_abrar) returning id into v_goal;

  select public.slack_payload_for_task_event(e) into v_payload
    from public.task_events e where e.goal_id = v_goal and e.event_type = 'goal_created';
  if v_payload is null or v_payload->>'eventType' is distinct from 'goal_created' then
    raise exception 'creating a goal did not reach Slack: %', v_payload;
  end if;
  if v_payload->>'entityName' is distinct from v_goal_name then
    raise exception 'the goal payload lost the goal name: %', v_payload;
  end if;

  -- ── 8. goal tasks and subtasks ───────────────────────────────────────────
  insert into public.workspace_tasks (workspace_id, created_by, title, goal_id)
    values (v_ws, v_abrar, 'Dashboard UI', v_goal) returning id into v_goal_task;

  select public.slack_payload_for_task_event(e) into v_payload
    from public.task_events e
    where e.task_id = v_goal_task and e.event_type = 'goal_task_created';
  if v_payload is null or v_payload->>'eventType' is distinct from 'goal_task_created' then
    raise exception 'creating a goal task did not reach Slack: %', v_payload;
  end if;
  if v_payload->>'goalName' is distinct from v_goal_name then
    raise exception 'the goal task payload cannot name its goal: %', v_payload;
  end if;

  -- A goal task is NOT also announced as a plain task creation.
  select count(*) into v_count from public.task_events
    where task_id = v_goal_task and event_type = 'created';
  if v_count <> 0 then
    raise exception 'a goal task also produced a plain created event';
  end if;

  insert into public.workspace_tasks (workspace_id, created_by, title, goal_id, parent_task_id)
    values (v_ws, v_abrar, 'Chart legend', v_goal, v_goal_task) returning id into v_subtask;

  select public.slack_payload_for_task_event(e) into v_payload
    from public.task_events e
    where e.task_id = v_subtask and e.event_type = 'goal_subtask_created';
  if v_payload is null or v_payload->>'eventType' is distinct from 'goal_subtask_created' then
    raise exception 'creating a goal subtask did not reach Slack: %', v_payload;
  end if;
  if v_payload->>'goalName' is distinct from v_goal_name then
    raise exception 'the subtask payload cannot name its goal: %', v_payload;
  end if;

  -- A goal task's own lifecycle rides the generic task events and still
  -- carries the goal, so Slack can say which goal moved.
  update public.workspace_tasks set assigned_to = v_abrar where id = v_goal_task;
  perform public.start_workspace_task(v_goal_task);
  select public.slack_payload_for_task_event(e) into v_payload
    from public.task_events e where e.task_id = v_goal_task and e.event_type = 'started';
  if v_payload is null or v_payload->>'goalName' is distinct from v_goal_name then
    raise exception 'starting a goal task lost the goal context: %', v_payload;
  end if;

  -- ── 9. goal completed, archived, deleted ─────────────────────────────────
  update public.goals set status = 'completed' where id = v_goal;
  select public.slack_payload_for_task_event(e) into v_payload
    from public.task_events e where e.goal_id = v_goal and e.event_type = 'goal_completed';
  if v_payload is null or v_payload->>'eventType' is distinct from 'goal_completed' then
    raise exception 'completing a goal did not reach Slack: %', v_payload;
  end if;

  declare
    v_goal2 uuid;
    v_goal2_name text := 'Q4 Launch';
  begin
    insert into public.goals (workspace_id, name, created_by)
      values (v_ws, v_goal2_name, v_abrar) returning id into v_goal2;

    update public.goals set status = 'archived' where id = v_goal2;
    select public.slack_payload_for_task_event(e) into v_payload
      from public.task_events e where e.goal_id = v_goal2 and e.event_type = 'goal_archived';
    if v_payload is null or v_payload->>'eventType' is distinct from 'goal_archived' then
      raise exception 'archiving a goal did not reach Slack: %', v_payload;
    end if;

    -- Deleting a goal had no event at all before 0047. The message has to be
    -- buildable from the event alone, because the goal is gone.
    delete from public.goals where id = v_goal2;

    if exists (select 1 from public.goals where id = v_goal2) then
      raise exception 'the goal was not actually deleted';
    end if;

    select public.slack_payload_for_task_event(e) into v_payload
      from public.task_events e
      where e.workspace_id = v_ws and e.event_type = 'goal_deleted'
        and e.metadata->>'goal_id' = v_goal2::text;
    if v_payload is null or v_payload->>'eventType' is distinct from 'goal_deleted' then
      raise exception 'deleting a goal did not reach Slack: %', v_payload;
    end if;
    if v_payload->>'entityName' is distinct from v_goal2_name then
      raise exception 'the deleted goal cannot be named from its own event: %', v_payload;
    end if;
    if v_payload->>'goalId' is distinct from v_goal2::text then
      raise exception 'the deleted goal payload lost the goal id: %', v_payload;
    end if;
  end;

  -- ── 10. blockers (0046's cases -- these must not regress) ────────────────
  update public.workspace_tasks set assigned_to = v_abrar, status = 'queued' where id = v_task;
  select (public.block_workspace_task(
    v_task, 'Waiting for Stripe credentials', array[v_iqra]::uuid[])).id
    into v_blocker;

  select public.slack_payload_for_task_event(e) into v_payload
    from public.task_events e where e.task_id = v_task and e.event_type = 'task_blocker_added';
  if v_payload is null or v_payload->>'eventType' is distinct from 'blocker_created' then
    raise exception 'REGRESSION: blocker creation no longer reaches Slack: %', v_payload;
  end if;
  if v_payload->>'blockerReason' is distinct from 'Waiting for Stripe credentials' then
    raise exception 'REGRESSION: the blocker reason is missing: %', v_payload;
  end if;

  select public.slack_payload_for_task_event(e) into v_payload
    from public.task_events e where e.task_id = v_task and e.event_type = 'task_blocker_mention';
  if v_payload is null or v_payload->>'eventType' is distinct from 'mentioned' then
    raise exception 'REGRESSION: blocker mentions no longer reach Slack: %', v_payload;
  end if;
  if v_payload->>'recipientUserId' is distinct from v_iqra::text then
    raise exception 'REGRESSION: the mention payload lost who was mentioned: %', v_payload;
  end if;

  perform public.resolve_task_blocker(v_blocker, 'Credentials arrived.');
  select public.slack_payload_for_task_event(e) into v_payload
    from public.task_events e where e.task_id = v_task and e.event_type = 'task_blocker_resolved';
  if v_payload is null or v_payload->>'eventType' is distinct from 'blocker_resolved' then
    raise exception 'REGRESSION: blocker resolution no longer reaches Slack: %', v_payload;
  end if;

  -- ── 11. resources ────────────────────────────────────────────────────────
  insert into public.workspace_resources
    (workspace_id, goal_id, uploaded_by, file_name, file_type, file_size, storage_path)
    values (v_ws, v_goal, v_abrar, 'Project Requirements.pdf', 'application/pdf', 1024,
      v_ws::text || '/requirements.pdf')
    returning id into v_resource;

  select public.slack_payload_for_task_event(e) into v_payload
    from public.task_events e
    where e.workspace_id = v_ws and e.event_type = 'resource_uploaded';
  if v_payload is null or v_payload->>'eventType' is distinct from 'resource_added' then
    raise exception 'uploading a resource did not reach Slack: %', v_payload;
  end if;
  if v_payload->>'entityName' is distinct from 'Project Requirements.pdf' then
    raise exception 'the resource payload lost the file name: %', v_payload;
  end if;
  if v_payload->>'goalName' is distinct from v_goal_name then
    raise exception 'a resource attached to a goal lost that context: %', v_payload;
  end if;

  update public.workspace_resources set description = 'Signed off.' where id = v_resource;
  select public.slack_payload_for_task_event(e) into v_payload
    from public.task_events e
    where e.workspace_id = v_ws and e.event_type = 'resource_updated';
  if v_payload is null or v_payload->>'eventType' is distinct from 'resource_updated' then
    raise exception 'updating a resource did not reach Slack: %', v_payload;
  end if;

  -- ── 12. workspace membership ─────────────────────────────────────────────
  reset role;
  perform set_config('request.jwt.claims',
    json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
  set local role authenticated;

  insert into public.workspace_invitations (workspace_id, invited_email, invited_by)
    values (v_ws, 'slack.cov.iqra@example.com', v_owner) returning id into v_invitation;

  select public.slack_payload_for_task_event(e) into v_payload
    from public.task_events e
    where e.workspace_id = v_ws and e.event_type = 'member_invited';
  if v_payload is null or v_payload->>'eventType' is distinct from 'member_invited' then
    raise exception 'sending an invitation did not reach Slack: %', v_payload;
  end if;
  if v_payload->>'entityName' is null then
    raise exception 'the invitation payload names nobody: %', v_payload;
  end if;
  if v_payload::text like '%' || v_invitation::text || '%' then
    raise exception 'the invitation payload exposes the invitation id: %', v_payload;
  end if;

  -- Removing a member: the display name has to survive the row being gone.
  delete from public.workspace_members where workspace_id = v_ws and user_id = v_iqra;
  select public.slack_payload_for_task_event(e) into v_payload
    from public.task_events e
    where e.workspace_id = v_ws and e.event_type = 'member_removed';
  if v_payload is null or v_payload->>'eventType' is distinct from 'member_removed' then
    raise exception 'removing a member did not reach Slack: %', v_payload;
  end if;
  if v_payload->>'entityName' is null then
    raise exception 'the removal payload names nobody: %', v_payload;
  end if;
  if (v_payload->>'selfRemoved')::boolean is distinct from false then
    raise exception 'a removal by someone else was recorded as leaving: %', v_payload;
  end if;

  -- ── 13. events that are deliberately NOT announced ───────────────────────
  reset role;
  perform set_config('request.jwt.claims',
    json_build_object('sub', v_abrar, 'role', 'authenticated')::text, true);
  set local role authenticated;

  reset role;
  insert into public.task_events (task_id, workspace_id, actor_id, event_type, metadata)
    values (v_task, v_ws, v_abrar, 'edited', jsonb_build_object('title', 'Student CRUD API'));
  set local role authenticated;
  reset role;
  insert into public.task_events (task_id, workspace_id, actor_id, event_type, metadata)
    values (v_task, v_ws, v_abrar, 'progress_changed', jsonb_build_object('title', 'Student CRUD API', 'to', 40));
  set local role authenticated;

  -- 'deleted' USED to belong in the list below. Migration 0048 added task
  -- deletion as a real Slack message (it is one of the things people most
  -- want told about), so it is asserted in that migration's own test file
  -- instead of being asserted away here.

  select count(*) into v_count
    from public.task_events e
    where e.workspace_id = v_ws
      and e.event_type in ('edited', 'progress_changed', 'invitation_accepted',
                           'invitation_rejected', 'invitation_cancelled', 'goal_updated',
                           'task_blocker_updated', 'dependency_added', 'task_blocked')
      and public.slack_payload_for_task_event(e) is not null;
  if v_count <> 0 then
    raise exception '% deliberately-excluded events would be posted to Slack', v_count;
  end if;

  -- ── 14. every dispatched payload is complete and correctly scoped ────────
  select count(*) into v_count
    from public.task_events e
    where e.workspace_id = v_ws
      and public.slack_payload_for_task_event(e) is not null
      and (
        (public.slack_payload_for_task_event(e))->>'eventId' is distinct from e.id::text
        or (public.slack_payload_for_task_event(e))->>'workspaceId' is distinct from v_ws::text
      );
  if v_count <> 0 then
    raise exception '% payloads carry the wrong eventId or workspaceId', v_count;
  end if;

  -- Nothing this workspace did produced an event for the other one.
  select count(*) into v_count from public.task_events where workspace_id = v_other_ws;
  if v_count <> 0 then
    raise exception 'workspace isolation broken: % events leaked into the other workspace', v_count;
  end if;

  raise notice 'Slack event coverage: all checks passed.';

  -- Leave no session identity behind for the cleanup below (it deletes users,
  -- which cascades through triggers that log under auth.uid() when it is set).
  reset role;
  perform set_config('request.jwt.claims', '', true);
  perform set_config('ontask.timer_write', 'off', true);
end;
$$;

-- An account cannot go while it owns a shared workspace.
delete from public.workspaces where owner_id in (select id from auth.users where email like 'slack.cov.%@example.com');
delete from auth.users where email like 'slack.cov.%@example.com';
