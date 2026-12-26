-- Manual verification for migration 20261226130000_team_access.sql.
--
--   S  nothing changed for a workspace that never touched the settings
--   P  every permission: on and off, for the team and for one person, asked by
--      the Owner, an Admin, a Member, a former Member and an outsider
--   K  what a Member keeps with everything switched off
--   R  what comes with a role and has no switch
--   A  changing somebody's access, and who cannot
--   H  handing the workspace over
--   J  job titles
--   N  who is told what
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
    'email', 'ta.' || p_name || '@example.com')::text, true);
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
    when raise_exception or no_data_found then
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

do $$
declare
  v_name text;
  v_ws uuid;
begin
  foreach v_name in array array['owner', 'adm', 'adm2', 'sam', 'zed', 'former', 'out', 'new'] loop
    insert into t_ids values (v_name, gen_random_uuid());
    insert into auth.users (id, email) values (pg_temp.tid(v_name), 'ta.' || v_name || '@example.com');
    update public.profiles set full_name = initcap(v_name) where id = pg_temp.tid(v_name);
  end loop;
  insert into public.workspaces (name, owner_id, development_enabled)
    values ('Acme', pg_temp.tid('owner'), true) returning id into v_ws;
  insert into t_ids values ('ws', v_ws);
  insert into public.workspace_members (workspace_id, user_id, role)
    select v_ws, pg_temp.tid(n), case when n like 'adm%' then 'admin' else 'member' end
    from unnest(array['adm', 'adm2', 'sam', 'zed', 'former']) n;
  delete from public.workspace_members where user_id = pg_temp.tid('former');
end;
$$;

-- S. Untouched -------------------------------------------------------------
select pg_temp.check((select member_permissions from public.workspaces where id = pg_temp.tid('ws'))
  = '{manage_goals,assign_others,edit_others_tasks}', 'S1 what Members could do before');
select pg_temp.check(public.workspace_permissions_of(pg_temp.tid('ws'), pg_temp.tid('sam'))
  = '{manage_goals,assign_others,edit_others_tasks,create_events}', 'S2 and they still can');

-- Zed's things ---------------------------------------------------------------
insert into t_ids select n, gen_random_uuid() from unnest(array[
  'goal', 'zeds', 'zeds2', 'open', 'done', 'dev', 'idea', 'file', 'label', 'view', 'mineview',
  'tpl', 'goal_tpl', 'dep', 'invite', 'declined']) n;
insert into public.goals (id, workspace_id, name, created_by)
  values (pg_temp.tid('goal'), pg_temp.tid('ws'), 'Launch', pg_temp.tid('zed'));
insert into public.workspace_tasks (id, workspace_id, goal_id, title, created_by, assigned_to, status) values
  (pg_temp.tid('zeds'), pg_temp.tid('ws'), pg_temp.tid('goal'), 'Zed one', pg_temp.tid('zed'), pg_temp.tid('zed'), 'queued'),
  (pg_temp.tid('zeds2'), pg_temp.tid('ws'), pg_temp.tid('goal'), 'Zed two', pg_temp.tid('zed'), pg_temp.tid('zed'), 'queued'),
  (pg_temp.tid('open'), pg_temp.tid('ws'), null, 'Up for grabs', pg_temp.tid('zed'), null, 'queued'),
  (pg_temp.tid('dev'), pg_temp.tid('ws'), null, 'Zed codes', pg_temp.tid('zed'), pg_temp.tid('zed'), 'queued');
insert into public.workspace_tasks (id, workspace_id, title, created_by, assigned_to)
  values (pg_temp.tid('done'), pg_temp.tid('ws'), 'Zed finished', pg_temp.tid('zed'), pg_temp.tid('zed'));
update public.task_collaborators set participation_status = 'completed', completed_at = now()
  where task_id = pg_temp.tid('done');
update public.workspace_tasks set status = 'completed', completed_at = now() where id = pg_temp.tid('done');
insert into public.task_dependencies (id, workspace_id, goal_id, blocking_task_id, blocked_task_id, created_by)
  values (pg_temp.tid('dep'), pg_temp.tid('ws'), pg_temp.tid('goal'), pg_temp.tid('zeds'), pg_temp.tid('zeds2'), pg_temp.tid('zed'));
insert into public.task_development (task_id, workspace_id, task_number, branch_name, work_type, created_by)
  values (pg_temp.tid('dev'), pg_temp.tid('ws'), 900, 'feature/OT-900-zed', 'feature', pg_temp.tid('zed'));
insert into public.ideas (id, workspace_id, title, created_by)
  values (pg_temp.tid('idea'), pg_temp.tid('ws'), 'Dark mode', pg_temp.tid('zed'));
insert into public.workspace_resources (id, workspace_id, uploaded_by, file_name, file_type, file_size, storage_path)
  values (pg_temp.tid('file'), pg_temp.tid('ws'), pg_temp.tid('zed'), 'plan.pdf', 'application/pdf', 10, pg_temp.tid('ws') || '/a/plan.pdf');
insert into storage.objects (bucket_id, name, owner_id)
  values ('workspace-resources', pg_temp.tid('ws') || '/a/plan.pdf', pg_temp.tid('zed')::text);
insert into public.workspace_labels (id, workspace_id, name, created_by)
  values (pg_temp.tid('label'), pg_temp.tid('ws'), 'Bug', pg_temp.tid('zed'));
insert into public.task_views (id, workspace_id, created_by, name, shared, filters) values
  (pg_temp.tid('view'), pg_temp.tid('ws'), pg_temp.tid('zed'), 'Urgent', true, '{}'),
  (pg_temp.tid('mineview'), pg_temp.tid('ws'), pg_temp.tid('zed'), 'Private', false, '{}');
