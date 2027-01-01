-- Verification for migration 20270107120000_close_access_gaps.sql.
create table public._t (k text primary key, id uuid not null default gen_random_uuid());
grant select on public._t to authenticated, anon;
insert into public._t (k) values ('owner'), ('bob'), ('outsider'), ('ws'), ('ws2'), ('g1'), ('g2'),
  ('gx'), ('a'), ('b'), ('c'), ('d'), ('e'), ('f'), ('flat'), ('other');
create function public._id(p text) returns uuid language sql stable as
  $$ select id from public._t where k = p $$;
create function public._as(p text) returns void language sql as
  $$ select set_config('request.jwt.claims', case when p is null then '' else
       json_build_object('sub', public._id(p), 'role', 'authenticated')::text end, false) $$;
create function public._state(p_sql text) returns text language plpgsql as $$
begin
  execute p_sql;
  return 'ok';
exception when others then return sqlstate;
end $$;
create function public._want(p_got text, p_want text, p_what text) returns void language plpgsql as $$
begin
  if p_got is distinct from p_want then
    raise exception '%: expected %, got %', p_what, p_want, p_got;
  end if;
end $$;

insert into auth.users (id, email) values (public._id('owner'), 'gap.owner@example.com'),
  (public._id('bob'), 'gap.bob@example.com'), (public._id('outsider'), 'gap.out@example.com');
insert into public.workspaces (id, name, owner_id, timezone) values
  (public._id('ws'), 'Gaps', public._id('owner'), 'UTC'),
  (public._id('ws2'), 'Elsewhere', public._id('bob'), 'UTC');
insert into public.workspace_members (workspace_id, user_id, role)
  values (public._id('ws'), public._id('bob'), 'member');
insert into public.goals (id, workspace_id, name, created_by) values
  (public._id('g1'), public._id('ws'), 'One', public._id('owner')),
  (public._id('g2'), public._id('ws'), 'Two', public._id('owner')),
  (public._id('gx'), public._id('ws2'), 'Foreign', public._id('bob'));
insert into public.workspace_tasks (id, workspace_id, goal_id, created_by, assigned_to, title)
  select t.id, public._id('ws'), g, public._id('owner'), public._id('owner'), t.k
  from public._t t join (values ('a', public._id('g1')), ('b', public._id('g1')), ('c', public._id('g1')),
    ('d', public._id('g1')), ('e', public._id('g1')), ('f', public._id('g2')), ('flat', null::uuid)) v(k, g) on v.k = t.k;
insert into public.workspace_tasks (id, workspace_id, created_by, title)
  values (public._id('other'), public._id('ws2'), public._id('bob'), 'other');

-- ── nothing moves to another workspace, and goals stay in theirs ───────────
select public._as('bob');
set role authenticated;
select public._want(public._state(format('update public.goals set workspace_id = %L where id = %L',
  public._id('ws'), public._id('gx'))), '42501', 'moving a goal');
select public._want(public._state(format('update public.workspace_tasks set workspace_id = %L where id = %L',
  public._id('ws'), public._id('other'))), '42501', 'moving a task');
do $$
begin
  if public._state(format('insert into public.workspace_tasks (workspace_id, goal_id, created_by, title) values (%L, %L, %L, ''x'')',
      public._id('ws2'), public._id('g1'), public._id('bob'))) = 'ok' then
    raise exception 'a task was put on another workspace''s goal';
  end if;
end $$;

-- ── loops ──────────────────────────────────────────────────────────────────
select public._as('owner');
select public.add_task_dependency(public._id('a'), public._id('b'));
select public.add_task_dependency(public._id('b'), public._id('c'));
do $$
begin
  if public._state(format('select public.add_task_dependency(%L, %L)', public._id('b'), public._id('a'))) = 'ok' then
    raise exception 'a loop of two was accepted'; end if;
  if public._state(format('select public.add_task_dependency(%L, %L)', public._id('c'), public._id('a'))) = 'ok' then
    raise exception 'a loop of three was accepted'; end if;
  if public._state(format('select public.add_task_dependency(%L, %L)', public._id('other'), public._id('a'))) = 'ok' then
    raise exception 'a task waits for one in another workspace'; end if;
end $$;
-- a diamond is not a loop, and links may cross goals and reach loose tasks
select public.add_task_dependency(public._id('d'), public._id('e'));
select public.add_task_dependency(public._id('e'), public._id('f'));
select public.add_task_dependency(public._id('d'), public._id('f'));
select public.add_task_dependency(public._id('a'), public._id('flat'));
-- waiting tasks can't be started, loose ones included
select public._want(public._state(format('select public.start_workspace_task(%L)', public._id('flat'))), '55000', 'starting a waiting loose task');
select public.complete_workspace_task(public._id('a'), false);
select public._want(public._state(format('select public.start_workspace_task(%L)', public._id('flat'))), 'ok', 'starting once it is free');
do $$
begin
  if not exists (select 1 from public.task_events where task_id = public._id('flat') and event_type = 'task_unblocked') then
    raise exception 'finishing a task did not free the loose one waiting for it'; end if;
