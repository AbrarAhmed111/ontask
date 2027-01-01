-- Manual verification for migration 0049 (Daily Updates).
-- Run in a scratch/staging project after migrations 0001-0049 (or with the
-- PGlite harness described in the project notes).
--
-- Covers what the UI can only mirror: one update per member per day, separate
-- items with sections and order, task references that must belong to the same
-- workspace (and survive the task being deleted), mentions that must be current
-- members (and notify once, never twice), that nothing but the RPC can write,
-- that a Daily Update never changes a task or writes activity, that a blocker
-- item is only a report, workspace isolation on every read path, the task
-- picker's ranking, and that the Daily Report's snapshot receives the updates
-- as context (and is untouched when there are none).
--
-- Everything raises on the first failed expectation; a clean run ends with the
-- final NOTICE. Test users are removed at the end.

create or replace function public._daily_updates_test_expect_error(p_sql text, p_needle text)
returns void language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    if position(p_needle in sqlerrm) = 0 then
      raise exception 'expected an error containing "%", got: %', p_needle, sqlerrm;
    end if;
    return;
  end;
  raise exception 'expected an error containing "%", but it succeeded: %', p_needle, p_sql;
end;
$$;

do $$
declare
  v_abrar uuid := gen_random_uuid();     -- owner and author
  v_iqra uuid := gen_random_uuid();      -- mentioned
  v_rachel uuid := gen_random_uuid();    -- mentioned later
  v_araysh uuid := gen_random_uuid();    -- member who never reports
  v_removed uuid := gen_random_uuid();   -- member who reports, then is removed
  v_outsider uuid := gen_random_uuid();  -- member of another workspace only
  v_dual uuid := gen_random_uuid();      -- member of BOTH workspaces (the picker must not mix them)
  v_ws uuid;
  v_ws_b uuid;
  v_ws_personal uuid;
  v_today date;
  v_task_slack uuid;
  v_task_pay uuid;
  v_task_next uuid;
  v_task_done_other uuid;
  v_task_search uuid;
  v_task_b uuid;
  v_task_goal uuid;
  v_task_sub uuid;
  v_goal uuid;
  v_task_gone uuid;
  v_task_dual_a uuid;
  v_task_dual_b uuid;
  v_update public.daily_updates%rowtype;
  v_update2 public.daily_updates%rowtype;
  v_count int;
  v_before int;
  v_events_before int;
  v_status text;
  v_json jsonb;
  v_item jsonb;
  v_snapshot jsonb;
  v_first_submitted timestamptz;
  v_titles text[];
