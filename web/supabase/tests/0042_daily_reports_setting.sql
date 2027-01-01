-- Manual verification for migration 0042 (Daily Reports setting + task identity).
-- Run in a scratch/staging project after migrations 0001-0042.
--
-- Covers: the per-type default (personal OFF, shared ON), that the scheduler,
-- the claim and a manual regeneration all refuse an OFF workspace, that turning
-- it OFF keeps stored reports and turning it back ON resumes FUTURE reports
-- without back-filling the missed one, and that the snapshot resolves every
-- event's task/actor, reports the task's state at report_end, and counts
-- completed tasks as distinct tasks that are still completed.
--
-- Everything raises on the first failed expectation; a clean run ends with the
-- final NOTICE. Test users are removed at the end.

do $$
declare
  v_owner uuid := gen_random_uuid();      -- "Abrar Ahmed", owns the shared workspace
  v_member uuid := gen_random_uuid();     -- "Rachel Smith"
  v_solo uuid := gen_random_uuid();       -- has only a personal workspace
  v_ws uuid;                              -- shared workspace
  v_personal uuid;                        -- the owner's personal workspace
  v_solo_personal uuid;
  v_enabled boolean;
  v_since timestamptz;
  v_count int;
  v_claim public.workspace_daily_summaries;
  v_now timestamptz := now();
  v_future timestamptz := now() + interval '2 days';
  v_end timestamptz;
  v_start timestamptz;
  v_win_end timestamptz := now() - interval '2 hours';
  v_win_start timestamptz := now() - interval '26 hours';
  v_msg text;
