-- Manual verification for migration 20260928120000_development_task_numbers.sql.
-- Every Development Task gets the next OT number in its workspace, and the
-- server -- never the client -- writes it into the branch name.
--
--   N1  first task in a workspace          -> task_number 1, branch OT-1, even
--                                             when the client previewed OT-99
--   N2  a name sent without an ID          -> the ID is added after the type
--   N3  another workspace                  -> counts on its own from 1
--   N4  a deleted task's number            -> never handed out again
--   N5  a rejected create                  -> uses no number up
--   N6  renaming before detection          -> keeps the task's own number
--   N7  a name without "<type>/"           -> rejected, never stored without ID
--   N8  a GitHub branch with the stored    -> detected (the "OT" case is kept)
--       name
--   N9  the table only accepts OT-<n> in   -> "Ot-1" rejected by the CHECK
--       uppercase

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
    (v_owner, 'numbers.owner@example.com'),
    (v_owner_b, 'numbers.ownerb@example.com');
  insert into public.workspaces (name, owner_id, timezone)
    values ('Numbers A', v_owner, 'UTC') returning id into v_ws;
  insert into public.workspaces (name, owner_id, timezone)
    values ('Numbers B', v_owner_b, 'UTC') returning id into v_ws_b;
  update public.workspaces set development_enabled = true where id in (v_ws, v_ws_b);
  insert into public.workspace_github_connections (
    workspace_id, installation_id, repository_id, repository_full_name, status, connected_by
  ) values (v_ws, 11, 22, 'acme/ontask', 'connected', v_owner);
  insert into public.workspace_github_repositories (
    workspace_id, installation_id, repository_id, repository_full_name, repository_url, added_by
  ) values
    (v_ws, 11, 22, 'acme/ontask', 'https://github.com/acme/ontask', v_owner);

  insert into t_ids values ('owner', v_owner), ('owner_b', v_owner_b),
    ('ws', v_ws), ('ws_b', v_ws_b),
    ('n1', gen_random_uuid()), ('n2', gen_random_uuid()), ('n3', gen_random_uuid()),
    ('n4', gen_random_uuid()), ('n5_bad', gen_random_uuid()), ('n5', gen_random_uuid()),
    ('n7', gen_random_uuid());
end;
$$;
commit;

create or replace function pg_temp.tid(p_name text)
returns uuid language sql as $$ select id from t_ids where name = p_name $$;

create or replace function pg_temp.dev(p_name text)
returns public.task_development language sql as $$
  select * from public.task_development where task_id = (select id from t_ids where name = p_name)
$$;

create or replace function pg_temp.create_in(
  p_name text, p_ws text, p_owner text, p_type text, p_branch text
)
returns public.task_development language plpgsql as $$
declare
  v_row public.task_development%rowtype;
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', pg_temp.tid(p_owner), 'role', 'authenticated')::text, true);
  set local role authenticated;
  v_row := public.create_development_task(pg_temp.tid(p_name), pg_temp.tid(p_ws),
    'Task ' || p_name, null, null, pg_temp.tid(p_owner), null, p_type, p_branch);
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return v_row;
end;
$$;

-- ── N1 / N2: numbered in order, by the server ───────────────────────────────
do $$
declare
  v_row public.task_development%rowtype;
begin
  v_row := pg_temp.create_in('n1', 'ws', 'owner', 'feature',
    'feature/OT-99-phase-2-llm-dm-generation-abrar');
  if v_row.task_number is distinct from 1
     or v_row.branch_name is distinct from 'feature/OT-1-phase-2-llm-dm-generation-abrar' then
    raise exception 'N1: expected OT-1, got % / %', v_row.task_number, v_row.branch_name;
  end if;

  v_row := pg_temp.create_in('n2', 'ws', 'owner', 'bug', 'fix/phase-2-web-ui-bugs-iqra');
  if v_row.task_number is distinct from 2
     or v_row.branch_name is distinct from 'fix/OT-2-phase-2-web-ui-bugs-iqra' then
    raise exception 'N2: expected OT-2 added, got % / %', v_row.task_number, v_row.branch_name;
  end if;
end;
$$;

-- ── N3: each workspace counts on its own ────────────────────────────────────
do $$
declare
  v_row public.task_development%rowtype;
