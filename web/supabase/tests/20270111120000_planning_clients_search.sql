-- Start dates, mentions in notes, approvals, a project's conversation, search.
begin;
create function pg_temp.act(p uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p, 'role', 'authenticated')::text, true);
$$;
create function pg_temp.refused(p_sql text) returns boolean language plpgsql as $$
begin
  execute p_sql;
  return false;
exception when others then return true;
end;
$$;

do $$
declare
  a uuid := gen_random_uuid(); b uuid := gen_random_uuid(); c uuid := gen_random_uuid();
  client uuid := gen_random_uuid(); stranger uuid := gen_random_uuid();
  ws uuid; other uuid; pr uuid; t uuid; nx public.workspace_tasks; note uuid; conv uuid;
  ap public.project_approvals; n int; found text;
begin
  insert into auth.users (id, email, raw_user_meta_data) values
    (a, 'a@x.test', '{"full_name":"Ann"}'), (b, 'b@x.test', '{"full_name":"Bo Zebra"}'),
    (c, 'c@x.test', '{"full_name":"Cy"}'), (client, 'cl@x.test', '{"full_name":"Client Kim"}'),
    (stranger, 's@x.test', '{"full_name":"Stranger"}');
  perform pg_temp.act(a);
  insert into public.workspaces (name, owner_id, type) values ('Team', a, 'shared') returning id into ws;
  insert into public.workspaces (name, owner_id, type) values ('Other', stranger, 'shared') returning id into other;
  insert into public.workspace_members (workspace_id, user_id, role) values (ws, b, 'member'), (ws, c, 'member');

  -- The start never comes after the due date, and a repeat keeps its length.
  insert into public.workspace_tasks (workspace_id, title, created_by, start_on, due_on, recurrence, recurrence_anchor_on)
    values (ws, 'Report', a, current_date, current_date + 2, 'weekly', current_date + 2) returning id into t;
  update public.workspace_tasks set due_on = current_date - 1 where id = t;
  assert (select start_on from public.workspace_tasks where id = t) = current_date - 1;
  update public.workspace_tasks set start_on = current_date, due_on = current_date + 2 where id = t;
  perform public.complete_workspace_task(t);
  select * into nx from public.workspace_tasks where workspace_id = ws and title = 'Report' and id <> t;
  assert nx.due_on - nx.start_on = 2, 'the next one starts two days before, got ' || coalesce(nx.start_on::text, 'none');

  -- Mentioned people are told once; outsiders and the author are not.
  insert into public.workspace_tasks (workspace_id, title, created_by) values (ws, 'Design', a) returning id into t;
  perform public.set_workspace_task_collaborators(t, array[b]);
  delete from public.notifications;
  insert into public.task_notes (task_id, author_id, content, mentions)
    values (t, a, 'Look at the giraffe 100% @Bo @Cy', array[a, b, c, stranger]) returning id into note;
  assert (select cardinality(mentions) from public.task_notes where id = note) = 2;
  assert (select count(*) from public.notifications where notification_type = 'note_mention') = 2;
  assert (select count(*) from public.notifications where notification_type = 'note_added') = 0, 'not told twice';
  update public.task_notes set content = 'Look again' where id = note;
  assert (select count(*) from public.notifications where notification_type = 'note_mention') = 2;
  update public.task_notes set content = 'Look at the giraffe 100%' where id = note;

  -- Approvals.
  insert into public.projects (workspace_id, name, created_by, is_private) values (ws, 'Site', a, true) returning id into pr;
  assert pg_temp.refused(format('select public.request_approval(null, %L, ''Logo'')', pr)), 'no client to ask';
  insert into public.project_clients (project_id, workspace_id, user_id) values (pr, ws, client);
  ap := public.request_approval(null, pr, 'Logo', 'Version 2');
  assert exists (select 1 from public.notifications where user_id = client and notification_type = 'approval_requested');
  perform pg_temp.act(b);
  assert pg_temp.refused(format('select public.request_approval(null, %L, ''Nope'')', pr)), 'b is not on the project';
  assert pg_temp.refused(format('select public.answer_approval(%L, true)', ap.id)), 'the team cannot answer for the client';
  perform pg_temp.act(client);
  set local role authenticated;
  assert (select count(*) from public.project_approvals) = 1, 'the client reads it';
  assert pg_temp.refused('update public.project_approvals set status = ''approved''');
  reset role;
  assert pg_temp.refused(format('select public.answer_approval(%L, false, '' '')', ap.id)), 'changes need a reason';
  ap := public.answer_approval(ap.id, true, 'Lovely');
  assert ap.status = 'approved' and ap.answered_by_name = 'Client Kim';
  assert pg_temp.refused(format('select public.answer_approval(%L, false, ''no'')', ap.id)), 'answered once';
  assert exists (select 1 from public.notifications where user_id = a and notification_type = 'approval_answered');
  perform pg_temp.act(stranger);
  set local role authenticated;
  assert (select count(*) from public.project_approvals) = 0;
  reset role;

  -- The project's conversation follows the project's people.
  perform pg_temp.act(b);
  assert pg_temp.refused(format('select public.open_project_conversation(%L)', pr));
  perform pg_temp.act(a);
  conv := public.open_project_conversation(pr);
  assert public.open_project_conversation(pr) = conv, 'one conversation';
  perform public.set_project_member(pr, b);
  assert exists (select 1 from public.conversation_members where conversation_id = conv and user_id = b);
  perform public.send_message(gen_random_uuid(), conv, 'The GIRAFFE is ready');
  perform pg_temp.act(client);
  assert pg_temp.refused(format('select public.open_project_conversation(%L)', pr));

  -- Search finds what the reader may open, and only that.
  perform pg_temp.act(b);
  select string_agg(kind, ',' order by kind) into found from public.search_my_content('giraffe');
  assert found = 'message,note', 'b finds both, got ' || coalesce(found, 'nothing');
  assert (select count(*) from public.search_my_content('100%')) = 1, 'a percent sign is a percent sign';
  assert (select count(*) from public.search_my_content('100_')) = 0;
  assert (select count(*) from public.search_my_content('g')) = 0, 'too short';
  perform pg_temp.act(c);
  select string_agg(kind, ',') into found from public.search_my_content('giraffe');
  assert found = 'note', 'c is not in the conversation, got ' || coalesce(found, 'nothing');
  select title into found from public.search_my_content('zebra') where kind = 'person';
  assert found = 'Bo Zebra';
  perform pg_temp.act(a);
  insert into public.workspace_resources (workspace_id, project_id, uploaded_by, file_name, file_type, file_size, storage_path)
    values (ws, pr, a, 'secret-plan.pdf', 'application/pdf', 1, ws || '/x');
  perform pg_temp.act(c);
  assert (select count(*) from public.search_my_content('secret-plan')) = 0, 'a hidden project''s file';
  perform pg_temp.act(b);
  assert (select count(*) from public.search_my_content('secret-plan')) = 1;
  perform pg_temp.act(stranger);
  assert (select count(*) from public.search_my_content('giraffe')) = 0;
  assert (select count(*) from public.search_my_content('zebra')) = 0;

  -- Leaving the project leaves its conversation; deleting it keeps what was said.
  perform pg_temp.act(a);
  delete from public.project_members where project_id = pr and user_id = b;
  assert not exists (select 1 from public.conversation_members where conversation_id = conv and user_id = b);
  delete from public.projects where id = pr;
  assert exists (select 1 from public.messages where conversation_id = conv and kind = 'text');
  perform public.restore_from_trash(pr);
  assert public.open_project_conversation(pr) = conv;
  assert exists (select 1 from public.project_approvals where id = ap.id), 'approvals come back with it';
end;
$$;
rollback;
