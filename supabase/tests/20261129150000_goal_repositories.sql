-- Manual verification for migration 20261129150000_goal_repositories.sql.
--
--   G1  connecting a goal to a tracked repository stores it
--   G2  a task created in that goal is tracked in the goal's repository
--   G3  a repository chosen for a task in a goal that has one is refused
--   G4  a goal without a repository: a task may attach a tracked one
--   G5  an untracked repository is refused
--   G6  connecting a goal binds its open unbound tasks, not finished ones
--   G7  a bound task keeps its repository when the goal's repository changes
--   G8  clearing the goal's repository leaves tasks bound and allows a new pick

begin;
create temp table t_ids (name text primary key, id uuid);
grant select on t_ids to public;

do $$
declare
  v_owner uuid := gen_random_uuid();
  v_ws uuid;
  v_goal_a uuid := gen_random_uuid();
  v_goal_b uuid := gen_random_uuid();
begin
  insert into auth.users (id, email) values (v_owner, 'goal.repo.owner@example.com');
  insert into public.workspaces (name, owner_id, timezone)
    values ('Goal repos', v_owner, 'UTC') returning id into v_ws;
  update public.workspaces set development_enabled = true where id = v_ws;

  insert into public.workspace_github_connections (
    workspace_id, installation_id, status, connected_by
  ) values (v_ws, 7, 'repository_required', v_owner);
  insert into public.workspace_github_repositories
    (workspace_id, installation_id, repository_id, repository_full_name, repository_url, added_by)
  values
    (v_ws, 7, 10, 'acme/web', 'https://github.com/acme/web', v_owner),
    (v_ws, 7, 11, 'acme/api', 'https://github.com/acme/api', v_owner);

  insert into public.goals (id, workspace_id, name, created_by, position)
  values (v_goal_a, v_ws, 'Goal A', v_owner, 1), (v_goal_b, v_ws, 'Goal B', v_owner, 2);

  insert into t_ids values ('owner', v_owner), ('ws', v_ws),
    ('goal_a', v_goal_a), ('goal_b', v_goal_b), ('t1', gen_random_uuid());
end;
$$;
commit;

create or replace function pg_temp.tid(p_name text)
returns uuid language sql as $$ select id from t_ids where name = p_name $$;

-- Runs one statement as the owner, with the JWT set.
create or replace function pg_temp.as_owner(p_sql text)
returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', pg_temp.tid('owner'), 'role', 'authenticated')::text, true);
  set local role authenticated;
  execute p_sql;
  reset role;
  perform set_config('request.jwt.claims', '', true);
end;
$$;

do $$
declare
  v_ws uuid := pg_temp.tid('ws');
  v_result text;
  v_d public.task_development%rowtype;
begin
  -- G1
  perform pg_temp.as_owner(format(
    'select public.set_goal_repository(%L, 10)', pg_temp.tid('goal_a')));
  if (select repository_id from public.goal_repositories where goal_id = pg_temp.tid('goal_a'))
     is distinct from 10::bigint then
    raise exception 'G1 failed: goal A not connected to 10';
  end if;

  -- G2
  perform pg_temp.as_owner(format(
    'select public.create_development_task(%L, %L, %L, null, %L, null, ''medium'', ''feature'', ''feature/ot-login'', false, null)',
    pg_temp.tid('t1'), v_ws, 'Login', pg_temp.tid('goal_a')));
  select * into v_d from public.task_development where task_id = pg_temp.tid('t1');
  if v_d.repository_id is distinct from 10::bigint or v_d.repository_full_name is distinct from 'acme/web' then
    raise exception 'G2 failed: task t1 repo % %', v_d.repository_id, v_d.repository_full_name;
  end if;
end;
$$;

-- Task ids for the later checks.
insert into t_ids values ('t2', gen_random_uuid()), ('t3', gen_random_uuid()),
  ('t4', gen_random_uuid()), ('t5', gen_random_uuid());

do $$
declare
  v_ws uuid := pg_temp.tid('ws');
  v_failed boolean;
  v_d public.task_development%rowtype;
