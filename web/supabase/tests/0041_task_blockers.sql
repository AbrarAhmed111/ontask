-- Manual verification for migration 0041 (task blockers).
-- Run in a scratch/staging project after migrations 0001-0041.
--
-- Covers the rules the UI can only mirror: who may block, who may resolve
-- (assignee or active mention -- never the owner, a bystander, a previous
-- assignee or a removed member), that a raw API write cannot sidestep the RPCs,
-- that blocking stops the timer and resolving does not restart it, that the
-- blocked task cannot be started/paused/finished, that history survives, and
-- that notifications go to the right person exactly once.
--
-- Everything raises on the first failed expectation; a clean run ends with the
-- final NOTICE. Test users are removed at the end.

do $$
declare
  v_owner uuid := gen_random_uuid();
  v_abrar uuid := gen_random_uuid();     -- assignee
  v_araysh uuid := gen_random_uuid();    -- mentioned
  v_rachel uuid := gen_random_uuid();    -- later assignee
  v_other uuid := gen_random_uuid();     -- plain member
  v_removed uuid := gen_random_uuid();   -- mentioned, then removed from the workspace
  v_outsider uuid := gen_random_uuid();  -- not a member at all
  v_ws uuid;
  v_task uuid;
  v_task2 uuid;
  v_blocker uuid;
  v_blocker2 uuid;
  v_blocker3 uuid;
  v_status text;
  v_actual int;
  v_count int;
  v_before int;
  v_snapshot jsonb;
  v_item jsonb;
  v_probe uuid;
