-- Manual verification for supabase/migrations/0018_automatic_daily_reports.sql.
--
-- This repo has no Supabase CLI link or pgTAP harness (migrations are applied
-- by pasting them into the Supabase Dashboard SQL Editor, per every existing
-- migration file's own header) -- so this is a plain SQL script, meant to be
-- run the same way, against a SCRATCH/STAGING project only, after applying
-- migrations 0001-0018.
--
-- Technique: auth.uid()/auth.role() read the `request.jwt.claims` GUC, not
-- the actual connected Postgres role -- exactly how PostgREST simulates a
-- specific caller per request. Setting that GUC lets this script simulate a
-- normal workspace member, an outsider, and the service_role scheduler, all
-- within one SQL Editor session (which itself connects as a superuser-like
-- role that bypasses RLS, so the fixture setup below is unaffected by
-- whatever the GUC is set to).
--
-- If a block fails partway through, clean up manually before retrying:
--   delete from auth.users where email like '%@dailyreport.test';
-- (cascades through profiles -> workspaces/workspace_members/workspace_tasks
-- /task_time_entries/task_events/workspace_daily_summaries).

-- ── fixtures ─────────────────────────────────────────────────────────────
drop table if exists pg_temp._fixture;
create temporary table _fixture (key text primary key, value text);

do $$
declare
  v_owner_id uuid := gen_random_uuid();
  v_member_id uuid := gen_random_uuid();
  v_outsider_id uuid := gen_random_uuid();
  v_workspace_id uuid;
  v_task_id uuid;
  -- A fixed, round window so every assertion below has a predictable value:
  -- report_end = an arbitrary past noon-like instant, report_start 24h prior.
  v_report_end timestamptz := date_trunc('day', now()) + interval '12 hours' - interval '1 day';
  v_report_start timestamptz := date_trunc('day', now()) + interval '12 hours' - interval '2 days';
begin
  insert into auth.users (id, email) values
    (v_owner_id, 'owner@dailyreport.test'),
    (v_member_id, 'member@dailyreport.test'),
    (v_outsider_id, 'outsider@dailyreport.test');
  -- handle_new_user() (0001) auto-creates the matching profiles rows.

  insert into public.workspaces (id, name, owner_id, timezone)
    values (gen_random_uuid(), 'Daily Report Test Workspace', v_owner_id, 'UTC')
    returning id into v_workspace_id;
  -- handle_new_workspace() (0004) auto-adds the owner as a member.
  insert into public.workspace_members (workspace_id, user_id, role)
    values (v_workspace_id, v_member_id, 'member');

  insert into public.workspace_tasks (id, workspace_id, created_by, title, position)
    values (gen_random_uuid(), v_workspace_id, v_member_id, 'Boundary Task', 1000)
    returning id into v_task_id;

  -- A session that starts BEFORE report_start and ends AFTER it: only the
  -- portion inside [report_start, report_end) should ever be attributed.
  -- report_start .. report_start+1h is inside the window (1 hour = 3600s).
  insert into public.task_time_entries (task_id, task_kind, workspace_id, user_id, started_at, ended_at, duration_seconds)
    values (
      v_task_id, 'workspace', v_workspace_id, v_member_id,
      v_report_start - interval '30 minutes',
      v_report_start + interval '1 hour',
      5400
    );

  insert into _fixture (key, value) values
    ('owner_id', v_owner_id::text),
    ('member_id', v_member_id::text),
    ('outsider_id', v_outsider_id::text),
    ('workspace_id', v_workspace_id::text),
    ('task_id', v_task_id::text),
    ('report_start', v_report_start::text),
    ('report_end', v_report_end::text);

  raise notice '✓ fixtures created (workspace %)', v_workspace_id;
end $$;

-- ── 1. session-boundary clamping ─────────────────────────────────────────
-- The time entry spans report_start; only the 1h portion inside the window
-- (3600s) should count, not the full 5400s the entry actually ran for.
do $$
declare
  v_member_id uuid := (select value::uuid from _fixture where key = 'member_id');
  v_workspace_id uuid := (select value::uuid from _fixture where key = 'workspace_id');
  v_report_start timestamptz := (select value::timestamptz from _fixture where key = 'report_start');
  v_report_end timestamptz := (select value::timestamptz from _fixture where key = 'report_end');
  v_snapshot jsonb;
  v_focused_seconds bigint;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', v_member_id, 'role', 'authenticated')::text, true);

  select public.generate_workspace_daily_snapshot(v_workspace_id, v_report_start, v_report_end, 'UTC')
    into v_snapshot;

  v_focused_seconds := (v_snapshot -> 'members' -> 0 ->> 'focused_seconds')::bigint;
  if v_focused_seconds is distinct from 3600 then
    raise exception 'expected clamped focused_seconds=3600, got %', v_focused_seconds;
  end if;

  raise notice '✓ session-boundary clamping: % seconds attributed (expected 3600)', v_focused_seconds;
end $$;

-- ── 2. permission scoping ────────────────────────────────────────────────
do $$
declare
  v_outsider_id uuid := (select value::uuid from _fixture where key = 'outsider_id');
  v_owner_id uuid := (select value::uuid from _fixture where key = 'owner_id');
  v_workspace_id uuid := (select value::uuid from _fixture where key = 'workspace_id');
  v_report_start timestamptz := (select value::timestamptz from _fixture where key = 'report_start');
  v_report_end timestamptz := (select value::timestamptz from _fixture where key = 'report_end');
  v_raised boolean;
begin
  -- A non-member must be rejected by the membership gate.
  perform set_config('request.jwt.claims', json_build_object('sub', v_outsider_id, 'role', 'authenticated')::text, true);
  v_raised := false;
  begin
    perform public.generate_workspace_daily_snapshot(v_workspace_id, v_report_start, v_report_end, 'UTC');
  exception when others then
    v_raised := true;
  end;
  if not v_raised then
    raise exception 'expected an outsider to be rejected, but the call succeeded';
  end if;
  raise notice '✓ non-member correctly rejected from generate_workspace_daily_snapshot';

  -- A plain authenticated member (not service_role) must be rejected by
  -- every scheduler-only RPC.
  perform set_config('request.jwt.claims', json_build_object('sub', v_owner_id, 'role', 'authenticated')::text, true);
  v_raised := false;
  begin
    perform public.list_workspaces_due_for_daily_report();
  exception when others then
    v_raised := true;
  end;
  if not v_raised then
    raise exception 'expected list_workspaces_due_for_daily_report to reject a non-service_role caller';
  end if;
  raise notice '✓ non-service_role caller correctly rejected from list_workspaces_due_for_daily_report';

  v_raised := false;
  begin
    perform public.claim_daily_report(v_workspace_id, v_report_start, v_report_end, 'UTC');
  exception when others then
    v_raised := true;
  end;
  if not v_raised then
    raise exception 'expected claim_daily_report to reject a non-service_role caller';
  end if;
  raise notice '✓ non-service_role caller correctly rejected from claim_daily_report';
end $$;

-- ── 3. idempotency ───────────────────────────────────────────────────────
-- Claiming the same (workspace_id, report_end) twice must yield exactly one
-- row -- the second call is the "loser" and gets null back.
do $$
declare
  v_workspace_id uuid := (select value::uuid from _fixture where key = 'workspace_id');
  v_report_start timestamptz := (select value::timestamptz from _fixture where key = 'report_start');
  v_report_end timestamptz := (select value::timestamptz from _fixture where key = 'report_end');
  v_first public.workspace_daily_summaries;
  v_second public.workspace_daily_summaries;
  v_count int;
begin
  perform set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);

  select * into v_first from public.claim_daily_report(v_workspace_id, v_report_start, v_report_end, 'UTC');
  if v_first.id is null then
    raise exception 'expected the first claim to succeed';
  end if;

  select * into v_second from public.claim_daily_report(v_workspace_id, v_report_start, v_report_end, 'UTC');
  if v_second.id is not null then
    raise exception 'expected the second claim (still pending, <5min old) to be rejected, got a row back';
  end if;

  select count(*) into v_count from public.workspace_daily_summaries
    where workspace_id = v_workspace_id and report_end = v_report_end;
  if v_count <> 1 then
    raise exception 'expected exactly 1 row for this (workspace_id, report_end), found %', v_count;
  end if;

  raise notice '✓ idempotency: claim_daily_report called twice -> exactly 1 row';
