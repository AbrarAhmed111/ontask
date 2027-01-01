-- Manual verification for migration 20261129120000_github_multiple_repositories.sql.
--
--   R1  two repositories: connection 'connected', first one mirrored on the row
--   R2  a branch pushed in the SECOND repository is detected, task records it
--   R3  the same branch name in the other repository is ignored for that task
--   R4  one repository loses access: still 'connected'; both lose it: lost
--   R5  access comes back: 'connected' again
--   R6  reconcile lists an unseen task once per repository, a seen one once
--   R7  removing every repository: 'repository_required', columns cleared
--   R8  a repository of another installation never matches

begin;
create temp table t_ids (name text primary key, id uuid);
grant select on t_ids to public;

do $$
declare
  v_owner uuid := gen_random_uuid();
  v_ws uuid;
begin
  insert into auth.users (id, email) values (v_owner, 'multi.owner@example.com');
  insert into public.workspaces (name, owner_id, timezone)
    values ('Multi repo', v_owner, 'UTC') returning id into v_ws;
  update public.workspaces set development_enabled = true where id = v_ws;
  insert into public.workspace_github_connections (
    workspace_id, installation_id, status, connected_by
  ) values (v_ws, 7, 'repository_required', v_owner);
  insert into public.workspace_github_repositories
    (workspace_id, installation_id, repository_id, repository_full_name, repository_url, added_by)
  values
    (v_ws, 7, 10, 'acme/web', 'https://github.com/acme/web', v_owner);
  insert into public.workspace_github_repositories
    (workspace_id, installation_id, repository_id, repository_full_name, repository_url, added_by, created_at)
  values
    (v_ws, 7, 11, 'acme/api', 'https://github.com/acme/api', v_owner, now() + interval '1 second');

  insert into t_ids values ('owner', v_owner), ('ws', v_ws),
    ('t1', gen_random_uuid()), ('t2', gen_random_uuid());

  perform set_config('request.jwt.claims',
    json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform public.create_development_task((select id from t_ids where name = 't1'), v_ws,
    'Api rate limits', null, null, v_owner, null, 'feature', 'feature/api-rate-limits');
  perform public.create_development_task((select id from t_ids where name = 't2'), v_ws,
    'Web header', null, null, v_owner, null, 'feature', 'feature/web-header');
  reset role;
  perform set_config('request.jwt.claims', '', true);
end;
$$;
commit;

create or replace function pg_temp.tid(p_name text)
returns uuid language sql as $$ select id from t_ids where name = p_name $$;

create or replace function pg_temp.conn()
returns public.workspace_github_connections language sql as $$
  select * from public.workspace_github_connections where workspace_id = pg_temp.tid('ws')
$$;

create or replace function pg_temp.branch_of(p_name text)
returns text language sql as $$
  select branch_name from public.task_development where task_id = pg_temp.tid(p_name)
$$;

do $$
declare
  v_c public.workspace_github_connections%rowtype;
  v_d public.task_development%rowtype;
  v_result jsonb;
  v_rows integer;
begin
  -- R1
  v_c := pg_temp.conn();
  if v_c.status is distinct from 'connected' or v_c.repository_id is distinct from 10::bigint
     or v_c.repository_full_name is distinct from 'acme/web' then
    raise exception 'R1 failed: % % %', v_c.status, v_c.repository_id, v_c.repository_full_name;
  end if;

  -- R2: the branch appears in acme/api (the second repository).
  v_result := public.apply_github_development_event(null, jsonb_build_object(
    'kind', 'branch', 'installation_id', 7, 'repository_id', 11,
    'branch', pg_temp.branch_of('t1')));
  select * into v_d from public.task_development where task_id = pg_temp.tid('t1');
  if v_d.tracking_status is distinct from 'branch_detected'
     or v_d.repository_id is distinct from 11::bigint
     or v_d.repository_full_name is distinct from 'acme/api' then
    raise exception 'R2 failed: % % % (%)', v_d.tracking_status, v_d.repository_id,
      v_d.repository_full_name, v_result;
  end if;

  -- R3: the same name deleted in acme/web is not t1's branch.
  v_result := public.apply_github_development_event(null, jsonb_build_object(
    'kind', 'branch_deleted', 'installation_id', 7, 'repository_id', 10,
    'branch', pg_temp.branch_of('t1')));
  select * into v_d from public.task_development where task_id = pg_temp.tid('t1');
  if v_d.branch_deleted_at is not null
     or jsonb_array_length(v_result->'tasks') is distinct from 0 then
    raise exception 'R3 failed: deleted_at=% result=%', v_d.branch_deleted_at, v_result;
  end if;

  -- R4
  perform public.apply_github_development_event(null, jsonb_build_object(
    'kind', 'repositories_removed', 'installation_id', 7, 'repository_ids', jsonb_build_array(11)));
  v_c := pg_temp.conn();
  if v_c.status is distinct from 'connected' or v_c.repository_id is distinct from 10::bigint then
    raise exception 'R4a failed: % %', v_c.status, v_c.repository_id;
  end if;
  if (select status from public.workspace_github_repositories
      where workspace_id = pg_temp.tid('ws') and repository_id = 11)
     is distinct from 'repository_access_lost' then
    raise exception 'R4b failed: repository 11 not marked lost';
  end if;
  -- Events from the lost repository are ignored meanwhile.
  v_result := public.apply_github_development_event(null, jsonb_build_object(
    'kind', 'branch_deleted', 'installation_id', 7, 'repository_id', 11,
    'branch', pg_temp.branch_of('t1')));
  if jsonb_array_length(v_result->'tasks') is distinct from 0 then
    raise exception 'R4c failed: %', v_result;
  end if;
  perform public.apply_github_development_event(null, jsonb_build_object(
    'kind', 'repositories_removed', 'installation_id', 7, 'repository_ids', jsonb_build_array(10)));
  v_c := pg_temp.conn();
  if v_c.status is distinct from 'repository_access_lost' then
    raise exception 'R4d failed: %', v_c.status;
  end if;

  -- R5
  perform public.apply_github_development_event(null, jsonb_build_object(
    'kind', 'repositories_added', 'installation_id', 7, 'repository_ids', jsonb_build_array(10, 11)));
  v_c := pg_temp.conn();
  if v_c.status is distinct from 'connected' then
    raise exception 'R5 failed: %', v_c.status;
  end if;

  -- R6: t2 not seen anywhere -> asked in both; t1 lives in acme/api -> once.
  select count(*) into v_rows from public.list_development_tasks_to_reconcile(25)
    where task_id = pg_temp.tid('t2');
  if v_rows is distinct from 2 then
    raise exception 'R6a failed: t2 rows = %', v_rows;
  end if;
  select count(*) into v_rows from public.list_development_tasks_to_reconcile(25)
    where task_id = pg_temp.tid('t1') and repository_id = 11;
  if v_rows is distinct from 1
     or (select count(*) from public.list_development_tasks_to_reconcile(25)
         where task_id = pg_temp.tid('t1')) is distinct from 1::bigint then
    raise exception 'R6b failed: t1 rows wrong';
  end if;

  -- R8: same repository id through another installation: nothing.
  v_result := public.apply_github_development_event(null, jsonb_build_object(
    'kind', 'branch', 'installation_id', 99, 'repository_id', 10,
    'branch', pg_temp.branch_of('t2')));
  if (select tracking_status from public.task_development where task_id = pg_temp.tid('t2'))
     is distinct from 'waiting' then
    raise exception 'R8 failed: %', v_result;
  end if;

  -- R7
  delete from public.workspace_github_repositories where workspace_id = pg_temp.tid('ws');
  v_c := pg_temp.conn();
  if v_c.status is distinct from 'repository_required' or v_c.repository_id is not null
     or v_c.repository_full_name is not null then
    raise exception 'R7 failed: % %', v_c.status, v_c.repository_id;
  end if;

  raise notice 'multiple repositories: all checks passed';
end;
$$;
