-- Manual verification for migration 20260926190000_development_needs_attention.sql.
-- GitHub edge cases, end to end through apply_github_development_event(): the
-- task state, the Activity events, the assignee's notifications and what the
-- Slack trigger would post (net.http_capture, as in the PGlite harness).
--
--   A1  branch deleted before any PR       -> Needs Attention, then restored
--   A2  branch deleted while its PR is open -> still In Review; merge completes
--   A3  branch deleted after the merge      -> stays Completed, nothing sent
--   A4  PR closed without merging           -> Needs Attention, never Completed
--   repository access removed -> connection flagged, tasks untouched
--   duplicates (same delivery, new delivery, reconciliation) -> sent once
--   workspace B (same branch name, other repository) never touched by A
--   the reconciliation queue only offers tasks GitHub can still move

begin;
create temp table t_ids (name text primary key, id uuid);
grant select on t_ids to public;

do $$
declare
  v_owner uuid := gen_random_uuid();
  v_member uuid := gen_random_uuid();
  v_owner_b uuid := gen_random_uuid();
  v_ws uuid;
  v_ws_b uuid;
begin
  insert into auth.users (id, email) values
    (v_owner, 'attn.owner@example.com'),
    (v_member, 'attn.member@example.com'),
    (v_owner_b, 'attn.ownerb@example.com');
  insert into public.workspaces (name, owner_id, timezone)
    values ('Attention A', v_owner, 'UTC') returning id into v_ws;
  insert into public.workspaces (name, owner_id, timezone)
    values ('Attention B', v_owner_b, 'UTC') returning id into v_ws_b;
  insert into public.workspace_members (workspace_id, user_id, role)
    values (v_ws, v_member, 'member');
  update public.workspaces set development_enabled = true where id in (v_ws, v_ws_b);

  insert into public.workspace_slack_connections (
    workspace_id, slack_team_id, slack_team_name, bot_access_token, channel_id, channel_name
  ) values
    (v_ws, 'T1', 'Acme', 'xoxb-a', 'C1', 'dev'),
    (v_ws_b, 'T2', 'Beta', 'xoxb-b', 'C2', 'dev');
  insert into public.workspace_github_connections (
    workspace_id, installation_id, repository_id, repository_full_name, status, connected_by
  ) values
    (v_ws, 11, 22, 'acme/ontask', 'connected', v_owner),
    (v_ws_b, 33, 44, 'beta/app', 'connected', v_owner_b);
  insert into public.workspace_github_repositories (
    workspace_id, installation_id, repository_id, repository_full_name, repository_url, added_by
  ) values
    (v_ws, 11, 22, 'acme/ontask', 'https://github.com/acme/ontask', v_owner),
    (v_ws_b, 33, 44, 'beta/app', 'https://github.com/beta/app', v_owner_b);

  insert into t_ids values ('owner', v_owner), ('member', v_member), ('owner_b', v_owner_b),
    ('ws', v_ws), ('ws_b', v_ws_b),
    ('a1', gen_random_uuid()), ('a2', gen_random_uuid()), ('a3', gen_random_uuid()),
    ('a4', gen_random_uuid()), ('b1', gen_random_uuid()), ('goal', gen_random_uuid());

  insert into public.goals (id, workspace_id, name, created_by)
    values ((select id from t_ids where name = 'goal'), v_ws, 'Auth v2', v_owner);

  perform set_config('request.jwt.claims',
    json_build_object('sub', v_member, 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform public.create_development_task((select id from t_ids where name = 'a1'), v_ws,
    'Implement Google OAuth', null, (select id from t_ids where name = 'goal'), v_member,
    'high', 'feature', 'feature/OT-1-google-oauth');
  perform public.create_development_task((select id from t_ids where name = 'a2'), v_ws,
    'Session refresh', null, null, v_member, null, 'feature', 'feature/OT-2-session-refresh');
  perform public.create_development_task((select id from t_ids where name = 'a3'), v_ws,
    'Fix login redirect', null, null, v_member, null, 'bug', 'fix/OT-3-login-redirect');
  perform public.create_development_task((select id from t_ids where name = 'a4'), v_ws,
    'Password rules', null, null, v_member, null, 'feature', 'feature/OT-4-password-rules');
  reset role;
  perform set_config('request.jwt.claims',
    json_build_object('sub', v_owner_b, 'role', 'authenticated')::text, true);
  set local role authenticated;
  -- Same branch name as A1, in another workspace and repository.
  perform public.create_development_task((select id from t_ids where name = 'b1'), v_ws_b,
    'Google OAuth for B', null, null, v_owner_b, null, 'feature', 'feature/OT-1-google-oauth');
  reset role;
  perform set_config('request.jwt.claims', '', true);
end;
$$;
commit;

create or replace function pg_temp.dev_bodies(p_task uuid)
returns setof jsonb language sql as $$
  select body from net.http_capture
  where body->>'taskId' = p_task::text order by id
$$;

create or replace function pg_temp.tid(p_name text)
returns uuid language sql as $$ select id from t_ids where name = p_name $$;

create or replace function pg_temp.branch_event(p_kind text, p_branch text,
  p_installation bigint default 11, p_repository bigint default 22)
returns jsonb language sql as $$
  select jsonb_build_object('kind', p_kind, 'installation_id', p_installation,
    'repository_id', p_repository, 'branch', p_branch)
$$;

create or replace function pg_temp.pr_event(p_branch text, p_id bigint, p_number int,
  p_state text, p_merged boolean, p_updated text)
returns jsonb language sql as $$
  select jsonb_build_object('kind', 'pull_request', 'installation_id', 11,
    'repository_id', 22, 'branch', p_branch, 'pull_request', jsonb_build_object(
      'id', p_id, 'number', p_number,
      'url', 'https://github.com/acme/ontask/pull/' || p_number,
      'title', 'PR ' || p_number, 'state', p_state, 'merged', p_merged,
      'base_branch', 'main', 'created_at', '2026-09-26T10:00:00Z',
      'closed_at', case when p_state = 'closed' then p_updated end,
      'merged_at', case when p_merged then p_updated end,
      'updated_at', p_updated))
$$;

create or replace function pg_temp.events(p_task uuid, p_type text)
returns bigint language sql as $$
  select count(*) from public.task_events where task_id = p_task and event_type = p_type
$$;

-- Every branch appears on GitHub (A's and B's).
begin;
set local role service_role;
select public.apply_github_development_event('seen-1', pg_temp.branch_event('branch', 'feature/OT-1-google-oauth'));
select public.apply_github_development_event('seen-2', pg_temp.branch_event('branch', 'feature/OT-2-session-refresh'));
select public.apply_github_development_event('seen-3', pg_temp.branch_event('branch', 'fix/OT-3-login-redirect'));
select public.apply_github_development_event('seen-4', pg_temp.branch_event('branch', 'feature/OT-4-password-rules'));
select public.apply_github_development_event('seen-b', pg_temp.branch_event('branch', 'feature/OT-1-google-oauth', 33, 44));
commit;
delete from net.http_capture;
delete from public.notifications where notification_type = 'development_branch_detected';

-- ── the reconciliation queue ────────────────────────────────────────────────
do $$
declare
  v_listed uuid[] := array(select task_id from public.list_development_tasks_to_reconcile(100));
begin
  if not (v_listed @> array[pg_temp.tid('a1'), pg_temp.tid('a2'), pg_temp.tid('a3'),
      pg_temp.tid('a4'), pg_temp.tid('b1')]) then
    raise exception 'active tasks missing from the reconcile queue: %', v_listed;
  end if;
  if (select installation_id from public.list_development_tasks_to_reconcile(100)
      where task_id = pg_temp.tid('b1')) is distinct from 33::bigint then
    raise exception 'B''s task must be checked through B''s own installation';
  end if;
  -- A task someone just checked is not offered again for 30 minutes.
  perform public.claim_development_reconcile(pg_temp.tid('a2'));
  if pg_temp.tid('a2') = any(array(select task_id from public.list_development_tasks_to_reconcile(100))) then
    raise exception 'a task checked just now was offered again';
  end if;
  update public.task_development set last_reconciled_at = null where task_id = pg_temp.tid('a2');
  -- And the limit is a limit.
  if (select count(*) from public.list_development_tasks_to_reconcile(2)) <> 2 then
    raise exception 'the reconcile queue ignored its limit';
  end if;
end;
$$;

-- The queue is service-role only.
do $$
begin
  begin
    set local role authenticated;
    perform public.list_development_tasks_to_reconcile(10);
    raise exception 'authenticated could read the reconcile queue';
  exception when insufficient_privilege then
    null;
  end;
  reset role;
end;
$$;

-- ── A1: branch deleted before any PR -> Needs Attention ─────────────────────
begin;
set local role service_role;
-- The delete webhook, its retry, the push that also reports the deletion, and
-- reconciliation noticing it too.
select public.apply_github_development_event('del-1', pg_temp.branch_event('branch_deleted', 'feature/OT-1-google-oauth'));
select public.apply_github_development_event('del-1', pg_temp.branch_event('branch_deleted', 'feature/OT-1-google-oauth'));
select public.apply_github_development_event('del-2', pg_temp.branch_event('branch_deleted', 'feature/OT-1-google-oauth'));
select public.apply_github_development_event(null, pg_temp.branch_event('branch_deleted', 'feature/OT-1-google-oauth'));
commit;

do $$
declare
  v_task uuid := pg_temp.tid('a1');
  v_member uuid := pg_temp.tid('member');
  v_bodies jsonb[] := array(select pg_temp.dev_bodies(v_task));
  v_dev public.task_development%rowtype;
begin
  select * into v_dev from public.task_development where task_id = v_task;
  if v_dev.branch_deleted_at is null or v_dev.tracking_status <> 'branch_detected' then
    raise exception 'A1: deletion not recorded: %', row_to_json(v_dev);
  end if;
  if not exists (select 1 from public.workspace_tasks where id = v_task
                 and status not in ('completed', 'skipped')) then
    raise exception 'A1: the task was deleted or finished by a branch deletion';
  end if;
  if pg_temp.events(v_task, 'development_branch_deleted') <> 1 then
    raise exception 'A1: expected one branch_deleted event, got %',
      pg_temp.events(v_task, 'development_branch_deleted');
  end if;
  if (select goal_id from public.task_events where task_id = v_task
      and event_type = 'development_branch_deleted') is distinct from pg_temp.tid('goal') then
    raise exception 'A1: the event lost its Goal';
  end if;
  if (select count(*) from public.notifications where entity_id = v_task
      and notification_type = 'development_needs_attention' and user_id = v_member) <> 1 then
    raise exception 'A1: expected one Needs Attention notification for the assignee';
  end if;
  if coalesce(array_length(v_bodies, 1), 0) <> 1
     or v_bodies[1]->>'eventType' is distinct from 'development_status_changed'
     or v_bodies[1]->'development'->>'status' is distinct from 'needs_attention'
     or v_bodies[1]->'development'->>'attentionReason' is distinct from 'branch_deleted'
     or v_bodies[1]->'development'->>'branch' is distinct from 'feature/OT-1-google-oauth'
     or v_bodies[1]->'development'->'prUrl' is distinct from 'null'::jsonb
     or v_bodies[1]->>'goalName' is distinct from 'Auth v2'
     or v_bodies[1]->'recipientUserIds' is distinct from jsonb_build_array(v_member) then
    raise exception 'A1: expected one Needs Attention Slack message, got %', v_bodies;
  end if;

  -- Workspace B's task with the same branch name is untouched.
  if (select branch_deleted_at from public.task_development where task_id = pg_temp.tid('b1')) is not null
     or pg_temp.events(pg_temp.tid('b1'), 'development_branch_deleted') <> 0
     or exists (select 1 from pg_temp.dev_bodies(pg_temp.tid('b1'))) then
    raise exception 'A1: a deletion in A''s repository reached workspace B';
  end if;
  delete from net.http_capture;
end;
$$;

-- B's own deletion reaches only B.
begin;
set local role service_role;
select public.apply_github_development_event('del-b', pg_temp.branch_event('branch_deleted', 'feature/OT-1-google-oauth', 33, 44));
commit;

do $$
declare
  v_b jsonb[] := array(select pg_temp.dev_bodies(pg_temp.tid('b1')));
begin
  if coalesce(array_length(v_b, 1), 0) <> 1
     or v_b[1]->>'workspaceId' is distinct from pg_temp.tid('ws_b')::text
     or v_b[1]->'development'->>'repository' is distinct from 'beta/app' then
    raise exception 'B: expected one Needs Attention message for B only, got %', v_b;
  end if;
  if pg_temp.events(pg_temp.tid('a1'), 'development_branch_deleted') <> 1
     or exists (select 1 from pg_temp.dev_bodies(pg_temp.tid('a1'))) then
    raise exception 'B: a deletion in B''s repository reached workspace A';
  end if;
  delete from net.http_capture;
end;
$$;

-- ── A1: the branch is pushed again -> back In Development, once ────────────
begin;
set local role service_role;
select public.apply_github_development_event('back-1', pg_temp.branch_event('branch', 'feature/OT-1-google-oauth'));
select public.apply_github_development_event('back-2', pg_temp.branch_event('branch', 'feature/OT-1-google-oauth'));
select public.apply_github_development_event(null, pg_temp.branch_event('branch', 'feature/OT-1-google-oauth'));
commit;

do $$
declare
  v_task uuid := pg_temp.tid('a1');
  v_bodies jsonb[] := array(select pg_temp.dev_bodies(v_task));
begin
  if (select branch_deleted_at from public.task_development where task_id = v_task) is not null then
    raise exception 'A1: the restored branch is still marked deleted';
  end if;
  if pg_temp.events(v_task, 'development_branch_restored') <> 1 then
    raise exception 'A1: expected one branch_restored event';
  end if;
  if coalesce(array_length(v_bodies, 1), 0) <> 1
     or v_bodies[1]->'development'->>'status' is distinct from 'in_development' then
    raise exception 'A1: expected one In Development message on restore, got %', v_bodies;
  end if;
  delete from net.http_capture;
end;
$$;

-- Deleted a second time: a real new change, announced again (once).
begin;
set local role service_role;
select public.apply_github_development_event('del-3', pg_temp.branch_event('branch_deleted', 'feature/OT-1-google-oauth'));
select public.apply_github_development_event('del-4', pg_temp.branch_event('branch_deleted', 'feature/OT-1-google-oauth'));
commit;

do $$
declare
  v_bodies jsonb[] := array(select pg_temp.dev_bodies(pg_temp.tid('a1')));
begin
  if coalesce(array_length(v_bodies, 1), 0) <> 1
     or v_bodies[1]->'development'->>'status' is distinct from 'needs_attention' then
    raise exception 'A1: second deletion should be announced once, got %', v_bodies;
  end if;
  delete from net.http_capture;
end;
$$;

-- ── A2: branch deleted while its PR is open -> still In Review ─────────────
begin;
set local role service_role;
select public.apply_github_development_event('a2-open',
  pg_temp.pr_event('feature/OT-2-session-refresh', 902, 150, 'open', false, '2026-09-26T11:00:00Z'));
commit;
delete from net.http_capture;
begin;
set local role service_role;
select public.apply_github_development_event('a2-del', pg_temp.branch_event('branch_deleted', 'feature/OT-2-session-refresh'));
select public.apply_github_development_event(null, pg_temp.branch_event('branch_deleted', 'feature/OT-2-session-refresh'));
-- Reconciliation still sees the open PR.
select public.apply_github_development_event(null,
  pg_temp.pr_event('feature/OT-2-session-refresh', 902, 150, 'open', false, '2026-09-26T11:00:00Z'));
commit;

do $$
declare
  v_task uuid := pg_temp.tid('a2');
  v_dev public.task_development%rowtype;
begin
  select * into v_dev from public.task_development where task_id = v_task;
  if v_dev.tracking_status <> 'in_review' or v_dev.pr_state <> 'open' then
    raise exception 'A2: deleting the branch moved the PR out of review: %', row_to_json(v_dev);
  end if;
  if pg_temp.events(v_task, 'development_branch_deleted') <> 0
     or exists (select 1 from pg_temp.dev_bodies(v_task))
     or exists (select 1 from public.notifications where entity_id = v_task
                and notification_type = 'development_needs_attention') then
    raise exception 'A2: a branch deleted under an open PR raised Needs Attention';
  end if;
end;
$$;

begin;
set local role service_role;
select public.apply_github_development_event('a2-merge',
  pg_temp.pr_event('feature/OT-2-session-refresh', 902, 150, 'closed', true, '2026-09-26T12:00:00Z'));
commit;

do $$
declare
  v_task uuid := pg_temp.tid('a2');
  v_bodies jsonb[] := array(select pg_temp.dev_bodies(v_task));
begin
  if (select status from public.workspace_tasks where id = v_task) <> 'completed' then
    raise exception 'A2: the merged PR did not complete the task';
  end if;
  if coalesce(array_length(v_bodies, 1), 0) <> 1
     or v_bodies[1]->'development'->>'status' is distinct from 'completed' then
    raise exception 'A2: expected one Completed message, got %', v_bodies;
  end if;
  delete from net.http_capture;
end;
$$;

-- ── A3: merged, then the branch is deleted -> stays Completed ──────────────
begin;
set local role service_role;
select public.apply_github_development_event('a3-open',
  pg_temp.pr_event('fix/OT-3-login-redirect', 903, 160, 'open', false, '2026-09-26T11:00:00Z'));
select public.apply_github_development_event('a3-merge',
  pg_temp.pr_event('fix/OT-3-login-redirect', 903, 160, 'closed', true, '2026-09-26T12:00:00Z'));
commit;
delete from net.http_capture;
begin;
set local role service_role;
-- GitHub's "delete branch after merge", its push twin, and reconciliation.
select public.apply_github_development_event('a3-del', pg_temp.branch_event('branch_deleted', 'fix/OT-3-login-redirect'));
select public.apply_github_development_event('a3-del-push', pg_temp.branch_event('branch_deleted', 'fix/OT-3-login-redirect'));
select public.apply_github_development_event(null,
  pg_temp.pr_event('fix/OT-3-login-redirect', 903, 160, 'closed', true, '2026-09-26T12:00:00Z'));
commit;

do $$
declare
  v_task uuid := pg_temp.tid('a3');
  v_dev public.task_development%rowtype;
begin
  select * into v_dev from public.task_development where task_id = v_task;
  if (select status from public.workspace_tasks where id = v_task) <> 'completed'
     or v_dev.tracking_status <> 'merged' or v_dev.pr_state <> 'merged' then
    raise exception 'A3: a branch deleted after the merge undid Completed: %', row_to_json(v_dev);
  end if;
  if pg_temp.events(v_task, 'development_branch_deleted') <> 0
     or pg_temp.events(v_task, 'completed') <> 1
     or exists (select 1 from pg_temp.dev_bodies(v_task)) then
    raise exception 'A3: deleting a merged branch wrote events or messages: %',
      array(select pg_temp.dev_bodies(v_task));
  end if;
end;
$$;

-- ── A4: PR closed without merging -> Needs Attention, not Completed ────────
begin;
set local role service_role;
select public.apply_github_development_event('a4-open',
  pg_temp.pr_event('feature/OT-4-password-rules', 904, 170, 'open', false, '2026-09-26T11:00:00Z'));
commit;
delete from net.http_capture;
begin;
set local role service_role;
select public.apply_github_development_event('a4-close',
  pg_temp.pr_event('feature/OT-4-password-rules', 904, 170, 'closed', false, '2026-09-26T12:00:00Z'));
-- Replayed, reconciled, and an older closed PR from the same branch showing up.
select public.apply_github_development_event('a4-close',
  pg_temp.pr_event('feature/OT-4-password-rules', 904, 170, 'closed', false, '2026-09-26T12:00:00Z'));
select public.apply_github_development_event(null,
  pg_temp.pr_event('feature/OT-4-password-rules', 904, 170, 'closed', false, '2026-09-26T12:00:00Z'));
select public.apply_github_development_event('a4-other',
  pg_temp.pr_event('feature/OT-4-password-rules', 899, 120, 'closed', false, '2026-09-26T12:30:00Z'));
-- The branch goes too: still the same Needs Attention, nothing new.
select public.apply_github_development_event('a4-del', pg_temp.branch_event('branch_deleted', 'feature/OT-4-password-rules'));
commit;

do $$
declare
  v_task uuid := pg_temp.tid('a4');
  v_bodies jsonb[] := array(select pg_temp.dev_bodies(v_task));
  v_dev public.task_development%rowtype;
begin
  select * into v_dev from public.task_development where task_id = v_task;
  if (select status from public.workspace_tasks where id = v_task) = 'completed' then
    raise exception 'A4: a PR closed without merging completed the task';
  end if;
  if v_dev.tracking_status <> 'pr_closed' or v_dev.pr_id <> 904 then
    raise exception 'A4: unexpected tracking after close: %', row_to_json(v_dev);
  end if;
  if pg_temp.events(v_task, 'development_pr_closed') <> 1
     or pg_temp.events(v_task, 'development_branch_deleted') <> 0 then
    raise exception 'A4: duplicate events after close';
  end if;
  if (select count(*) from public.notifications where entity_id = v_task
      and notification_type = 'development_needs_attention') <> 1 then
    raise exception 'A4: expected one Needs Attention notification';
  end if;
  if coalesce(array_length(v_bodies, 1), 0) <> 1
     or v_bodies[1]->'development'->>'status' is distinct from 'needs_attention'
     or v_bodies[1]->'development'->>'attentionReason' is distinct from 'pr_closed'
     or v_bodies[1]->'development'->>'prUrl' is distinct from 'https://github.com/acme/ontask/pull/170' then
    raise exception 'A4: expected one Needs Attention (PR closed) message, got %', v_bodies;
  end if;
  delete from net.http_capture;
end;
$$;

-- A new PR from the (re-pushed) branch: In Review again, once.
begin;
set local role service_role;
select public.apply_github_development_event('a4-new',
  pg_temp.pr_event('feature/OT-4-password-rules', 1000, 171, 'open', false, '2026-09-26T13:00:00Z'));
select public.apply_github_development_event('a4-new-2',
  pg_temp.pr_event('feature/OT-4-password-rules', 1000, 171, 'open', false, '2026-09-26T13:05:00Z'));
commit;

do $$
declare
  v_task uuid := pg_temp.tid('a4');
  v_bodies jsonb[] := array(select pg_temp.dev_bodies(v_task));
  v_dev public.task_development%rowtype;
begin
  select * into v_dev from public.task_development where task_id = v_task;
  if v_dev.tracking_status <> 'in_review' or v_dev.pr_id <> 1000
     or v_dev.branch_deleted_at is not null then
    raise exception 'A4: the new PR did not take over: %', row_to_json(v_dev);
  end if;
  if coalesce(array_length(v_bodies, 1), 0) <> 1
     or v_bodies[1]->'development'->>'status' is distinct from 'in_review' then
    raise exception 'A4: expected one In Review message for the new PR, got %', v_bodies;
  end if;
  delete from net.http_capture;
end;
$$;

-- ── repository access removed -> flagged on the connection, tasks kept ─────
do $$
declare
  v_before jsonb := (select jsonb_agg(jsonb_build_object('id', t.id, 'status', t.status) order by t.id)
    from public.workspace_tasks t where t.workspace_id = pg_temp.tid('ws'));
begin
  set local role service_role;
  -- How reconciliation reports a repository the installation can't reach.
  perform public.apply_github_development_event(null, jsonb_build_object(
    'kind', 'repositories_removed', 'installation_id', 11, 'repository_ids', jsonb_build_array(22)));
  reset role;

  if (select status from public.workspace_github_connections where workspace_id = pg_temp.tid('ws'))
     is distinct from 'repository_access_lost' then
    raise exception 'repository access loss was not recorded';
  end if;
  if (select status from public.workspace_github_connections where workspace_id = pg_temp.tid('ws_b'))
     is distinct from 'connected' then
    raise exception 'A''s repository access loss reached workspace B';
  end if;
  if (select jsonb_agg(jsonb_build_object('id', t.id, 'status', t.status) order by t.id)
      from public.workspace_tasks t where t.workspace_id = pg_temp.tid('ws')) is distinct from v_before then
    raise exception 'losing repository access changed or deleted tasks';
  end if;
  if exists (select 1 from net.http_capture) then
    raise exception 'losing repository access sent per-task messages';
  end if;
  -- The repository is still asked about, so access given back is noticed.

  set local role service_role;
  perform public.apply_github_development_event('add-back', jsonb_build_object(
    'kind', 'repositories_added', 'installation_id', 11, 'repository_ids', jsonb_build_array(22)));
  reset role;
  if (select status from public.workspace_github_connections where workspace_id = pg_temp.tid('ws'))
     is distinct from 'connected' then
    raise exception 'restored repository access was not recorded';
  end if;
end;
$$;

do $$
begin
  raise notice 'development needs attention: all checks passed';
end;
$$;

-- ── cleanup ─────────────────────────────────────────────────────────────────
do $$
begin
  delete from public.workspaces where id in (pg_temp.tid('ws'), pg_temp.tid('ws_b'));
  delete from auth.users where id in (
    select id from t_ids where name in ('owner', 'member', 'owner_b'));
end;
$$;
