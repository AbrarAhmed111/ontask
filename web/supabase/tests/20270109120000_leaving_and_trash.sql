-- Leaving OnTask, the trash, files on tasks, the change log, and who is told.
begin;
create function pg_temp.act(p uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p, 'role', 'authenticated')::text, true);
$$;

do $$
declare
  a uuid := gen_random_uuid(); b uuid := gen_random_uuid(); c uuid := gen_random_uuid();
  ws uuid; g uuid; t1 uuid; t2 uuid; sub uuid; loose uuid; n int; v jsonb;
begin
  insert into auth.users (id, email, raw_user_meta_data) values
    (a, 'a@x.test', '{"full_name":"Ann"}'), (b, 'b@x.test', '{"full_name":"Bo"}'), (c, 'c@x.test', '{"full_name":"Cy"}');
  perform pg_temp.act(a);
  insert into public.workspaces (name, owner_id, type) values ('Team', a, 'shared') returning id into ws;
  insert into public.workspace_members (workspace_id, user_id, role) values (ws, b, 'member'), (ws, c, 'member');
  insert into public.goals (workspace_id, name, created_by) values (ws, 'Launch', a) returning id into g;
  insert into public.workspace_tasks (workspace_id, goal_id, title, created_by) values (ws, g, 'First', a) returning id into t1;
  insert into public.workspace_tasks (workspace_id, goal_id, title, created_by, status) values (ws, g, 'Second', a, 'queued') returning id into t2;
  insert into public.workspace_tasks (workspace_id, goal_id, parent_task_id, title, created_by) values (ws, g, t2, 'Part', a) returning id into sub;
  insert into public.workspace_tasks (workspace_id, title, created_by) values (ws, 'Loose', a) returning id into loose;
  perform public.set_workspace_task_collaborators(sub, array[b, c]);
  select count(*) into n from public.notifications where entity_id = sub and notification_type in ('assigned', 'reassigned');
  assert n = 2, 'both people hear they were given it, got ' || n;
  perform public.add_task_dependency(t1, sub);
  insert into public.task_notes (task_id, author_id, content) values (sub, a, 'Look here');
  select count(*) into n from public.notifications where entity_id = sub and notification_type = 'note_added';
  assert n = 2, 'both people hear about a note, got ' || n;
  insert into public.private_notes (user_id, task_id, content) values (b, sub, 'secret');

  -- A goal goes with everything in it, and comes back whole and in silence.
  delete from public.goals where id = g;
  assert not exists (select 1 from public.workspace_tasks where goal_id = g);
  select count(*) into n from public.trash where workspace_id = ws;
  assert n = 1, 'one thing in the trash, got ' || n;
  assert (select task_count from public.trash where item_id = g) = 3;
  select count(*) into n from public.notifications;
  declare events int; begin
    select count(*) into events from public.task_events;
    v := public.restore_from_trash(g);
    assert v ->> 'title' = 'Launch';
    assert (select count(*) from public.notifications) = n, 'restoring tells nobody';
    assert (select count(*) from public.task_events) = events, 'restoring is not news';
  end;
  assert (select parent_task_id from public.workspace_tasks where id = sub) = t2;
  assert (select count(*) from public.task_collaborators where task_id = sub and removed_at is null) = 2;
  assert exists (select 1 from public.task_dependencies where blocked_task_id = sub and blocking_task_id = t1);
  assert exists (select 1 from public.private_notes where task_id = sub and content = 'secret');
  assert not exists (select 1 from public.trash where workspace_id = ws);

  -- Deleted together, back together.
  delete from public.workspace_tasks where id in (t2, sub);
  perform public.restore_from_trash(t2);
  assert (select parent_task_id from public.workspace_tasks where id = sub) = t2, 'a subtask is under its parent again';

  -- Waiting is over: everybody on it hears.
  perform public.complete_workspace_task(t1);
  select count(*) into n from public.notifications where entity_id = sub and notification_type = 'task_unblocked';
  assert n = 2, 'both can start, got ' || n;

  -- A Member neither sees nor restores what somebody else deleted.
  delete from public.workspace_tasks where id = loose;
  perform pg_temp.act(b);
  begin
    perform public.restore_from_trash(loose);
    assert false, 'a member restored it';
  exception when no_data_found then null; end;
  assert not public.is_workspace_admin(ws);
  perform pg_temp.act(a);

  -- New things still announce themselves.
  insert into public.workspace_tasks (workspace_id, title, created_by) values (ws, 'After', a) returning id into loose;
  assert exists (select 1 from public.task_events where task_id = loose), 'the next new task is news again';

  -- The log.
  update public.workspaces set name = 'Team 2' where id = ws;
  assert exists (select 1 from public.workspace_changes where workspace_id = ws and action = 'changed' and subject = 'settings' and detail = 'name' and actor_id = a);
  assert exists (select 1 from public.workspace_changes where workspace_id = ws and action = 'deleted' and subject = 'goal');
  assert exists (select 1 from public.workspace_changes where workspace_id = ws and action = 'added' and subject = 'member' and detail = 'Bo');

  -- A file belongs to a task of its own workspace.
  begin
    insert into public.workspace_resources (workspace_id, uploaded_by, file_name, file_type, file_size, storage_path, task_id)
      values (ws, a, 'x', 'text/plain', 1, ws || '/x', gen_random_uuid());
    assert false, 'a file on no task of ours';
  exception when insufficient_privilege then null; end;

  -- Leaving: an Owner cannot; a Member's work for the team stays.
  perform set_config('request.jwt.claims', '', true);
  begin
    delete from auth.users where id = a;
    assert false, 'an Owner left the team without one';
  exception when object_not_in_prerequisite_state then null; end;
  insert into public.workspace_tasks (workspace_id, title, created_by, assigned_to) values (ws, 'By Bo', b, b) returning id into loose;
  delete from auth.users where id = b;
  assert exists (select 1 from public.workspace_tasks where id = loose and assigned_to is null), 'their task stays, free';
  assert exists (select 1 from public.profiles where id = b and full_name = 'Former member' and email is null and deleted_at is not null);
  assert not exists (select 1 from public.workspace_members where user_id = b);
  assert not exists (select 1 from public.workspaces where owner_id = b);
  assert not exists (select 1 from public.private_notes where user_id = b);
  assert not exists (select 1 from public.notifications where user_id = b);
  -- The team's workspace can still be deleted whole.
  perform public.delete_workspace(ws, a);
  assert not exists (select 1 from public.trash where workspace_id = ws);
end;
$$;

-- What anybody may read of the trash, and the log for admins only.
do $$
begin
  assert not has_column_privilege('authenticated', 'public.trash', 'rows', 'select');
  assert not has_table_privilege('authenticated', 'public.trash', 'delete');
  assert not has_table_privilege('authenticated', 'public.workspace_changes', 'insert');
  assert not has_function_privilege('authenticated', 'public.account_delete_plan(uuid)', 'execute');
end;
$$;
rollback;