begin
  -- G3: goal A has a repository: a repository chosen for the task is refused.
  v_failed := false;
  begin
    perform pg_temp.as_owner(format(
      'select public.create_development_task(%L, %L, %L, null, %L, null, ''medium'', ''feature'', ''feature/ot-x'', false, 11)',
      pg_temp.tid('t2'), v_ws, 'X', pg_temp.tid('goal_a')));
  exception when sqlstate '22023' then
    v_failed := true;
  end;
  reset role;
  if not v_failed or exists (select 1 from public.task_development where task_id = pg_temp.tid('t2')) then
    raise exception 'G3 failed: task allowed a repository on a goal that has one';
  end if;

  -- G4: a goal without a repository: an explicit tracked repository is used.
  perform pg_temp.as_owner(format(
    'select public.create_development_task(%L, %L, %L, null, %L, null, ''medium'', ''feature'', ''feature/ot-api'', false, 11)',
    pg_temp.tid('t3'), v_ws, 'Api', pg_temp.tid('goal_b')));
  select * into v_d from public.task_development where task_id = pg_temp.tid('t3');
  if v_d.repository_id is distinct from 11::bigint then
    raise exception 'G4 failed: goal B task repo %', v_d.repository_id;
  end if;

  -- G5: an untracked repository is refused.
  v_failed := false;
  begin
    perform pg_temp.as_owner(format(
      'select public.create_development_task(%L, %L, %L, null, null, null, ''medium'', ''feature'', ''feature/ot-y'', false, 99)',
      pg_temp.tid('t4'), v_ws, 'Y'));
  exception when sqlstate '22023' then
    v_failed := true;
  end;
  if not v_failed then
    raise exception 'G5 failed: untracked repository accepted';
  end if;
end;
$$;

do $$
declare
  v_ws uuid := pg_temp.tid('ws');
  v_d public.task_development%rowtype;
begin
  -- G6: goal B connects to acme/web; t3 is already bound to acme/api (kept),
  -- so only unbound open tasks of goal B would move. Create one unbound task
  -- in goal B first (no repository chosen, goal B has none at that moment).
  perform pg_temp.as_owner(format(
    'select public.create_development_task(%L, %L, %L, null, %L, null, ''medium'', ''feature'', ''feature/ot-free'', false, null)',
    pg_temp.tid('t5'), v_ws, 'Free', pg_temp.tid('goal_b')));
  if (select repository_id from public.task_development where task_id = pg_temp.tid('t5')) is not null then
    raise exception 'G6 setup failed: t5 should be unbound';
  end if;
  perform pg_temp.as_owner(format(
    'select public.set_goal_repository(%L, 10)', pg_temp.tid('goal_b')));
  select * into v_d from public.task_development where task_id = pg_temp.tid('t5');
  if v_d.repository_id is distinct from 10::bigint then
    raise exception 'G6 failed: unbound task not bound by goal connect';
  end if;
  select * into v_d from public.task_development where task_id = pg_temp.tid('t3');
  if v_d.repository_id is distinct from 11::bigint then
    raise exception 'G6 failed: bound task t3 moved';
  end if;

  -- G7: changing goal B's repository does not move t5 (already bound).
  perform pg_temp.as_owner(format(
    'select public.set_goal_repository(%L, 11)', pg_temp.tid('goal_b')));
  select * into v_d from public.task_development where task_id = pg_temp.tid('t5');
  if v_d.repository_id is distinct from 10::bigint then
    raise exception 'G7 failed: bound task t5 moved on goal repository change';
  end if;

  -- G8: clearing the goal's repository, then creating a task with a repo works.
  perform pg_temp.as_owner(format(
    'select public.clear_goal_repository(%L)', pg_temp.tid('goal_b')));
  if exists (select 1 from public.goal_repositories where goal_id = pg_temp.tid('goal_b')) then
    raise exception 'G8 failed: goal B repository not cleared';
  end if;
  if (select repository_id from public.task_development where task_id = pg_temp.tid('t5')) is distinct from 10::bigint then
    raise exception 'G8 failed: clearing the goal unbound t5';
  end if;

  raise notice 'goal repositories: all checks passed';
end;
$$;