begin
  insert into auth.users (id, email) values
    (v_owner, 'blockers.test.owner@example.com'),
    (v_abrar, 'blockers.test.abrar@example.com'),
    (v_araysh, 'blockers.test.araysh@example.com'),
    (v_rachel, 'blockers.test.rachel@example.com'),
    (v_other, 'blockers.test.other@example.com'),
    (v_removed, 'blockers.test.removed@example.com'),
    (v_outsider, 'blockers.test.outsider@example.com');

  insert into public.workspaces (name, owner_id, timezone)
    values ('Blockers Test', v_owner, 'UTC') returning id into v_ws;
  -- the owner's membership is added by the workspace trigger (0004)
  insert into public.workspace_members (workspace_id, user_id, role) values
    (v_ws, v_abrar, 'member'), (v_ws, v_araysh, 'member'), (v_ws, v_rachel, 'member'),
    (v_ws, v_other, 'member'), (v_ws, v_removed, 'member');

  insert into public.workspace_tasks
    (workspace_id, created_by, assigned_to, title, planned_seconds, position)
    values (v_ws, v_owner, v_abrar, 'Student API', 3600, 1000)
    returning id into v_task;

  -- ── 1. the assignee blocks a RUNNING task and mentions someone ─────────────
  perform set_config('request.jwt.claims', json_build_object('sub', v_abrar, 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform public.start_workspace_task(v_task);
  -- the same person twice, plus the caller: only one mention should result
  v_blocker := (public.block_workspace_task(
    v_task, 'Waiting for API credentials from @Araysh.', array[v_araysh, v_araysh, v_abrar]
  )).id;
  reset role;

  select status, actual_seconds into v_status, v_actual from public.workspace_tasks where id = v_task;
  if v_status <> 'blocked' then
    raise exception 'blocking did not set status blocked (got %)', v_status;
  end if;
  select count(*) into v_count from public.task_time_entries
    where task_id = v_task and ended_at is null;
  if v_count <> 0 then
    raise exception 'blocking left % timer entries open', v_count;
  end if;
  select count(*) into v_count from public.task_blocker_mentions
    where blocker_id = v_blocker and removed_at is null;
  if v_count <> 1 then
    raise exception 'expected exactly one active mention, got %', v_count;
  end if;
  select count(*) into v_count from public.notifications
    where user_id = v_araysh and notification_type = 'blocker_mention';
  if v_count <> 1 then
    raise exception 'the mentioned member should have exactly one notification, got %', v_count;
  end if;
  select count(*) into v_count from public.notifications
    where notification_type in ('blocker_mention', 'blocker_resolved') and user_id <> v_araysh;
  if v_count <> 0 then
    raise exception 'nobody but the mentioned member should be notified, got % others', v_count;
  end if;
  raise notice 'ok: block stops the timer, records one mention, notifies only the mentioned member';

  -- ── 2. nobody else can resolve ─────────────────────────────────────────────
  -- owner (not assignee, not mentioned), a bystander, and a non-member.
  perform set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin
    perform public.resolve_task_blocker(v_blocker, 'owner bypass?');
    raise exception 'the workspace owner resolved a blocker they are neither assigned to nor mentioned in';
  exception when insufficient_privilege then null;
  end;
  reset role;

  perform set_config('request.jwt.claims', json_build_object('sub', v_other, 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin
    perform public.resolve_task_blocker(v_blocker, null);
    raise exception 'a non-mentioned member resolved a blocker';
  exception when insufficient_privilege then null;
  end;
  reset role;

  perform set_config('request.jwt.claims', json_build_object('sub', v_outsider, 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin
    perform public.resolve_task_blocker(v_blocker, null);
    raise exception 'a non-member resolved a blocker';
  exception when raise_exception then
    if sqlerrm not like 'blocker not found%' then raise; end if;
  end;
  reset role;

  select status into v_status from public.task_blockers where id = v_blocker;
  if v_status <> 'active' then
    raise exception 'blocker changed state after rejected resolve attempts (%)', v_status;
  end if;
  raise notice 'ok: owner, bystander and non-member cannot resolve';

  -- ── 3. raw API writes cannot sidestep the RPCs ─────────────────────────────
  perform set_config('request.jwt.claims', json_build_object('sub', v_other, 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin
    update public.task_blockers set status = 'resolved', resolved_at = now(), resolved_by = v_other
      where id = v_blocker;
    raise exception 'a direct update of task_blockers was accepted';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.task_blocker_mentions (blocker_id, workspace_id, mentioned_user_id, added_by)
      values (v_blocker, v_ws, v_other, v_other);
    raise exception 'a direct insert into task_blocker_mentions was accepted';
  exception when insufficient_privilege then null;
  end;
  begin
    -- The timer-write flag (0035) is transaction-local, and this whole test is
    -- ONE transaction, so the RPCs above left it on. Every real API request is
    -- its own transaction; clear it to stand in for a fresh one.
    perform set_config('ontask.timer_write', 'off', true);
    update public.workspace_tasks set status = 'queued' where id = v_task;
    raise exception 'a direct status write un-blocked the task';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.notifications (user_id, workspace_id, notification_type, entity_type, title)
      values (v_other, v_ws, 'blocker_mention', 'task', 'forged');
    raise exception 'a direct notification insert was accepted';
  exception when insufficient_privilege then null;
  end;
  reset role;
  raise notice 'ok: direct writes to blockers, mentions, status and notifications are rejected';

  -- ── 4. a blocked task cannot be started / paused / finished ─────────────────
  perform set_config('request.jwt.claims', json_build_object('sub', v_abrar, 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin
    perform public.start_workspace_task(v_task);
    raise exception 'a blocked task was started';
  exception when object_not_in_prerequisite_state then null;
  end;
  begin
    perform public.pause_workspace_task(v_task);
    raise exception 'a blocked task was paused';
  exception when object_not_in_prerequisite_state then null;
  end;
  begin
    perform public.complete_workspace_task(v_task, true);
    raise exception 'a blocked task was finished';
  exception when object_not_in_prerequisite_state then null;
  end;
  begin
    perform public.block_workspace_task(v_task, 'a second blocker', '{}');
    raise exception 'a task got a second active blocker';
  exception when object_not_in_prerequisite_state then null;
  end;
  begin
    update public.workspace_tasks set assigned_to = null where id = v_task;
    raise exception 'a blocked task was unassigned';
  exception when object_not_in_prerequisite_state then null;
  end;
  reset role;
  raise notice 'ok: blocked task cannot start, pause, finish, double-block or lose its assignee';

  -- ── 5. the mentioned member resolves ────────────────────────────────────────
  perform set_config('request.jwt.claims', json_build_object('sub', v_araysh, 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform public.resolve_task_blocker(v_blocker, 'API credentials have been provided.');
  begin
    perform public.resolve_task_blocker(v_blocker, null);
    raise exception 'a blocker was resolved twice';
  exception when object_not_in_prerequisite_state then null;
  end;
  reset role;

  select status, actual_seconds into v_status, v_actual from public.workspace_tasks where id = v_task;
  if v_status <> 'queued' then
    raise exception 'resolving should leave the task queued (got %)', v_status;
  end if;
  select count(*) into v_count from public.task_time_entries
    where task_id = v_task and ended_at is null;
  if v_count <> 0 then
    raise exception 'resolving started a timer';
  end if;
  if not exists (
    select 1 from public.task_blockers
    where id = v_blocker and status = 'resolved' and resolved_by = v_araysh
      and resolved_at is not null
      and resolution_note = 'API credentials have been provided.'
      and reason = 'Waiting for API credentials from @Araysh.'
  ) then
    raise exception 'resolution was not recorded, or the original reason was overwritten';
  end if;
  -- the assignee did not resolve it themselves, so they hear about it
  select count(*) into v_count from public.notifications
    where user_id = v_abrar and notification_type = 'blocker_resolved';
  if v_count <> 1 then
    raise exception 'the assignee should be told once when someone else resolves, got %', v_count;
  end if;
  select count(*) into v_count from public.notifications
    where user_id = v_araysh and notification_type = 'blocker_resolved';
  if v_count <> 0 then
    raise exception 'the resolver should not be notified of their own action';
  end if;
  raise notice 'ok: mentioned member resolves; task is queued, timer untouched, assignee notified';

  -- ── 6. history + editing ────────────────────────────────────────────────────
  -- Only the assignee can raise a blocker: not the owner, not a bystander, not
  -- the member who just resolved the previous one.
  foreach v_probe in array array[v_owner, v_other, v_araysh] loop
    perform set_config('request.jwt.claims', json_build_object('sub', v_probe, 'role', 'authenticated')::text, true);
    set local role authenticated;
    begin
      perform public.block_workspace_task(v_task, 'not my task', '{}');
      raise exception 'someone other than the assignee blocked the task';
    exception when insufficient_privilege then null;
    end;
    reset role;
  end loop;

  perform set_config('request.jwt.claims', json_build_object('sub', v_abrar, 'role', 'authenticated')::text, true);
  set local role authenticated;
  v_blocker2 := (public.block_workspace_task(v_task, 'Waiting for the client data', array[v_other])).id;
  reset role;

  select count(*) into v_count from public.task_blockers where task_id = v_task;
  if v_count <> 2 then
    raise exception 'blocker history was not preserved (% rows)', v_count;
  end if;
  select count(*) into v_count from public.task_blockers where task_id = v_task and status = 'active';
  if v_count <> 1 then
    raise exception 'expected one active blocker, got %', v_count;
  end if;

  -- a wording-only edit notifies nobody
  select count(*) into v_before from public.notifications where notification_type = 'blocker_mention';
  perform set_config('request.jwt.claims', json_build_object('sub', v_abrar, 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform public.update_task_blocker(v_blocker2, 'Waiting for the client to send the student data', null);
  reset role;
  select count(*) into v_count from public.notifications where notification_type = 'blocker_mention';
  if v_count <> v_before then
    raise exception 'a text-only edit created notifications';
  end if;

  -- ...and neither does an edit that re-sends the mention list unchanged (a
  -- client may always send the whole list): nobody is "added", nobody is told.
  perform set_config('request.jwt.claims', json_build_object('sub', v_abrar, 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform public.update_task_blocker(v_blocker2, 'Waiting for the client to send us the student data', array[v_other]);
  reset role;
  select count(*) into v_count from public.notifications where notification_type = 'blocker_mention';
  if v_count <> v_before then
    raise exception 'an edit with an unchanged mention list created notifications';
  end if;
  select count(*) into v_count from public.task_blocker_mentions
    where blocker_id = v_blocker2 and mentioned_user_id = v_other and removed_at is null;
  if v_count <> 1 then
    raise exception 'an unchanged mention list duplicated or dropped a mention (%)', v_count;
  end if;

  -- swap the mention: other loses the right, araysh gains it and is notified
  perform set_config('request.jwt.claims', json_build_object('sub', v_abrar, 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform public.update_task_blocker(v_blocker2, null, array[v_araysh]);
  reset role;
  select count(*) into v_count from public.notifications where notification_type = 'blocker_mention';
  if v_count <> v_before + 1 then
    raise exception 'adding one mention should create exactly one notification';
  end if;

  perform set_config('request.jwt.claims', json_build_object('sub', v_other, 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin
    perform public.resolve_task_blocker(v_blocker2, null);
    raise exception 'a member whose mention was removed could still resolve';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.update_task_blocker(v_blocker2, 'hijacked', null);
    raise exception 'a non-assignee edited the blocker';
  exception when insufficient_privilege then null;
  end;
  reset role;
  raise notice 'ok: history kept, text edit silent, added mention notified once, removed mention loses the right';

  -- ── 7. reassignment moves the right with the assignee ───────────────────────
  perform set_config('request.jwt.claims', json_build_object('sub', v_abrar, 'role', 'authenticated')::text, true);
  set local role authenticated;
  update public.workspace_tasks set assigned_to = v_rachel where id = v_task;
  begin
    perform public.resolve_task_blocker(v_blocker2, null);
    raise exception 'the previous assignee could still resolve';
  exception when insufficient_privilege then null;
  end;
  reset role;

  perform set_config('request.jwt.claims', json_build_object('sub', v_rachel, 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform public.resolve_task_blocker(v_blocker2, null);
  reset role;
  select status into v_status from public.workspace_tasks where id = v_task;
  if v_status <> 'queued' then
    raise exception 'the new assignee could not resolve (status %)', v_status;
  end if;
  -- they resolved it themselves, so a notification would be redundant
  select count(*) into v_count from public.notifications
    where user_id = v_rachel and notification_type = 'blocker_resolved';
  if v_count <> 0 then
    raise exception 'an assignee was notified that they resolved their own blocker';
  end if;
  raise notice 'ok: reassignment hands the resolve right to the new assignee only';

  -- ── 8. a removed member can no longer resolve ───────────────────────────────
  insert into public.workspace_tasks
    (workspace_id, created_by, assigned_to, title, planned_seconds, position)
    values (v_ws, v_owner, v_rachel, 'Second task', 1800, 2000)
    returning id into v_task2;
  perform set_config('request.jwt.claims', json_build_object('sub', v_rachel, 'role', 'authenticated')::text, true);
  set local role authenticated;
  v_blocker3 := (public.block_workspace_task(v_task2, 'Needs a review', array[v_removed])).id;
  reset role;

  delete from public.workspace_members where workspace_id = v_ws and user_id = v_removed;
  if exists (
    select 1 from public.task_blocker_mentions
    where blocker_id = v_blocker3 and mentioned_user_id = v_removed and removed_at is null
  ) then
    raise exception 'removing a member left their mention active';
  end if;

  perform set_config('request.jwt.claims', json_build_object('sub', v_removed, 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin
    perform public.resolve_task_blocker(v_blocker3, null);
    raise exception 'a removed member resolved a blocker';
  exception when raise_exception then
    if sqlerrm not like 'blocker not found%' then raise; end if;
  end;
  reset role;

  -- the assignee can still resolve, so it is never stranded
  perform set_config('request.jwt.claims', json_build_object('sub', v_rachel, 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform public.resolve_task_blocker(v_blocker3, null);
  reset role;
  raise notice 'ok: removed member loses the right; the assignee can still resolve';

  -- ── 9. a mention must be a current member; personal workspaces refuse ──────
  perform set_config('request.jwt.claims', json_build_object('sub', v_rachel, 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin
    perform public.block_workspace_task(v_task2, 'Asking a stranger', array[v_outsider]);
    raise exception 'a non-member was mentioned';
  exception when raise_exception then
    if sqlerrm not like 'only current workspace members%' then raise; end if;
  end;
  reset role;
  raise notice 'ok: only current members can be mentioned';

  -- ── 10. Daily Report: deterministic blocker facts ───────────────────────────
  -- Everything above ran in one transaction, so every row shares one now().
  -- Pin the first blocker to known times, then choose windows around them.
  update public.task_blockers
    set created_at = now() - interval '5 hours',
        resolved_at = now() - interval '3 hours'
    where id = v_blocker;

  -- a window that CONTAINS the resolution's start but ends before it: the
  -- blocker was resolved after report_end, so the report must call it still
  -- blocked and must not leak who resolved it or the note
  perform set_config('request.jwt.claims', json_build_object('sub', v_abrar, 'role', 'authenticated')::text, true);
  set local role authenticated;
  v_snapshot := public.generate_workspace_daily_snapshot(v_ws, now() - interval '6 hours', now() - interval '4 hours', 'UTC');
  reset role;
  select elem into v_item from jsonb_array_elements(v_snapshot -> 'blockers') elem
    where elem ->> 'blocker_id' = v_blocker::text;
  if v_item is null then
    raise exception 'a blocker active during the window is missing from the report';
  end if;
  if (v_item ->> 'still_blocked_at_report_end')::boolean is not true
     or v_item ->> 'resolved_by_name' is not null
     or v_item ->> 'resolution_note' is not null
     or v_item ->> 'resolved_at' is not null then
    raise exception 'a resolution after report_end leaked into the report: %', v_item;
  end if;

  -- a window that contains the whole resolution: every recorded fact is there
  perform set_config('request.jwt.claims', json_build_object('sub', v_abrar, 'role', 'authenticated')::text, true);
  set local role authenticated;
  v_snapshot := public.generate_workspace_daily_snapshot(v_ws, now() - interval '4 hours', now() - interval '1 hour', 'UTC');
  reset role;
  select elem into v_item from jsonb_array_elements(v_snapshot -> 'blockers') elem
    where elem ->> 'blocker_id' = v_blocker::text;
  if v_item ->> 'reason' <> 'Waiting for API credentials from @Araysh.'
     or v_item ->> 'task_title' <> 'Student API'
     or (v_item ->> 'blocked_by_user_id')::uuid <> v_abrar
     or (v_item ->> 'resolved_by_user_id')::uuid <> v_araysh
     or v_item ->> 'resolution_note' <> 'API credentials have been provided.'
     or (v_item ->> 'still_blocked_at_report_end')::boolean is not false
     or (v_item ->> 'blocked_seconds')::int <> 3600 then
    raise exception 'the report did not record the blocker exactly: %', v_item;
  end if;
  if not exists (
    select 1 from jsonb_array_elements(v_item -> 'mentioned') m
    where (m ->> 'user_id')::uuid = v_araysh
  ) then
    raise exception 'the report lost who was mentioned: %', v_item;
  end if;

  -- a window entirely after the resolution does not include that blocker
  perform set_config('request.jwt.claims', json_build_object('sub', v_abrar, 'role', 'authenticated')::text, true);
  set local role authenticated;
  v_snapshot := public.generate_workspace_daily_snapshot(v_ws, now() - interval '2 hours', now() - interval '1 hour', 'UTC');
  reset role;
  if exists (
    select 1 from jsonb_array_elements(v_snapshot -> 'blockers') elem
    where elem ->> 'blocker_id' = v_blocker::text
  ) then
    raise exception 'a blocker resolved before the window was reported in it';
  end if;

  -- blocker events reach the members' activity, attributed to who did them
  perform set_config('request.jwt.claims', json_build_object('sub', v_abrar, 'role', 'authenticated')::text, true);
  set local role authenticated;
  v_snapshot := public.generate_workspace_daily_snapshot(v_ws, now() - interval '1 hour', now() + interval '1 hour', 'UTC');
  reset role;
  select count(*) into v_count
    from jsonb_array_elements(v_snapshot -> 'members') m,
         jsonb_array_elements(m -> 'events') e
    where m ->> 'user_id' = v_abrar::text and e ->> 'type' = 'task_blocker_added';
  if v_count <> 2 then
    raise exception 'expected the assignee''s two blocker events in the report, got %', v_count;
  end if;
  select count(*) into v_count
    from jsonb_array_elements(v_snapshot -> 'members') m,
         jsonb_array_elements(m -> 'events') e
    where m ->> 'user_id' = v_araysh::text and e ->> 'type' = 'task_blocker_resolved';
  if v_count <> 1 then
    raise exception 'the resolver''s event should be attributed to them, got %', v_count;
  end if;
  raise notice 'ok: the report records blockers exactly and never leaks a later resolution';

  -- Leave no session identity behind for the cleanup below (it deletes users,
  -- which cascades through triggers that log under auth.uid() when it is set).
  perform set_config('request.jwt.claims', '', true);
  perform set_config('ontask.timer_write', 'off', true);
end;
$$;

-- An account cannot go while it owns a shared workspace.
delete from public.workspaces where owner_id in (select id from auth.users where email like 'blockers.test.%@example.com');
delete from auth.users where email like 'blockers.test.%@example.com';