begin
  insert into auth.users (id, email) values
    (v_owner, 'reports.owner@dailyreports.test'),
    (v_member, 'reports.member@dailyreports.test'),
    (v_solo, 'reports.solo@dailyreports.test');
  update public.profiles set full_name = 'Abrar Ahmed' where id = v_owner;
  update public.profiles set full_name = 'Rachel Smith' where id = v_member;

  insert into public.workspaces (name, owner_id, timezone)
    values ('Reports Setting Test', v_owner, 'UTC') returning id into v_ws;
  insert into public.workspace_members (workspace_id, user_id, role)
    values (v_ws, v_member, 'member');
  -- old enough that every window below counts as "after the workspace existed"
  update public.workspaces set created_at = now() - interval '30 days' where id = v_ws;

  select id into v_personal from public.workspaces where owner_id = v_owner and type = 'personal';
  select id into v_solo_personal from public.workspaces where owner_id = v_solo and type = 'personal';
  if v_personal is null or v_solo_personal is null then
    raise exception 'signup did not provision personal workspaces';
  end if;

  -- ── 1. defaults ────────────────────────────────────────────────────────────
  select daily_reports_enabled into v_enabled from public.workspaces where id = v_personal;
  if v_enabled then raise exception 'a personal workspace must start with Daily Reports OFF'; end if;
  select daily_reports_enabled into v_enabled from public.workspaces where id = v_ws;
  if not v_enabled then raise exception 'a shared workspace must start with Daily Reports ON'; end if;

  -- a personal workspace stays OFF even if the insert asks for ON
  delete from public.workspaces where id = v_solo_personal;
  insert into public.workspaces (name, owner_id, timezone, type, slug, daily_reports_enabled)
    values ('Personal Workspace', v_solo, 'UTC', 'personal', 'personal-reportstest-solo', true)
    returning id into v_solo_personal;
  select daily_reports_enabled into v_enabled from public.workspaces where id = v_solo_personal;
  if v_enabled then raise exception 'a personal workspace created with ON must still start OFF'; end if;
  raise notice 'ok: personal workspaces start OFF, shared workspaces start ON';

  -- ── 2. the scheduler ───────────────────────────────────────────────────────
  perform set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);

  select count(*) into v_count from public.list_workspaces_due_for_daily_report(v_future) where workspace_id = v_ws;
  if v_count <> 1 then raise exception 'an ON shared workspace should be due, got %', v_count; end if;

  update public.workspaces set daily_reports_enabled = false where id = v_ws;
  select count(*) into v_count from public.list_workspaces_due_for_daily_report(v_future) where workspace_id = v_ws;
  if v_count <> 0 then raise exception 'an OFF workspace must not be due, got %', v_count; end if;

  -- turning it back ON records when; only windows ENDING after that are due
  update public.workspaces set daily_reports_enabled = true where id = v_ws;
  select daily_reports_enabled_since into v_since from public.workspaces where id = v_ws;
  if v_since is null then raise exception 'turning Daily Reports ON must record daily_reports_enabled_since'; end if;
  select count(*) into v_count from public.list_workspaces_due_for_daily_report(v_now) where workspace_id = v_ws;
  if v_count <> 0 then
    raise exception 'the window that ended while reports were off must not be back-filled, got %', v_count;
  end if;
  select count(*) into v_count from public.list_workspaces_due_for_daily_report(v_future) where workspace_id = v_ws;
  if v_count <> 1 then raise exception 'a window ending after re-enabling must be due, got %', v_count; end if;

  -- a personal workspace is due only once it is ON and has activity in the window
  -- the latest 12:00 UTC at or before v_future (the workspaces here are all UTC)
  v_end := (date_trunc('day', v_future at time zone 'UTC') + interval '12 hours') at time zone 'UTC';
  if v_end > v_future then v_end := v_end - interval '1 day'; end if;
  insert into public.task_events (task_id, workspace_id, actor_id, event_type, metadata, created_at)
    values (null, v_personal, v_owner, 'goal_created', '{"name":"Anything"}'::jsonb, v_end - interval '1 hour');
  select count(*) into v_count from public.list_workspaces_due_for_daily_report(v_future) where workspace_id = v_personal;
  if v_count <> 0 then raise exception 'an OFF personal workspace must not be due even with activity, got %', v_count; end if;
  update public.workspaces set daily_reports_enabled = true where id = v_personal;
  select count(*) into v_count from public.list_workspaces_due_for_daily_report(v_future) where workspace_id = v_personal;
  if v_count <> 1 then raise exception 'an ON personal workspace with activity should be due, got %', v_count; end if;
  update public.workspaces set daily_reports_enabled = false where id = v_personal;
  raise notice 'ok: scheduler skips OFF workspaces, resumes future windows only, personal needs ON plus activity';

  -- ── 3. the claim ───────────────────────────────────────────────────────────
  v_start := v_end - interval '24 hours';
  update public.workspaces set daily_reports_enabled = false where id = v_ws;
  v_claim := public.claim_daily_report(v_ws, v_start, v_end, 'UTC');
  if v_claim.id is not null then raise exception 'claim_daily_report must refuse an OFF workspace'; end if;
  update public.workspaces set daily_reports_enabled = true where id = v_ws;
  v_claim := public.claim_daily_report(v_ws, v_start, v_end, 'UTC');
  if v_claim.id is null or v_claim.generation_status <> 'pending' then
    raise exception 'claim_daily_report should claim an ON workspace';
  end if;
  perform public.finish_daily_report(
    v_ws, v_end, '{"members":[]}'::jsonb,
    '{"overall_summary":"Stored report.","members":[],"workspace_changes_summary":"","highlights":[]}'::jsonb,
    '{"provider":"test","model":"test"}'::jsonb
  );
  raise notice 'ok: a claim is refused for an OFF workspace and granted for an ON one';

  -- ── 4. manual regeneration, and stored reports surviving OFF ──────────────
  perform set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
  update public.workspaces set daily_reports_enabled = false where id = v_ws;
  begin
    perform public.store_regenerated_daily_report(
      v_owner, v_ws, v_end, '{"members":[]}'::jsonb, '{"overall_summary":"x"}'::jsonb, '{}'::jsonb
    );
    raise exception 'regeneration must be refused while Daily Reports are OFF';
  exception when others then
    get stacked diagnostics v_msg = message_text;
    if v_msg not like '%turned off%' then
      raise exception 'expected the turned-off refusal, got: %', v_msg;
    end if;
  end;
  select count(*) into v_count from public.workspace_daily_summaries where workspace_id = v_ws;
  if v_count <> 1 then raise exception 'turning reports OFF must keep the stored report, found %', v_count; end if;
  update public.workspaces set daily_reports_enabled = true where id = v_ws;
  perform public.store_regenerated_daily_report(
    v_owner, v_ws, v_end, '{"members":[]}'::jsonb, '{"overall_summary":"Regenerated."}'::jsonb, '{}'::jsonb
  );
  select count(*) into v_count from public.workspace_daily_summaries where workspace_id = v_ws and version = 2;
  if v_count <> 1 then raise exception 'regeneration should work again once reports are ON'; end if;
  raise notice 'ok: OFF refuses regeneration and keeps stored reports; ON restores it';

  perform set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
  declare
    v_evo uuid; v_done uuid; v_later uuid; v_gone uuid; v_ghost uuid; v_rachel_task uuid; v_goal uuid;
    v_snapshot jsonb;
    v_events jsonb;
    v_item jsonb;
    v_base timestamptz := now() - interval '20 hours';
    v_types text;
  begin
    perform set_config('ontask.skip_assignee_collaborator_sync', 'on', true);
    insert into public.workspace_tasks (workspace_id, created_by, assigned_to, title, planned_seconds, position, status, started_at)
      values (v_ws, v_owner, v_owner, 'Working on OnTask Evolution', 7200, 1000, 'working', now())
      returning id into v_evo;
    insert into public.workspace_tasks (workspace_id, created_by, assigned_to, title, planned_seconds, position, status)
      values (v_ws, v_owner, v_owner, 'Finishing Chapters of 2nd Book', 3600, 2000, 'completed')
      returning id into v_done;
    insert into public.workspace_tasks (workspace_id, created_by, assigned_to, title, planned_seconds, position, status)
      values (v_ws, v_owner, v_owner, 'Changed After The Window', 3600, 3000, 'paused')
      returning id into v_later;
    insert into public.workspace_tasks (workspace_id, created_by, assigned_to, title, planned_seconds, position, status, started_at)
      values (v_ws, v_member, v_member, 'Onboarding flow', 3600, 4000, 'working', now())
      returning id into v_rachel_task;
    perform set_config('ontask.skip_assignee_collaborator_sync', '', true);
    insert into public.task_collaborators (task_id, workspace_id, user_id, participation_status, started_at, completed_at)
      select t.id, t.workspace_id, t.assigned_to, t.status,
        case when t.status = 'working' then now() end, case when t.status = 'completed' then now() end
      from public.workspace_tasks t where t.workspace_id = v_ws and t.assigned_to is not null
      on conflict (task_id, user_id) where removed_at is null do nothing;
    -- these two are deleted below; their rows only exist to give the events a task_id
    insert into public.workspace_tasks (workspace_id, created_by, assigned_to, title, planned_seconds, position)
      values (v_ws, v_owner, v_owner, 'Old Experiment', 3600, 5000) returning id into v_gone;
    insert into public.workspace_tasks (workspace_id, created_by, assigned_to, title, planned_seconds, position)
      values (v_ws, v_owner, v_owner, 'Vanished Without A Trace', 3600, 6000) returning id into v_ghost;

    -- The creation triggers logged their own 'created' events at now(); move them
    -- before the scenario so they cannot be the "latest" event of anything.
    update public.task_events set created_at = v_base - interval '1 hour'
      where workspace_id = v_ws and event_type in ('created', 'goal_task_created', 'goal_subtask_created');

    -- Working on OnTask Evolution: created, resumed, paused (no title recorded on the event!),
    -- resumed, completed, reopened, resumed -- and the record says it is working now.
    insert into public.task_events (task_id, workspace_id, actor_id, event_type, metadata, created_at) values
      (v_evo, v_ws, v_owner, 'resumed',   '{"title":"Working on OnTask Evolution"}', v_base + interval '5 minutes'),
      (v_evo, v_ws, v_owner, 'paused',    '{}',                                      v_base + interval '15 minutes'),
      (v_evo, v_ws, v_owner, 'resumed',   '{"title":"Working on OnTask Evolution"}', v_base + interval '25 minutes'),
      (v_evo, v_ws, v_owner, 'completed', '{"title":"Working on OnTask Evolution"}', v_base + interval '60 minutes'),
      (v_evo, v_ws, v_owner, 'reopened',  '{"title":"Working on OnTask Evolution"}', v_base + interval '90 minutes'),
      (v_evo, v_ws, v_owner, 'resumed',   '{"title":"Working on OnTask Evolution"}', v_base + interval '120 minutes');
    -- Completed, reopened, completed again: ONE completed task, and it is completed now.
    insert into public.task_events (task_id, workspace_id, actor_id, event_type, metadata, created_at) values
      (v_done, v_ws, v_owner, 'completed', '{}', v_base + interval '300 minutes'),
      (v_done, v_ws, v_owner, 'reopened',  '{}', v_base + interval '360 minutes'),
      (v_done, v_ws, v_owner, 'completed', '{}', v_base + interval '420 minutes');
    -- Started inside the window; paused only AFTER it (the record already says paused).
    insert into public.task_events (task_id, workspace_id, actor_id, event_type, metadata, created_at) values
      (v_later, v_ws, v_owner, 'started', '{"title":"Changed After The Window"}', v_base + interval '480 minutes'),
      (v_later, v_ws, v_owner, 'paused',  '{"title":"Changed After The Window"}', now() - interval '1 hour');
    insert into public.task_events (task_id, workspace_id, actor_id, event_type, metadata, created_at) values
      (v_rachel_task, v_ws, v_member, 'started', '{"title":"Onboarding flow"}', v_base + interval '200 minutes');
    -- A task deleted later: its events carry no title, its `deleted` event does.
    insert into public.task_events (task_id, workspace_id, actor_id, event_type, metadata, created_at) values
      (v_gone, v_ws, v_owner, 'resumed', '{}', v_base + interval '240 minutes');
    delete from public.workspace_tasks where id = v_gone;
    insert into public.task_events (task_id, workspace_id, actor_id, event_type, metadata, created_at) values
      (v_gone, v_ws, v_owner, 'deleted', '{"title":"Old Experiment"}', now() - interval '1 hour');
    -- A task deleted with nothing recorded about its name anywhere.
    insert into public.task_events (task_id, workspace_id, actor_id, event_type, metadata, created_at) values
      (v_ghost, v_ws, v_owner, 'resumed', '{}', v_base + interval '250 minutes');
    delete from public.workspace_tasks where id = v_ghost;
    -- Events with no task at all: a goal and an uploaded file.
    insert into public.goals (workspace_id, name, created_by) values (v_ws, 'Ship v1', v_owner) returning id into v_goal;
    update public.task_events set created_at = v_base + interval '270 minutes'
      where workspace_id = v_ws and event_type = 'goal_created';
    insert into public.task_events (task_id, workspace_id, actor_id, event_type, metadata, created_at)
      values (null, v_ws, v_owner, 'resource_uploaded', '{"file_name":"plan.pdf"}', v_base + interval '280 minutes');

    insert into public.task_time_entries (task_id, task_kind, workspace_id, user_id, started_at, ended_at, duration_seconds) values
      (v_evo,   'workspace', v_ws, v_owner,  v_base + interval '5 minutes',   v_base + interval '65 minutes',  3600),
      (v_done,  'workspace', v_ws, v_owner,  v_base + interval '300 minutes', v_base + interval '320 minutes', 1200),
      (v_later, 'workspace', v_ws, v_owner,  v_base + interval '480 minutes', v_base + interval '510 minutes', 1800),
      (v_ghost, 'workspace', v_ws, v_owner,  v_base + interval '250 minutes', v_base + interval '260 minutes', 600),
      (v_rachel_task, 'workspace', v_ws, v_member, v_base + interval '200 minutes', v_base + interval '230 minutes', 1800);

    v_snapshot := public.generate_workspace_daily_snapshot(v_ws, v_win_start, v_win_end, 'UTC');
    select m -> 'events' into v_events
      from jsonb_array_elements(v_snapshot -> 'members') m where m ->> 'user_id' = v_owner::text;

    -- ── 5a. identity ───────────────────────────────────────────────────────
    if v_snapshot ->> 'workspace_type' <> 'shared' then
      raise exception 'workspace_type should be shared, got %', v_snapshot ->> 'workspace_type';
    end if;
    -- the bare `paused` event resolves through the task record
    select e ->> 'task_title' into v_msg
      from jsonb_array_elements(v_events) e
      where e ->> 'type' = 'paused' and e ->> 'task_id' = v_evo::text;
    if v_msg is distinct from 'Working on OnTask Evolution' then
      raise exception 'an event with no recorded title must resolve to the task title, got %', v_msg;
    end if;
    -- the deleted task resolves through its `deleted` event
    select e ->> 'task_title' into v_msg
      from jsonb_array_elements(v_events) e where e ->> 'task_id' = v_gone::text and e ->> 'type' = 'resumed';
    if v_msg is distinct from 'Old Experiment' then
      raise exception 'an event on a deleted task must resolve through its deleted event, got %', v_msg;
    end if;
    -- a task that cannot be resolved stays null: no placeholder, ever
    select e ->> 'task_title', (e -> 'task_title') = 'null'::jsonb into v_msg, v_enabled
      from jsonb_array_elements(v_events) e where e ->> 'task_id' = v_ghost::text and e ->> 'type' = 'resumed';
    if v_msg is not null or not v_enabled then
      raise exception 'an unresolvable task title must be null, got %', v_msg;
    end if;
    if v_snapshot::text like '%Deleted task%' or v_snapshot::text like '%a task%' then
      raise exception 'the snapshot must never contain a placeholder task name';
    end if;
    -- every event carries its actor
    select count(*) into v_count from jsonb_array_elements(v_events) e
      where e ->> 'actor_user_id' is distinct from v_owner::text or e ->> 'actor_name' is distinct from 'Abrar Ahmed';
    if v_count <> 0 then raise exception '% events are missing their actor id/name', v_count; end if;
    select e ->> 'actor_name' into v_msg
      from jsonb_array_elements(v_snapshot -> 'members') m, jsonb_array_elements(m -> 'events') e
      where m ->> 'user_id' = v_member::text limit 1;
    if v_msg is distinct from 'Rachel Smith' then raise exception 'a second member''s events must name that member'; end if;
    -- events with no task name what they are about
    select e ->> 'subject' into v_msg from jsonb_array_elements(v_events) e where e ->> 'type' = 'goal_created';
    if v_msg is distinct from 'Ship v1' then raise exception 'a goal event must carry the goal name, got %', v_msg; end if;
    select e ->> 'subject' into v_msg from jsonb_array_elements(v_events) e where e ->> 'type' = 'resource_uploaded';
    if v_msg is distinct from 'plan.pdf' then raise exception 'a resource event must carry the file name, got %', v_msg; end if;
    -- and the unresolvable task is left out of task_activity rather than named
    select count(*) into v_count
      from jsonb_array_elements(v_snapshot -> 'members') m, jsonb_array_elements(m -> 'task_activity') t
      where t ->> 'task_id' = v_ghost::text;
    if v_count <> 0 then raise exception 'an unresolvable task must not appear in task_activity'; end if;
    raise notice 'ok: every event resolves its task and actor; nothing is ever called "a task" or "Deleted task"';

    -- ── 5b. current state at report_end ───────────────────────────────────
    select t into v_item
      from jsonb_array_elements(v_snapshot -> 'members') m, jsonb_array_elements(m -> 'task_activity') t
      where t ->> 'task_id' = v_evo::text;
    if v_item ->> 'current_status' <> 'working' or v_item ->> 'status_end' <> 'in_progress' then
      raise exception 'completed-then-reopened-then-resumed must read working/in_progress, got %', v_item;
    end if;
    select t into v_item
      from jsonb_array_elements(v_snapshot -> 'members') m, jsonb_array_elements(m -> 'task_activity') t
      where t ->> 'task_id' = v_done::text;
    if v_item ->> 'current_status' <> 'completed' or v_item ->> 'status_end' <> 'completed' then
      raise exception 'a task that ended completed must read completed, got %', v_item;
    end if;
    -- the record says paused NOW, but the window ended while it was running
    select t into v_item
      from jsonb_array_elements(v_snapshot -> 'members') m, jsonb_array_elements(m -> 'task_activity') t
      where t ->> 'task_id' = v_later::text;
    if v_item ->> 'current_status' <> 'working' then
      raise exception 'a task changed after report_end must read as it was AT report_end (working), got %', v_item;
    end if;
    raise notice 'ok: current_status is the state at report_end, not the number of completions';

    -- ── 5c. metrics ───────────────────────────────────────────────────────
    if (v_snapshot -> 'metrics' ->> 'tasks_completed')::int <> 1 then
      raise exception 'tasks_completed should be 1 (one task, completed twice; the reopened one is working), got %',
        v_snapshot -> 'metrics' ->> 'tasks_completed';
    end if;
    if (v_snapshot -> 'metrics' ->> 'tasks_worked_on')::int <> 6 then
      raise exception 'tasks_worked_on should be 6, got %', v_snapshot -> 'metrics' ->> 'tasks_worked_on';
    end if;
    -- the raw event count is still there, and still counts every completion
    if (v_snapshot -> 'workspace_changes' ->> 'tasks_completed')::int <> 3 then
      raise exception 'workspace_changes.tasks_completed is the raw event count (3), got %',
        v_snapshot -> 'workspace_changes' ->> 'tasks_completed';
    end if;
    -- durations are exactly the recorded time (60 + 20 + 30 + 10 minutes for the owner)
    select (m ->> 'focused_seconds')::int into v_count
      from jsonb_array_elements(v_snapshot -> 'members') m where m ->> 'user_id' = v_owner::text;
    if v_count <> 7200 then raise exception 'owner focused_seconds should be 7200, got %', v_count; end if;
    if (v_snapshot ->> 'total_focused_seconds')::int <> 9000 then
      raise exception 'total_focused_seconds should be 9000, got %', v_snapshot ->> 'total_focused_seconds';
    end if;
    raise notice 'ok: metrics count distinct tasks still completed at the end; durations unchanged';

    -- ── 5d. a personal workspace says so ──────────────────────────────────
    v_snapshot := public.generate_workspace_daily_snapshot(v_personal, v_win_start, v_win_end, 'UTC');
    if v_snapshot ->> 'workspace_type' <> 'personal' then
      raise exception 'a personal workspace snapshot must say personal, got %', v_snapshot ->> 'workspace_type';
    end if;
    raise notice 'ok: the snapshot names the workspace type';
  end;
end $$;

-- ── cleanup ──────────────────────────────────────────────────────────────────
do $$
begin
  perform set_config('request.jwt.claims', null, true);
  -- An account cannot go while it owns a shared workspace.
  delete from public.workspaces where owner_id in (select id from auth.users where email like '%@dailyreports.test');
  delete from auth.users where email like '%@dailyreports.test';
  raise notice '0042 daily reports setting: all checks passed';
end $$;