begin
  insert into auth.users (id, email) values
    (v_abrar, 'dailyupdates.test.abrar@example.com'),
    (v_iqra, 'dailyupdates.test.iqra@example.com'),
    (v_rachel, 'dailyupdates.test.rachel@example.com'),
    (v_araysh, 'dailyupdates.test.araysh@example.com'),
    (v_removed, 'dailyupdates.test.removed@example.com'),
    (v_outsider, 'dailyupdates.test.outsider@example.com'),
    (v_dual, 'dailyupdates.test.dual@example.com');
  update public.profiles set full_name = 'Abrar Ahmed' where id = v_abrar;
  update public.profiles set full_name = 'Iqra Nadeem' where id = v_iqra;
  update public.profiles set full_name = 'Rachel Moore' where id = v_rachel;
  update public.profiles set full_name = 'Araysh' where id = v_araysh;
  update public.profiles set full_name = 'Removed Member' where id = v_removed;

  insert into public.workspaces (name, owner_id, timezone)
    values ('Daily Updates A', v_abrar, 'UTC') returning id into v_ws;
  insert into public.workspaces (name, owner_id, timezone)
    values ('Daily Updates B', v_outsider, 'UTC') returning id into v_ws_b;
  -- the owner's membership is added by the workspace trigger (0004)
  insert into public.workspace_members (workspace_id, user_id, role) values
    (v_ws, v_iqra, 'member'), (v_ws, v_rachel, 'member'),
    (v_ws, v_araysh, 'member'), (v_ws, v_removed, 'member'),
    (v_ws, v_dual, 'member'), (v_ws_b, v_dual, 'member');
  -- every profile gets its personal workspace automatically (0028)
  select id into v_ws_personal from public.workspaces
    where owner_id = v_abrar and type = 'personal';
  if v_ws_personal is null then
    raise exception 'expected the profile to have a personal workspace';
  end if;

  v_today := public.workspace_local_date(v_ws);
  if v_today is distinct from (now() at time zone 'UTC')::date then
    raise exception 'workspace_local_date is not today in the workspace timezone';
  end if;

    perform set_config('ontask.skip_assignee_collaborator_sync', 'on', true);
  insert into public.workspace_tasks (workspace_id, created_by, assigned_to, title, planned_seconds, position, status)
    values (v_ws, v_abrar, v_abrar, 'OnTask Integration to Slack', 3600, 1000, 'completed')
    returning id into v_task_slack;
    perform set_config('ontask.skip_assignee_collaborator_sync', '', true);
    insert into public.task_collaborators (task_id, workspace_id, user_id, participation_status, started_at, completed_at)
      select t.id, t.workspace_id, t.assigned_to, t.status,
        case when t.status = 'working' then now() end, case when t.status = 'completed' then now() end
      from public.workspace_tasks t where t.workspace_id = v_ws and t.assigned_to is not null
      on conflict (task_id, user_id) where removed_at is null do nothing;
  insert into public.workspace_tasks (workspace_id, created_by, assigned_to, title, planned_seconds, position)
    values (v_ws, v_abrar, v_iqra, 'Payment Integration', 3600, 2000)
    returning id into v_task_pay;
  insert into public.workspace_tasks (workspace_id, created_by, assigned_to, title, planned_seconds, position)
    values (v_ws, v_abrar, v_abrar, 'Slack Notification Preferences', 3600, 3000)
    returning id into v_task_next;
  insert into public.workspace_tasks (workspace_id, created_by, assigned_to, title, planned_seconds, position)
    values (v_ws_b, v_outsider, v_outsider, 'Other workspace task', 3600, 1000)
    returning id into v_task_b;

  -- ── 1. create: three sections, several items, a task reference, a mention ──
  -- what Activity holds before anyone reports (section 5 checks it did not grow)
  select count(*) into v_events_before from public.task_events where workspace_id = v_ws;
  perform set_config('request.jwt.claims', json_build_object('sub', v_abrar, 'role', 'authenticated')::text, true);
  set local role authenticated;

  v_update := public.submit_daily_update(v_ws, v_today, jsonb_build_array(
    jsonb_build_object('type', 'done', 'content', 'Completed Slack integration', 'task_id', v_task_slack),
    jsonb_build_object('type', 'done', 'content', 'Fixed Daily Report notifications'),
    jsonb_build_object('type', 'done', 'content', 'Tested Slack OAuth'),
    jsonb_build_object('type', 'blocker', 'content', 'Waiting for Stripe credentials from @Iqra Nadeem',
      'task_id', v_task_pay, 'mentioned_user_ids', jsonb_build_array(v_iqra, v_abrar)),
    jsonb_build_object('type', 'next', 'content', 'Finish notification preferences', 'task_id', v_task_next),
    jsonb_build_object('type', 'next', 'content', 'Deploy production changes')
  ));
  reset role;

  if v_update.user_id <> v_abrar or v_update.report_date <> v_today
     or v_update.submitted_at is null or v_update.edited_at is not null then
    raise exception 'a first submission should be submitted and not edited (%)', v_update;
  end if;
  v_first_submitted := v_update.submitted_at;

  select count(*) into v_count from public.daily_update_items where daily_update_id = v_update.id;
  if v_count <> 6 then
    raise exception 'expected 6 separate items, got %', v_count;
  end if;
  select count(*) into v_count from public.daily_update_items
    where daily_update_id = v_update.id and item_type = 'done' and position in (0, 1, 2);
  if v_count <> 3 then
    raise exception 'the three done items should be numbered 0..2 within their section';
  end if;
  select count(*) into v_count from public.daily_update_item_mentions m
    join public.daily_update_items i on i.id = m.item_id where i.daily_update_id = v_update.id;
  if v_count <> 1 then
    raise exception 'expected one mention (the author tagging themselves is dropped), got %', v_count;
  end if;
  raise notice 'create: three sections, separate ordered items, task refs and a mention stored';

  -- ── 2. one update per member per day ───────────────────────────────────────
  begin
    insert into public.daily_updates (workspace_id, user_id, report_date) values (v_ws, v_abrar, v_today);
    raise exception 'a second row for the same member and day was accepted';
  exception when unique_violation then
    null;
  end;

  -- ── 3. submitting the same content again is not an edit ────────────────────
  perform set_config('request.jwt.claims', json_build_object('sub', v_abrar, 'role', 'authenticated')::text, true);
  set local role authenticated;
  v_update2 := public.submit_daily_update(v_ws, v_today, jsonb_build_array(
    jsonb_build_object('type', 'done', 'content', 'Completed Slack integration', 'task_id', v_task_slack),
    jsonb_build_object('type', 'done', 'content', 'Fixed Daily Report notifications'),
    jsonb_build_object('type', 'done', 'content', 'Tested Slack OAuth'),
    jsonb_build_object('type', 'blocker', 'content', 'Waiting for Stripe credentials from @Iqra Nadeem',
      'task_id', v_task_pay, 'mentioned_user_ids', jsonb_build_array(v_iqra)),
    jsonb_build_object('type', 'next', 'content', 'Finish notification preferences', 'task_id', v_task_next),
    jsonb_build_object('type', 'next', 'content', 'Deploy production changes')
  ));
  reset role;
  if v_update2.id <> v_update.id or v_update2.edited_at is not null then
    raise exception 're-submitting identical content must not mark the update edited';
  end if;
  raise notice 'idempotent: identical re-submission changes nothing';

  -- ── 4. mention notifications: once per update, edits notify only new people
  select count(*) into v_count from public.notifications
    where user_id = v_iqra and notification_type = 'daily_update_mention' and entity_id = v_update.id;
  if v_count <> 1 then
    raise exception 'Iqra should have exactly one mention notification, got %', v_count;
  end if;
  select count(*) into v_count from public.notifications
    where user_id = v_abrar and notification_type = 'daily_update_mention';
  if v_count <> 0 then
    raise exception 'the author must never be notified about their own mention';
  end if;

  -- EDIT: change wording of the blocker (Iqra still tagged) and tag Rachel too.
  perform set_config('request.jwt.claims', json_build_object('sub', v_abrar, 'role', 'authenticated')::text, true);
  set local role authenticated;
  v_update2 := public.submit_daily_update(v_ws, v_today, jsonb_build_array(
    jsonb_build_object('type', 'done', 'content', 'Completed Slack integration', 'task_id', v_task_slack),
    jsonb_build_object('type', 'blocker', 'content', 'Still waiting for Stripe credentials from @Iqra Nadeem, cc @Rachel Moore',
      'task_id', v_task_pay, 'mentioned_user_ids', jsonb_build_array(v_iqra, v_rachel)),
    jsonb_build_object('type', 'next', 'content', 'Deploy production changes')
  ));
  reset role;
  if v_update2.id <> v_update.id then
    raise exception 'an edit must update the same row, not create another';
  end if;
  if v_update2.edited_at is null or v_update2.submitted_at <> v_first_submitted then
    raise exception 'an edit sets edited_at and keeps the original submitted_at';
  end if;
  select count(*) into v_count from public.daily_updates where workspace_id = v_ws and user_id = v_abrar;
  if v_count <> 1 then raise exception 'editing produced % rows', v_count; end if;
  select count(*) into v_count from public.daily_update_items where daily_update_id = v_update.id;
  if v_count <> 3 then raise exception 'the edit should have replaced the items (3), got %', v_count; end if;

  select count(*) into v_count from public.notifications
    where user_id = v_iqra and notification_type = 'daily_update_mention';
  if v_count <> 1 then
    raise exception 'editing must not notify Iqra again (has %)', v_count;
  end if;
  select count(*) into v_count from public.notifications
    where user_id = v_rachel and notification_type = 'daily_update_mention' and entity_id = v_update.id;
  if v_count <> 1 then
    raise exception 'a member newly tagged while editing is notified once (got %)', v_count;
  end if;

  -- drop Rachel's tag, then add it back: still just the one notification
  perform set_config('request.jwt.claims', json_build_object('sub', v_abrar, 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform public.submit_daily_update(v_ws, v_today, jsonb_build_array(
    jsonb_build_object('type', 'done', 'content', 'Completed Slack integration', 'task_id', v_task_slack),
    jsonb_build_object('type', 'blocker', 'content', 'Still waiting for Stripe credentials', 'task_id', v_task_pay,
      'mentioned_user_ids', jsonb_build_array(v_iqra))
  ));
  perform public.submit_daily_update(v_ws, v_today, jsonb_build_array(
    jsonb_build_object('type', 'done', 'content', 'Completed Slack integration', 'task_id', v_task_slack),
    jsonb_build_object('type', 'blocker', 'content', 'Still waiting for Stripe credentials, cc Rachel', 'task_id', v_task_pay,
      'mentioned_user_ids', jsonb_build_array(v_iqra, v_rachel))
  ));
  reset role;
  select count(*) into v_count from public.notifications
    where user_id in (v_iqra, v_rachel) and notification_type = 'daily_update_mention';
  if v_count <> 2 then
    raise exception 'untagging then re-tagging must not notify again (total %)', v_count;
  end if;
  -- the notification carries who, and points at the update
  select count(*) into v_count from public.notifications
    where user_id = v_iqra and notification_type = 'daily_update_mention'
      and entity_type = 'daily_update' and actor_id = v_abrar
      and title = 'Abrar Ahmed mentioned you in a Daily Update';
  if v_count <> 1 then raise exception 'the mention notification is not addressed as expected'; end if;
  raise notice 'mentions: notified once per update; edits notify only newly tagged members';

  -- ── 5. a Daily Update never changes a task or writes activity ──────────────
  select status into v_status from public.workspace_tasks where id = v_task_pay;
  if v_status <> 'queued' then
    raise exception 'a blocker item changed the task to %', v_status;
  end if;
  select count(*) into v_count from public.task_blockers where workspace_id = v_ws;
  if v_count <> 0 then raise exception 'a blocker item created a real task blocker'; end if;
  -- Activity is what happened to the work: submitting and editing (several times above)
  -- added nothing to it, of any type.
  select count(*) into v_count from public.task_events where workspace_id = v_ws;
  if v_count <> v_events_before then
    raise exception 'a Daily Update wrote activity (% rows before, % after)', v_events_before, v_count;
  end if;
  raise notice 'reporting layer: no task state change, no real blocker, no activity row';

  -- ── 6. workspace isolation on writes ───────────────────────────────────────
  perform set_config('request.jwt.claims', json_build_object('sub', v_abrar, 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform public._daily_updates_test_expect_error(
    format($q$select public.submit_daily_update(%L, %L, %L::jsonb)$q$, v_ws, v_today,
      jsonb_build_array(jsonb_build_object('type', 'done', 'content', 'x', 'task_id', v_task_b))::text),
    'does not belong to this workspace');
  perform public._daily_updates_test_expect_error(
    format($q$select public.submit_daily_update(%L, %L, %L::jsonb)$q$, v_ws, v_today,
      jsonb_build_array(jsonb_build_object('type', 'blocker', 'content', 'x',
        'mentioned_user_ids', jsonb_build_array(v_outsider)))::text),
    'only current workspace members');
  perform public._daily_updates_test_expect_error(
    format($q$select public.submit_daily_update(%L, %L, %L::jsonb)$q$, v_ws_b, v_today,
      jsonb_build_array(jsonb_build_object('type', 'done', 'content', 'x'))::text),
    'workspace not found');
  perform public._daily_updates_test_expect_error(
    format($q$select public.submit_daily_update(%L, %L, %L::jsonb)$q$, v_ws, v_today,
      jsonb_build_array(jsonb_build_object('type', 'done', 'content', 'x', 'task_id', 'not-a-uuid'))::text),
    'invalid task reference');
  -- not for another day, and not for a personal workspace
  perform public._daily_updates_test_expect_error(
    format($q$select public.submit_daily_update(%L, %L, %L::jsonb)$q$, v_ws, v_today - 2,
      jsonb_build_array(jsonb_build_object('type', 'done', 'content', 'x'))::text),
    'only report for today');
  perform public._daily_updates_test_expect_error(
    format($q$select public.submit_daily_update(%L, %L, %L::jsonb)$q$, v_ws, v_today + 1,
      jsonb_build_array(jsonb_build_object('type', 'done', 'content', 'x'))::text),
    'only report for today');
  perform public._daily_updates_test_expect_error(
    format($q$select public.submit_daily_update(%L, %L, %L::jsonb)$q$, v_ws_personal, v_today,
      jsonb_build_array(jsonb_build_object('type', 'done', 'content', 'x'))::text),
    'only available in shared workspaces');
  reset role;

  -- an outsider cannot report into workspace A either
  perform set_config('request.jwt.claims', json_build_object('sub', v_outsider, 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform public._daily_updates_test_expect_error(
    format($q$select public.submit_daily_update(%L, %L, %L::jsonb)$q$, v_ws, v_today,
      jsonb_build_array(jsonb_build_object('type', 'done', 'content', 'x'))::text),
    'workspace not found');
  -- ...or read it, through the RPC or the tables
  perform public._daily_updates_test_expect_error(
    format($q$select public.get_daily_updates(%L, %L)$q$, v_ws, v_today), 'workspace not found');
  select count(*) into v_count from public.daily_updates where workspace_id = v_ws;
  if v_count <> 0 then raise exception 'an outsider can read another workspace''s updates (%)', v_count; end if;
  select count(*) into v_count from public.daily_update_items where workspace_id = v_ws;
  if v_count <> 0 then raise exception 'an outsider can read another workspace''s items'; end if;
  select count(*) into v_count from public.daily_update_item_mentions where workspace_id = v_ws;
  if v_count <> 0 then raise exception 'an outsider can read another workspace''s mentions'; end if;
  perform public._daily_updates_test_expect_error(
    format($q$select * from public.daily_update_task_candidates(%L, 'next', '', 10)$q$, v_ws), 'workspace not found');
  reset role;
  raise notice 'isolation: no cross-workspace task, mention, write or read';

  -- ── 7. nothing but the RPC can write ───────────────────────────────────────
  perform set_config('request.jwt.claims', json_build_object('sub', v_abrar, 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform public._daily_updates_test_expect_error(
    format($q$insert into public.daily_updates (workspace_id, user_id, report_date) values (%L, %L, %L)$q$, v_ws, v_abrar, v_today - 5),
    'permission denied');
  perform public._daily_updates_test_expect_error(
    format($q$update public.daily_update_items set content = 'changed' where daily_update_id = %L$q$, v_update.id),
    'permission denied');
  perform public._daily_updates_test_expect_error(
    format($q$delete from public.daily_updates where id = %L$q$, v_update.id), 'permission denied');
  perform public._daily_updates_test_expect_error(
    format($q$insert into public.daily_update_item_mentions (item_id, workspace_id, mentioned_user_id)
      select id, workspace_id, %L from public.daily_update_items limit 1$q$, v_rachel), 'permission denied');
  reset role;
  raise notice 'no direct table writes';

  -- ── 8. item validation ─────────────────────────────────────────────────────
  perform set_config('request.jwt.claims', json_build_object('sub', v_iqra, 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform public._daily_updates_test_expect_error(
    format($q$select public.submit_daily_update(%L, %L, '[]'::jsonb)$q$, v_ws, v_today), 'at least one item');
  perform public._daily_updates_test_expect_error(
    format($q$select public.submit_daily_update(%L, %L, %L::jsonb)$q$, v_ws, v_today,
      jsonb_build_array(jsonb_build_object('type', 'done', 'content', '   '))::text), 'cannot be empty');
  perform public._daily_updates_test_expect_error(
    format($q$select public.submit_daily_update(%L, %L, %L::jsonb)$q$, v_ws, v_today,
      jsonb_build_array(jsonb_build_object('type', 'wrong', 'content', 'x'))::text), 'done, blocker or next');
  perform public._daily_updates_test_expect_error(
    format($q$select public.submit_daily_update(%L, %L, %L::jsonb)$q$, v_ws, v_today,
      jsonb_build_array(jsonb_build_object('type', 'done', 'content', repeat('a', 501)))::text), 'too long');
  perform public._daily_updates_test_expect_error(
    format($q$select public.submit_daily_update(%L, %L, %L::jsonb)$q$, v_ws, v_today,
      (select jsonb_agg(jsonb_build_object('type', 'next', 'content', 'item ' || g)) from generate_series(1, 21) g)::text),
    'at most 20');
  -- a pasted line break becomes a space: still ONE item
  v_update2 := public.submit_daily_update(v_ws, v_today, jsonb_build_array(
    jsonb_build_object('type', 'done', 'content', E'Completed payment API\nAdded validation')));
  reset role;
  select count(*) into v_count from public.daily_update_items where daily_update_id = v_update2.id;
  if v_count <> 1 then raise exception 'a line break must not split an item on the server'; end if;

  -- ── 9. reading a day: only members who reported have a row ─────────────────
  perform set_config('request.jwt.claims', json_build_object('sub', v_araysh, 'role', 'authenticated')::text, true);
  set local role authenticated;
  v_json := public.get_daily_updates(v_ws, v_today);
  reset role;
  if jsonb_array_length(v_json) <> 2 then
    raise exception 'expected 2 reported members, got %', jsonb_array_length(v_json);
  end if;
  if exists (select 1 from jsonb_array_elements(v_json) e where (e ->> 'user_id')::uuid = v_araysh) then
    raise exception 'a member who has not reported must have no update row (Not Reported is "no row", not an empty update)';
  end if;
  -- items come back resolved: title, kind, and mentions by user id
  select e into v_item from jsonb_array_elements(v_json) e where (e ->> 'user_id')::uuid = v_abrar;
  if v_item -> 'items' -> 0 -> 'task' ->> 'title' <> 'OnTask Integration to Slack'
     or v_item -> 'items' -> 0 -> 'task' ->> 'kind' <> 'task' then
    raise exception 'the task reference did not resolve: %', v_item -> 'items' -> 0;
  end if;
  if (select array_agg(x order by x) from jsonb_array_elements_text(v_item -> 'items' -> 1 -> 'mentioned_user_ids') x)
     is distinct from (select array_agg(x order by x) from unnest(array[v_iqra::text, v_rachel::text]) x) then
    raise exception 'mentions did not come back by user id: %', v_item -> 'items' -> 1;
  end if;
  raise notice 'reading: Not Reported has no row; items resolve their task and mentions';

  -- ── 10. history: another day's update coexists and is untouched ────────────
  insert into public.daily_updates (workspace_id, user_id, report_date, submitted_at)
    values (v_ws, v_abrar, v_today - 1, now() - interval '1 day') returning * into v_update2;
  insert into public.daily_update_items (daily_update_id, workspace_id, item_type, content, position)
    values (v_update2.id, v_ws, 'done', 'Yesterday''s work', 0);
  perform set_config('request.jwt.claims', json_build_object('sub', v_abrar, 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform public.submit_daily_update(v_ws, v_today, jsonb_build_array(
    jsonb_build_object('type', 'done', 'content', 'Completed Slack integration again')));
  v_json := public.get_daily_updates(v_ws, v_today - 1);
  reset role;
  if jsonb_array_length(v_json) <> 1 or v_json -> 0 -> 'items' -> 0 ->> 'content' <> 'Yesterday''s work' then
    raise exception 'today''s submission disturbed yesterday''s update: %', v_json;
  end if;
  select count(*) into v_count from public.daily_updates where workspace_id = v_ws and user_id = v_abrar;
  if v_count <> 2 then raise exception 'history should hold one row per day (2), got %', v_count; end if;
  raise notice 'history: one row per day, an earlier day is preserved';

  -- put the update back to the fuller version for the report checks below
  perform set_config('request.jwt.claims', json_build_object('sub', v_abrar, 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform public.submit_daily_update(v_ws, v_today, jsonb_build_array(
    jsonb_build_object('type', 'done', 'content', 'Finished the Slack integration', 'task_id', v_task_slack),
    jsonb_build_object('type', 'blocker', 'content', 'Waiting for production credentials from @Iqra Nadeem',
      'task_id', v_task_pay, 'mentioned_user_ids', jsonb_build_array(v_iqra)),
    jsonb_build_object('type', 'next', 'content', 'Test Slack notifications', 'task_id', v_task_next)
  ));
  reset role;

  -- ── 11. a deleted task keeps the update ────────────────────────────────────
  insert into public.workspace_tasks (workspace_id, created_by, assigned_to, title, planned_seconds, position)
    values (v_ws, v_abrar, v_abrar, 'Soon deleted', 3600, 5000) returning id into v_task_gone;
  perform set_config('request.jwt.claims', json_build_object('sub', v_araysh, 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform public.submit_daily_update(v_ws, v_today, jsonb_build_array(
    jsonb_build_object('type', 'done', 'content', 'Wrapped up the soon-deleted work', 'task_id', v_task_gone)));
  reset role;
  delete from public.workspace_tasks where id = v_task_gone;
  select count(*) into v_count from public.daily_update_items where task_id = v_task_gone;
  if v_count <> 1 then raise exception 'deleting a task removed the update item that referenced it'; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', v_abrar, 'role', 'authenticated')::text, true);
  set local role authenticated;
  v_json := public.get_daily_updates(v_ws, v_today);
  reset role;
  select e into v_item from jsonb_array_elements(v_json) e where (e ->> 'user_id')::uuid = v_araysh;
  if v_item -> 'items' -> 0 ->> 'content' <> 'Wrapped up the soon-deleted work'
     or v_item -> 'items' -> 0 ->> 'task_id' is null
     or v_item -> 'items' -> 0 -> 'task' <> 'null'::jsonb then
    raise exception 'a deleted task should read as a reference with no task: %', v_item -> 'items' -> 0;
  end if;
  -- and the author can still edit the update they wrote (the stale reference is kept)
  perform set_config('request.jwt.claims', json_build_object('sub', v_araysh, 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform public.submit_daily_update(v_ws, v_today, jsonb_build_array(
    jsonb_build_object('type', 'done', 'content', 'Wrapped up the work (reworded)', 'task_id', v_task_gone)));
  reset role;
  select count(*) into v_count from public.daily_update_items
    where task_id = v_task_gone and content = 'Wrapped up the work (reworded)';
  if v_count <> 1 then raise exception 'editing an update with a deleted task failed'; end if;
  -- ...but a task id that was never in the update or the workspace is still refused
  perform set_config('request.jwt.claims', json_build_object('sub', v_araysh, 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform public._daily_updates_test_expect_error(
    format($q$select public.submit_daily_update(%L, %L, %L::jsonb)$q$, v_ws, v_today,
      jsonb_build_array(jsonb_build_object('type', 'done', 'content', 'x', 'task_id', gen_random_uuid()))::text),
    'does not belong to this workspace');
  reset role;
  raise notice 'a deleted task leaves the update, and the update stays editable';

  -- ── 12. the task picker ────────────────────────────────────────────────────
  insert into public.goals (workspace_id, name, created_by) values (v_ws, 'Launch Product', v_abrar)
    returning id into v_goal;
  insert into public.workspace_tasks (workspace_id, goal_id, created_by, assigned_to, title, planned_seconds, position)
    values (v_ws, v_goal, v_abrar, v_abrar, 'Build the onboarding flow', 3600, 6000) returning id into v_task_goal;
  insert into public.workspace_tasks (workspace_id, goal_id, parent_task_id, created_by, assigned_to, title, planned_seconds, position)
    values (v_ws, v_goal, v_task_goal, v_abrar, v_abrar, 'Finish onboarding copy', 1800, 7000) returning id into v_task_sub;
  perform set_config('request.jwt.claims', '', true);
  -- a task somebody else owns that Abrar never touched
  insert into public.workspace_tasks (workspace_id, created_by, assigned_to, title, planned_seconds, position)
    values (v_ws, v_abrar, v_iqra, 'Unrelated reporting export', 3600, 8000) returning id into v_task_done_other;
  -- a queued, unassigned, untouched task only search should reach
  insert into public.workspace_tasks (workspace_id, created_by, title, planned_seconds, position)
    values (v_ws, v_abrar, 'Zebra migration', 3600, 9000) returning id into v_task_search;
  -- Abrar worked on the completed Slack task recently (a real event, not just a status)
  insert into public.task_events (task_id, workspace_id, actor_id, event_type, metadata)
    values (v_task_slack, v_ws, v_abrar, 'completed', jsonb_build_object('title', 'OnTask Integration to Slack'));

  perform set_config('request.jwt.claims', json_build_object('sub', v_abrar, 'role', 'authenticated')::text, true);
  set local role authenticated;
  select array_agg(c.title order by ord) into v_titles
    from (select title, row_number() over () as ord
          from public.daily_update_task_candidates(v_ws, 'done', '', 12)) c;
  if v_titles is null or v_titles[1] <> 'OnTask Integration to Slack' then
    raise exception 'done: the completed task he worked on should come first, got %', v_titles;
  end if;
  if 'Zebra migration' = any (v_titles) or 'Unrelated reporting export' = any (v_titles)
     or 'Other workspace task' = any (v_titles) then
    raise exception 'done: an unrelated task leaked into the suggestions: %', v_titles;
  end if;

  select array_agg(c.title order by ord) into v_titles
    from (select title, row_number() over () as ord
          from public.daily_update_task_candidates(v_ws, 'next', '', 12)) c;
  if v_titles is null or not ('Slack Notification Preferences' = any (v_titles))
     or not ('Build the onboarding flow' = any (v_titles))
     or not ('Finish onboarding copy' = any (v_titles)) then
    raise exception 'next: queued assigned tasks (Goal tasks and subtasks included) expected first, got %', v_titles;
  end if;
  if 'OnTask Integration to Slack' = any (v_titles) then
    raise exception 'next: a completed task must not be suggested as next';
  end if;

  select array_agg(c.title) into v_titles
    from public.daily_update_task_candidates(v_ws, 'blocker', '', 12) c;
  if 'Zebra migration' = any (v_titles) or 'Unrelated reporting export' = any (v_titles)
     or 'OnTask Integration to Slack' = any (v_titles) then
    raise exception 'blocker: only unfinished tasks of his own belong here, got %', v_titles;
  end if;

  -- search reaches a task that is not his, and never another workspace's
  select array_agg(c.title) into v_titles
    from public.daily_update_task_candidates(v_ws, 'next', 'zebra', 12) c;
  if v_titles is distinct from array['Zebra migration'] then
    raise exception 'search should find the unassigned task, got %', v_titles;
  end if;
  select array_agg(c.title) into v_titles
    from public.daily_update_task_candidates(v_ws, 'next', 'other workspace', 12) c;
  if v_titles is not null then
    raise exception 'search returned another workspace''s task: %', v_titles;
  end if;
  -- a % in the query is text, not a wildcard
  select count(*) into v_count from public.daily_update_task_candidates(v_ws, 'next', '%', 12);
  if v_count <> 0 then raise exception 'a literal percent sign matched every task'; end if;
  -- the limit holds
  select count(*) into v_count from public.daily_update_task_candidates(v_ws, 'next', 'a', 2);
  if v_count > 2 then raise exception 'the limit was ignored (%)', v_count; end if;
  select kind into v_status from public.daily_update_task_candidates(v_ws, 'next', 'onboarding copy', 5);
  if v_status <> 'goal_subtask' then raise exception 'a Goal subtask should report its kind, got %', v_status; end if;
  reset role;

  -- A member of TWO workspaces sees each one's own tasks in its own picker, never the
  -- other's (row-level security alone would not separate these: they can read both).
  perform set_config('request.jwt.claims', '', true);
  insert into public.workspace_tasks (workspace_id, created_by, assigned_to, title, planned_seconds, position)
    values (v_ws, v_abrar, v_dual, 'Dual member task in A', 3600, 10000) returning id into v_task_dual_a;
  insert into public.workspace_tasks (workspace_id, created_by, assigned_to, title, planned_seconds, position)
    values (v_ws_b, v_outsider, v_dual, 'Dual member task in B', 3600, 2000) returning id into v_task_dual_b;
  perform set_config('request.jwt.claims', json_build_object('sub', v_dual, 'role', 'authenticated')::text, true);
  set local role authenticated;
  select array_agg(c.title) into v_titles from public.daily_update_task_candidates(v_ws, 'next', '', 12) c;
  if not ('Dual member task in A' = any (v_titles)) or 'Dual member task in B' = any (v_titles) then
    raise exception 'workspace A''s picker showed the wrong workspace''s tasks: %', v_titles;
  end if;
  select array_agg(c.title) into v_titles from public.daily_update_task_candidates(v_ws, 'next', 'dual member', 12) c;
  if v_titles is distinct from array['Dual member task in A'] then
    raise exception 'workspace A''s search reached another workspace: %', v_titles;
  end if;
  select array_agg(c.title) into v_titles from public.daily_update_task_candidates(v_ws_b, 'next', '', 12) c;
  if not ('Dual member task in B' = any (v_titles)) or 'Dual member task in A' = any (v_titles) then
    raise exception 'workspace B''s picker showed the wrong workspace''s tasks: %', v_titles;
  end if;
  -- and neither can reference the other's task from the wrong workspace
  perform public._daily_updates_test_expect_error(
    format($q$select public.submit_daily_update(%L, %L, %L::jsonb)$q$, v_ws, v_today,
      jsonb_build_array(jsonb_build_object('type', 'done', 'content', 'x', 'task_id', v_task_dual_b))::text),
    'does not belong to this workspace');
  reset role;
  raise notice 'task picker: relevance ranking per section, search, isolation, limit';

  -- ── 13. the Daily Report snapshot receives the updates ─────────────────────
  perform set_config('request.jwt.claims', json_build_object('sub', v_abrar, 'role', 'authenticated')::text, true);
  set local role authenticated;
  v_snapshot := public.generate_workspace_daily_snapshot(
    v_ws, now() - interval '1 day', now() + interval '1 hour', 'UTC');
  reset role;
  if not (v_snapshot ? 'daily_updates') then
    raise exception 'the snapshot has no daily_updates key';
  end if;
  -- the deterministic part is still there
  if not (v_snapshot ? 'members' and v_snapshot ? 'metrics' and v_snapshot ? 'blockers'
          and v_snapshot ? 'workspace_changes') then
    raise exception 'the snapshot lost its deterministic sections';
  end if;
  select e into v_item from jsonb_array_elements(v_snapshot -> 'daily_updates') e
    where (e ->> 'user_id')::uuid = v_abrar;
  if v_item ->> 'display_name' <> 'Abrar Ahmed' then
    raise exception 'the author''s name was not resolved: %', v_item;
  end if;
  if v_item -> 'items' -> 0 ->> 'task_title' <> 'OnTask Integration to Slack'
     or v_item -> 'items' -> 1 ->> 'task_title' <> 'Payment Integration'
     or v_item -> 'items' -> 2 ->> 'task_title' <> 'Slack Notification Preferences' then
    raise exception 'task titles were not resolved server-side: %', v_item -> 'items';
  end if;
  if v_item -> 'items' -> 1 -> 'mentioned' -> 0 ->> 'display_name' <> 'Iqra Nadeem' then
    raise exception 'the mentioned member''s name was not resolved: %', v_item -> 'items' -> 1;
  end if;
  -- a deleted task keeps the name it had when the update was written
  select e into v_item from jsonb_array_elements(v_snapshot -> 'daily_updates') e
    where (e ->> 'user_id')::uuid = v_araysh;
  if v_item -> 'items' -> 0 ->> 'task_title' is distinct from 'Soon deleted' or v_item -> 'items' -> 0 ->> 'content' is null then
    raise exception 'a deleted task lost its name in the snapshot: %', v_item -> 'items' -> 0;
  end if;
  -- the report never learns that a reported blocker was "real": the task is still queued
  select e into v_item from jsonb_array_elements(v_snapshot -> 'daily_updates') e
    where (e ->> 'user_id')::uuid = v_abrar;
  if v_item -> 'items' -> 1 ->> 'task_status' <> 'queued' then
    raise exception 'the snapshot must carry the task''s authoritative status: %', v_item -> 'items' -> 1;
  end if;

  -- a window that ended before the updates were submitted does not include them
  v_snapshot := public.generate_workspace_daily_snapshot(
    v_ws, now() - interval '3 days', now() - interval '2 days', 'UTC');
  if v_snapshot ? 'daily_updates' then
    raise exception 'an update submitted after the window leaked into it';
  end if;
  -- ...and neither does one that starts after they were submitted
  v_snapshot := public.generate_workspace_daily_snapshot(
    v_ws, now() + interval '1 hour', now() + interval '2 hours', 'UTC');
  if v_snapshot ? 'daily_updates' then
    raise exception 'an update submitted before the window leaked into it';
  end if;

  -- a removed member's update is not reported on
  delete from public.workspace_members where workspace_id = v_ws and user_id = v_removed;
  insert into public.daily_updates (workspace_id, user_id, report_date, submitted_at)
    values (v_ws, v_removed, v_today, now()) returning * into v_update2;
  insert into public.daily_update_items (daily_update_id, workspace_id, item_type, content, position)
    values (v_update2.id, v_ws, 'done', 'Work by someone who left', 0);
  v_snapshot := public.generate_workspace_daily_snapshot(
    v_ws, now() - interval '1 day', now() + interval '1 hour', 'UTC');
  if exists (
    select 1 from jsonb_array_elements(v_snapshot -> 'daily_updates') e
    where (e ->> 'user_id')::uuid = v_removed) then
    raise exception 'a removed member''s update was included in the report';
  end if;

  -- the same for a mention of someone who has since left: Iqra tags Rachel, the report
  -- carries the tag while she is a member, and stops carrying it once she has left
  perform set_config('request.jwt.claims', json_build_object('sub', v_iqra, 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform public.submit_daily_update(v_ws, v_today, jsonb_build_array(
    jsonb_build_object('type', 'blocker', 'content', 'Waiting on @Rachel Moore',
      'mentioned_user_ids', jsonb_build_array(v_rachel))));
  reset role;
  v_snapshot := public.generate_workspace_daily_snapshot(
    v_ws, now() - interval '1 day', now() + interval '1 hour', 'UTC');
  if not exists (
    select 1 from jsonb_array_elements(v_snapshot -> 'daily_updates') u,
                  jsonb_array_elements(u -> 'items') i,
                  jsonb_array_elements(i -> 'mentioned') m
    where (m ->> 'user_id')::uuid = v_rachel and m ->> 'display_name' = 'Rachel Moore') then
    raise exception 'a current member''s mention should reach the report, by name';
  end if;
  delete from public.workspace_members where workspace_id = v_ws and user_id = v_rachel;
  v_snapshot := public.generate_workspace_daily_snapshot(
    v_ws, now() - interval '1 day', now() + interval '1 hour', 'UTC');
  if exists (
    select 1 from jsonb_array_elements(v_snapshot -> 'daily_updates') u,
                  jsonb_array_elements(u -> 'items') i,
                  jsonb_array_elements(i -> 'mentioned') m
    where (m ->> 'user_id')::uuid = v_rachel) then
    raise exception 'a mention of a removed member reached the report';
  end if;

  -- workspace B has no updates, so its snapshot is exactly the base snapshot (asked as the
  -- cron job asks: the service role, not a member)
  perform set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
  v_snapshot := public.generate_workspace_daily_snapshot(
    v_ws_b, now() - interval '1 day', now() + interval '1 hour', 'UTC');
  if v_snapshot ? 'daily_updates' then
    raise exception 'a workspace without updates must produce the unchanged snapshot';
  end if;
  -- ...and its updates never appear in another workspace's
  v_snapshot := public.generate_workspace_daily_snapshot(
    v_ws, now() - interval '1 day', now() + interval '1 hour', 'UTC');
  if v_snapshot::text like '%Other workspace task%' then
    raise exception 'another workspace''s data appeared in the snapshot';
  end if;

  -- the base function is not callable by clients any more; the wrapper is
  perform set_config('request.jwt.claims', json_build_object('sub', v_abrar, 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform public._daily_updates_test_expect_error(
    format($q$select public.generate_workspace_daily_snapshot_base(%L, now() - interval '1 day', now(), 'UTC')$q$, v_ws),
    'permission denied');
  reset role;
  raise notice 'report: updates reach the snapshot with names and titles resolved; window, membership and isolation hold';

  -- ── 14. realtime + notifications constraint ────────────────────────────────
  if not exists (select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'daily_updates') then
    raise exception 'daily_updates is not published to realtime';
  end if;
  if not exists (select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'daily_update_items') then
    raise exception 'daily_update_items is not published to realtime';
  end if;

  -- ── 15. cascade: removing the workspace removes its updates ────────────────
  -- (no signed-in user: log_member_removed (0016) writes activity for a workspace that is
  -- already gone when one is, which is unrelated to Daily Updates)
  perform set_config('request.jwt.claims', '', true);
  delete from public.workspaces where id = v_ws;
  select count(*) into v_count from public.daily_updates where workspace_id = v_ws;
  if v_count <> 0 then raise exception 'updates outlived their workspace'; end if;

  raise notice 'Migration 0049 verified: Daily Updates';
end;
$$;

drop function public._daily_updates_test_expect_error(text, text);

delete from public.workspaces where name = 'Daily Updates B' and owner_id in (
  select id from auth.users where email like 'dailyupdates.test.%@example.com');
select set_config('request.jwt.claims', '', true);
reset role;
-- An account cannot go while it owns a shared workspace.
delete from public.workspaces where owner_id in (select id from auth.users where email like 'dailyupdates.test.%@example.com');
delete from auth.users where email like 'dailyupdates.test.%@example.com';