insert into public.task_templates (id, workspace_id, created_by, kind, name, content) values
  (pg_temp.tid('tpl'), pg_temp.tid('ws'), pg_temp.tid('zed'), 'task', 'Report', '{}'),
  (pg_temp.tid('goal_tpl'), pg_temp.tid('ws'), pg_temp.tid('zed'), 'goal', 'Site', '{"tasks": [{"title": "Plan"}]}');
insert into public.workspace_invitations (id, workspace_id, invited_by, invited_email, status, rejection_reason) values
  (pg_temp.tid('invite'), pg_temp.tid('ws'), pg_temp.tid('zed'), 'ta.x@example.com', 'pending', null),
  (pg_temp.tid('declined'), pg_temp.tid('ws'), pg_temp.tid('zed'), 'ta.y@example.com', 'rejected', 'Too busy');
insert into public.workspace_github_connections (workspace_id, installation_id, status, connected_by)
  values (pg_temp.tid('ws'), 7, 'repository_required', pg_temp.tid('owner'));
insert into public.workspace_github_repositories
  (workspace_id, installation_id, repository_id, repository_full_name, repository_url, added_by)
  values (pg_temp.tid('ws'), 7, 10, 'acme/web', 'https://github.com/acme/web', pg_temp.tid('owner'));
insert into public.goal_repositories (goal_id, workspace_id, repository_id, installation_id,
    repository_full_name, repository_url, set_by)
  values (pg_temp.tid('goal'), pg_temp.tid('ws'), 10, 7, 'acme/web', 'https://github.com/acme/web', pg_temp.tid('zed'));
-- Everyone who is asked has a task of their own with nobody on it, and is on a
-- task together with Zed, once as the main person and once not.
insert into public.workspace_tasks (workspace_id, title, created_by)
  select pg_temp.tid('ws'), 'Own', pg_temp.tid(n) from unnest(array['owner', 'adm', 'sam', 'zed']) n;
insert into public.workspace_tasks (workspace_id, title, created_by, assigned_to)
  select pg_temp.tid('ws'), 'Together', pg_temp.tid('zed'), pg_temp.tid(n) from unnest(array['owner', 'adm', 'sam']) n;
insert into public.task_collaborators (task_id, workspace_id, user_id, participation_status)
  select id, workspace_id, pg_temp.tid('zed'), 'queued' from public.workspace_tasks where title = 'Together';
insert into public.goals (workspace_id, name, created_by)
  select pg_temp.tid('ws'), 'Own', pg_temp.tid(n) from unnest(array['owner', 'adm', 'sam']) n;

-- P. The permissions ---------------------------------------------------------
create temp table t_actions (permission text, label text, sql text);
grant select on t_actions to public;
insert into t_actions values
  ('invite_members', 'sends an invitation', $q$insert into public.workspace_invitations (workspace_id, invited_by, invited_email) values ({ws}, auth.uid(), 'ta.z@example.com')$q$),
  ('invite_members', 'cancels one', $q$update public.workspace_invitations set status = 'cancelled' where id = {invite}$q$),
  ('invite_members', 'reads why one was declined', $q$select rejection_reason from public.workspace_invitations where id = {declined}$q$),
  ('invite_members', 'clears a declined one', $q$delete from public.workspace_invitations where id = {declined}$q$),
  ('manage_goals', 'creates a Goal', $q$insert into public.goals (workspace_id, name, created_by) values ({ws}, 'New', auth.uid())$q$),
  ('manage_goals', 'changes a Goal', $q$update public.goals set name = 'Changed' where id = {goal}$q$),
  ('manage_goals', 'finishes their own Goal', $q$update public.goals set status = 'completed' where name = 'Own' and created_by = auth.uid()$q$),
  ('manage_goals', 'deletes their own Goal', $q$delete from public.goals where name = 'Own' and created_by = auth.uid()$q$),
  ('manage_goals', 'uses a Goal template', $q$select public.create_goal_from_template({goal_tpl})$q$),
  ('manage_goals', 'sets a Goal''s repository', $q$select public.set_goal_repository({goal}, 10)$q$),
  ('manage_goals', 'clears a Goal''s repository', $q$select public.clear_goal_repository({goal})$q$),
  ('assign_others', 'creates a task for somebody', $q$select public.create_workspace_task_with_collaborators(gen_random_uuid(), {ws}, null, null, null, 'T', null, null, null, null, array[{zed}])$q$),
  ('assign_others', 'creates a task for two', $q$select public.create_workspace_task_with_collaborators(gen_random_uuid(), {ws}, null, null, null, 'T', null, null, null, null, array[auth.uid(), {zed}])$q$),
  ('assign_others', 'creates a development task for somebody', $q$select public.create_development_task(gen_random_uuid(), {ws}, 'T', null, null, {zed}, null, 'feature', 'feature/t', false, null)$q$),
  ('assign_others', 'writes a task for somebody', $q$insert into public.workspace_tasks (workspace_id, title, created_by, assigned_to) values ({ws}, 'T', auth.uid(), {zed})$q$),
  ('assign_others', 'puts somebody on their task', $q$select public.set_workspace_task_collaborators((select id from public.workspace_tasks where title = 'Own' and created_by = auth.uid()), array[{adm2}])$q$),
  ('assign_others', 'writes somebody onto their task', $q$update public.workspace_tasks set assigned_to = {adm2} where title = 'Own' and created_by = auth.uid()$q$),
  ('assign_others', 'takes somebody off a shared task', $q$select public.set_workspace_task_collaborators((select id from public.workspace_tasks where title = 'Together' and assigned_to = auth.uid()), array[auth.uid()])$q$),
  ('assign_others', 'swaps themselves for somebody', $q$select public.set_workspace_task_collaborators((select id from public.workspace_tasks where title = 'Together' and assigned_to = auth.uid()), array[{zed}, {adm2}])$q$),
  ('edit_others_tasks', 'renames somebody''s task', $q$update public.workspace_tasks set title = 'Changed' where id = {zeds}$q$),
  ('edit_others_tasks', 'moves somebody''s task', $q$update public.workspace_tasks set position = 5 where id = {zeds}$q$),
  ('edit_others_tasks', 'joins somebody''s task', $q$select public.set_workspace_task_collaborators({zeds}, array[{zed}, auth.uid()])$q$),
  ('edit_others_tasks', 'says what somebody''s task waits for', $q$select public.add_task_dependency({zeds2}, {zeds})$q$),
  ('edit_others_tasks', 'says it no longer waits', $q$select public.remove_task_dependency({dep})$q$),
  ('edit_others_tasks', 'renames somebody''s branch', $q$select public.update_development_branch_name({dev}, 'feature/other')$q$),
  ('edit_others_tasks', 'clears everyone''s finished tasks', $q$select public.clear_completed_workspace_tasks({ws})$q$),
  ('delete_others_work', 'deletes somebody''s task', $q$delete from public.workspace_tasks where id = {zeds}$q$),
  ('delete_others_work', 'deletes somebody''s idea', $q$delete from public.ideas where id = {idea}$q$),
  ('delete_others_work', 'deletes somebody''s file', $q$select public.delete_workspace_resource({file})$q$),
  ('delete_others_work', 'deletes the stored file', $q$delete from storage.objects where name like '%/a/plan.pdf'$q$),
  ('delete_others_work', 'deletes somebody''s Goal', $q$delete from public.goals where id = {goal}$q$),
  ('manage_library', 'renames a label', $q$update public.workspace_labels set name = 'Defect' where id = {label}$q$),
  ('manage_library', 'deletes a label', $q$delete from public.workspace_labels where id = {label}$q$),
  ('manage_library', 'deletes a shared view', $q$delete from public.task_views where id = {view}$q$),
  ('manage_library', 'renames a template', $q$update public.task_templates set name = 'Changed' where id = {tpl}$q$),
  ('manage_library', 'deletes a template', $q$delete from public.task_templates where id = {tpl}$q$),
  ('create_events', 'creates a team event', $q$select public.create_workspace_event({ws}, 'workspace', 'Retro', null, current_date + 5, '10:00', 'UTC', null, 'none', '{}', 'everyone')$q$);

