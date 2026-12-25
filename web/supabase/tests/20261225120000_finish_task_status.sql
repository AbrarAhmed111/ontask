-- Finishing and skipping, whoever is on the task and whether or not its timer
-- ever ran (migration 20261225120000). Runs in one transaction and rolls back.
begin;

insert into auth.users (id, email) values
  ('a1000000-0000-0000-0000-000000000001', 'finish-one@example.test'),
  ('a1000000-0000-0000-0000-000000000002', 'finish-two@example.test'),
  ('a1000000-0000-0000-0000-000000000003', 'finish-outsider@example.test');
insert into public.profiles (id, email) values
  ('a1000000-0000-0000-0000-000000000001', 'finish-one@example.test'),
  ('a1000000-0000-0000-0000-000000000002', 'finish-two@example.test'),
  ('a1000000-0000-0000-0000-000000000003', 'finish-outsider@example.test')
  on conflict do nothing;
insert into public.workspaces (id, name, slug, owner_id) values
  ('b1000000-0000-0000-0000-000000000001', 'Finish', 'finish-check',
   'a1000000-0000-0000-0000-000000000001');
insert into public.workspace_members (workspace_id, user_id, role) values
  ('b1000000-0000-0000-0000-000000000001', 'a1000000-0000-0000-0000-000000000001', 'owner'),
  ('b1000000-0000-0000-0000-000000000001', 'a1000000-0000-0000-0000-000000000002', 'member')
  on conflict do nothing;

insert into public.workspace_tasks (id, workspace_id, created_by, assigned_to, title, due_on, recurrence) values
  ('c1000000-0000-0000-0000-000000000001', 'b1000000-0000-0000-0000-000000000001', 'a1000000-0000-0000-0000-000000000001', null, 'unassigned, finished', null, 'none'),
  ('c1000000-0000-0000-0000-000000000002', 'b1000000-0000-0000-0000-000000000001', 'a1000000-0000-0000-0000-000000000001', null, 'unassigned, skipped', null, 'none'),
  ('c1000000-0000-0000-0000-000000000003', 'b1000000-0000-0000-0000-000000000001', 'a1000000-0000-0000-0000-000000000001', 'a1000000-0000-0000-0000-000000000001', 'one finishes, one skips', null, 'none'),
  ('c1000000-0000-0000-0000-000000000004', 'b1000000-0000-0000-0000-000000000001', 'a1000000-0000-0000-0000-000000000001', 'a1000000-0000-0000-0000-000000000001', 'both skip', null, 'none'),
  ('c1000000-0000-0000-0000-000000000005', 'b1000000-0000-0000-0000-000000000001', 'a1000000-0000-0000-0000-000000000001', 'a1000000-0000-0000-0000-000000000001', 'one finishes, one still queued', null, 'none'),
  ('c1000000-0000-0000-0000-000000000006', 'b1000000-0000-0000-0000-000000000001', 'a1000000-0000-0000-0000-000000000001', null, 'unassigned, repeats', current_date, 'daily'),
  ('c1000000-0000-0000-0000-000000000007', 'b1000000-0000-0000-0000-000000000001', 'a1000000-0000-0000-0000-000000000001', 'a1000000-0000-0000-0000-000000000002', 'someone else''s', null, 'none');
insert into public.task_collaborators (task_id, workspace_id, user_id, participation_status) values
  ('c1000000-0000-0000-0000-000000000003', 'b1000000-0000-0000-0000-000000000001', 'a1000000-0000-0000-0000-000000000002', 'queued'),
  ('c1000000-0000-0000-0000-000000000004', 'b1000000-0000-0000-0000-000000000001', 'a1000000-0000-0000-0000-000000000002', 'queued'),
  ('c1000000-0000-0000-0000-000000000005', 'b1000000-0000-0000-0000-000000000001', 'a1000000-0000-0000-0000-000000000002', 'queued');

