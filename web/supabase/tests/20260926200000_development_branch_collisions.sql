-- Manual verification for migration 20260926200000_development_branch_collisions.sql.
-- One branch is linked to at most one active Development Task; a finished
-- task's name can be reused only on purpose, and it keeps its history.
--
--   C1  an ACTIVE task has the name       -> new task numbered -02, never shared
--   C2  same, even when take-over is asked -> still numbered, holder untouched
--   C3  a FINISHED task has the name      -> numbered unless take-over is asked
--   C4  take-over of a finished task      -> exact name, old task released but
--                                            keeps branch, PR and completion
--   C5  GitHub events after the take-over -> reach the new task only; the old
--                                            task's own merged PR stays its own
--   C6  a branch with any other name       -> never adopted (exact match only)
--   C7  workspace B with the same name     -> never touched by A's take-over

begin;
create temp table t_ids (name text primary key, id uuid);
grant select on t_ids to public;

do $$
declare
  v_owner uuid := gen_random_uuid();
  v_owner_b uuid := gen_random_uuid();
  v_ws uuid;
  v_ws_b uuid;
begin
  insert into auth.users (id, email) values
    (v_owner, 'collide.owner@example.com'),
    (v_owner_b, 'collide.ownerb@example.com');
  insert into public.workspaces (name, owner_id, timezone)
    values ('Collisions A', v_owner, 'UTC') returning id into v_ws;
  insert into public.workspaces (name, owner_id, timezone)
    values ('Collisions B', v_owner_b, 'UTC') returning id into v_ws_b;
  update public.workspaces set development_enabled = true where id in (v_ws, v_ws_b);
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

  insert into t_ids values ('owner', v_owner), ('owner_b', v_owner_b),
    ('ws', v_ws), ('ws_b', v_ws_b),
    ('active', gen_random_uuid()), ('c1', gen_random_uuid()), ('c2', gen_random_uuid()),
    ('old', gen_random_uuid()), ('c3', gen_random_uuid()), ('c4', gen_random_uuid()),
    ('b1', gen_random_uuid());

  perform set_config('request.jwt.claims',
    json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform public.create_development_task((select id from t_ids where name = 'active'), v_ws,
    'Implement Google OAuth', null, null, v_owner, null, 'feature', 'feature/OT-1-google-oauth');
  perform public.create_development_task((select id from t_ids where name = 'old'), v_ws,
    'Session refresh', null, null, v_owner, null, 'feature', 'feature/OT-2-session-refresh');
  reset role;
  perform set_config('request.jwt.claims',
    json_build_object('sub', v_owner_b, 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform public.create_development_task((select id from t_ids where name = 'b1'), v_ws_b,
    'Session refresh in B', null, null, v_owner_b, null, 'feature', 'feature/OT-2-session-refresh');
  reset role;
  perform set_config('request.jwt.claims', '', true);
end;
$$;
commit;

create or replace function pg_temp.tid(p_name text)
returns uuid language sql as $$ select id from t_ids where name = p_name $$;

create or replace function pg_temp.dev(p_name text)
returns public.task_development language sql as $$
  select * from public.task_development where task_id = (select id from t_ids where name = p_name)
$$;

-- Since 20260928120000 a new task's name always carries its own OT number, so
-- creating tasks can no longer collide. The rule itself lives in
-- claim_development_branch_name(): make the task, then claim the name for it.
create or replace function pg_temp.create_as_owner(p_name text, p_branch text, p_take_over boolean)
returns text language plpgsql as $$
declare
  v_name text;
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', pg_temp.tid('owner'), 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform public.create_development_task(pg_temp.tid(p_name), pg_temp.tid('ws'),
    'Task ' || p_name, null, null, pg_temp.tid('owner'), null, 'feature', 'feature/' || p_name);
  reset role;
  perform set_config('request.jwt.claims', '', true);
  v_name := public.claim_development_branch_name(
    pg_temp.tid('ws'), p_branch, pg_temp.tid(p_name), p_take_over);
  update public.task_development set branch_name = v_name where task_id = pg_temp.tid(p_name);
  return v_name;
end;
$$;

-- The active task's branch exists; the old task's branch is merged through
-- its PR (which completes it) and then deleted, as GitHub usually does.
begin;
set local role service_role;
select public.apply_github_development_event('c-seen-1', jsonb_build_object('kind', 'branch',
  'installation_id', 11, 'repository_id', 22, 'branch', 'feature/OT-1-google-oauth'));
select public.apply_github_development_event('c-seen-2', jsonb_build_object('kind', 'branch',
  'installation_id', 11, 'repository_id', 22, 'branch', 'feature/OT-2-session-refresh'));
select public.apply_github_development_event('c-merge', jsonb_build_object('kind', 'pull_request',
  'installation_id', 11, 'repository_id', 22, 'branch', 'feature/OT-2-session-refresh',
  'pull_request', jsonb_build_object('id', 500, 'number', 5,
    'url', 'https://github.com/acme/ontask/pull/5', 'title', 'Session refresh',
    'state', 'closed', 'merged', true, 'base_branch', 'main',
    'created_at', '2026-09-26T09:00:00Z', 'closed_at', '2026-09-26T10:00:00Z',
    'merged_at', '2026-09-26T10:00:00Z', 'updated_at', '2026-09-26T10:00:00Z')));
select public.apply_github_development_event('c-del', jsonb_build_object('kind', 'branch_deleted',
  'installation_id', 11, 'repository_id', 22, 'branch', 'feature/OT-2-session-refresh'));
commit;

do $$
begin
  if (select status from public.workspace_tasks where id = pg_temp.tid('old')) is distinct from 'completed' then
    raise exception 'setup: the old task should be completed by its merged PR';
  end if;
end;
$$;

-- ── C1 / C2: an active task's branch is never shared ────────────────────────
do $$
declare
  v_name text;
begin
  v_name := pg_temp.create_as_owner('c1', 'feature/OT-1-google-oauth', false);
  if v_name is distinct from 'feature/OT-1-google-oauth-02' then
    raise exception 'C1: expected a numbered name, got %', v_name;
  end if;
  v_name := pg_temp.create_as_owner('c2', 'feature/OT-1-google-oauth', true);
  if v_name is distinct from 'feature/OT-1-google-oauth-03' then
    raise exception 'C2: take-over of an ACTIVE task must still number, got %', v_name;
  end if;
  if (pg_temp.dev('active')).branch_name is distinct from 'feature/OT-1-google-oauth'
     or (pg_temp.dev('active')).branch_released_at is not null then
    raise exception 'C2: the active task lost its branch: %', row_to_json(pg_temp.dev('active'));
  end if;
end;
$$;

-- ── C3: a finished task's name is numbered unless reuse is asked for ────────
do $$
declare
  v_name text;
begin
  v_name := pg_temp.create_as_owner('c3', 'feature/OT-2-session-refresh', false);
  if v_name is distinct from 'feature/OT-2-session-refresh-02' then
    raise exception 'C3: expected a numbered name, got %', v_name;
  end if;
  if (pg_temp.dev('old')).branch_released_at is not null then
    raise exception 'C3: the finished task was released without being asked';
  end if;
end;
$$;

-- ── C4: reuse on purpose ────────────────────────────────────────────────────
do $$
declare
  v_name text;
  v_old public.task_development%rowtype := pg_temp.dev('old');
begin
  v_name := pg_temp.create_as_owner('c4', 'feature/OT-2-session-refresh', true);
  if v_name is distinct from 'feature/OT-2-session-refresh' then
    raise exception 'C4: take-over of a finished task should give the exact name, got %', v_name;
  end if;
  v_old := pg_temp.dev('old');
  if v_old.branch_released_at is null then
    raise exception 'C4: the finished task was not released';
  end if;
  -- History kept.
  if v_old.branch_name is distinct from 'feature/OT-2-session-refresh'
     or v_old.pr_number is distinct from 5 or v_old.tracking_status is distinct from 'merged' then
    raise exception 'C4: the finished task lost its history: %', row_to_json(v_old);
  end if;
  if (select status from public.workspace_tasks where id = pg_temp.tid('old')) is distinct from 'completed' then
    raise exception 'C4: the finished task is no longer completed';
  end if;
  -- Still exactly one holder of the name.
  if (select count(*) from public.task_development
      where workspace_id = pg_temp.tid('ws') and branch_name = 'feature/OT-2-session-refresh'
        and branch_released_at is null) <> 1 then
    raise exception 'C4: the branch is held by more than one task';
  end if;
end;
$$;

-- A second holder can't be written around the functions either.
do $$
begin
  begin
    update public.task_development set branch_released_at = null where task_id = pg_temp.tid('old');
    raise exception 'C4: two tasks could hold the same branch';
  exception when unique_violation then
    null;
  end;
end;
$$;

-- ── C5 / C6 / C7: GitHub events after the take-over ────────────────────────
begin;
set local role service_role;
-- The developer pushes the reused name again, and renames some other branch
-- to a name no task has.
select public.apply_github_development_event('c-again', jsonb_build_object('kind', 'branch',
  'installation_id', 11, 'repository_id', 22, 'branch', 'feature/OT-2-session-refresh'));
select public.apply_github_development_event('c-other', jsonb_build_object('kind', 'branch',
  'installation_id', 11, 'repository_id', 22, 'branch', 'my-existing-branch'));
-- The old task's merged PR is edited on GitHub (a late delivery).
select public.apply_github_development_event('c-late', jsonb_build_object('kind', 'pull_request',
  'installation_id', 11, 'repository_id', 22, 'branch', 'feature/OT-2-session-refresh',
  'pull_request', jsonb_build_object('id', 500, 'number', 5,
    'url', 'https://github.com/acme/ontask/pull/5', 'title', 'Session refresh (edited)',
    'state', 'closed', 'merged', true, 'base_branch', 'main',
    'created_at', '2026-09-26T09:00:00Z', 'closed_at', '2026-09-26T10:00:00Z',
    'merged_at', '2026-09-26T10:00:00Z', 'updated_at', '2026-09-26T11:00:00Z')));
-- A new PR from the reused branch.
select public.apply_github_development_event('c-new-pr', jsonb_build_object('kind', 'pull_request',
  'installation_id', 11, 'repository_id', 22, 'branch', 'feature/OT-2-session-refresh',
  'pull_request', jsonb_build_object('id', 600, 'number', 6,
    'url', 'https://github.com/acme/ontask/pull/6', 'title', 'Session refresh v2',
    'state', 'open', 'merged', false, 'base_branch', 'main',
    'created_at', '2026-09-26T12:00:00Z', 'updated_at', '2026-09-26T12:00:00Z')));
commit;

do $$
declare
  v_new public.task_development%rowtype := pg_temp.dev('c4');
  v_old public.task_development%rowtype := pg_temp.dev('old');
  v_b public.task_development%rowtype := pg_temp.dev('b1');
begin
  if v_new.branch_detected_at is null or v_new.tracking_status is distinct from 'in_review'
     or v_new.pr_id is distinct from 600::bigint then
    raise exception 'C5: the new task did not get its branch and PR: %', row_to_json(v_new);
  end if;
  if v_old.pr_id is distinct from 500::bigint or v_old.tracking_status is distinct from 'merged'
     or v_old.branch_deleted_at is null then
    raise exception 'C5: the old task was changed by the new task''s events: %', row_to_json(v_old);
  end if;
  if (select status from public.workspace_tasks where id = pg_temp.tid('old')) is distinct from 'completed' then
    raise exception 'C5: the old task regressed';
  end if;
  if exists (select 1 from public.task_events where task_id = pg_temp.tid('old')
             and event_type in ('development_branch_detected', 'development_pr_opened',
                                'development_branch_restored')
             and created_at > (select min(created_at) from public.task_events
                               where task_id = pg_temp.tid('c4'))) then
    raise exception 'C5: the old task got activity for the new task''s work';
  end if;
  -- C6: nothing adopted a branch with another name.
  if exists (select 1 from public.task_development where branch_name = 'my-existing-branch') then
    raise exception 'C6: a differently named branch was adopted';
  end if;
  -- C7: workspace B's task with the same name is untouched.
  if v_b.branch_released_at is not null or v_b.branch_detected_at is not null then
    raise exception 'C7: workspace B was touched by A: %', row_to_json(v_b);
  end if;
end;
$$;

do $$
begin
  raise notice 'development branch collisions: all checks passed';
end;
$$;

-- ── cleanup ─────────────────────────────────────────────────────────────────
do $$
begin
  delete from public.workspaces where id in (pg_temp.tid('ws'), pg_temp.tid('ws_b'));
  delete from auth.users where id in (select id from t_ids where name in ('owner', 'owner_b'));
end;
$$;
