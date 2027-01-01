-- Manual verification for migration 20260926180000_development_slack_notifications.sql.
-- Development Task Slack notifications, end to end through the real trigger:
-- GitHub event -> apply_github_development_event() -> OnTask task_events ->
-- dispatch_slack_from_task_event() -> what would be POSTed to the dispatcher.
--
-- Needs a net.http_post that records its body instead of sending it (the
-- PGlite harness captures into net.http_capture). Each GitHub delivery runs
-- in its own transaction, as it does in production.

begin;
create temp table t_ids (name text primary key, id uuid);
grant select on t_ids to public;

do $$
declare
  v_owner uuid := gen_random_uuid();
  v_member uuid := gen_random_uuid();
  v_ws uuid;
begin
  insert into auth.users (id, email) values
    (v_owner, 'devslack.owner@example.com'),
    (v_member, 'devslack.member@example.com');
  insert into public.workspaces (name, owner_id, timezone)
    values ('Dev Slack Test', v_owner, 'UTC')
    returning id into v_ws;
  insert into public.workspace_members (workspace_id, user_id, role)
    values (v_ws, v_member, 'member');
  update public.workspaces set development_enabled = true where id = v_ws;

  insert into public.workspace_slack_connections (
    workspace_id, slack_team_id, slack_team_name, bot_access_token, channel_id, channel_name
  ) values (v_ws, 'T1', 'Acme', 'xoxb-test', 'C1', 'dev');
  insert into public.workspace_github_connections (
    workspace_id, installation_id, repository_id, repository_full_name, status, connected_by
  ) values (v_ws, 11, 22, 'acme/ontask', 'connected', v_owner);
  insert into public.workspace_github_repositories (
    workspace_id, installation_id, repository_id, repository_full_name, repository_url, added_by
  ) values
    (v_ws, 11, 22, 'acme/ontask', 'https://github.com/acme/ontask', v_owner);

  insert into t_ids values ('owner', v_owner), ('member', v_member), ('ws', v_ws),
    ('task', gen_random_uuid()), ('blocked', gen_random_uuid()), ('plain', gen_random_uuid());

  perform set_config('request.jwt.claims',
    json_build_object('sub', v_member, 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform public.create_development_task((select id from t_ids where name = 'task'), v_ws,
    'Implement Google OAuth', null, null, v_member, 'high', 'feature',
    'feature/OT-1-google-oauth-abrar');
  perform public.create_development_task((select id from t_ids where name = 'blocked'), v_ws,
    'Session handling', null, null, v_member, 'medium', 'feature',
    'feature/OT-2-session-handling');
  perform public.block_workspace_task((select id from t_ids where name = 'blocked'),
    'waiting on API keys');
  perform public.create_workspace_task_with_collaborators(
    (select id from t_ids where name = 'plain'), v_ws, null, null, null,
    'Write the changelog', null, null, null, null, array[v_member]);
  reset role;
  perform set_config('request.jwt.claims', '', true);
end;
$$;
commit;

-- Only what GitHub moves from here on is under test.
delete from net.http_capture;

-- A helper for the steps below: the Slack bodies posted for a task since
-- the last check, and a way to forget them.
create or replace function pg_temp.dev_bodies(p_task uuid)
returns setof jsonb language sql as $$
  select body from net.http_capture
  where body->>'taskId' = p_task::text order by id
$$;

-- ── branch detected -> In Development, once ────────────────────────────────
begin;
set local role service_role;
select public.apply_github_development_event('d-1', jsonb_build_object(
  'kind', 'branch', 'installation_id', 11, 'repository_id', 22,
  'branch', 'feature/OT-1-google-oauth-abrar'));
commit;
begin;
set local role service_role;
-- The same delivery again, and a later push to the same branch.
select public.apply_github_development_event('d-1', jsonb_build_object(
  'kind', 'branch', 'installation_id', 11, 'repository_id', 22,
  'branch', 'feature/OT-1-google-oauth-abrar'));
select public.apply_github_development_event('d-2', jsonb_build_object(
  'kind', 'branch', 'installation_id', 11, 'repository_id', 22,
  'branch', 'feature/OT-1-google-oauth-abrar'));
commit;

do $$
declare
  v_task uuid := (select id from t_ids where name = 'task');
  v_member uuid := (select id from t_ids where name = 'member');
  v_bodies jsonb[] := array(select pg_temp.dev_bodies(v_task));
  v_body jsonb;
begin
  if coalesce(array_length(v_bodies, 1), 0) <> 1 then
    raise exception 'branch detected: expected 1 Slack message, got %', v_bodies;
  end if;
  v_body := v_bodies[1];
  if v_body->>'eventType' is distinct from 'development_status_changed'
     or v_body->>'entityType' is distinct from 'development_task'
     or v_body->>'entityId' is distinct from v_task::text
     or v_body->>'taskTitle' is distinct from 'Implement Google OAuth'
     or v_body->'development'->>'status' is distinct from 'in_development'
     or v_body->'development'->>'branch' is distinct from 'feature/OT-1-google-oauth-abrar'
     or v_body->'development'->>'repository' is distinct from 'acme/ontask'
     or v_body->'development'->>'workType' is distinct from 'feature'
     or v_body->'development'->'prUrl' is distinct from 'null'::jsonb
     or v_body->'recipientUserIds' is distinct from jsonb_build_array(v_member) then
    raise exception 'unexpected In Development payload: %', v_body;
  end if;
  delete from net.http_capture;
end;
$$;

-- ── PR opened -> In Review; a new commit on it is not a new status ──────────
begin;
set local role service_role;
select public.apply_github_development_event('d-3', jsonb_build_object(
  'kind', 'pull_request', 'installation_id', 11, 'repository_id', 22,
  'branch', 'feature/OT-1-google-oauth-abrar', 'pull_request', jsonb_build_object(
    'id', 900, 'number', 142, 'url', 'https://github.com/acme/ontask/pull/142',
    'title', 'Implement Google OAuth', 'state', 'open', 'merged', false,
    'base_branch', 'main', 'created_at', '2026-09-26T10:00:00Z',
    'updated_at', '2026-09-26T10:00:00Z')));
commit;
begin;
set local role service_role;
select public.apply_github_development_event('d-4', jsonb_build_object(
  'kind', 'pull_request', 'installation_id', 11, 'repository_id', 22,
  'branch', 'feature/OT-1-google-oauth-abrar', 'pull_request', jsonb_build_object(
    'id', 900, 'number', 142, 'url', 'https://github.com/acme/ontask/pull/142',
    'title', 'Implement Google OAuth', 'state', 'open', 'merged', false,
    'base_branch', 'main', 'created_at', '2026-09-26T10:00:00Z',
    'updated_at', '2026-09-26T11:00:00Z')));
commit;

do $$
declare
  v_task uuid := (select id from t_ids where name = 'task');
  v_bodies jsonb[] := array(select pg_temp.dev_bodies(v_task));
  v_body jsonb;
begin
  if coalesce(array_length(v_bodies, 1), 0) <> 1 then
    raise exception 'PR opened: expected 1 Slack message, got %', v_bodies;
  end if;
  v_body := v_bodies[1];
  if v_body->'development'->>'status' is distinct from 'in_review'
     or v_body->'development'->>'prUrl' is distinct from 'https://github.com/acme/ontask/pull/142'
     or (v_body->'development'->>'prNumber')::int is distinct from 142
     or v_body->'development'->>'prTitle' is distinct from 'Implement Google OAuth'
     or v_body->'development'->>'branch' is distinct from 'feature/OT-1-google-oauth-abrar' then
    raise exception 'unexpected In Review payload: %', v_body;
  end if;
  if (select pr_base_branch from public.task_development where task_id = v_task)
     is distinct from 'main' then
    raise exception 'the PR base branch was not recorded';
  end if;
  delete from net.http_capture;
end;
$$;

-- ── the same status recorded twice is announced once ───────────────────────
-- The state machine above never writes these twice; this is the Slack side's
-- own guard, for however a repeat might come to be written.
do $$
declare
  v_task uuid := (select id from t_ids where name = 'task');
  v_ws uuid := (select id from t_ids where name = 'ws');
  v_member uuid := (select id from t_ids where name = 'member');
  v_fake_ids uuid[];
begin
  with inserted as (
    insert into public.task_events (task_id, workspace_id, actor_id, event_type, metadata)
    values
      (v_task, v_ws, v_member, 'development_branch_detected',
        jsonb_build_object('title', 'Implement Google OAuth',
          'branch', 'feature/OT-1-google-oauth-abrar', 'source', 'github')),
      (v_task, v_ws, v_member, 'development_pr_opened',
        jsonb_build_object('title', 'Implement Google OAuth',
          'branch', 'feature/OT-1-google-oauth-abrar', 'pr_number', 142,
          'pr_url', 'https://github.com/acme/ontask/pull/142', 'source', 'github'))
    returning id
  )
  select array_agg(id) into v_fake_ids from inserted;
  if exists (select 1 from pg_temp.dev_bodies(v_task)) then
    raise exception 'a repeated status was announced again: %',
      array(select pg_temp.dev_bodies(v_task));
  end if;
  -- Forget the fakes so the open/close history below stays real.
  delete from public.task_events where id = any(v_fake_ids);
end;
$$;

-- ── PR closed without merging: Needs Attention, never Completed ────────────
-- (Since migration 20260926190000; before it, nothing was announced.)
begin;
set local role service_role;
select public.apply_github_development_event('d-5', jsonb_build_object(
  'kind', 'pull_request', 'installation_id', 11, 'repository_id', 22,
  'branch', 'feature/OT-1-google-oauth-abrar', 'pull_request', jsonb_build_object(
    'id', 900, 'number', 142, 'url', 'https://github.com/acme/ontask/pull/142',
    'title', 'Implement Google OAuth', 'state', 'closed', 'merged', false,
    'base_branch', 'main', 'created_at', '2026-09-26T10:00:00Z',
    'closed_at', '2026-09-26T12:00:00Z', 'updated_at', '2026-09-26T12:00:00Z')));
commit;

do $$
declare
  v_task uuid := (select id from t_ids where name = 'task');
  v_bodies jsonb[] := array(select pg_temp.dev_bodies(v_task));
begin
  if coalesce(array_length(v_bodies, 1), 0) <> 1
     or v_bodies[1]->'development'->>'status' is distinct from 'needs_attention'
     or v_bodies[1]->'development'->>'attentionReason' is distinct from 'pr_closed' then
    raise exception 'PR closed without merging: expected one Needs Attention message, got %',
      v_bodies;
  end if;
  if (select status from public.workspace_tasks where id = v_task) = 'completed' then
    raise exception 'a PR closed without merging completed the task';
  end if;
  delete from net.http_capture;
end;
$$;

-- ── reopened: back In Review, which is a real change, so announced ─────────
begin;
set local role service_role;
select public.apply_github_development_event('d-6', jsonb_build_object(
  'kind', 'pull_request', 'installation_id', 11, 'repository_id', 22,
  'branch', 'feature/OT-1-google-oauth-abrar', 'pull_request', jsonb_build_object(
    'id', 900, 'number', 142, 'url', 'https://github.com/acme/ontask/pull/142',
    'title', 'Implement Google OAuth', 'state', 'open', 'merged', false,
    'base_branch', 'main', 'created_at', '2026-09-26T10:00:00Z',
    'updated_at', '2026-09-26T13:00:00Z')));
commit;

do $$
declare
  v_task uuid := (select id from t_ids where name = 'task');
  v_bodies jsonb[] := array(select pg_temp.dev_bodies(v_task));
begin
  if coalesce(array_length(v_bodies, 1), 0) <> 1
     or v_bodies[1]->'development'->>'status' is distinct from 'in_review' then
    raise exception 'reopened PR: expected one In Review message, got %', v_bodies;
  end if;
  delete from net.http_capture;
end;
$$;

-- ── merged -> Completed: one message, the Development one ───────────────────
begin;
set local role service_role;
select public.apply_github_development_event('d-7', jsonb_build_object(
  'kind', 'pull_request', 'installation_id', 11, 'repository_id', 22,
  'branch', 'feature/OT-1-google-oauth-abrar', 'pull_request', jsonb_build_object(
    'id', 900, 'number', 142, 'url', 'https://github.com/acme/ontask/pull/142',
    'title', 'Implement Google OAuth', 'state', 'closed', 'merged', true,
    'base_branch', 'main', 'created_at', '2026-09-26T10:00:00Z',
    'merged_at', '2026-09-26T15:00:00Z', 'closed_at', '2026-09-26T15:00:00Z',
    'updated_at', '2026-09-26T15:00:00Z')));
commit;
begin;
set local role service_role;
-- GitHub sends the merge again.
select public.apply_github_development_event('d-7b', jsonb_build_object(
  'kind', 'pull_request', 'installation_id', 11, 'repository_id', 22,
  'branch', 'feature/OT-1-google-oauth-abrar', 'pull_request', jsonb_build_object(
    'id', 900, 'number', 142, 'url', 'https://github.com/acme/ontask/pull/142',
    'title', 'Implement Google OAuth', 'state', 'closed', 'merged', true,
    'base_branch', 'main', 'created_at', '2026-09-26T10:00:00Z',
    'merged_at', '2026-09-26T15:00:00Z', 'closed_at', '2026-09-26T15:00:00Z',
    'updated_at', '2026-09-26T15:00:00Z')));
commit;

do $$
declare
  v_task uuid := (select id from t_ids where name = 'task');
  v_member uuid := (select id from t_ids where name = 'member');
  v_bodies jsonb[] := array(select pg_temp.dev_bodies(v_task));
  v_body jsonb;
begin
  if (select status from public.workspace_tasks where id = v_task) <> 'completed' then
    raise exception 'the merge did not complete the task';
  end if;
  if coalesce(array_length(v_bodies, 1), 0) <> 1 then
    raise exception 'merged: expected exactly 1 Slack message, got %', v_bodies;
  end if;
  v_body := v_bodies[1];
  if v_body->>'eventType' is distinct from 'development_status_changed'
     or v_body->'development'->>'status' is distinct from 'completed'
     or v_body->'development'->>'baseBranch' is distinct from 'main'
     or v_body->'development'->>'prUrl' is distinct from 'https://github.com/acme/ontask/pull/142'
     or v_body->'development'->>'branch' is distinct from 'feature/OT-1-google-oauth-abrar'
     or v_body->'recipientUserIds' is distinct from jsonb_build_array(v_member) then
    raise exception 'unexpected Completed payload: %', v_body;
  end if;
  delete from net.http_capture;
end;
$$;

-- ── a merge on a blocked task completes nothing, so announces nothing ──────
begin;
set local role service_role;
select public.apply_github_development_event('d-8', jsonb_build_object(
  'kind', 'pull_request', 'installation_id', 11, 'repository_id', 22,
  'branch', 'feature/OT-2-session-handling', 'pull_request', jsonb_build_object(
    'id', 903, 'number', 170, 'url', 'https://github.com/acme/ontask/pull/170',
    'title', 'Sessions', 'state', 'closed', 'merged', true, 'base_branch', 'main',
    'created_at', '2026-09-26T10:00:00Z', 'merged_at', '2026-09-26T17:00:00Z',
    'closed_at', '2026-09-26T17:00:00Z', 'updated_at', '2026-09-26T17:00:00Z')));
commit;

do $$
declare
  v_task uuid := (select id from t_ids where name = 'blocked');
begin
  if (select status from public.workspace_tasks where id = v_task) <> 'blocked' then
    raise exception 'a merge completed a blocked task';
  end if;
  if exists (
    select 1 from pg_temp.dev_bodies(v_task) b
    where b->>'eventType' in ('development_status_changed', 'completed')
  ) then
    raise exception 'a merge on a blocked task was announced as done: %',
      array(select pg_temp.dev_bodies(v_task));
  end if;
  delete from net.http_capture;
end;
$$;

-- ── ordinary tasks keep their ordinary messages ─────────────────────────────
do $$
declare
  v_plain uuid := (select id from t_ids where name = 'plain');
  v_ws uuid := (select id from t_ids where name = 'ws');
  v_member uuid := (select id from t_ids where name = 'member');
  v_bodies jsonb[];
begin
  -- Even one that says it came from GitHub: without a development row it is
  -- not a Development Task.
  insert into public.task_events (task_id, workspace_id, actor_id, event_type, metadata)
  values
    (v_plain, v_ws, v_member, 'completed', jsonb_build_object('title', 'Write the changelog')),
    (v_plain, v_ws, v_member, 'completed',
      jsonb_build_object('title', 'Write the changelog', 'source', 'github'));
  v_bodies := array(select pg_temp.dev_bodies(v_plain));
  if coalesce(array_length(v_bodies, 1), 0) <> 2
     or v_bodies[1]->>'eventType' is distinct from 'completed'
     or v_bodies[2]->>'eventType' is distinct from 'completed'
     or v_bodies[1]->>'entityType' is distinct from 'task'
     or v_bodies[1] ? 'development' and v_bodies[1]->'development' <> 'null'::jsonb then
    raise exception 'an ordinary task completion changed: %', v_bodies;
  end if;
  delete from net.http_capture;
end;
$$;

-- ── cleanup ─────────────────────────────────────────────────────────────────
do $$
begin
  delete from public.workspaces where id = (select id from t_ids where name = 'ws');
  delete from auth.users where id in (
    select id from t_ids where name in ('owner', 'member'));
end;
$$;