end $$;

-- ── history, reports and timers cannot be forged ───────────────────────────
select public._as('bob');
select public._want(public._state(format('insert into public.task_events (task_id, workspace_id, actor_id, event_type, metadata) values (%L, %L, %L, ''completed'', ''{}'')',
  public._id('b'), public._id('ws'), public._id('bob'))), '42501', 'forging a completed event');
insert into public.task_events (task_id, workspace_id, actor_id, event_type, metadata, created_at)
  values (public._id('b'), public._id('ws'), public._id('bob'), 'edited', '{}', now() - interval '30 days');
do $$
begin
  if exists (select 1 from public.task_events where event_type = 'edited' and task_id = public._id('b') and created_at < now() - interval '1 day') then
    raise exception 'an event was dated back'; end if;
end $$;
select public._want(public._state(format('insert into public.task_time_entries (task_id, task_kind, workspace_id, user_id, started_at, ended_at, duration_seconds) values (%L, ''workspace'', %L, %L, now(), now(), 3600)',
  public._id('b'), public._id('ws'), public._id('bob'))), '42501', 'forging time');
select public._want(public._state(format('insert into public.workspace_daily_summaries (workspace_id, summary_date, report_start, report_end, report_timezone, structured_snapshot, narrative, meta, generation_status) values (%L, current_date, now(), now(), ''UTC'', ''{}'', ''{}'', ''{}'', ''completed'')',
  public._id('ws'))), '42501', 'forging a report');
select public._want(public._state(format('update public.profiles set email = ''x@example.com'' where id = %L', public._id('bob'))), '42501', 'changing the address on a profile');
select public._want(public._state(format('update public.profiles set full_name = ''Bob'' where id = %L', public._id('bob'))), 'ok', 'changing a name');

-- ── AI uses ────────────────────────────────────────────────────────────────
do $$
begin
  for i in 1..10 loop perform public.take_ai_use(public._id('ws'), 'report'); end loop;
  if public.take_ai_use(public._id('ws'), 'report') <> 'limit' then
    raise exception 'writing a report again has no limit'; end if;
end $$;
reset role;

-- ── handing a task over reports itself, once ───────────────────────────────
select public._as('owner');
set role authenticated;
select public.set_workspace_task_collaborators(public._id('c'), array[public._id('bob')]);
select public.set_workspace_task_collaborators(public._id('c'), array[public._id('bob')]);
reset role;
do $$
begin
  if (select count(*) from public.task_events where task_id = public._id('c') and event_type = 'reassigned') <> 1 then
    raise exception 'handing a task over should be reported exactly once'; end if;
  if not exists (select 1 from public.notifications where user_id = public._id('bob') and entity_id = public._id('c')) then
    raise exception 'the new assignee was not told'; end if;
end $$;

-- ── unassigning stops the timer ────────────────────────────────────────────
select public._as('owner');
set role authenticated;
update public.workspace_tasks set assigned_to = null where id = public._id('flat');
reset role;
do $$
begin
  if exists (select 1 from public.task_time_entries where task_id = public._id('flat') and ended_at is null) then
    raise exception 'the timer of an unassigned task runs on'; end if;
end $$;

-- ── definer functions: closed to visitors, open to members only on purpose ──
do $$
declare v_open text;
begin
  select string_agg(p.proname, ', ') into v_open from pg_proc p
  where p.pronamespace = 'public'::regnamespace and p.prosecdef and p.prorettype <> 'trigger'::regtype
    and has_function_privilege('anon', p.oid, 'execute')
    and not exists (select 1 from pg_policy where pg_get_expr(polqual, polrelid) ~ ('\m' || p.proname || '\(')
                       or pg_get_expr(polwithcheck, polrelid) ~ ('\m' || p.proname || '\('));
  if v_open is not null then raise exception 'visitors without an account can call: %', v_open; end if;
  select string_agg(n, ', ') into v_open from unnest(array['apply_workspace_task_status_resolution',
    'resolve_workspace_task_status', 'claim_daily_report', 'finish_daily_report', 'fail_daily_report',
    'list_workspaces_due_for_daily_report', 'store_regenerated_daily_report']) n
  where exists (select 1 from pg_proc p where p.proname = n and has_function_privilege('authenticated', p.oid, 'execute'));
  if v_open is not null then raise exception 'members can call the server''s own: %', v_open; end if;
end $$;