create temp table t_all (permission text primary key);
insert into t_all select distinct permission from t_actions;
grant select on t_all to public;

-- The dependency in the fixtures runs the other way, and two would make a
-- circle: it is only there for the one action that removes it.
do $$
declare
  a record;
  v_team boolean;
  v_one boolean;
  v_who text;
  v_expected boolean;
  v_got boolean;
  v_asked integer := 0;
begin
  delete from public.task_dependencies where id = pg_temp.tid('dep');
  for a in select * from t_actions loop
    if a.label = 'says it no longer waits' then
      insert into public.task_dependencies (id, workspace_id, goal_id, blocking_task_id, blocked_task_id, created_by)
        values (pg_temp.tid('dep'), pg_temp.tid('ws'), pg_temp.tid('goal'), pg_temp.tid('zeds'), pg_temp.tid('zeds2'), pg_temp.tid('zed'));
    end if;
    foreach v_team in array array[true, false] loop
      -- The one permission in question is on or off; every other one is the
      -- opposite, except that a Goal has to be manageable to be deleted.
      update public.workspaces w set
        member_permissions = array(
          select p.permission from t_all p where p.permission <> 'create_events'
            and case when p.permission = a.permission then v_team
              when a.label like '%Goal' and a.permission = 'delete_others_work' and p.permission = 'manage_goals' then true
              -- Editing is needed to change who is on a task, and not in question here.
              when a.permission = 'assign_others' and p.permission = 'edit_others_tasks' then true
              else not v_team end),
        events_members_can_create = case when a.permission = 'create_events' then v_team else not v_team end
        where w.id = pg_temp.tid('ws');
      foreach v_one in array array[null, true, false] loop
        delete from public.workspace_member_permissions;
        if v_one is not null then
          insert into public.workspace_member_permissions (workspace_id, user_id, permission, allowed)
            values (pg_temp.tid('ws'), pg_temp.tid('sam'), a.permission, v_one);
        end if;
        foreach v_who in array array['owner', 'adm', 'sam', 'former', 'out'] loop
          continue when v_who <> 'sam' and v_one is not null;
          v_expected := case v_who when 'owner' then true when 'adm' then true
            when 'sam' then coalesce(v_one, v_team) else false end;
          perform pg_temp.act(v_who);
          v_got := pg_temp.may(a.sql, v_who in ('former', 'out'));
          reset role;
          perform pg_temp.system();
          v_asked := v_asked + 1;
          perform pg_temp.check(v_got = v_expected, format('P %s: %s (team %s, exception %s) should be %s',
            v_who, a.label, v_team, coalesce(v_one::text, 'none'), v_expected));
        end loop;
      end loop;
    end loop;
    if a.label = 'says it no longer waits' then
      delete from public.task_dependencies where id = pg_temp.tid('dep');
    end if;
  end loop;
  raise notice 'P: % questions answered as expected', v_asked;
end;
$$;

