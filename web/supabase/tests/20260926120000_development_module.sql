-- Manual verification for migrations 20260926120000_development_module.sql,
-- 20260926150000_development_task_types.sql and
-- 20260926160000_development_branch_numbering.sql.
-- Development Tasks: creation, permissions, and the GitHub tracking state
-- machine (branch -> In Development -> PR -> In Review -> merged -> Completed),
-- including the rules that must NOT change state: a closed-unmerged PR, a
-- differently named branch, a replayed or stale event, a disabled module.

do $$
declare
  v_owner uuid := gen_random_uuid();
  v_member uuid := gen_random_uuid();
  v_outsider uuid := gen_random_uuid();
  v_ws uuid;
  v_task_id uuid := gen_random_uuid();
  v_task2_id uuid := gen_random_uuid();
  v_task3_id uuid := gen_random_uuid();
  v_task4_id uuid := gen_random_uuid();
  v_dev public.task_development%rowtype;
  v_task public.workspace_tasks%rowtype;
  v_result jsonb;
  v_denied boolean;
  v_count integer;
  v_text text;
  v_pr jsonb;
begin
  insert into auth.users (id, email) values
    (v_owner, 'dev.test.owner@example.com'),
    (v_member, 'dev.test.member@example.com'),
    (v_outsider, 'dev.test.outsider@example.com');

  insert into public.workspaces (name, owner_id, timezone)
    values ('Development Module Test', v_owner, 'UTC')
    returning id into v_ws;
  insert into public.workspace_members (workspace_id, user_id, role)
    values (v_ws, v_member, 'member');

  -- ── the module is off by default ──────────────────────────────────────────
  perform set_config('request.jwt.claims',
    json_build_object('sub', v_member, 'role', 'authenticated')::text, true);
  set local role authenticated;

  v_denied := false;
  begin
    perform public.create_development_task(v_task_id, v_ws, 'Implement Google OAuth',
      null, null, v_member, 'high', 'feature', 'feature/OT-1-google-oauth-member');
  exception when sqlstate '55000' then
    v_denied := true;
  end;
  if not v_denied then
    raise exception 'a Development Task was created while the module was off';
  end if;

  -- A member cannot switch it on (workspaces_update_owner).
  update public.workspaces set development_enabled = true where id = v_ws;
  reset role;
  if (select development_enabled from public.workspaces where id = v_ws) then
    raise exception 'a member switched the Development module on';
  end if;

  perform set_config('request.jwt.claims',
    json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
  set local role authenticated;
  update public.workspaces set development_enabled = true where id = v_ws;
  reset role;
  if not (select development_enabled from public.workspaces where id = v_ws) then
    raise exception 'the owner could not switch the Development module on';
  end if;

  -- ── create ────────────────────────────────────────────────────────────────
  perform set_config('request.jwt.claims',
    json_build_object('sub', v_member, 'role', 'authenticated')::text, true);
  set local role authenticated;

  v_dev := public.create_development_task(v_task_id, v_ws, '  Implement Google OAuth ',
    'Add Google sign-in', null, v_member, 'high', 'feature', 'feature/OT-1-google-oauth-member');
  if v_dev.branch_name is distinct from 'feature/OT-1-google-oauth-member'
     or v_dev.tracking_status is distinct from 'waiting'
     or v_dev.workspace_id is distinct from v_ws then
    raise exception 'unexpected development row: %', v_dev;
  end if;
  select * into v_task from public.workspace_tasks where id = v_task_id;
  if v_task.title is distinct from 'Implement Google OAuth'
     or v_task.priority is distinct from 'high'
     or v_task.assigned_to is distinct from v_member
     or v_task.status is distinct from 'queued' then
    raise exception 'unexpected task row: %', v_task;
  end if;
  if not exists (select 1 from public.task_events
                 where task_id = v_task_id and event_type = 'created') then
    raise exception 'creating a Development Task logged no created event';
  end if;

  -- The same name again is made unique, never shared.
  v_dev := public.create_development_task(v_task2_id, v_ws, 'Implement Google OAuth',
    null, null, null, null, 'feature', 'feature/OT-1-google-oauth-member');
  if v_dev.branch_name is distinct from 'feature/OT-2-google-oauth-member' then
    raise exception 'a duplicate branch name was not suffixed: %', v_dev.branch_name;
  end if;
  v_dev := public.create_development_task(gen_random_uuid(), v_ws, 'Implement Google OAuth',
    null, null, null, null, 'feature', 'feature/OT-1-google-oauth-member');
  if v_dev.branch_name is distinct from 'feature/OT-3-google-oauth-member' then
    raise exception 'a third duplicate was not numbered -03: %', v_dev.branch_name;
  end if;

  v_denied := false;
  begin
    perform public.create_development_task(gen_random_uuid(), v_ws, 'Bad', null, null,
      null, null, 'feature', 'feature/has spaces');
  exception when sqlstate '22023' then
    v_denied := true;
  end;
  if not v_denied then
    raise exception 'an invalid branch name was accepted';
  end if;

  v_denied := false;
  begin
    perform public.create_development_task(gen_random_uuid(), v_ws, 'Bad', null, null,
      null, 'critical', 'feature', 'feature/bad-priority');
  exception when sqlstate '22023' then
    v_denied := true;
  end;
  if not v_denied then
    raise exception 'an invalid priority was accepted';
  end if;

  -- Tracking state is never writable from the browser.
  v_denied := false;
  begin
    update public.task_development set tracking_status = 'merged' where task_id = v_task_id;
  exception when insufficient_privilege then
    v_denied := true;
  end;
  if not v_denied then
    raise exception 'a member wrote task_development directly';
  end if;

  v_denied := false;
  begin
    perform public.apply_github_development_event(null,
      jsonb_build_object('kind', 'branch'));
  exception when insufficient_privilege then
    v_denied := true;
  end;
  if not v_denied then
    raise exception 'a member called the GitHub event processor';
  end if;

  -- A bug gets its type (and whatever prefix the app generated for it).
  v_dev := public.create_development_task(v_task3_id, v_ws, 'Logout flow broken',
    null, null, v_member, null, 'bug', 'fix/OT-4-logout-flow');
  if v_dev.branch_name is distinct from 'fix/OT-4-logout-flow'
     or v_dev.work_type is distinct from 'bug' then
    raise exception 'a bug was not stored with its type: %', v_dev;
  end if;

  v_denied := false;
  begin
    perform public.create_development_task(gen_random_uuid(), v_ws, 'Bad', null, null,
      null, null, 'epic', 'feature/bad-type');
  exception when sqlstate '22023' then
    v_denied := true;
  end;
  if not v_denied then
    raise exception 'an invalid task type was accepted';
  end if;

  -- Development Tasks are always created new: the conversion RPC is gone.
  if to_regprocedure('public.enable_task_development(uuid, text)') is not null then
    raise exception 'enable_task_development still exists';
  end if;
  v_dev := public.update_development_branch_name(v_task3_id, 'fix/OT-4-logout-flow-member');
  if v_dev.branch_name is distinct from 'fix/OT-4-logout-flow-member' then
    raise exception 'a waiting branch could not be renamed';
  end if;
  reset role;

  -- An outsider sees nothing and can create nothing.
  perform set_config('request.jwt.claims',
    json_build_object('sub', v_outsider, 'role', 'authenticated')::text, true);
  set local role authenticated;
  select count(*) into v_count from public.task_development;
  if v_count <> 0 then
    raise exception 'an outsider can read Development Tasks';
  end if;
  v_denied := false;
  begin
    perform public.create_development_task(gen_random_uuid(), v_ws, 'Sneaky', null,
      null, null, null, 'feature', 'feature/sneaky');
  exception when insufficient_privilege then
    v_denied := true;
  end;
  if not v_denied then
    raise exception 'an outsider created a Development Task';
  end if;
  reset role;

  -- The member starts working, so the merge has a running timer to close.
  perform set_config('request.jwt.claims',
    json_build_object('sub', v_member, 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform public.start_workspace_task(v_task_id);
  reset role;

  -- ── GitHub events (server, service role) ──────────────────────────────────
  perform set_config('request.jwt.claims', '', true);
  set local role service_role;

  insert into public.workspace_github_connections (
    workspace_id, installation_id, repository_id, repository_full_name, status, connected_by
  ) values (v_ws, 11, 22, 'acme/ontask', 'connected', v_owner);
  insert into public.workspace_github_repositories (
    workspace_id, installation_id, repository_id, repository_full_name, repository_url, added_by
  ) values
    (v_ws, 11, 22, 'acme/ontask', 'https://github.com/acme/ontask', v_owner);

  -- A branch with a different name is never adopted.
  perform public.apply_github_development_event('d-1', jsonb_build_object(
    'kind', 'branch', 'installation_id', 11, 'repository_id', 22,
    'branch', 'feature/google-oauth'));
  perform public.apply_github_development_event('d-1b', jsonb_build_object(
    'kind', 'branch', 'installation_id', 11, 'repository_id', 22,
    'branch', 'feature/google-oauth-member-v2'));
  if (select tracking_status from public.task_development where task_id = v_task_id) <> 'waiting' then
    raise exception 'a differently named branch was associated';
  end if;

  -- The wrong repository (or installation) is ignored.
  perform public.apply_github_development_event('d-2', jsonb_build_object(
    'kind', 'branch', 'installation_id', 11, 'repository_id', 99,
    'branch', 'feature/OT-1-google-oauth-member'));
  perform public.apply_github_development_event('d-2b', jsonb_build_object(
    'kind', 'branch', 'installation_id', 12, 'repository_id', 22,
    'branch', 'feature/OT-1-google-oauth-member'));
  if (select tracking_status from public.task_development where task_id = v_task_id) <> 'waiting' then
    raise exception 'a branch in another repository/installation was associated';
  end if;

  -- The exact branch: In Development.
  v_result := public.apply_github_development_event('d-3', jsonb_build_object(
    'kind', 'branch', 'installation_id', 11, 'repository_id', 22,
    'branch', 'feature/OT-1-google-oauth-member'));
  select * into v_dev from public.task_development where task_id = v_task_id;
  if v_dev.tracking_status is distinct from 'branch_detected'
     or v_dev.branch_detected_at is null
     or v_dev.repository_id is distinct from 22 then
    raise exception 'branch not detected: % / %', v_result, v_dev;
  end if;
  if (select status from public.workspace_tasks where id = v_task_id) <> 'working' then
    raise exception 'branch detection changed the task''s own status';
  end if;

  -- The same delivery again is a duplicate; a new delivery of the same fact is a no-op.
  v_result := public.apply_github_development_event('d-3', jsonb_build_object(
    'kind', 'branch', 'installation_id', 11, 'repository_id', 22,
    'branch', 'feature/OT-1-google-oauth-member'));
  if v_result->>'outcome' is distinct from 'duplicate' then
    raise exception 'a repeated delivery was processed again: %', v_result;
  end if;
  perform public.apply_github_development_event('d-4', jsonb_build_object(
    'kind', 'branch', 'installation_id', 11, 'repository_id', 22,
    'branch', 'feature/OT-1-google-oauth-member'));
  select count(*) into v_count from public.task_events
    where task_id = v_task_id and event_type = 'development_branch_detected';
  if v_count <> 1 then
    raise exception 'branch detection logged % events, expected 1', v_count;
  end if;
  select count(*) into v_count from public.notifications
    where entity_id = v_task_id and notification_type = 'development_branch_detected'
      and user_id = v_member;
  if v_count <> 1 then
    raise exception 'branch detection sent % notifications, expected 1', v_count;
  end if;

  -- PR opened: In Review.
  v_pr := jsonb_build_object('id', 900, 'number', 142,
    'url', 'https://github.com/acme/ontask/pull/142', 'title', 'Implement Google OAuth',
    'state', 'open', 'merged', false,
    'created_at', '2026-09-26T10:00:00Z', 'updated_at', '2026-09-26T10:00:00Z');
  perform public.apply_github_development_event('d-5', jsonb_build_object(
    'kind', 'pull_request', 'installation_id', 11, 'repository_id', 22,
    'branch', 'feature/OT-1-google-oauth-member', 'pull_request', v_pr));
  select * into v_dev from public.task_development where task_id = v_task_id;
  if v_dev.tracking_status is distinct from 'in_review' or v_dev.pr_number is distinct from 142
     or v_dev.pr_id is distinct from 900 or v_dev.pr_state is distinct from 'open' then
    raise exception 'PR not tracked: %', v_dev;
  end if;

  -- A new commit (synchronize) on the open PR changes nothing visible.
  v_pr := v_pr || jsonb_build_object('updated_at', '2026-09-26T11:00:00Z');
  v_result := public.apply_github_development_event('d-6', jsonb_build_object(
    'kind', 'pull_request', 'installation_id', 11, 'repository_id', 22,
    'branch', 'feature/OT-1-google-oauth-member', 'pull_request', v_pr));
  select count(*) into v_count from public.task_events
    where task_id = v_task_id and event_type = 'development_pr_opened';
  if v_count <> 1 then
    raise exception 'an update to an open PR logged another opened event (%)', v_count;
  end if;

  -- An older event arriving late is ignored.
  v_result := public.apply_github_development_event('d-7', jsonb_build_object(
    'kind', 'pull_request', 'installation_id', 11, 'repository_id', 22,
    'branch', 'feature/OT-1-google-oauth-member', 'pull_request',
    v_pr || jsonb_build_object('state', 'closed', 'updated_at', '2026-09-26T09:00:00Z')));
  if (select pr_state from public.task_development where task_id = v_task_id) <> 'open' then
    raise exception 'a stale event overwrote a newer PR state';
  end if;

  -- A second PR from the branch is ignored while the first is open.
  perform public.apply_github_development_event('d-8', jsonb_build_object(
    'kind', 'pull_request', 'installation_id', 11, 'repository_id', 22,
    'branch', 'feature/OT-1-google-oauth-member', 'pull_request',
    jsonb_build_object('id', 901, 'number', 150, 'url', 'https://github.com/acme/ontask/pull/150',
      'title', 'Other', 'state', 'open', 'merged', false,
      'created_at', '2026-09-26T12:00:00Z', 'updated_at', '2026-09-26T12:00:00Z')));
  if (select pr_id from public.task_development where task_id = v_task_id) <> 900 then
    raise exception 'a second PR replaced the linked open PR';
  end if;

  -- Closed WITHOUT merging: back to In Development, and NOT completed.
  v_pr := v_pr || jsonb_build_object('state', 'closed', 'merged', false,
    'closed_at', '2026-09-26T13:00:00Z', 'updated_at', '2026-09-26T13:00:00Z');
  perform public.apply_github_development_event('d-9', jsonb_build_object(
    'kind', 'pull_request', 'installation_id', 11, 'repository_id', 22,
    'branch', 'feature/OT-1-google-oauth-member', 'pull_request', v_pr));
  select * into v_dev from public.task_development where task_id = v_task_id;
  if v_dev.tracking_status is distinct from 'pr_closed' or v_dev.pr_state is distinct from 'closed' then
    raise exception 'closing the PR was not tracked: %', v_dev;
  end if;
  if (select status from public.workspace_tasks where id = v_task_id) in ('completed', 'skipped') then
    raise exception 'a PR closed without merging completed the task';
  end if;

  -- Reopened: In Review again.
  v_pr := v_pr || jsonb_build_object('state', 'open', 'closed_at', null,
    'updated_at', '2026-09-26T14:00:00Z');
  perform public.apply_github_development_event('d-10', jsonb_build_object(
    'kind', 'pull_request', 'installation_id', 11, 'repository_id', 22,
    'branch', 'feature/OT-1-google-oauth-member', 'pull_request', v_pr));
  if (select tracking_status from public.task_development where task_id = v_task_id) <> 'in_review' then
    raise exception 'a reopened PR did not return to In Review';
  end if;
  if not exists (select 1 from public.task_events where task_id = v_task_id
                 and event_type = 'development_pr_opened' and (metadata->>'reopened')::boolean) then
    raise exception 'the reopen was not logged as a reopen';
  end if;

  -- Merged: Completed, through the real completion path.
  v_pr := v_pr || jsonb_build_object('state', 'closed', 'merged', true,
    'closed_at', '2026-09-26T15:00:00Z', 'merged_at', '2026-09-26T15:00:00Z',
    'updated_at', '2026-09-26T15:00:00Z');
  perform public.apply_github_development_event('d-11', jsonb_build_object(
    'kind', 'pull_request', 'installation_id', 11, 'repository_id', 22,
    'branch', 'feature/OT-1-google-oauth-member', 'pull_request', v_pr));
  select * into v_dev from public.task_development where task_id = v_task_id;
  select * into v_task from public.workspace_tasks where id = v_task_id;
  if v_dev.tracking_status is distinct from 'merged' or v_dev.pr_merged_at is null then
    raise exception 'the merge was not tracked: %', v_dev;
  end if;
  if v_task.status is distinct from 'completed' or v_task.completed_at is null
     or v_task.started_at is not null then
    raise exception 'a merged PR did not complete the task: %', v_task;
  end if;
  if exists (select 1 from public.task_time_entries
             where task_id = v_task_id and ended_at is null) then
    raise exception 'the merge left a timer running';
  end if;
  if exists (select 1 from public.task_collaborators where task_id = v_task_id
             and removed_at is null and participation_status <> 'completed') then
    raise exception 'the merge left a collaborator unfinished';
  end if;
  if not exists (select 1 from public.task_events where task_id = v_task_id
                 and event_type = 'completed' and metadata->>'source' = 'github'
                 and (metadata->>'pr_number')::int = 142) then
    raise exception 'the merge logged no github completion event';
  end if;

  -- Replaying the merge changes nothing.
  perform public.apply_github_development_event('d-12', jsonb_build_object(
    'kind', 'pull_request', 'installation_id', 11, 'repository_id', 22,
    'branch', 'feature/OT-1-google-oauth-member', 'pull_request', v_pr));
  select count(*) into v_count from public.task_events
    where task_id = v_task_id and event_type in ('completed', 'development_pr_merged');
  if v_count <> 2 then
    raise exception 'a replayed merge logged more events (% total)', v_count;
  end if;

  -- Unassigned task, PR merged with no branch event seen first (missed webhook).
  perform public.apply_github_development_event('d-13', jsonb_build_object(
    'kind', 'pull_request', 'installation_id', 11, 'repository_id', 22,
    'branch', 'feature/OT-2-google-oauth-member', 'pull_request',
    jsonb_build_object('id', 902, 'number', 160, 'url', 'https://github.com/acme/ontask/pull/160',
      'title', 'Second', 'state', 'closed', 'merged', true,
      'created_at', '2026-09-26T10:00:00Z', 'merged_at', '2026-09-26T16:00:00Z',
      'closed_at', '2026-09-26T16:00:00Z', 'updated_at', '2026-09-26T16:00:00Z')));
  select * into v_dev from public.task_development where task_id = v_task2_id;
  if v_dev.branch_detected_at is null or v_dev.tracking_status is distinct from 'merged' then
    raise exception 'a merged PR did not imply the branch: %', v_dev;
  end if;
  if (select status from public.workspace_tasks where id = v_task2_id) is distinct from 'completed' then
    raise exception 'an unassigned task was not completed by its merged PR';
  end if;
  reset role;

  -- Renaming is refused once tracking has begun.
  perform set_config('request.jwt.claims',
    json_build_object('sub', v_member, 'role', 'authenticated')::text, true);
  set local role authenticated;
  v_denied := false;
  begin
    perform public.update_development_branch_name(v_task_id, 'feature/renamed');
  exception when sqlstate '55000' then
    v_denied := true;
  end;
  if not v_denied then
    raise exception 'a tracked branch was renamed';
  end if;

  -- A blocked task is not completed by a merge (complete_workspace_task
  -- refuses it too).
  v_dev := public.create_development_task(v_task4_id, v_ws, 'Session handling', null,
    null, v_member, 'medium', 'feature', 'feature/OT-5-session-handling-member');
  perform public.block_workspace_task(v_task4_id, 'waiting on API keys');
  reset role;
  perform set_config('request.jwt.claims', '', true);
  set local role service_role;
  perform public.apply_github_development_event('d-14', jsonb_build_object(
    'kind', 'pull_request', 'installation_id', 11, 'repository_id', 22,
    'branch', 'feature/OT-5-session-handling-member', 'pull_request',
    jsonb_build_object('id', 903, 'number', 170, 'url', 'https://github.com/acme/ontask/pull/170',
      'title', 'Sessions', 'state', 'closed', 'merged', true,
      'created_at', '2026-09-26T10:00:00Z', 'merged_at', '2026-09-26T17:00:00Z',
      'closed_at', '2026-09-26T17:00:00Z', 'updated_at', '2026-09-26T17:00:00Z')));
  if (select status from public.workspace_tasks where id = v_task4_id) <> 'blocked' then
    raise exception 'a merge completed a blocked task';
  end if;
  if exists (select 1 from public.task_collaborators where task_id = v_task4_id
             and removed_at is null and participation_status = 'completed') then
    raise exception 'a merge on a blocked task finished its collaborators';
  end if;
  if (select tracking_status from public.task_development where task_id = v_task4_id) <> 'merged' then
    raise exception 'the merge on a blocked task was not recorded';
  end if;

  -- Module switched off: events are ignored (data kept).
  update public.workspaces set development_enabled = false where id = v_ws;
  perform public.apply_github_development_event('d-15', jsonb_build_object(
    'kind', 'branch', 'installation_id', 11, 'repository_id', 22,
    'branch', 'fix/OT-4-logout-flow-member'));
  if (select tracking_status from public.task_development where task_id = v_task3_id) <> 'waiting' then
    raise exception 'an event was applied while the module was off';
  end if;
  select count(*) into v_count from public.task_development where workspace_id = v_ws;
  if v_count <> 5 then
    raise exception 'switching the module off lost Development Tasks (% left)', v_count;
  end if;
  update public.workspaces set development_enabled = true where id = v_ws;

  -- A deleted task simply stops matching.
  delete from public.workspace_tasks where id = v_task3_id;
  v_result := public.apply_github_development_event('d-16', jsonb_build_object(
    'kind', 'branch', 'installation_id', 11, 'repository_id', 22,
    'branch', 'fix/OT-4-logout-flow-member'));
  if jsonb_array_length(v_result->'tasks') <> 0 then
    raise exception 'an event matched a deleted task: %', v_result;
  end if;

  -- Uninstalling the app disconnects the workspace.
  perform public.apply_github_development_event('d-17', jsonb_build_object(
    'kind', 'installation_deleted', 'installation_id', 11));
  select status into v_text from public.workspace_github_connections where workspace_id = v_ws;
  if v_text is distinct from 'disconnected' then
    raise exception 'uninstalling did not disconnect: %', v_text;
  end if;

  -- Reconciliation is throttled per task.
  if not public.claim_development_reconcile(v_task_id) then
    raise exception 'first reconcile claim refused';
  end if;
  if public.claim_development_reconcile(v_task_id) then
    raise exception 'a second reconcile within a minute was allowed';
  end if;
  reset role;

  perform set_config('request.jwt.claims', '', true);
  delete from public.workspaces where id = v_ws;
  delete from auth.users where id in (v_owner, v_member, v_outsider);
  raise notice 'development module: all checks passed';
end;
$$;
