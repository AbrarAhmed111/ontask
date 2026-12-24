-- Manual verification for migration 20261129140000_github_multiple_accounts.sql.
--
--   A1  two accounts in one workspace, each with its own repository and status
--   A2  a branch in the second account's repository is detected through it
--   A3  the same event through the WRONG installation is ignored
--   A4  suspending one account leaves the other connected
--   A5  reconcile asks only repositories of usable accounts
--   A6  unsuspending brings that account back, status re-derived per account
--   A7  removing a repository re-derives only its own account
--   A8  deleting one account removes its repositories and nothing else

begin;
create temp table t_ids (name text primary key, id uuid);
grant select on t_ids to public;

do $$
declare
  v_owner uuid := gen_random_uuid();
  v_ws uuid;
begin
  insert into auth.users (id, email) values (v_owner, 'accounts.owner@example.com');
  insert into public.workspaces (name, owner_id, timezone)
    values ('Two accounts', v_owner, 'UTC') returning id into v_ws;
  update public.workspaces set development_enabled = true where id = v_ws;

  insert into public.workspace_github_connections (
    workspace_id, installation_id, status, connected_by
  ) values
    (v_ws, 7, 'repository_required', v_owner),
    (v_ws, 8, 'repository_required', v_owner);

  insert into public.workspace_github_repositories
    (workspace_id, installation_id, repository_id, repository_full_name, repository_url, added_by)
  values
    (v_ws, 7, 10, 'acme/web', 'https://github.com/acme/web', v_owner),
    (v_ws, 8, 11, 'globex/api', 'https://github.com/globex/api', v_owner);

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

create or replace function pg_temp.account_status(p_installation bigint)
returns text language sql as $$
  select status from public.workspace_github_connections
  where workspace_id = pg_temp.tid('ws') and installation_id = p_installation
$$;

create or replace function pg_temp.branch_of(p_name text)
returns text language sql as $$
  select branch_name from public.task_development where task_id = pg_temp.tid(p_name)
$$;

do $$
declare
  v_d public.task_development%rowtype;
  v_result jsonb;
  v_rows integer;
  v_repo_inst bigint;
begin
  -- A1
  if pg_temp.account_status(7) is distinct from 'connected'
     or pg_temp.account_status(8) is distinct from 'connected' then
    raise exception 'A1 failed: % %', pg_temp.account_status(7), pg_temp.account_status(8);
  end if;
  if (select repository_id from public.workspace_github_connections
        where workspace_id = pg_temp.tid('ws') and installation_id = 8) is distinct from 11::bigint then
    raise exception 'A1 failed: account 8 first repository not 11';
  end if;

  -- A2
  v_result := public.apply_github_development_event(null, jsonb_build_object(
    'kind', 'branch', 'installation_id', 8, 'repository_id', 11,
    'branch', pg_temp.branch_of('t1')));
  select * into v_d from public.task_development where task_id = pg_temp.tid('t1');
  if v_d.tracking_status is distinct from 'branch_detected'
     or v_d.repository_id is distinct from 11::bigint then
    raise exception 'A2 failed: % % (%)', v_d.tracking_status, v_d.repository_id, v_result;
  end if;

  -- A3: repository 11 belongs to account 8, not 7.
  v_result := public.apply_github_development_event(null, jsonb_build_object(
    'kind', 'branch', 'installation_id', 7, 'repository_id', 11,
    'branch', pg_temp.branch_of('t2')));
  if jsonb_array_length(v_result->'tasks') is distinct from 0
     or (select tracking_status from public.task_development where task_id = pg_temp.tid('t2'))
        is distinct from 'waiting' then
    raise exception 'A3 failed: %', v_result;
  end if;

  -- A4
  perform public.apply_github_development_event(null, jsonb_build_object(
    'kind', 'installation_suspended', 'installation_id', 8));
  if pg_temp.account_status(8) is distinct from 'suspended'
     or pg_temp.account_status(7) is distinct from 'connected' then
    raise exception 'A4 failed: % %', pg_temp.account_status(7), pg_temp.account_status(8);
  end if;

  -- A5: t2 is unseen; account 8 is suspended, so only acme/web is asked.
  select count(*) into v_rows from public.list_development_tasks_to_reconcile(25)
    where task_id = pg_temp.tid('t2');
  if v_rows is distinct from 1 then
    raise exception 'A5a failed: t2 rows = %', v_rows;
  end if;
  select installation_id into v_repo_inst from public.list_development_tasks_to_reconcile(25)
    where task_id = pg_temp.tid('t2');
  if v_repo_inst is distinct from 7 then
    raise exception 'A5b failed: t2 asked through installation %', v_repo_inst;
  end if;

  -- A6
  perform public.apply_github_development_event(null, jsonb_build_object(
    'kind', 'installation_unsuspended', 'installation_id', 8));
  if pg_temp.account_status(8) is distinct from 'connected' then
    raise exception 'A6 failed: %', pg_temp.account_status(8);
  end if;
  select count(*) into v_rows from public.list_development_tasks_to_reconcile(25)
    where task_id = pg_temp.tid('t2');
  if v_rows is distinct from 2 then
    raise exception 'A6b failed: t2 rows = %', v_rows;
  end if;

  -- A7: account 8 loses repository 11; account 7 is untouched.
  perform public.apply_github_development_event(null, jsonb_build_object(
    'kind', 'repositories_removed', 'installation_id', 8, 'repository_ids', jsonb_build_array(11)));
  if pg_temp.account_status(8) is distinct from 'repository_access_lost'
     or pg_temp.account_status(7) is distinct from 'connected' then
    raise exception 'A7 failed: % %', pg_temp.account_status(7), pg_temp.account_status(8);
  end if;

  -- A8: deleting account 7 removes acme/web only.
  delete from public.workspace_github_connections
    where workspace_id = pg_temp.tid('ws') and installation_id = 7;
  if (select count(*) from public.workspace_github_repositories
        where workspace_id = pg_temp.tid('ws')) is distinct from 1::bigint
     or (select repository_id from public.workspace_github_repositories
          where workspace_id = pg_temp.tid('ws')) is distinct from 11::bigint
     or pg_temp.account_status(8) is distinct from 'repository_access_lost' then
    raise exception 'A8 failed: repositories left after deleting account 7';
  end if;

  raise notice 'multiple accounts: all checks passed';
end;
$$;