-- K. With everything off -------------------------------------------------------
delete from public.workspace_member_permissions;
update public.workspaces set member_permissions = '{}', events_members_can_create = false where id = pg_temp.tid('ws');
select pg_temp.act('sam');
select pg_temp.check(pg_temp.may(sql), 'K a Member still ' || label) from (values
  ('creates a task', $q$select public.create_workspace_task_with_collaborators(gen_random_uuid(), {ws}, null, null, null, 'T', null, null, null, null, '{}')$q$),
  ('creates a task for themselves in a Goal', $q$select public.create_workspace_task_with_collaborators(gen_random_uuid(), {ws}, null, {goal}, null, 'T', null, null, null, null, array[auth.uid()])$q$),
  ('edits their own task', $q$update public.workspace_tasks set title = 'Mine' where title = 'Own' and created_by = auth.uid()$q$),
  ('edits a task they are on', $q$update public.workspace_tasks set description = 'x' where title = 'Together' and assigned_to = auth.uid()$q$),
  ('edits a task nobody is on', $q$update public.workspace_tasks set description = 'x' where id = {open}$q$),
  ('takes a task nobody is on', $q$select public.set_workspace_task_collaborators({open}, array[auth.uid()])$q$),
  ('writes themselves onto one', $q$update public.workspace_tasks set assigned_to = auth.uid() where id = {open}$q$),
  ('starts a task nobody is on', $q$select public.start_workspace_task({open})$q$),
  ('finishes a task nobody is on', $q$select public.complete_workspace_task({open}, false)$q$),
  ('takes themselves off a shared task', $q$select public.set_workspace_task_collaborators((select id from public.workspace_tasks where title = 'Together' and assigned_to = auth.uid()), array[{zed}])$q$),
  ('writes a note on somebody''s task', $q$insert into public.task_notes (task_id, author_id, content) values ({zeds}, auth.uid(), 'Hello')$q$),
  ('adds a label', $q$insert into public.workspace_labels (workspace_id, name, created_by) values ({ws}, 'New label', auth.uid())$q$),
  ('saves a template', $q$select public.save_as_template('x', {zeds})$q$),
  ('makes a view', $q$insert into public.task_views (workspace_id, created_by, name, filters) values ({ws}, auth.uid(), 'Mine', '{}')$q$),
  ('adds an idea', $q$insert into public.ideas (workspace_id, title, created_by) values ({ws}, 'I', auth.uid())$q$),
  ('deletes their own task', $q$delete from public.workspace_tasks where title = 'Own' and created_by = auth.uid()$q$),
  ('creates a personal event', $q$select public.create_workspace_event({ws}, 'personal', 'Dentist', null, current_date + 5, '10:00', 'UTC', null, 'none', '{}', 'self')$q$)
) as v(label, sql);
-- The person left on the shared task becomes the main one.
select pg_temp.does($q$select public.set_workspace_task_collaborators((select id from public.workspace_tasks where title = 'Together' and assigned_to = auth.uid()), array[{zed}])$q$, 'K20 off a shared task');
select pg_temp.check((select count(*) from public.workspace_tasks
  where title = 'Together' and assigned_to = pg_temp.tid('zed')) = 1, 'K21 the other one takes over');
-- As a new request: the switches a function sets last until the transaction ends.
select pg_temp.act('sam');
select pg_temp.check(not pg_temp.may($q$update public.workspace_tasks set title = 'x' where title = 'Together' and assigned_to = {zed}$q$),
  'K22 and it is no longer theirs to edit');
-- Allowed to assign but not to edit what others made: their own work can still go
-- to somebody else, and nobody else's can.
reset role;
select pg_temp.system();
update public.workspaces set member_permissions = '{assign_others}' where id = pg_temp.tid('ws');
insert into t_ids values ('handed', gen_random_uuid());
insert into public.workspace_tasks (id, workspace_id, title, created_by, assigned_to)
  values (pg_temp.tid('handed'), pg_temp.tid('ws'), 'Hand me over', pg_temp.tid('zed'), pg_temp.tid('sam'));
select pg_temp.act('sam');
select pg_temp.check(pg_temp.may('update public.workspace_tasks set assigned_to = {adm2} where id = {handed}'), 'K30 written straight to the task');
select pg_temp.act('sam');
select pg_temp.does('select public.set_workspace_task_collaborators({handed}, array[{adm2}])', 'K31 handed over');
select pg_temp.check((select assigned_to from public.workspace_tasks where id = pg_temp.tid('handed')) = pg_temp.tid('adm2'), 'K32 to them');
select pg_temp.act('sam');
select pg_temp.check(not pg_temp.may('select public.set_workspace_task_collaborators({handed}, array[{zed}])'), 'K33 then it is out of their hands');
select pg_temp.act('sam');
select pg_temp.check(not pg_temp.may('select public.set_workspace_task_collaborators({handed}, array[{adm2}, {zed}])'), 'K34 also when the main person stays');
-- The tests below need tasks where who made it and who is on it differ.
reset role;
select pg_temp.system();
update public.workspaces set member_permissions = '{manage_goals,manage_library}' where id = pg_temp.tid('ws');
insert into t_ids select n, gen_random_uuid() from unnest(array['made', 'waits', 'sams_goal', 'in_goal', 'left']) n;
insert into public.goals (id, workspace_id, name, created_by)
  values (pg_temp.tid('sams_goal'), pg_temp.tid('ws'), 'Mine', pg_temp.tid('sam'));