end $$;

-- ── 4. historical accuracy ───────────────────────────────────────────────
-- Finish the claimed report, then mutate the underlying task AFTER
-- report_end. The already-completed report's stored snapshot must still
-- show the ORIGINAL title, proving it's a frozen artifact, not recomputed.
do $$
declare
  v_workspace_id uuid := (select value::uuid from _fixture where key = 'workspace_id');
  v_task_id uuid := (select value::uuid from _fixture where key = 'task_id');
  v_report_end timestamptz := (select value::timestamptz from _fixture where key = 'report_end');
  v_finished public.workspace_daily_summaries;
  v_stored_title text;
begin
  perform set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);

  select * into v_finished from public.finish_daily_report(
    v_workspace_id, v_report_end,
    jsonb_build_object('members', jsonb_build_array(jsonb_build_object('task_activity', jsonb_build_array(jsonb_build_object('task_id', v_task_id, 'title', 'Boundary Task'))))),
    jsonb_build_object('overall_summary', 'test', 'members', '[]'::jsonb, 'workspace_changes_summary', '', 'highlights', '[]'::jsonb),
    jsonb_build_object('provider', 'test', 'model', 'test', 'generated_at', now(), 'usage', '{}'::jsonb, 'status_events', '[]'::jsonb, 'used_fallback_template', false, 'validation_warnings', '[]'::jsonb)
  );
  if v_finished.generation_status is distinct from 'completed' then
    raise exception 'expected generation_status=completed, got %', v_finished.generation_status;
  end if;

  -- Mutate the task well after report_end.
  update public.workspace_tasks set title = 'Renamed After The Fact' where id = v_task_id;

  select structured_snapshot -> 'members' -> 0 -> 'task_activity' -> 0 ->> 'title'
    into v_stored_title
    from public.workspace_daily_summaries
    where workspace_id = v_workspace_id and report_end = v_report_end;

  if v_stored_title is distinct from 'Boundary Task' then
    raise exception 'expected the frozen snapshot to still say "Boundary Task", got %', v_stored_title;
  end if;

  raise notice '✓ historical accuracy: stored snapshot unaffected by a later task rename';
end $$;

-- ── cleanup ──────────────────────────────────────────────────────────────
do $$
begin
  perform set_config('request.jwt.claims', null, true);
  -- An account cannot go while it owns a shared workspace.
  delete from public.workspaces where owner_id in (select id from auth.users where email like '%@dailyreport.test');
  delete from auth.users where email like '%@dailyreport.test';
  raise notice '✓ fixtures cleaned up';
end $$;

drop table if exists _fixture;