begin
  v_row := pg_temp.create_in('n3', 'ws_b', 'owner_b', 'feature', 'feature/OT-2-other-araysh');
  if v_row.task_number is distinct from 1
     or v_row.branch_name is distinct from 'feature/OT-1-other-araysh' then
    raise exception 'N3: workspace B should start at OT-1, got % / %',
      v_row.task_number, v_row.branch_name;
  end if;
end;
$$;

-- ── N4: a deleted task's number is not reused ───────────────────────────────
delete from public.workspace_tasks where id = pg_temp.tid('n2');

do $$
declare
  v_row public.task_development%rowtype;
begin
  v_row := pg_temp.create_in('n4', 'ws', 'owner', 'refactor', 'refactor/OT-2-cleanup-abrar');
  if v_row.task_number is distinct from 3
     or v_row.branch_name is distinct from 'refactor/OT-3-cleanup-abrar' then
    raise exception 'N4: expected OT-3 after deleting OT-2, got % / %',
      v_row.task_number, v_row.branch_name;
  end if;
end;
$$;

-- ── N5: a rejected create uses no number up ─────────────────────────────────
do $$
declare
  v_row public.task_development%rowtype;
  v_failed boolean := false;
begin
  begin
    perform pg_temp.create_in('n5_bad', 'ws', 'owner', 'feature', 'feature/Has Space');
  exception when sqlstate '22023' then
    v_failed := true;
  end;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  if not v_failed then
    raise exception 'N5: an invalid branch name was accepted';
  end if;
  if exists (select 1 from public.workspace_tasks where id = pg_temp.tid('n5_bad')) then
    raise exception 'N5: the rejected task was created';
  end if;

  v_row := pg_temp.create_in('n5', 'ws', 'owner', 'chore', 'chore/OT-4-update-ci-abrar');
  if v_row.task_number is distinct from 4 then
    raise exception 'N5: a rejected create used up a number, got %', v_row.task_number;
  end if;
end;
$$;

-- ── N6: renaming keeps the task's own number ────────────────────────────────
do $$
declare
  v_row public.task_development%rowtype;
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', pg_temp.tid('owner'), 'role', 'authenticated')::text, true);
  set local role authenticated;
  v_row := public.update_development_branch_name(pg_temp.tid('n1'),
    'feature/OT-55-llm-dm-generation-abrar');
  reset role;
  perform set_config('request.jwt.claims', '', true);
  if v_row.branch_name is distinct from 'feature/OT-1-llm-dm-generation-abrar'
     or v_row.task_number is distinct from 1 then
    raise exception 'N6: rename changed the number: % / %', v_row.task_number, v_row.branch_name;
  end if;
end;
$$;

-- ── N7: never stored without an ID ──────────────────────────────────────────
do $$
declare
  v_failed boolean := false;
begin
  begin
    perform pg_temp.create_in('n7', 'ws', 'owner', 'feature', 'no-type-here');
  exception when sqlstate '22023' then
    v_failed := true;
  end;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  if not v_failed then
    raise exception 'N7: a name without its type was accepted: %', row_to_json(pg_temp.dev('n7'));
  end if;
end;
$$;

-- ── N8: GitHub finds the task by the exact stored name ──────────────────────
begin;
set local role service_role;
select public.apply_github_development_event('n-seen', jsonb_build_object('kind', 'branch',
  'installation_id', 11, 'repository_id', 22,
  'branch', 'feature/OT-1-llm-dm-generation-abrar'));
commit;

do $$
begin
  if (pg_temp.dev('n1')).branch_detected_at is null then
    raise exception 'N8: the branch was not detected: %', row_to_json(pg_temp.dev('n1'));
  end if;
end;
$$;

-- ── N9: the CHECK itself ────────────────────────────────────────────────────
do $$
declare
  v_failed boolean := false;
begin
  begin
    update public.task_development set branch_name = 'feature/Ot-4-update-ci-abrar'
      where task_id = pg_temp.tid('n5');
  exception when check_violation then
    v_failed := true;
  end;
  if not v_failed then
    raise exception 'N9: the CHECK accepted a mixed-case ID';
  end if;
end;
$$;

do $$
begin
  raise notice 'development task numbers: all checks passed';
end;
$$;

-- ── cleanup ─────────────────────────────────────────────────────────────────
do $$
begin
  delete from public.workspaces where id in (pg_temp.tid('ws'), pg_temp.tid('ws_b'));
  delete from auth.users where id in (select id from t_ids where name in ('owner', 'owner_b'));
end;
$$;