insert into public.workspace_tasks (id, workspace_id, goal_id, title, created_by, assigned_to, label_ids) values
  (pg_temp.tid('made'), pg_temp.tid('ws'), null, 'Made for Zed', pg_temp.tid('sam'), pg_temp.tid('zed'), '{}'),
  (pg_temp.tid('waits'), pg_temp.tid('ws'), pg_temp.tid('goal'), 'Sam waits', pg_temp.tid('sam'), pg_temp.tid('sam'), '{}'),
  (pg_temp.tid('in_goal'), pg_temp.tid('ws'), pg_temp.tid('sams_goal'), 'Zed in it', pg_temp.tid('zed'), pg_temp.tid('zed'), array[pg_temp.tid('label')]),
  (pg_temp.tid('left'), pg_temp.tid('ws'), null, 'From before', pg_temp.tid('former'), null, '{}');
select pg_temp.act('sam');
select pg_temp.check(pg_temp.may($q$update public.workspace_tasks set title = 'x' where id = {made}$q$), 'K40 a task they made for somebody');
select pg_temp.check(pg_temp.may('select public.add_task_dependency({zeds}, {waits})'), 'K41 their own task waits for somebody''s');
select pg_temp.act('sam');
select pg_temp.check(not pg_temp.may('select public.add_task_dependency({waits}, {zeds})'), 'K42 but somebody''s does not wait for theirs');
-- What goes along with something they may do.
select pg_temp.check(pg_temp.may('delete from public.goals where id = {sams_goal}'), 'K43 their Goal, with a task of Zed in it');
select pg_temp.check(pg_temp.may('delete from public.workspace_labels where id = {label}'), 'K44 a label that a task of Zed has');
-- Without naming a row Postgres does not ask whether they may read it.
select pg_temp.check(not pg_temp.may($q$update public.workspace_invitations set status = 'cancelled'$q$), 'K45 all invitations at once');
select pg_temp.check(not pg_temp.may('delete from public.workspace_invitations'), 'K46 nor clear them');
reset role;
select pg_temp.act('former');
reset role;
select pg_temp.check(not public.can_edit_workspace_task(pg_temp.tid('left')), 'K47 somebody who left, their own task');
-- Another person's unshared view stays out of reach.
select pg_temp.system();
delete from public.task_views where id = pg_temp.tid('view');
select pg_temp.act('sam');
select pg_temp.check(not pg_temp.may('delete from public.task_views'), 'K23 a private view stays private');

-- A repeating task keeps its people, whoever finishes it.
reset role;
select pg_temp.system();
update public.workspaces set member_permissions = '{}' where id = pg_temp.tid('ws');
insert into t_ids values ('repeat', gen_random_uuid());
insert into public.workspace_tasks (id, workspace_id, title, created_by, assigned_to, due_on, recurrence)
  values (pg_temp.tid('repeat'), pg_temp.tid('ws'), 'Weekly', pg_temp.tid('zed'), pg_temp.tid('zed'), current_date, 'weekly');
insert into public.task_collaborators (task_id, workspace_id, user_id, participation_status)
  values (pg_temp.tid('repeat'), pg_temp.tid('ws'), pg_temp.tid('sam'), 'queued');
select pg_temp.act('zed');
select public.complete_workspace_task(pg_temp.tid('repeat'), false);
select pg_temp.act('sam');
select public.complete_workspace_task(pg_temp.tid('repeat'), false);
reset role;
select pg_temp.check((select array_agg(tc.user_id order by tc.user_id) from public.task_collaborators tc
    join public.workspace_tasks t on t.id = tc.task_id
    where t.title = 'Weekly' and t.id <> pg_temp.tid('repeat') and tc.removed_at is null)
  = array(select id from t_ids where name in ('sam', 'zed') order by id), 'K24 the next copy has both people');

-- R. With the role ---------------------------------------------------------------
select pg_temp.system();
update public.workspace_tasks set status = 'working', started_at = now() where id = pg_temp.tid('zeds');
insert into public.task_time_entries (task_id, task_kind, workspace_id, user_id, started_at)
  values (pg_temp.tid('zeds'), 'workspace', pg_temp.tid('ws'), pg_temp.tid('zed'), now());