select set_config('request.jwt.claims', '{"sub":"a1000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
set local role authenticated;
select public.complete_workspace_task('c1000000-0000-0000-0000-000000000001');
select public.complete_workspace_task('c1000000-0000-0000-0000-000000000002', true);
select public.complete_workspace_task('c1000000-0000-0000-0000-000000000003');
select public.complete_workspace_task('c1000000-0000-0000-0000-000000000004', true);
select public.complete_workspace_task('c1000000-0000-0000-0000-000000000005');
select public.complete_workspace_task('c1000000-0000-0000-0000-000000000006');

do $$
begin
  begin
    perform public.complete_workspace_task('c1000000-0000-0000-0000-000000000007');
    raise exception 'FAIL: finished a task assigned to someone else';
  exception when insufficient_privilege then null;
  end;
end;
$$;

select set_config('request.jwt.claims', '{"sub":"a1000000-0000-0000-0000-000000000003","role":"authenticated"}', true);
do $$
begin
  begin
    perform public.complete_workspace_task('c1000000-0000-0000-0000-000000000001');
    raise exception 'FAIL: an outsider finished a task';
  exception when insufficient_privilege then null;
  end;
end;
$$;

select set_config('request.jwt.claims', '{"sub":"a1000000-0000-0000-0000-000000000002","role":"authenticated"}', true);
select public.complete_workspace_task('c1000000-0000-0000-0000-000000000003', true);
select public.complete_workspace_task('c1000000-0000-0000-0000-000000000004', true);
reset role;

create function pg_temp.check_task(p_n integer, p_status text, p_finished boolean) returns void
language plpgsql as $$
declare
  v_task public.workspace_tasks%rowtype;
begin
  select * into v_task from public.workspace_tasks
    where id = ('c1000000-0000-0000-0000-00000000000' || p_n)::uuid;
  if v_task.status is distinct from p_status then
    raise exception 'FAIL: "%" is %, expected %', v_task.title, v_task.status, p_status;
  end if;
  if (v_task.completed_at is not null) is distinct from p_finished then
    raise exception 'FAIL: "%" completed_at is %', v_task.title, v_task.completed_at;
  end if;
end;
$$;

select pg_temp.check_task(1, 'completed', true);
select pg_temp.check_task(2, 'skipped', true);
select pg_temp.check_task(3, 'completed', true);
select pg_temp.check_task(4, 'skipped', true);
select pg_temp.check_task(5, 'queued', false);
select pg_temp.check_task(6, 'completed', true);
select pg_temp.check_task(7, 'queued', false);

do $$
declare
  v_count integer;
begin
  -- Whoever finished it is on it, as if they had started it first.
  select count(*) into v_count from public.task_collaborators
    where task_id = 'c1000000-0000-0000-0000-000000000001' and removed_at is null
      and user_id = 'a1000000-0000-0000-0000-000000000001'
      and participation_status = 'completed' and completed_at is not null;
  if v_count is distinct from 1 then
    raise exception 'FAIL: the person who finished an unassigned task is not on it';
  end if;

  -- One event each: finishing is recorded once.
  select count(*) into v_count from public.task_events
    where task_id = 'c1000000-0000-0000-0000-000000000001' and event_type = 'completed';
  if v_count is distinct from 1 then
    raise exception 'FAIL: % completed events for one finish', v_count;
  end if;

  -- A repeating task moves on when it is finished without being started.
  select count(*) into v_count from public.workspace_tasks
    where title = 'unassigned, repeats' and status = 'queued' and due_on > current_date;
  if v_count is distinct from 1 then
    raise exception 'FAIL: finishing a repeating task created % next ones', v_count;
  end if;
end;
$$;

-- Continuing a task that one person finished and another skipped.
select set_config('request.jwt.claims', '{"sub":"a1000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
set local role authenticated;
select public.reopen_workspace_task('c1000000-0000-0000-0000-000000000003');
select public.reopen_workspace_task('c1000000-0000-0000-0000-000000000001');
reset role;
select pg_temp.check_task(3, 'queued', false);
select pg_temp.check_task(1, 'queued', false);

do $$ begin raise notice 'finish_task_status: all checks passed'; end; $$;
rollback;
