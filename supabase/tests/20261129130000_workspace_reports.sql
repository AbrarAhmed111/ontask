-- Manual verification for migration 20261129130000_workspace_reports.sql.
--
--   P1  focused time is clipped to the range (an entry starting before it
--       counts only its part inside)
--   P2  focus is split across local days correctly
--   P3  tasks completed = distinct completions by the member in the range
--   P4  work-session time is session overlap minus breaks
--   P5  a non-member is refused; a member of ANOTHER workspace sees nothing of
--       this one through their own workspace's report
--   P6  ranges over 93 days are refused
--   P7  per-task rows carry title and completion

begin;
create temp table t_ids (name text primary key, id uuid);
grant select on t_ids to public;

do $$
declare
  v_owner uuid := gen_random_uuid();
  v_mate uuid := gen_random_uuid();
  v_stranger uuid := gen_random_uuid();
  v_ws uuid;
  v_ws2 uuid;
  v_t1 uuid := gen_random_uuid();
  v_t2 uuid := gen_random_uuid();
begin
  insert into auth.users (id, email) values
    (v_owner, 'rep.owner@example.com'), (v_mate, 'rep.mate@example.com'),
    (v_stranger, 'rep.stranger@example.com');
  update public.profiles set full_name = 'Abrar Ahmed' where id = v_owner;
  update public.profiles set full_name = 'Iqra Khan' where id = v_mate;
  insert into public.workspaces (name, owner_id, timezone)
    values ('Reports', v_owner, 'UTC') returning id into v_ws;
  insert into public.workspaces (name, owner_id, timezone)
    values ('Elsewhere', v_stranger, 'UTC') returning id into v_ws2;
  insert into public.workspace_members (workspace_id, user_id, role)
    values (v_ws, v_mate, 'member') on conflict do nothing;

  insert into public.workspace_tasks (id, workspace_id, created_by, assigned_to, title, status)
    values (v_t1, v_ws, v_owner, v_owner, 'Write the API', 'queued'),
           (v_t2, v_ws, v_owner, v_mate, 'Design the header', 'queued');

  perform set_config('ontask.timer_write', 'on', true);
  -- Owner: 1h on t1 from 2026-11-01 23:30 to 2026-11-02 00:30 (two days),
  -- plus an entry starting the day before the range (only 30 min inside).
  insert into public.task_time_entries (task_id, task_kind, workspace_id, user_id, started_at, ended_at, duration_seconds)
  values
    (v_t1, 'workspace', v_ws, v_owner, '2026-11-01 23:30+00', '2026-11-02 00:30+00', 3600),
    (v_t1, 'workspace', v_ws, v_owner, '2026-10-31 23:30+00', '2026-11-01 00:30+00', 3600),
    (v_t2, 'workspace', v_ws, v_mate, '2026-11-03 10:00+00', '2026-11-03 12:00+00', 7200);
  perform set_config('ontask.timer_write', '', true);

  insert into public.task_events (task_id, workspace_id, actor_id, event_type, metadata, created_at)
  values
    (v_t1, v_ws, v_owner, 'completed', '{}'::jsonb, '2026-11-02 00:31+00'),
    -- completed twice (reopened in between): still one task
    (v_t1, v_ws, v_owner, 'completed', '{}'::jsonb, '2026-11-02 02:00+00'),
    -- outside the range
    (v_t2, v_ws, v_mate, 'completed', '{}'::jsonb, '2026-12-02 02:00+00');

  insert into public.work_sessions (workspace_id, user_id, status, started_at, ended_at, total_break_seconds)
  values (v_ws, v_mate, 'working', '2026-11-03 09:00+00', '2026-11-03 17:00+00', 3600);

  insert into t_ids values ('owner', v_owner), ('mate', v_mate), ('stranger', v_stranger),
    ('ws', v_ws), ('ws2', v_ws2), ('t1', v_t1), ('t2', v_t2);
end;
$$;
commit;

