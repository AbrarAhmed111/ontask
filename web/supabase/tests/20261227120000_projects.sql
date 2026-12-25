-- Manual verification for migration 20261227120000_projects.sql.
--
--   W  who may see, change and delete a project, open and private
--   M  people on a project and its lead
--   I  inviting a client, and what accepting does
--   C  what a client gets, switch by switch, and nothing else
--   F  files
--   P  updates and comments
--   N  who is told, and who can read it
--   G  progress
--   X  the edges: the invite permission and private projects, deleting and
--      changing without naming a row
--   E  how it ends: leaving, joining the workspace, deleting
--
-- Every check raises on failure (`is not true`, so a NULL fails too).

begin;
create temp table t_ids (name text primary key, id uuid);
grant select, insert, update on t_ids to public;
-- Supabase grants this on a real project.
grant select, delete on storage.objects to authenticated;

create or replace function pg_temp.tid(p_name text)
returns uuid language sql as $$ select id from t_ids where name = p_name $$;

create or replace function pg_temp.check(p_ok boolean, p_label text)
returns void language plpgsql as $$
begin
  if p_ok is not true then raise exception 'CHECK FAILED: %', p_label; end if;
end;
$$;

create or replace function pg_temp.act(p_name text)
returns void language plpgsql as $$
begin
  perform set_config('ontask.timer_write', '', true);
  perform set_config('ontask.skip_assignee_collaborator_sync', '', true);
  perform set_config('request.jwt.claims', json_build_object(
    'sub', pg_temp.tid(p_name), 'role', 'authenticated',
    'email', 'pj.' || p_name || '@example.com')::text, true);
  set local role authenticated;
end;
$$;

-- Back to nobody in particular: triggers check nothing, as for a webhook.
create or replace function pg_temp.system()
returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '', true);
end;
$$;

-- Fills in {name} with an id.
create or replace function pg_temp.fill(p_sql text)
returns text language plpgsql as $$
declare r record;
begin
  for r in select * from t_ids loop
    p_sql := replace(p_sql, '{' || r.name || '}', quote_literal(r.id) || '::uuid');
  end loop;
  return p_sql;
end;
$$;

-- Would this do something, for whoever is acting? Undone either way. Only a
-- refusal counts as no; for somebody outside the workspace any error does,
-- because a task they cannot see is "not found".
create or replace function pg_temp.may(p_sql text, p_outside boolean default false)
returns boolean language plpgsql as $$
declare v_count integer;
begin
  begin
    execute pg_temp.fill(p_sql);
    get diagnostics v_count = row_count;
    raise exception using errcode = 'P0999', message = v_count::text;
  exception
    when sqlstate 'P0999' then return sqlerrm::integer > 0;
    when insufficient_privilege then return false;
    when raise_exception or no_data_found or invalid_parameter_value then
      if p_outside then return false; end if;
      raise;
  end;
end;
$$;

-- Does it, and has to.
create or replace function pg_temp.does(p_sql text, p_label text)
returns void language plpgsql as $$
declare v_count integer;
begin
  execute pg_temp.fill(p_sql);
  get diagnostics v_count = row_count;
  perform pg_temp.check(v_count > 0, p_label);
end;
$$;

create or replace function pg_temp.project(p_name text)
returns jsonb language sql as $$ select public.get_client_project(pg_temp.tid(p_name)) $$;

do $$
declare
  v_name text;
  v_ws uuid;
begin
  -- nog: a Member whose permissions are all switched off.
  foreach v_name in array array['owner', 'adm', 'sam', 'zed', 'nog', 'cli', 'cli2', 'late', 'out'] loop
    insert into t_ids values (v_name, gen_random_uuid());
    insert into auth.users (id, email) values (pg_temp.tid(v_name), 'pj.' || v_name || '@example.com');
    update public.profiles set full_name = initcap(v_name) where id = pg_temp.tid(v_name);
  end loop;
  insert into public.workspaces (name, owner_id) values ('Acme', pg_temp.tid('owner')) returning id into v_ws;
  insert into t_ids values ('ws', v_ws);
  insert into public.workspaces (name, owner_id) values ('Other', pg_temp.tid('out')) returning id into v_ws;
  insert into t_ids values ('ws2', v_ws);
  insert into public.workspace_members (workspace_id, user_id, role)
    select pg_temp.tid('ws'), pg_temp.tid(n), case when n = 'adm' then 'admin' else 'member' end
    from unnest(array['adm', 'sam', 'zed', 'nog']) n;
  insert into public.workspace_member_permissions (workspace_id, user_id, permission, allowed)
    select pg_temp.tid('ws'), pg_temp.tid('nog'), k, false
    from unnest(array['manage_goals', 'assign_others', 'edit_others_tasks']) k;
  insert into t_ids select n, gen_random_uuid()
    from unnest(array['open', 'secret', 'g1', 'g2', 'gx', 't1', 't2', 't3', 'f1', 'f2', 'f3', 'inv', 'inv2', 'inv3', 'inv4', 'inv5', 'p1', 'p2', 'p3', 'p4', 'p8', 'p9']) n;
end;
$$;