create temp table t_role (label text, sql text, owner boolean, admin boolean);
grant select on t_role to public;
insert into t_role values
  ('changes the settings', $q$update public.workspaces set name = 'Acme 2', timezone = 'UTC', accent = accent, development_enabled = false, events_enabled = false, daily_reports_enabled = false, events_members_can_create = true where id = {ws}$q$, true, true),
  ('stops a timer', $q$select public.emergency_stop_workspace_task({zeds})$q$, true, true),
  ('changes what Members may do', $q$select public.set_workspace_member_permissions({ws}, '{invite_members,create_events}')$q$, true, true),
  ('changes a Member''s access', $q$select public.set_workspace_member_access({ws}, {zed}, null, '{"invite_members": true}')$q$, true, true),
  ('removes a Member', $q$delete from public.workspace_members where workspace_id = {ws} and user_id = {zed}$q$, true, true),
  ('corrects a Member''s job title', $q$update public.workspace_members set job_title = 'Designer' where workspace_id = {ws} and user_id = {zed}$q$, true, true),
  ('reads somebody''s exceptions', $q$select 1 from public.workspace_member_permissions where user_id = {zed}$q$, true, true),
  ('invites an Admin', $q$insert into public.workspace_invitations (workspace_id, invited_by, invited_email, role) values ({ws}, auth.uid(), 'ta.q@example.com', 'admin')$q$, true, false),
  ('makes an Admin', $q$select public.set_workspace_member_access({ws}, {zed}, 'admin')$q$, true, false),
  ('ends an Admin', $q$select public.set_workspace_member_access({ws}, {adm2}, 'member')$q$, true, false),
  ('limits an Admin', $q$select public.set_workspace_member_access({ws}, {adm2}, null, '{"manage_goals": false}')$q$, true, false),
  ('removes an Admin', $q$delete from public.workspace_members where workspace_id = {ws} and user_id = {adm2}$q$, true, false),
  ('changes an Admin''s job title', $q$update public.workspace_members set job_title = 'Designer' where workspace_id = {ws} and user_id = {adm2}$q$, true, false),
  ('hands the workspace over', $q$select public.transfer_workspace_ownership({ws}, {zed})$q$, true, false),
  ('leaves', $q$delete from public.workspace_members where workspace_id = {ws} and user_id = auth.uid()$q$, false, true),
  -- Nobody, not even the Owner.
  ('connects Slack without the app', $q$insert into public.workspace_slack_connections (workspace_id, slack_team_id, slack_team_name, bot_access_token, connected_by) values ({ws}, 'T1', 'Acme', 'fake', auth.uid())$q$, false, false),
  ('writes a role directly', $q$update public.workspace_members set role = 'admin' where workspace_id = {ws} and user_id = auth.uid()$q$, false, false),
  ('writes the owner directly', $q$update public.workspaces set owner_id = auth.uid() where id = {ws}$q$, false, false),
  ('writes the team settings directly', $q$update public.workspaces set member_permissions = '{}' where id = {ws}$q$, false, false),
  ('writes an exception directly', $q$insert into public.workspace_member_permissions (workspace_id, user_id, permission, allowed) values ({ws}, auth.uid(), 'invite_members', true)$q$, false, false),
  ('makes up a role change', $q$insert into public.task_events (workspace_id, actor_id, event_type) values ({ws}, auth.uid(), 'member_role_changed')$q$, false, false),
  ('makes up a handover', $q$insert into public.task_events (workspace_id, actor_id, event_type) values ({ws}, auth.uid(), 'ownership_transferred')$q$, false, false),
  ('changes their own access', $q$select public.set_workspace_member_access({ws}, auth.uid(), 'admin')$q$, false, false),
  ('changes the Owner''s access', $q$select public.set_workspace_member_access({ws}, {owner}, 'member')$q$, false, false),
  ('removes the Owner', $q$delete from public.workspace_members where workspace_id = {ws} and user_id = {owner}$q$, false, false),
  ('asks what somebody may do', $q$select public.workspace_permission_for({ws}, {zed}, 'invite_members')$q$, false, false);
insert into public.workspace_member_permissions (workspace_id, user_id, permission, allowed)
  values (pg_temp.tid('ws'), pg_temp.tid('zed'), 'manage_goals', true);
do $$
declare r record; v_who text; v_expected boolean; v_got boolean;
begin
  -- A Member with every permission still has none of this.
  update public.workspaces set member_permissions = array(select permission from t_all where permission <> 'create_events'),
    events_members_can_create = true where id = pg_temp.tid('ws');
  for r in select * from t_role loop
    foreach v_who in array array['owner', 'adm', 'sam', 'former', 'out'] loop
      v_expected := case v_who when 'owner' then r.owner when 'adm' then r.admin
        when 'sam' then r.label = 'leaves' else false end;
      perform pg_temp.act(v_who);
      v_got := pg_temp.may(r.sql, v_who in ('former', 'out'));
      reset role;
      perform pg_temp.system();
      perform pg_temp.check(v_got = v_expected, format('R %s %s should be %s', v_who, r.label, v_expected));
    end loop;
  end loop;
end;
$$;
select pg_temp.act('adm');
select pg_temp.check(not pg_temp.may('delete from public.workspaces where id = {ws}'), 'R29 an Admin cannot delete the workspace');
select pg_temp.act('zed');
select pg_temp.check(pg_temp.may('select 1 from public.workspace_member_permissions where user_id = auth.uid()'),
  'R30 a Member reads their own exceptions');

-- A. Changing access ---------------------------------------------------------------
reset role;
select pg_temp.system();
delete from public.workspace_member_permissions;
update public.workspaces set member_permissions = '{manage_goals,assign_others,edit_others_tasks}' where id = pg_temp.tid('ws');
select pg_temp.act('adm');
select pg_temp.does($q$select public.set_workspace_member_access({ws}, {sam}, null, '{"invite_members": true, "assign_others": false}')$q$, 'A1 an Admin saves');
select pg_temp.check((select jsonb_object_agg(permission, allowed) from public.workspace_member_permissions
  where user_id = pg_temp.tid('sam') and set_by = pg_temp.tid('adm')) = '{"invite_members": true, "assign_others": false}', 'A2 as given, and by whom');
select pg_temp.does($q$select public.set_workspace_member_access({ws}, {sam}, 'member', '{"invite_members": true}')$q$, 'A3 naming the same role is fine for an Admin');
select pg_temp.check((select jsonb_object_agg(permission, allowed) from public.workspace_member_permissions
  where user_id = pg_temp.tid('sam')) = '{"invite_members": true}', 'A4 the new list replaces the old');
select pg_temp.does($q$select public.set_workspace_member_access({ws}, {sam})$q$, 'A5 nothing given');
select pg_temp.check((select count(*) from public.workspace_member_permissions
  where user_id = pg_temp.tid('sam')) = 1, 'A6 changes nothing');
-- An exception stays when the team's setting changes under it.
select public.set_workspace_member_permissions(pg_temp.tid('ws'), '{create_events,manage_goals,invite_members}');
select public.set_workspace_member_permissions(pg_temp.tid('ws'), '{manage_goals,edit_others_tasks,assign_others}');
reset role;
select pg_temp.check(public.workspace_permissions_of(pg_temp.tid('ws'), pg_temp.tid('sam'))
  = '{invite_members,manage_goals,assign_others,edit_others_tasks}', 'A7 the exception stays');