create or replace function pg_temp.tid(p_name text)
returns uuid language sql as $$ select id from t_ids where name = p_name $$;

create or replace function pg_temp.report_as(p_user text, p_ws text, p_start timestamptz, p_end timestamptz)
returns jsonb language plpgsql as $$
declare
  v jsonb;
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', pg_temp.tid(p_user), 'role', 'authenticated')::text, true);
  set local role authenticated;
  v := public.get_workspace_activity_report(pg_temp.tid(p_ws), p_start, p_end, 'UTC');
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return v;
exception when others then
  reset role;
  perform set_config('request.jwt.claims', '', true);
  raise;
end;
$$;

create or replace function pg_temp.member(p_report jsonb, p_user text)
returns jsonb language sql as $$
  select m from jsonb_array_elements(p_report->'members') m
  where m->>'user_id' = pg_temp.tid(p_user)::text
$$;

do $$
declare
  v jsonb;
  v_owner jsonb;
  v_mate jsonb;
  v_refused boolean;
begin
  v := pg_temp.report_as('owner', 'ws', '2026-11-01 00:00+00', '2026-12-01 00:00+00');
  v_owner := pg_temp.member(v, 'owner');
  v_mate := pg_temp.member(v, 'mate');

  -- P1: 3600 (full) + 1800 (clipped) = 5400
  if (v_owner->>'focus_seconds')::bigint is distinct from 5400 then
    raise exception 'P1 failed: owner focus = %', v_owner->>'focus_seconds';
  end if;

  -- P2: 2026-11-01 -> 1800 + 1800 = 3600; 2026-11-02 -> 1800
  if (select (d->>'focus_seconds')::bigint from jsonb_array_elements(v->'daily') d
      where d->>'day' = '2026-11-01' and d->>'user_id' = pg_temp.tid('owner')::text)
     is distinct from 3600 then
    raise exception 'P2a failed: %', v->'daily';
  end if;
  if (select (d->>'focus_seconds')::bigint from jsonb_array_elements(v->'daily') d
      where d->>'day' = '2026-11-02' and d->>'user_id' = pg_temp.tid('owner')::text)
     is distinct from 1800 then
    raise exception 'P2b failed: %', v->'daily';
  end if;

  -- P3
  if (v_owner->>'tasks_completed')::int is distinct from 1
     or (v_mate->>'tasks_completed')::int is distinct from 0 then
    raise exception 'P3 failed: owner % mate %', v_owner->>'tasks_completed', v_mate->>'tasks_completed';
  end if;

  -- P4: 8h - 1h break
  if (v_mate->>'session_seconds')::bigint is distinct from 25200 then
    raise exception 'P4 failed: %', v_mate->>'session_seconds';
  end if;

  -- P7
  if (select t->>'title' from jsonb_array_elements(v->'tasks') t
      where t->>'task_id' = pg_temp.tid('t1')::text
        and (t->>'completed')::boolean) is distinct from 'Write the API' then
    raise exception 'P7 failed: %', v->'tasks';
  end if;

  -- P5
  v_refused := false;
  begin
    perform pg_temp.report_as('stranger', 'ws', '2026-11-01 00:00+00', '2026-12-01 00:00+00');
  exception when insufficient_privilege then
    v_refused := true;
  end;
  if not v_refused then
    raise exception 'P5a failed: a non-member read the report';
  end if;
  v := pg_temp.report_as('stranger', 'ws2', '2026-11-01 00:00+00', '2026-12-01 00:00+00');
  if v::text like '%' || pg_temp.tid('owner')::text || '%' then
    raise exception 'P5b failed: another workspace leaked into the report';
  end if;

  -- P6
  v_refused := false;
  begin
    perform pg_temp.report_as('owner', 'ws', '2026-01-01 00:00+00', '2026-12-01 00:00+00');
  exception when invalid_parameter_value then
    v_refused := true;
  end;
  if not v_refused then
    raise exception 'P6 failed: a 334-day range was accepted';
  end if;

  raise notice 'workspace reports: all checks passed';
end;
$$;