-- W. Projects ---------------------------------------------------------------
select pg_temp.act('sam');
select pg_temp.does('insert into public.projects (id, workspace_id, name, created_by, due_on)
  values ({open}, {ws}, ''Website'', {sam}, current_date + 30)', 'W1 a Member with the permission starts one');
select pg_temp.does('insert into public.projects (id, workspace_id, name, created_by, is_private)
  values ({secret}, {ws}, ''Merger'', {sam}, true)', 'W2 and a private one');
select pg_temp.check(not pg_temp.may('insert into public.projects (workspace_id, name, created_by) values ({ws}, ''x'', {zed})'),
  'W3 not in somebody else''s name');
select pg_temp.check(not pg_temp.may('insert into public.projects (workspace_id, name, created_by) values ({ws2}, ''x'', {sam})', true),
  'W4 not in a workspace one is not in');
do $$ declare v uuid; begin
  select w.id into v from public.workspaces w where w.type = 'personal' limit 1;
  if v is not null then
    perform pg_temp.check(not pg_temp.may(format('insert into public.projects (workspace_id, name, created_by) values (%L, ''x'', {sam})', v)),
      'W5 not in the Personal Workspace');
  end if;
end; $$;
select pg_temp.check((select is_lead from public.project_members where project_id = pg_temp.tid('open') and user_id = pg_temp.tid('sam')),
  'W6 whoever starts it leads it');
reset role;
select pg_temp.act('nog');
select pg_temp.check(not pg_temp.may('insert into public.projects (workspace_id, name, created_by) values ({ws}, ''x'', {nog})'), 'W7 not without the permission');
select pg_temp.check((select count(*) = 1 from public.projects), 'W8 the open one is seen, the private one is not');
select pg_temp.check(not pg_temp.may('update public.projects set name = ''x'' where id = {open}'), 'W9 nor changed');
select pg_temp.check((select count(*) = 0 from public.project_members where project_id = pg_temp.tid('secret')), 'W10 nor who is on the private one');
reset role;
select pg_temp.act('zed');
select pg_temp.check((select count(*) = 1 from public.projects), 'W11 the permission does not open a private one');
select pg_temp.check(pg_temp.may('update public.projects set name = ''x'' where id = {open}'), 'W12 but the open one can be changed');
select pg_temp.check(not pg_temp.may('update public.projects set name = ''x'' where id = {secret}'), 'W13 the private one cannot');
select pg_temp.check(not pg_temp.may('delete from public.projects where id = {open}'), 'W14 nor may they delete what somebody else started');
select pg_temp.check(not pg_temp.may('update public.projects set health = ''on_track'' where id = {open}'), 'W15 health comes from an update');
select pg_temp.check(not pg_temp.may('update public.projects set workspace_id = {ws2} where id = {open}'), 'W16 it stays in its workspace');
reset role;
select pg_temp.act('adm');
select pg_temp.check((select count(*) = 2 from public.projects), 'W17 an Admin sees both');
select pg_temp.check(pg_temp.may('delete from public.projects where id = {secret}'), 'W18 and may delete them');
reset role;
select pg_temp.act('out');
select pg_temp.check((select count(*) = 0 from public.projects), 'W19 nobody outside sees any');
select pg_temp.check(not pg_temp.may('update public.projects set name = ''x''', true), 'W20 or changes any');
reset role;
select pg_temp.check((select count(*) = 1 from public.task_events where event_type = 'project_created'), 'W21 the Activity does not name the private one');

-- Goals go in and out.
select pg_temp.act('sam');
insert into public.goals (id, workspace_id, name, created_by, project_id, position) values
  (pg_temp.tid('g1'), pg_temp.tid('ws'), 'Design', pg_temp.tid('sam'), pg_temp.tid('open'), 1000),
  (pg_temp.tid('g2'), pg_temp.tid('ws'), 'Build', pg_temp.tid('sam'), null, 2000);
select pg_temp.does('update public.goals set project_id = {open} where id = {g2}', 'W22 a Goal is put into a project');
reset role;
select pg_temp.act('zed');
select pg_temp.check(not pg_temp.may('update public.goals set project_id = {secret} where id = {g2}'), 'W23 not into one they cannot see');
reset role;
select pg_temp.act('nog');
select pg_temp.check(not pg_temp.may('update public.goals set project_id = null where id = {g2}'), 'W24 not without the permission');
reset role;
select pg_temp.act('out');
insert into public.goals (id, workspace_id, name, created_by, position)
  values (pg_temp.tid('gx'), pg_temp.tid('ws2'), 'Theirs', pg_temp.tid('out'), 1000);
select pg_temp.check(not pg_temp.may('update public.goals set project_id = {open} where id = {gx}', true), 'W25 not into another workspace''s');
reset role;

-- M. People -----------------------------------------------------------------
select pg_temp.act('sam');
select public.set_project_member(pg_temp.tid('open'), pg_temp.tid('nog'), '  Design lead ', false);
select pg_temp.check((select role = 'Design lead' and not is_lead from public.project_members where project_id = pg_temp.tid('open') and user_id = pg_temp.tid('nog')), 'M1 added with a part');
select pg_temp.check(not pg_temp.may('select public.set_project_member({open}, {out})', true), 'M2 not somebody outside the workspace');
select public.set_project_member(pg_temp.tid('secret'), pg_temp.tid('nog'));
reset role;
select pg_temp.act('nog');
select pg_temp.check((select count(*) = 2 from public.projects), 'M3 being on a private one opens it');
select pg_temp.check(not pg_temp.may('select public.set_project_member({open}, {zed})'), 'M4 being on it is not running it');
select pg_temp.check(not pg_temp.may('delete from public.project_members where project_id = {open} and user_id = {sam}'), 'M5 nor removing others');
select pg_temp.check(pg_temp.may('delete from public.project_members where project_id = {open} and user_id = {nog}'), 'M6 stepping out is always possible');
reset role;
select pg_temp.act('owner');
select public.set_project_member(pg_temp.tid('open'), pg_temp.tid('nog'), 'Design lead', true);
select pg_temp.check((select count(*) = 1 from public.project_members where project_id = pg_temp.tid('open') and is_lead), 'M7 one lead');
reset role;
select pg_temp.act('nog');
select pg_temp.check(pg_temp.may('update public.projects set name = ''x'' where id = {open}'), 'M8 the lead may change it without the permission');
select pg_temp.check(pg_temp.may('select public.set_project_member({open}, {zed})'), 'M9 and choose who is on it');
select pg_temp.check(not pg_temp.may('delete from public.projects where id = {open}'), 'M10 not delete it');
reset role;
select pg_temp.act('zed');
select pg_temp.check(not pg_temp.may('select public.set_project_member({secret}, {zed})'), 'M11 nobody lets themselves into a private one');
reset role;

-- I. Inviting ---------------------------------------------------------------
select pg_temp.act('sam');
select pg_temp.check(not pg_temp.may('insert into public.workspace_invitations (workspace_id, invited_by, invited_email, role, project_id, client_access)
  values ({ws}, {sam}, ''a@example.com'', ''client'', {open}, ''{}'')'), 'I1 inviting needs its permission');
reset role;
select pg_temp.act('owner');
insert into public.workspace_invitations (id, workspace_id, invited_by, invited_email, role, project_id, client_access) values
  (pg_temp.tid('inv'), pg_temp.tid('ws'), pg_temp.tid('owner'), 'pj.cli@example.com', 'client', pg_temp.tid('open'), '{tasks,team,files,comment}'),
  (pg_temp.tid('inv2'), pg_temp.tid('ws'), pg_temp.tid('owner'), 'pj.cli2@example.com', 'client', pg_temp.tid('open'), '{}');
do $$
begin
  begin
    insert into public.workspace_invitations (workspace_id, invited_by, invited_email, role, project_id, client_access)
      values (pg_temp.tid('ws'), pg_temp.tid('owner'), 'PJ.zed@example.com', 'client', pg_temp.tid('open'), '{}');
    raise exception 'CHECK FAILED: I2 a member of the workspace is not invited as a client';
  exception when invalid_parameter_value then null; end;
  begin
    insert into public.workspace_invitations (workspace_id, invited_by, invited_email, role)
      values (pg_temp.tid('ws'), pg_temp.tid('owner'), 'b@example.com', 'client');
    raise exception 'CHECK FAILED: I3 a client is invited to a project';
  exception when check_violation or insufficient_privilege then null; end;
  begin
    insert into public.workspace_invitations (workspace_id, invited_by, invited_email, role, project_id, client_access)
      values (pg_temp.tid('ws'), pg_temp.tid('owner'), 'b@example.com', 'member', pg_temp.tid('open'), '{}');
    raise exception 'CHECK FAILED: I4 and nobody else is';
  exception when check_violation then null; end;
end;
$$;
reset role;
select pg_temp.act('out');
select pg_temp.check(not pg_temp.may('insert into public.workspace_invitations (workspace_id, invited_by, invited_email, role, project_id, client_access)
  values ({ws2}, {out}, ''b@example.com'', ''client'', {open}, ''{tasks}'')', true), 'I5 not to another workspace''s project');
select pg_temp.check(not pg_temp.may('select public.accept_workspace_invitation({inv})', true), 'I6 only whoever is invited accepts');
reset role;
select pg_temp.act('cli');
select pg_temp.check(pg_temp.project('open') is null, 'I7 nothing before accepting');
select pg_temp.check((select role = 'client' and project_name = 'Website' and workspace_name = 'Acme' from public.list_my_pending_invitations()), 'I8 the invitation names the project');
select public.accept_workspace_invitation(pg_temp.tid('inv'));
select pg_temp.check((select count(*) = 1 from public.list_my_client_projects()), 'I9 it is listed');
reset role;
select pg_temp.act('cli2');
select public.accept_workspace_invitation(pg_temp.tid('inv2'));
reset role;
select pg_temp.check((select count(*) = 0 from public.workspace_members where user_id in (pg_temp.tid('cli'), pg_temp.tid('cli2')) and workspace_id = pg_temp.tid('ws')), 'I10 neither became a member');
select pg_temp.check((select count(*) = 0 from public.task_events where event_type in ('member_joined', 'invitation_accepted')), 'I11 nor is said to have');
-- Asked, taken back, declined: no word of it to the whole workspace.
select pg_temp.act('owner');
insert into public.workspace_invitations (id, workspace_id, invited_by, invited_email, role, project_id, client_access) values
  (pg_temp.tid('inv3'), pg_temp.tid('ws'), pg_temp.tid('owner'), 'pj.out@example.com', 'client', pg_temp.tid('secret'), '{}'),
  (pg_temp.tid('inv4'), pg_temp.tid('ws'), pg_temp.tid('owner'), 'c@example.com', 'client', pg_temp.tid('secret'), '{}');
insert into public.workspace_invitations (id, workspace_id, invited_by, invited_email, role) values
  (pg_temp.tid('inv5'), pg_temp.tid('ws'), pg_temp.tid('owner'), 'pj.out@example.com', 'member');
update public.workspace_invitations set status = 'cancelled' where id = pg_temp.tid('inv4');
reset role;
select pg_temp.act('out');
select public.reject_workspace_invitation(pg_temp.tid('inv3'));
reset role;
select pg_temp.check((select count(*) = 0 from public.task_events where event_type in ('invitation_cancelled', 'invitation_rejected')
  or (event_type = 'member_invited' and metadata->>'invited_email' in ('pj.cli@example.com', 'pj.cli2@example.com', 'c@example.com'))), 'I14 the activity does not name clients who are asked');
select pg_temp.check((select count(*) = 1 from public.task_events where event_type = 'member_invited' and metadata->>'invited_email' = 'pj.out@example.com'), 'I15 but still says who is invited to the workspace');
select pg_temp.act('out');
select public.reject_workspace_invitation(pg_temp.tid('inv5'));
reset role;
select pg_temp.check((select count(*) = 1 from public.task_events where event_type = 'invitation_rejected'), 'I16 and who declined that');
delete from public.workspace_invitations where id in (pg_temp.tid('inv3'), pg_temp.tid('inv4'), pg_temp.tid('inv5'));
select pg_temp.act('owner');
select pg_temp.check((select count(*) = 2 from public.list_project_clients(pg_temp.tid('open'))), 'I12 the team sees them by name');
select pg_temp.check(not pg_temp.may('insert into public.project_clients (project_id, workspace_id, user_id) values ({open}, {ws}, {out})'), 'I13 nobody is made a client without being asked');
reset role;
select pg_temp.act('zed');
select pg_temp.check(not pg_temp.may('update public.project_clients set access = ''{}'' where project_id = {open}'), 'I14 their access is not for everybody to change');
select pg_temp.check(not pg_temp.may('delete from public.project_clients where project_id = {open}'), 'I15 nor to end');
reset role;

-- C. What a client gets -----------------------------------------------------
select pg_temp.act('sam');
insert into public.workspace_tasks (id, workspace_id, goal_id, created_by, assigned_to, title, status, due_on) values
  (pg_temp.tid('t1'), pg_temp.tid('ws'), pg_temp.tid('g1'), pg_temp.tid('sam'), pg_temp.tid('sam'), 'Logo', 'queued', current_date - 3),
  (pg_temp.tid('t2'), pg_temp.tid('ws'), pg_temp.tid('g1'), pg_temp.tid('sam'), null, 'Colours', 'queued', null),
  (pg_temp.tid('t3'), pg_temp.tid('ws'), null, pg_temp.tid('sam'), null, 'Not in a project', 'queued', null);
insert into public.workspace_resources (id, workspace_id, goal_id, project_id, uploaded_by, file_name, file_type, file_size, storage_path) values
  (pg_temp.tid('f1'), pg_temp.tid('ws'), null, pg_temp.tid('open'), pg_temp.tid('sam'), 'brief.pdf', 'application/pdf', 1, pg_temp.tid('ws') || '/brief.pdf'),
  (pg_temp.tid('f2'), pg_temp.tid('ws'), pg_temp.tid('g1'), null, pg_temp.tid('sam'), 'inside.pdf', 'application/pdf', 1, pg_temp.tid('ws') || '/inside.pdf'),
  (pg_temp.tid('f3'), pg_temp.tid('ws'), null, pg_temp.tid('secret'), pg_temp.tid('sam'), 'terms.pdf', 'application/pdf', 1, pg_temp.tid('ws') || '/terms.pdf');
reset role;
insert into storage.objects (bucket_id, name, owner_id)
  select 'workspace-resources', storage_path, uploaded_by::text from public.workspace_resources where workspace_id = pg_temp.tid('ws');
select pg_temp.system();
update public.workspace_tasks set status = 'completed' where id = pg_temp.tid('t2');

select pg_temp.act('cli');
select pg_temp.check((select count(*) = 0 from public.projects) and (select count(*) = 0 from public.goals)
  and (select count(*) = 0 from public.workspace_tasks) and (select count(*) = 0 from public.workspaces where id = pg_temp.tid('ws'))
  and (select count(*) = 0 from public.workspace_members where workspace_id = pg_temp.tid('ws'))
  and (select count(*) = 0 from public.workspace_resources) and (select count(*) = 0 from public.task_events)
  and (select count(*) = 0 from public.project_members), 'C1 not one row of the workspace');
select pg_temp.check((select count(*) = 1 from public.project_clients), 'C2 of the clients, themselves');
select pg_temp.check((select count(*) = 0 from public.list_project_clients(pg_temp.tid('open'))), 'C3 not the others by name');
select pg_temp.check(pg_temp.project('open') ->> 'name' = 'Website' and jsonb_array_length(pg_temp.project('open') -> 'goals') = 2, 'C4 the project and its Goals');
select pg_temp.check(pg_temp.project('open') -> 'goals' -> 0 ->> 'total' = '2' and pg_temp.project('open') -> 'goals' -> 0 ->> 'done' = '1', 'C5 with their progress');
select pg_temp.check(jsonb_array_length(pg_temp.project('open') -> 'tasks') = 2 and pg_temp.project('open') -> 'tasks' @> '[{"title": "Logo", "assignee": "Sam"}]', 'C6 the tasks in it, no others');
select pg_temp.check(pg_temp.project('open') -> 'team' @> '[{"name": "Nog", "role": "Design lead", "is_lead": true}]', 'C7 the team');
select pg_temp.check(not (pg_temp.project('open')::text like '%@example.com%'), 'C8 without an email address');
select pg_temp.check(pg_temp.project('secret') is null, 'C9 not another project');
select pg_temp.check(not pg_temp.may('update public.project_clients set access = ''{tasks}''', true), 'C10 nor more than they were given');
reset role;
select pg_temp.act('cli2');
select pg_temp.check((pg_temp.project('open') -> 'tasks') = 'null' and (pg_temp.project('open') -> 'team') = 'null' and (pg_temp.project('open') -> 'files') = 'null', 'C11 every switch off');
select pg_temp.check(jsonb_array_length(pg_temp.project('open') -> 'goals') = 2, 'C12 the Goals stay');
reset role;
select pg_temp.act('owner');
select pg_temp.does('update public.project_clients set access = ''{tasks}'' where project_id = {open} and user_id = {cli2}', 'C13 access is changed');
reset role;
select pg_temp.act('cli2');
select pg_temp.check((pg_temp.project('open') -> 'team') = 'null' and pg_temp.project('open') -> 'tasks' -> 0 ->> 'assignee' is null, 'C14 tasks without the team name nobody');
reset role;
select pg_temp.act('out');
select pg_temp.check(pg_temp.project('open') is null, 'C15 nothing for anybody else');
reset role;
select pg_temp.act('sam');
select pg_temp.check(pg_temp.project('open') is null, 'C16 a member has the real page');
reset role;

-- F. Files ------------------------------------------------------------------
select pg_temp.act('cli');
select pg_temp.check(jsonb_array_length(pg_temp.project('open') -> 'files') = 1, 'F1 the project''s file, not the Goal''s');
select pg_temp.check((select array_agg(name) = array[pg_temp.tid('ws') || '/brief.pdf'] from storage.objects), 'F2 and that is the one that opens');
select pg_temp.check(not pg_temp.may('delete from storage.objects', true), 'F3 which they cannot delete');
select pg_temp.check(not pg_temp.may('insert into public.workspace_resources (workspace_id, project_id, uploaded_by, file_name, file_type, file_size, storage_path)
  values ({ws}, {open}, {cli}, ''x'', ''x'', 1, ''x'')', true), 'F4 nor add to');
reset role;
select pg_temp.act('cli2');
select pg_temp.check((select count(*) = 0 from storage.objects), 'F5 no files without the switch');
reset role;
select pg_temp.act('zed');
select pg_temp.check((select count(*) = 2 from public.workspace_resources) and (select count(*) = 2 from storage.objects), 'F6 a private project''s files are private');
select pg_temp.check(not pg_temp.may('insert into public.workspace_resources (workspace_id, project_id, uploaded_by, file_name, file_type, file_size, storage_path)
  values ({ws}, {secret}, {zed}, ''x'', ''x'', 1, ''x'')'), 'F7 and nothing is slipped in');
select pg_temp.check(pg_temp.may('insert into public.workspace_resources (workspace_id, project_id, uploaded_by, file_name, file_type, file_size, storage_path)
  values ({ws}, {open}, {zed}, ''x'', ''x'', 1, ''x'')'), 'F8 whoever may change it adds files');
reset role;
select pg_temp.act('sam');
select pg_temp.check((select count(*) = 3 from storage.objects), 'F9 whoever is on it sees them');
reset role;
-- Neither on it nor allowed to change it.
delete from public.project_members where user_id = pg_temp.tid('nog');
select pg_temp.act('nog');
select pg_temp.check(not pg_temp.may('insert into public.workspace_resources (workspace_id, project_id, uploaded_by, file_name, file_type, file_size, storage_path)
  values ({ws}, {open}, {nog}, ''x'', ''x'', 1, ''x'')'), 'F10 others do not');

-- P. Posts ------------------------------------------------------------------
select pg_temp.check(not pg_temp.may('insert into public.project_posts (project_id, workspace_id, kind, body, author_id) values ({open}, {ws}, ''update'', ''x'', {nog})'), 'P1 an update is for its people');
select pg_temp.check(pg_temp.may('insert into public.project_posts (project_id, workspace_id, kind, body, author_id) values ({open}, {ws}, ''comment'', ''x'', {nog})'), 'P2 a comment for the workspace');
select pg_temp.check(not pg_temp.may('insert into public.project_posts (project_id, workspace_id, kind, body, author_id) values ({secret}, {ws}, ''comment'', ''x'', {nog})'), 'P3 except on a private one');
reset role;
select pg_temp.system();
delete from public.notifications;
select pg_temp.act('sam');
insert into public.project_posts (id, project_id, workspace_id, kind, body, health, author_id)
  values (pg_temp.tid('p1'), pg_temp.tid('open'), pg_temp.tid('ws'), 'update', '  Going well  ', 'at_risk', pg_temp.tid('sam'));
insert into public.project_posts (id, project_id, workspace_id, kind, body, internal, author_id)
  values (pg_temp.tid('p2'), pg_temp.tid('open'), pg_temp.tid('ws'), 'comment', 'They pay late', true, pg_temp.tid('sam'));
select pg_temp.check((select health = 'at_risk' from public.projects where id = pg_temp.tid('open')), 'P4 the update sets the health');
select pg_temp.check((select body = 'Going well' and author_name = 'Sam' and not by_client from public.project_posts where id = pg_temp.tid('p1')), 'P5 and is signed');
select pg_temp.check(not pg_temp.may('insert into public.project_posts (project_id, workspace_id, kind, body, author_id) values ({open}, {ws}, ''comment'', ''x'', {zed})'), 'P6 not in another name');
select pg_temp.check(not pg_temp.may('update public.project_posts set body = ''y'' where id = {p1}'), 'P7 and stays as it was written');
reset role;
select pg_temp.act('cli');
select pg_temp.check((select count(*) = 1 from public.project_posts), 'P8 a client does not see what is for the team');
insert into public.project_posts (id, project_id, workspace_id, kind, body, author_id)
  values (pg_temp.tid('p3'), pg_temp.tid('open'), pg_temp.tid('ws2'), 'comment', 'Thanks', pg_temp.tid('cli'));
select pg_temp.check((select by_client and author_name = 'Cli' and workspace_id = pg_temp.tid('ws') from public.project_posts where id = pg_temp.tid('p3')), 'P9 they comment, as a client');
select pg_temp.check(not pg_temp.may('insert into public.project_posts (project_id, workspace_id, kind, body, author_id) values ({open}, {ws}, ''update'', ''x'', {cli})', true), 'P10 but post no update');
select pg_temp.check(not pg_temp.may('insert into public.project_posts (project_id, workspace_id, kind, body, internal, author_id) values ({open}, {ws}, ''comment'', ''x'', true, {cli})', true), 'P11 nor one for the team');
select pg_temp.check(not pg_temp.may('delete from public.project_posts where id = {p1}', true), 'P12 nor delete the team''s');
-- Somebody without a name: the team's address is not a client's to know.
reset role;
update public.profiles set full_name = null where id in (pg_temp.tid('sam'), pg_temp.tid('cli'));
select pg_temp.act('sam');
insert into public.project_posts (id, project_id, workspace_id, kind, body, author_id)
  values (pg_temp.tid('p8'), pg_temp.tid('open'), pg_temp.tid('ws'), 'comment', 'Noted', pg_temp.tid('sam'));
reset role;
select pg_temp.act('cli');
insert into public.project_posts (id, project_id, workspace_id, kind, body, author_id)
  values (pg_temp.tid('p9'), pg_temp.tid('open'), pg_temp.tid('ws'), 'comment', 'Good', pg_temp.tid('cli'));
select pg_temp.check((select author_name = 'Someone' from public.project_posts where id = pg_temp.tid('p8')), 'P12a a nameless teammate stays nameless');
select pg_temp.check((select author_name like '%@%' from public.project_posts where id = pg_temp.tid('p9')), 'P12b a nameless client is known by their address');
reset role;
update public.profiles set full_name = 'Sam' where id = pg_temp.tid('sam');
update public.profiles set full_name = 'Cli' where id = pg_temp.tid('cli');
delete from public.project_posts where id in (pg_temp.tid('p8'), pg_temp.tid('p9'));
delete from public.notifications where body in ('Noted', 'Good');
select pg_temp.act('cli');
select pg_temp.check(pg_temp.may('delete from public.project_posts where id = {p3}'), 'P13 their own they may');
reset role;
select pg_temp.act('cli2');
select pg_temp.check(not pg_temp.may('insert into public.project_posts (project_id, workspace_id, kind, body, author_id) values ({open}, {ws}, ''comment'', ''x'', {cli2})', true), 'P14 commenting has its own switch');
reset role;
select pg_temp.act('zed');
select pg_temp.check(not pg_temp.may('delete from public.project_posts where id = {p1}'), 'P15 a Member deletes only their own');
reset role;
select pg_temp.act('adm');
select pg_temp.check(pg_temp.may('delete from public.project_posts where id = {p3}'), 'P16 an Admin any');
reset role;

-- N. Who is told ------------------------------------------------------------
select pg_temp.check((select array_agg(p.full_name order by p.full_name) = '{Cli,Cli2}' from public.notifications n join public.profiles p on p.id = n.user_id where n.notification_type = 'project_update'), 'N1 the clients hear of an update');
select pg_temp.check((select array_agg(p.full_name order by p.full_name) = '{Cli2,Sam}' from public.notifications n join public.profiles p on p.id = n.user_id where n.notification_type = 'project_comment'), 'N2 the team and the other client of a comment, nobody outside the team of an internal one');
select pg_temp.act('cli');
select pg_temp.check((select count(*) = 1 from public.notifications), 'N3 a client can read theirs');
select pg_temp.does('update public.notifications set read_at = now()', 'N4 and mark it read');
reset role;
select pg_temp.act('cli2');
insert into public.user_notification_preferences (user_id, preference_key, enabled) values (pg_temp.tid('cli2'), 'projects', false);
reset role;
select pg_temp.act('sam');
insert into public.project_posts (project_id, workspace_id, kind, body, author_id) values (pg_temp.tid('open'), pg_temp.tid('ws'), 'update', 'More', pg_temp.tid('sam'));
reset role;
select pg_temp.check((select count(*) = 2 from public.notifications where user_id = pg_temp.tid('cli2')), 'N5 and can switch them off');
select pg_temp.act('owner');
select public.set_project_member(pg_temp.tid('open'), pg_temp.tid('zed'), 'Copy');
reset role;
select pg_temp.check((select title = 'Owner added you to a project' and body = 'Website · Copy' from public.notifications where user_id = pg_temp.tid('zed') and notification_type = 'project_added'), 'N6 being added is told');

-- G. Progress ---------------------------------------------------------------
select pg_temp.act('nog');
select pg_temp.check((select total = 2 and done = 1 and overdue = 1 and blocked = 0 from public.list_project_goal_progress(pg_temp.tid('ws')) where goal_id = pg_temp.tid('g1')), 'G1 counted from the tasks');
select pg_temp.check((select count(*) = 2 from public.list_project_goal_progress(pg_temp.tid('ws'))), 'G2 an empty Goal is there too');
select pg_temp.check((select count(*) = 1 from public.search_my_workspaces('web') where kind = 'project'), 'G3 Ctrl+K finds it');
select pg_temp.check((select count(*) = 0 from public.search_my_workspaces('merger')), 'G4 not a private one');
reset role;
select pg_temp.act('owner');
update public.goals set status = 'archived' where id = pg_temp.tid('g1');
reset role;
select pg_temp.act('nog');
select pg_temp.check((select count(*) = 1 from public.list_project_goal_progress(pg_temp.tid('ws'))), 'G4a an archived Goal no longer counts');
reset role;
select pg_temp.act('owner');
update public.goals set status = 'active' where id = pg_temp.tid('g1');
reset role;
select pg_temp.act('nog');
reset role;
select pg_temp.act('cli');
select pg_temp.check((select count(*) = 0 from public.list_project_goal_progress(pg_temp.tid('ws'))), 'G5 nothing for a client this way');
select pg_temp.check((select total = 2 and done = 1 from public.list_my_client_projects()), 'G6 they have their own list');
reset role;

-- X. Edges ------------------------------------------------------------------
-- zed may now invite, and is on neither project. late is invited to both.
select pg_temp.system();
delete from public.project_members where user_id = pg_temp.tid('zed');
insert into public.workspace_member_permissions (workspace_id, user_id, permission, allowed)
  values (pg_temp.tid('ws'), pg_temp.tid('zed'), 'invite_members', true);
insert into t_ids select n, gen_random_uuid() from unnest(array['i1', 'i2', 'i3', 'i4', 'i5', 'f4']) n;
insert into public.workspace_invitations (id, workspace_id, invited_by, invited_email, status, role, project_id, client_access) values
  (pg_temp.tid('i1'), pg_temp.tid('ws'), pg_temp.tid('sam'), 'pj.late@example.com', 'pending', 'client', pg_temp.tid('secret'), '{}'),
  (pg_temp.tid('i2'), pg_temp.tid('ws'), pg_temp.tid('sam'), 'pj.late@example.com', 'pending', 'client', pg_temp.tid('open'), '{}'),
  (pg_temp.tid('i3'), pg_temp.tid('ws'), pg_temp.tid('owner'), 'boss@example.com', 'pending', 'admin', null, null),
  (pg_temp.tid('i4'), pg_temp.tid('ws'), pg_temp.tid('owner'), 'boss2@example.com', 'cancelled', 'admin', null, null),
  (pg_temp.tid('i5'), pg_temp.tid('ws'), pg_temp.tid('owner'), 'no@example.com', 'rejected', 'member', null, null);
select pg_temp.act('zed');
select pg_temp.check((select array_agg(role order by role) = '{admin,admin,client,client,client,member}' and bool_and(project_id is distinct from pg_temp.tid('secret'))
  from public.workspace_invitations), 'X1 whoever invites sees the invitations, but not of a private project');
select pg_temp.check(pg_temp.may('insert into public.workspace_invitations (workspace_id, invited_by, invited_email, role, project_id, client_access) values ({ws}, {zed}, ''c@example.com'', ''client'', {open}, ''{}'')'), 'X2 they invite a client');
select pg_temp.check(not pg_temp.may('insert into public.workspace_invitations (workspace_id, invited_by, invited_email, role, project_id, client_access) values ({ws}, {zed}, ''c@example.com'', ''client'', {secret}, ''{}'')'), 'X3 not to a private project');
select pg_temp.check(not pg_temp.may('insert into public.workspace_invitations (workspace_id, invited_by, invited_email) values ({ws}, {sam}, ''c@example.com'')'), 'X4 not in another name');
select pg_temp.check(not pg_temp.may('insert into public.workspace_invitations (workspace_id, invited_by, invited_email, role) values ({ws}, {zed}, ''c@example.com'', ''admin'')'), 'X5 and no Admin');
select pg_temp.check(not pg_temp.may('update public.workspace_invitations set status = ''cancelled'' where id = {i3}'), 'X6 nor cancel one');
select pg_temp.check(not pg_temp.may('delete from public.workspace_invitations where id = {i4}'), 'X7 nor clear one');
select pg_temp.check(pg_temp.may('update public.workspace_invitations set status = ''cancelled'' where id = {i2}'), 'X8 a client''s they may cancel');
select pg_temp.check(not pg_temp.may('update public.workspace_resources set file_name = ''x'' where id = {f1}'), 'X9 another person''s file is not theirs');
select pg_temp.check(not pg_temp.may('insert into public.workspace_resources (workspace_id, uploaded_by, file_name, file_type, file_size, storage_path) values ({ws}, {sam}, ''x'', ''x'', 1, ''x'')'), 'X10 nor added in another name');
reset role;
select pg_temp.act('sam');
select pg_temp.check((select count(*) = 3 and bool_and(status = 'pending') from public.workspace_invitations), 'X11 everybody else sees who is still being waited for');
select pg_temp.check(not pg_temp.may('insert into public.workspace_invitations (workspace_id, invited_by, invited_email) values ({ws}, {sam}, ''c@example.com'')'), 'X12 and invites nobody');
select pg_temp.check(not pg_temp.may('update public.workspace_invitations set status = ''cancelled'' where id = {i2}'), 'X13 or cancels');
reset role;
select pg_temp.act('adm');
select pg_temp.check(pg_temp.may('update public.workspace_resources set file_name = ''x'' where id = {f1}'), 'X14 an Admin renames any file');
reset role;
select pg_temp.act('nog');
insert into public.workspace_resources (id, workspace_id, uploaded_by, file_name, file_type, file_size, storage_path)
  values (pg_temp.tid('f4'), pg_temp.tid('ws'), pg_temp.tid('nog'), 'mine.pdf', 'application/pdf', 1, 'mine.pdf');
select pg_temp.check(pg_temp.may('update public.workspace_resources set file_name = ''x'' where id = {f4}'), 'X15 one''s own file is renamed');
select pg_temp.check(not pg_temp.may('update public.workspace_resources set project_id = {open} where id = {f4}'), 'X16 not moved where clients see it');
reset role;
select pg_temp.act('out');
select pg_temp.check((select count(*) = 0 from public.workspace_invitations), 'X17 nobody outside sees an invitation');
select pg_temp.check(not pg_temp.may('insert into public.workspace_resources (workspace_id, uploaded_by, file_name, file_type, file_size, storage_path) values ({ws}, {out}, ''x'', ''x'', 1, ''x'')', true), 'X18 or adds a file');
reset role;

-- Joining a private project is not in the Activity. Joining the workspace first
-- makes the invitation as a client void.
select pg_temp.act('late');
select public.accept_workspace_invitation(pg_temp.tid('i1'));
select pg_temp.check((select count(*) = 1 from public.workspace_invitations where id = pg_temp.tid('i1')), 'X19 an answered invitation stays readable to whoever got it');
reset role;
select pg_temp.check((select count(*) = 2 from public.task_events where event_type = 'project_client_joined'), 'X20 a private project is not named');
select pg_temp.act('sam');
insert into public.project_posts (project_id, workspace_id, kind, body, author_id) values (pg_temp.tid('secret'), pg_temp.tid('ws'), 'update', 'Quiet', pg_temp.tid('sam'));
reset role;
select pg_temp.check((select count(*) = 2 from public.task_events where event_type = 'project_update_posted'), 'X21 nor by its updates');
select pg_temp.system();
insert into public.workspace_members (workspace_id, user_id, role) values (pg_temp.tid('ws'), pg_temp.tid('late'), 'member');
select pg_temp.act('late');
select public.accept_workspace_invitation(pg_temp.tid('i2'));
reset role;
select pg_temp.check((select count(*) = 0 from public.project_clients where user_id = pg_temp.tid('late')), 'X22 a member is no client');
select pg_temp.act('owner');
select public.set_project_member(pg_temp.tid('secret'), pg_temp.tid('owner'));
reset role;
select pg_temp.check((select count(*) = 0 from public.notifications where user_id = pg_temp.tid('owner') and notification_type = 'project_added'), 'X23 adding yourself is no news');

-- Without a row named, the reading rules do not help: the others have to hold.
select pg_temp.act('sam');
delete from public.project_members where project_id = pg_temp.tid('secret') and user_id = pg_temp.tid('sam');
create or replace function pg_temp.rows(p_sql text)
returns integer language plpgsql as $$
declare v_count integer;
begin
  execute p_sql;
  get diagnostics v_count = row_count;
  raise exception using errcode = 'P0999', message = v_count::text;
exception when sqlstate 'P0999' then return sqlerrm::integer;
end;
$$;
select pg_temp.check(pg_temp.rows('delete from public.projects') = 1, 'X24 a private project one has left is out of reach');
select pg_temp.check(pg_temp.rows('delete from public.project_posts') = 3, 'X25 with what one wrote there');
reset role;
select pg_temp.act('cli');
select pg_temp.check(pg_temp.rows('delete from public.project_posts') = 1, 'X26 a client''s own comment');
select pg_temp.check(pg_temp.rows('update public.notifications set read_at = now()') = 2, 'X27 only one''s own notifications');
reset role;
insert into public.project_posts (project_id, workspace_id, kind, body, author_id)
  values (pg_temp.tid('open'), pg_temp.tid('ws'), 'comment', 'Mine', pg_temp.tid('cli2'));
select pg_temp.system();
insert into public.workspace_member_permissions (workspace_id, user_id, permission, allowed)
  values (pg_temp.tid('ws'), pg_temp.tid('sam'), 'manage_goals', false);
select pg_temp.act('sam');
select pg_temp.check(not pg_temp.may('delete from public.projects where id = {open}'), 'X28 without the permission not even one''s own project');
reset role;
delete from public.workspace_member_permissions where user_id = pg_temp.tid('sam');

-- E. Endings ----------------------------------------------------------------
select pg_temp.act('cli2');
select pg_temp.check(pg_temp.may('delete from public.project_clients'), 'E1 a client may step out');
reset role;
select pg_temp.act('owner');
select pg_temp.does('delete from public.project_clients where user_id = {cli2}', 'E2 or be taken off');
reset role;
select pg_temp.act('cli2');
select pg_temp.check(pg_temp.project('open') is null and (select count(*) = 0 from public.project_posts) and (select count(*) = 0 from public.notifications), 'E3 and sees nothing from then on');
select pg_temp.check(pg_temp.rows('delete from public.project_posts') = 0 and pg_temp.rows('update public.notifications set read_at = now()') = 0, 'E3b nor reaches what is still theirs');
reset role;
select pg_temp.system();
insert into public.workspace_members (workspace_id, user_id, role) values (pg_temp.tid('ws'), pg_temp.tid('cli'), 'member');
select pg_temp.check((select count(*) = 0 from public.project_clients), 'E4 joining the workspace ends being a client');
delete from public.workspace_members where user_id = pg_temp.tid('zed') and workspace_id = pg_temp.tid('ws');
select pg_temp.check((select count(*) = 0 from public.project_members where user_id = pg_temp.tid('zed')), 'E5 leaving the workspace ends being on its projects');
select pg_temp.act('sam');
select pg_temp.does('delete from public.projects where id = {open}', 'E6 whoever started it deletes it');
select pg_temp.check((select count(*) = 2 from public.goals where id in (pg_temp.tid('g1'), pg_temp.tid('g2')) and project_id is null), 'E7 its Goals stay');
select pg_temp.check((select project_id is null from public.workspace_resources where id = pg_temp.tid('f1')), 'E8 and its files');
reset role;
select pg_temp.system();
delete from public.workspaces where id = pg_temp.tid('ws');
select pg_temp.check((select count(*) = 0 from public.projects), 'E9 a workspace takes its projects along');

rollback;