select pg_temp.check((select not events_members_can_create from public.workspaces where id = pg_temp.tid('ws')),
  'A8 the Events switch is part of the list');
do $$
declare v_bad text;
begin
  perform pg_temp.act('owner');
  foreach v_bad in array array[
    'select public.set_workspace_member_permissions({ws}, ''{fly}'')',
    'select public.set_workspace_member_permissions({ws}, null)',
    'select public.set_workspace_member_access({ws}, {sam}, null, ''{"fly": true}'')',
    'select public.set_workspace_member_access({ws}, {sam}, null, ''{"manage_goals": "yes"}'')',
    'select public.set_workspace_member_access({ws}, {sam}, null, ''[]'')',
    'select public.set_workspace_member_access({ws}, {sam}, ''owner'')',
    'select public.set_workspace_member_access({ws}, {out}, ''admin'')',
    'select public.transfer_workspace_ownership({ws}, {out})'
  ] loop
    begin
      perform pg_temp.may(v_bad);
      raise exception 'CHECK FAILED: A9 accepted %', v_bad;
    exception when invalid_parameter_value then null;
    end;
  end loop;
  reset role;
end;
$$;
-- Made an Admin: exceptions go, and do not come back.
select pg_temp.act('owner');
select public.set_workspace_member_access(pg_temp.tid('ws'), pg_temp.tid('sam'), 'admin', '{"manage_goals": false}');
select pg_temp.check((select count(*) from public.workspace_member_permissions where user_id = pg_temp.tid('sam')) = 0, 'A10 an Admin has no exceptions');
select public.set_workspace_member_access(pg_temp.tid('ws'), pg_temp.tid('sam'), 'member');
reset role;
select pg_temp.check(public.workspace_permissions_of(pg_temp.tid('ws'), pg_temp.tid('sam'))
  = '{manage_goals,assign_others,edit_others_tasks}', 'A11 a Member again, with the team settings');
-- An accepted invitation gives the role it named.
insert into public.workspace_invitations (id, workspace_id, invited_by, invited_email, role)
  values (gen_random_uuid(), pg_temp.tid('ws'), pg_temp.tid('owner'), 'ta.new@example.com', 'admin');
select pg_temp.act('new');
select public.accept_workspace_invitation(id) from public.workspace_invitations where invited_email = 'ta.new@example.com';
select pg_temp.check((select role from public.workspace_members where user_id = pg_temp.tid('new')
  and workspace_id = pg_temp.tid('ws')) = 'admin', 'A12 joined as an Admin');
-- A Member who may invite cannot touch an invitation for an Admin.
reset role;
select pg_temp.system();
insert into public.workspace_member_permissions (workspace_id, user_id, permission, allowed)
  values (pg_temp.tid('ws'), pg_temp.tid('sam'), 'invite_members', true);
insert into public.workspace_invitations (workspace_id, invited_by, invited_email, role)
  values (pg_temp.tid('ws'), pg_temp.tid('owner'), 'ta.boss@example.com', 'admin');
select pg_temp.act('sam');
select pg_temp.check(not pg_temp.may(q), 'A13 ' || q) from unnest(array[
  $q$update public.workspace_invitations set status = 'cancelled' where invited_email = 'ta.boss@example.com'$q$,
  $q$update public.workspace_invitations set role = 'admin' where id = {invite}$q$,
  $q$insert into public.workspace_invitations (workspace_id, invited_by, invited_email, role) values ({ws}, auth.uid(), 'ta.q@example.com', 'admin')$q$
]) q;
-- Leaving takes the exceptions along.
delete from public.workspace_members where user_id = pg_temp.tid('sam') and workspace_id = pg_temp.tid('ws');
reset role;
select pg_temp.check((select count(*) from public.workspace_member_permissions where user_id = pg_temp.tid('sam')) = 0, 'A14 nothing is left of somebody who left');
insert into public.workspace_members (workspace_id, user_id, role) values (pg_temp.tid('ws'), pg_temp.tid('sam'), 'member');
-- A Personal Workspace has none of this.
insert into t_ids select 'home', w.id from public.workspaces w where w.type = 'personal' and w.owner_id = pg_temp.tid('sam');
select pg_temp.act('sam');
select pg_temp.check(not pg_temp.may('select public.set_workspace_member_permissions({home}, ''{}'')'), 'A15 a Personal Workspace has no team settings');
select pg_temp.check(pg_temp.may($q$insert into public.goals (workspace_id, name, created_by) values ({home}, 'G', auth.uid())$q$), 'A16 and everything is allowed there');
select pg_temp.check(pg_temp.may($q$update public.workspaces set timezone = 'Asia/Karachi' where id = {home}$q$), 'A17 its settings included');

-- N. Who is told ---------------------------------------------------------------------
reset role;
select pg_temp.system();
delete from public.notifications;
delete from public.task_events where event_type in ('member_role_changed', 'ownership_transferred');
select pg_temp.act('adm');
select public.set_workspace_member_access(pg_temp.tid('ws'), pg_temp.tid('zed'), null, '{"invite_members": true, "assign_others": false}');
reset role;
select pg_temp.check((select array_agg(user_id::text || '|' || notification_type || '|' || title || '|' || body) from public.notifications)
  = array[pg_temp.tid('zed') || '|access_changed|What you can do in Acme changed|You can now invite people.' || E'\n'
    || 'You can no longer assign work to other people.'], 'N1 one notification, to that person');
