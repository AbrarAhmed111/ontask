-- Manual verification for migration 20260927120000_development_clear_completed.sql.
-- "Clear completed" on the Development board hides finished Development Tasks
-- from the board only.
--
--   K1  finished tasks (completed, skipped) are marked, active ones are not
--   K2  the task row itself is untouched (still in its Goal: no
--       workspace_tasks.completed_cleared_at)
--   K3  another workspace's finished task is never touched
--   K4  clearing again marks nothing
--   K5  reopening a cleared task resets the mark; finishing it again leaves
--       it on the board
--   K6  a non-member, or a workspace with the module off, is refused
--   K7  members can't set the mark directly

begin;
create temp table t_ids (name text primary key, id uuid);
grant select on t_ids to public;

do $$
declare
  v_owner uuid := gen_random_uuid();
  v_owner_b uuid := gen_random_uuid();
  v_outsider uuid := gen_random_uuid();
  v_ws uuid;
  v_ws_b uuid;
  v_goal uuid;
begin
  insert into auth.users (id, email) values
    (v_owner, 'clear.owner@example.com'),
    (v_owner_b, 'clear.ownerb@example.com'),
    (v_outsider, 'clear.outsider@example.com');
  insert into public.workspaces (name, owner_id, timezone)
    values ('Clear A', v_owner, 'UTC') returning id into v_ws;
  insert into public.workspaces (name, owner_id, timezone)
    values ('Clear B', v_owner_b, 'UTC') returning id into v_ws_b;
  update public.workspaces set development_enabled = true where id in (v_ws, v_ws_b);
  insert into public.goals (workspace_id, name, created_by)
    values (v_ws, 'Launch', v_owner) returning id into v_goal;

  insert into t_ids values ('owner', v_owner), ('owner_b', v_owner_b),
    ('outsider', v_outsider), ('ws', v_ws), ('ws_b', v_ws_b), ('goal', v_goal),
    ('done', gen_random_uuid()), ('skipped', gen_random_uuid()),
    ('active', gen_random_uuid()), ('b_done', gen_random_uuid());

  perform set_config('request.jwt.claims',
    json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform public.create_development_task((select id from t_ids where name = 'done'), v_ws,
    'Google OAuth', null, v_goal, v_owner, null, 'feature', 'feature/google-oauth');
  perform public.create_development_task((select id from t_ids where name = 'skipped'), v_ws,
    'Old idea', null, null, v_owner, null, 'feature', 'feature/old-idea');
  perform public.create_development_task((select id from t_ids where name = 'active'), v_ws,
    'Session refresh', null, null, v_owner, null, 'feature', 'feature/session-refresh');
  reset role;
  perform set_config('request.jwt.claims',
    json_build_object('sub', v_owner_b, 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform public.create_development_task((select id from t_ids where name = 'b_done'), v_ws_b,
    'Other workspace', null, null, v_owner_b, null, 'feature', 'feature/other');
  reset role;
  perform set_config('request.jwt.claims', '', true);

  -- Finish tasks as the database owner (the timer RPCs are tested elsewhere).
  perform set_config('ontask.timer_write', 'on', true);
  update public.workspace_tasks set status = 'completed', completed_at = now()
    where id in ((select id from t_ids where name = 'done'), (select id from t_ids where name = 'b_done'));
  update public.workspace_tasks set status = 'skipped', completed_at = now()
    where id = (select id from t_ids where name = 'skipped');
  perform set_config('ontask.timer_write', 'off', true);
end;
$$;

create or replace function pg_temp.tid(p_name text)
returns uuid language sql as $$ select id from t_ids where name = p_name $$;

create or replace function pg_temp.cleared(p_name text)
returns timestamptz language sql as $$
  select completed_cleared_at from public.task_development where task_id = pg_temp.tid(p_name)
$$;

create or replace function pg_temp.clear_as(p_user text, p_ws text)
returns integer language plpgsql as $$
declare
  v_count integer;
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', pg_temp.tid(p_user), 'role', 'authenticated')::text, true);
  set local role authenticated;
  v_count := public.clear_completed_development_tasks(pg_temp.tid(p_ws));
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return v_count;
exception when others then
  reset role;
  perform set_config('request.jwt.claims', '', true);
  raise;
end;
$$;

do $$
declare
  v_count integer;
  v_failed boolean;
begin
  -- K1
  v_count := pg_temp.clear_as('owner', 'ws');
  if v_count is distinct from 2 then
    raise exception 'K1 failed: expected 2 cleared, got %', v_count;
  end if;
  if pg_temp.cleared('done') is null or pg_temp.cleared('skipped') is null then
    raise exception 'K1 failed: finished tasks not marked';
  end if;
  if pg_temp.cleared('active') is not null then
    raise exception 'K1 failed: active task marked';
  end if;

  -- K2
  if (select completed_cleared_at from public.workspace_tasks where id = pg_temp.tid('done')) is not null
     or (select goal_id from public.workspace_tasks where id = pg_temp.tid('done'))
        is distinct from pg_temp.tid('goal') then
    raise exception 'K2 failed: the task row changed';
  end if;

  -- K3
  if pg_temp.cleared('b_done') is not null then
    raise exception 'K3 failed: another workspace was cleared';
  end if;

  -- K4
  v_count := pg_temp.clear_as('owner', 'ws');
  if v_count is distinct from 0 then
    raise exception 'K4 failed: expected 0, got %', v_count;
  end if;

  -- K5
  perform set_config('request.jwt.claims',
    json_build_object('sub', pg_temp.tid('owner'), 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform public.reopen_workspace_task(pg_temp.tid('done'));
  reset role;
  perform set_config('request.jwt.claims', '', true);
  if pg_temp.cleared('done') is not null then
    raise exception 'K5 failed: reopening kept the mark';
  end if;
  if pg_temp.cleared('skipped') is null then
    raise exception 'K5 failed: reopening one task reset another';
  end if;
  perform set_config('ontask.timer_write', 'on', true);
  update public.workspace_tasks set status = 'completed', completed_at = now()
    where id = pg_temp.tid('done');
  perform set_config('ontask.timer_write', 'off', true);
  if pg_temp.cleared('done') is not null then
    raise exception 'K5 failed: finishing again hid it';
  end if;

  -- K6
  v_failed := false;
  begin
    perform pg_temp.clear_as('outsider', 'ws');
  exception when others then v_failed := true;
  end;
  if not v_failed then
    raise exception 'K6 failed: a non-member cleared the board';
  end if;
  if pg_temp.cleared('done') is not null then
    raise exception 'K6 failed: a non-member marked a task';
  end if;

  update public.workspaces set development_enabled = false where id = pg_temp.tid('ws');
  v_failed := false;
  begin
    perform pg_temp.clear_as('owner', 'ws');
  exception when others then v_failed := true;
  end;
  if not v_failed then
    raise exception 'K6 failed: cleared with the module off';
  end if;
  update public.workspaces set development_enabled = true where id = pg_temp.tid('ws');

  -- K7
  perform set_config('request.jwt.claims',
    json_build_object('sub', pg_temp.tid('owner'), 'role', 'authenticated')::text, true);
  set local role authenticated;
  v_failed := false;
  begin
    update public.task_development set completed_cleared_at = now()
      where task_id = pg_temp.tid('done');
    get diagnostics v_count = row_count;
    v_failed := v_count = 0;
  exception when others then v_failed := true;
  end;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  if not v_failed then
    raise exception 'K7 failed: a member wrote task_development directly';
  end if;

  raise notice 'development clear completed: all checks passed';
end;
$$;

rollback;