select pg_temp.check((select count(*) from public.task_events where event_type = 'member_role_changed') = 0, 'N2 and nothing in Activity');
delete from public.notifications;
select pg_temp.act('adm');
select public.set_workspace_member_access(pg_temp.tid('ws'), pg_temp.tid('zed'), null, '{"invite_members": true, "assign_others": false, "manage_goals": true}');
reset role;
select pg_temp.check((select count(*) from public.notifications) = 0, 'N3 the same rights, so nothing to tell');
select pg_temp.act('owner');
select public.set_workspace_member_access(pg_temp.tid('ws'), pg_temp.tid('zed'), 'admin');
select public.set_workspace_member_access(pg_temp.tid('ws'), pg_temp.tid('zed'), 'member', '{"manage_goals": false}');
reset role;
select pg_temp.check((select array_agg(title || '|' || body order by title) from public.notifications)
  = array['You are no longer an Admin of Acme|Changed by Owner', 'You are now an Admin of Acme|Changed by Owner'], 'N4 one for each change of role');
select pg_temp.check((select count(*) from public.notifications where user_id <> pg_temp.tid('zed')) = 0, 'N5 to them alone');
select pg_temp.check((select array_agg(metadata ->> 'from_role' order by metadata ->> 'from_role') from public.task_events
  where event_type = 'member_role_changed' and metadata ->> 'member_name' = 'Zed') = '{admin,member}', 'N6 both in Activity');
select pg_temp.check(public.slack_payload_for_task_event(e) is null, 'N7 not in Slack') from public.task_events e
  where e.event_type = 'member_role_changed';
-- Switched off with the other news about members.
insert into public.user_notification_preferences (user_id, preference_key, enabled) values (pg_temp.tid('zed'), 'members', false);
delete from public.notifications;
select pg_temp.act('owner');
select public.set_workspace_member_access(pg_temp.tid('ws'), pg_temp.tid('zed'), 'admin');
reset role;
select pg_temp.check((select count(*) from public.notifications) = 0, 'N8 the Members setting covers it');
-- An Admin who stops a timer is named.
select pg_temp.act('adm');
select public.emergency_stop_workspace_task(pg_temp.tid('zeds'));
reset role;
select pg_temp.check((select title from public.notifications where notification_type = 'timer_stopped') = 'Adm stopped your timer', 'N9 who stopped it');

-- J. Job titles -------------------------------------------------------------------------
select pg_temp.act('sam');
select pg_temp.does($q$update public.workspace_members set job_title = 'Software Engineer' where workspace_id = {ws} and user_id = auth.uid()$q$, 'J1 your own');
select pg_temp.check(not pg_temp.may($q$update public.workspace_members set job_title = 'x' where workspace_id = {ws} and user_id = {zed}$q$), 'J2 nobody else''s');
do $$
declare v_bad text;
begin
  foreach v_bad in array array['', ' padded ', repeat('x', 61)] loop
    begin
      update public.workspace_members set job_title = v_bad
        where workspace_id = pg_temp.tid('ws') and user_id = pg_temp.tid('sam');
      raise exception 'CHECK FAILED: J3 accepted "%"', v_bad;
    exception when check_violation then null;
    end;
  end loop;
end;
$$;
select pg_temp.does($q$update public.workspace_members set job_title = null where workspace_id = {ws} and user_id = auth.uid()$q$, 'J4 and gone again');

-- H. Handing over -------------------------------------------------------------------------
reset role;
select pg_temp.system();
delete from public.notifications;
insert into public.workspace_member_permissions (workspace_id, user_id, permission, allowed)
  values (pg_temp.tid('ws'), pg_temp.tid('sam'), 'manage_goals', false);
select pg_temp.act('owner');
select pg_temp.check(not pg_temp.may('select public.transfer_workspace_ownership({ws}, auth.uid())'), 'H1 not to yourself');
select public.transfer_workspace_ownership(pg_temp.tid('ws'), pg_temp.tid('sam'));
reset role;
select pg_temp.check((select owner_id from public.workspaces where id = pg_temp.tid('ws')) = pg_temp.tid('sam'), 'H2 the workspace is theirs');
select pg_temp.check((select array_agg(user_id) from public.workspace_members where workspace_id = pg_temp.tid('ws') and role = 'owner')
  = array[pg_temp.tid('sam')], 'H3 one Owner');
select pg_temp.check((select role from public.workspace_members where workspace_id = pg_temp.tid('ws') and user_id = pg_temp.tid('owner')) = 'admin', 'H4 the old one is an Admin');
select pg_temp.check((select count(*) from public.workspace_member_permissions where user_id = pg_temp.tid('sam')) = 0, 'H5 without exceptions');
select pg_temp.check((select array_agg(user_id::text || '|' || title || '|' || body) from public.notifications)
  = array[pg_temp.tid('sam') || '|You are now the Owner of Acme|Owner handed the workspace over to you'], 'H6 only the new Owner is told');
select pg_temp.act('owner');
select pg_temp.check(not pg_temp.may('select public.transfer_workspace_ownership({ws}, {owner})'), 'H7 it cannot be taken back');
select pg_temp.check(not pg_temp.may('select public.set_workspace_member_access({ws}, {adm}, ''member'')'), 'H8 the old Owner no longer makes Admins');
select pg_temp.check(pg_temp.may($q$delete from public.workspace_members where workspace_id = {ws} and user_id = auth.uid()$q$), 'H9 and may leave now');
select pg_temp.act('sam');
select pg_temp.does('select public.transfer_workspace_ownership({ws}, {owner})', 'H10 the new Owner can give it back');
select pg_temp.act('sam');
select pg_temp.check(not pg_temp.may('select public.transfer_workspace_ownership({home}, {owner})'), 'H11 never a Personal Workspace');

reset role;
rollback;
