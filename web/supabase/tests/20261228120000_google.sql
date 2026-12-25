-- Manual verification for migration 20261228120000_google.sql.
--
--   T  nobody signed in reads or writes a Google connection
--   L  who may put a call link on an event, and what counts as one
--   S  who sees the link: whoever made the event and those it is for
--   F  files that live in Google Drive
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
    'email', 'gg.' || p_name || '@example.com')::text, true);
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

-- What an event looks like in the list of whoever is acting.
create or replace function pg_temp.link(p_event text)
returns text language sql as $$
  select coalesce(meeting_url, case when has_meeting then 'hidden' else 'none' end)
  from public.list_workspace_events(pg_temp.tid('ws')) where id = pg_temp.tid(p_event)
$$;

do $$
declare
  v_name text;
  v_ws uuid;
begin
  foreach v_name in array array['owner', 'adm', 'sam', 'zed', 'nog', 'out'] loop
    insert into t_ids values (v_name, gen_random_uuid());
    insert into auth.users (id, email) values (pg_temp.tid(v_name), 'gg.' || v_name || '@example.com');
  end loop;
  insert into public.workspaces (name, owner_id) values ('Acme', pg_temp.tid('owner')) returning id into v_ws;
  insert into t_ids values ('ws', v_ws);
  insert into public.workspace_members (workspace_id, user_id, role)
    select pg_temp.tid('ws'), pg_temp.tid(n), case when n = 'adm' then 'admin' else 'member' end
    from unnest(array['adm', 'sam', 'zed', 'nog']) n;
end;
$$;
insert into public.workspace_member_permissions (workspace_id, user_id, permission, allowed)
  values (pg_temp.tid('ws'), pg_temp.tid('sam'), 'create_events', true);

create or replace function pg_temp.event(p_name text, p_scope text, p_audience text, p_for uuid[])
returns void language plpgsql as $$
begin
  insert into t_ids values (p_name, public.create_workspace_event(
    p_workspace_id := pg_temp.tid('ws'), p_scope := p_scope, p_title := p_name, p_description := null,
    p_starts_on := current_date + 3, p_start_time := '10:00', p_timezone := 'UTC',
    p_duration_minutes := 30, p_recurrence := 'none', p_reminder_offsets := '{}',
    p_audience := p_audience, p_audience_user_ids := p_for, p_daily_update_prompt := false));
end;
$$;

-- T. The connection ----------------------------------------------------------
insert into public.google_connections (user_id, google_email, refresh_token)
  values (pg_temp.tid('sam'), 'sam@gmail.com', 'sealed');
select pg_temp.act('sam');
select pg_temp.check(not pg_temp.may('select 1 from public.google_connections'), 'T1 not even your own');
select pg_temp.check(not pg_temp.may('update public.google_connections set status = ''expired'' where user_id = {sam}'), 'T2 nor changed');
select pg_temp.check(not pg_temp.may('insert into public.google_connections (user_id, google_email) values ({sam}, ''x'')'), 'T3 nor made');
select pg_temp.check(not pg_temp.may('delete from public.google_connections'), 'T4 nor removed');
reset role;
set local role anon;
select pg_temp.check(not pg_temp.may('select 1 from public.google_connections'), 'T5 least of all by a visitor');
reset role;
set local role service_role;
select pg_temp.check((select count(*) = 1 from public.google_connections), 'T6 the server reads it');
reset role;

-- L. Putting a link on an event ----------------------------------------------
select pg_temp.act('sam');
select pg_temp.event('some', 'workspace', 'selected', array[pg_temp.tid('zed')]);
select pg_temp.event('all', 'workspace', 'everyone', '{}');
select pg_temp.event('own', 'personal', 'self', '{}');
select public.set_workspace_event_meeting(pg_temp.tid(n), ' https://meet.google.com/abc-defg-hij ')
  from unnest(array['some', 'all', 'own']) n;
select pg_temp.check(pg_temp.link('some') = 'https://meet.google.com/abc-defg-hij', 'L1 whoever made it puts it there');
do $$
declare v_url text;
begin
  foreach v_url in array array['http://meet.google.com/a', 'javascript:alert(1)', 'meet.google.com/a', 'https://', 'https://a b', 'https:///x', 'https://x/' || repeat('a', 500)] loop
    begin
      perform public.set_workspace_event_meeting(pg_temp.tid('some'), v_url);
      raise exception 'CHECK FAILED: L2 % is not a link', v_url;
    exception when invalid_parameter_value then null; end;
  end loop;
end;
$$;
select pg_temp.check(pg_temp.link('some') = 'https://meet.google.com/abc-defg-hij', 'L3 and the old one stays');
select pg_temp.check(not pg_temp.may('insert into public.workspace_event_meetings (event_id, url) values ({all}, ''https://x.co'')')
  and not pg_temp.may('update public.workspace_event_meetings set url = ''https://x.co''')
  and not pg_temp.may('delete from public.workspace_event_meetings'), 'L4 only through the function');
reset role;
select pg_temp.act('zed');
select pg_temp.check(not pg_temp.may('select public.set_workspace_event_meeting({some}, ''https://x.co'')'), 'L5 not somebody it is only for');
reset role;
select pg_temp.act('adm');
select pg_temp.check(pg_temp.may('select public.set_workspace_event_meeting({some}, ''https://x.co'')'), 'L6 an Admin may');
select pg_temp.check(not pg_temp.may('select public.set_workspace_event_meeting({own}, ''https://x.co'')'), 'L7 but not on a personal event');
reset role;
select pg_temp.act('out');
select pg_temp.check(not pg_temp.may('select public.set_workspace_event_meeting({all}, ''https://x.co'')'), 'L8 nobody from outside');
select pg_temp.check(not pg_temp.may('select public.set_workspace_event_meeting(gen_random_uuid(), ''https://x.co'')'), 'L9 nor on an event that is not there');
reset role;

-- S. Who sees it --------------------------------------------------------------
select pg_temp.act('zed');
select pg_temp.check(pg_temp.link('some') like 'https://%' and pg_temp.link('all') like 'https://%', 'S1 those it is for');
select pg_temp.check((select count(*) = 2 and bool_and(meeting_url like 'https://%') from public.list_my_events()), 'S2 also in their own list');
reset role;
select pg_temp.act('nog');
select pg_temp.check(pg_temp.link('some') = 'hidden', 'S3 a member it is not for sees that there is one, not where');
select pg_temp.check((select count(*) = 1 from public.workspace_event_meetings), 'S4 whichever way they ask');
select pg_temp.check(not public.event_has_meeting(pg_temp.tid('own')), 'S5 and nothing of a personal event');
reset role;
select pg_temp.act('adm');
select pg_temp.check(pg_temp.link('some') = 'hidden', 'S6 an Admin who is not invited does not see it either');
reset role;
select pg_temp.act('out');
select pg_temp.check((select count(*) = 0 from public.workspace_event_meetings) and not public.event_has_meeting(pg_temp.tid('all')), 'S7 nothing from outside');
reset role;
-- Taken off the event, the link is gone.
delete from public.workspace_event_audience where event_id = pg_temp.tid('some') and user_id = pg_temp.tid('zed');
select pg_temp.act('zed');
select pg_temp.check(pg_temp.link('some') = 'hidden', 'S8 no longer invited, no longer shown');
reset role;
-- Whoever made it and left.
delete from public.workspace_members where workspace_id = pg_temp.tid('ws') and user_id = pg_temp.tid('sam');
select pg_temp.act('sam');
select pg_temp.check((select count(*) = 0 from public.workspace_event_meetings), 'S9 leaving takes it away from whoever made it');
reset role;
select pg_temp.act('adm');
select public.set_workspace_event_meeting(pg_temp.tid('all'), '  ');
select pg_temp.check(pg_temp.link('all') = 'none', 'S10 taken away again');
reset role;
delete from public.workspace_events where id = pg_temp.tid('some');
select pg_temp.check((select count(*) = 0 from public.workspace_event_meetings where event_id = pg_temp.tid('some')), 'S11 and with the event');
set local role anon;
select pg_temp.check(not pg_temp.may('select 1 from public.workspace_event_meetings') and not pg_temp.may('select * from public.list_workspace_events({ws})'), 'S12 a visitor is refused');
reset role;

-- F. Files in Drive ------------------------------------------------------------
select pg_temp.act('zed');
select pg_temp.does('insert into public.workspace_resources (workspace_id, uploaded_by, file_name, file_type, file_size, external_url)
  values ({ws}, {zed}, ''Plan'', ''application/vnd.google-apps.document'', 0, ''https://docs.google.com/document/d/1/edit'')', 'F1 a file in Drive is a link');
do $$
declare v_url text;
begin
  foreach v_url in array array['https://evil.co/docs.google.com/', 'https://docs.google.com.evil.co/x', 'javascript:alert(1)//docs.google.com/', 'http://docs.google.com/x', 'https://docs.google.com/a b'] loop
    begin
      insert into public.workspace_resources (workspace_id, uploaded_by, file_name, file_type, file_size, external_url)
        values (pg_temp.tid('ws'), pg_temp.tid('zed'), 'x', 'x', 0, v_url);
      raise exception 'CHECK FAILED: F2 % is not in Drive', v_url;
    exception when check_violation then null; end;
  end loop;
  begin
    insert into public.workspace_resources (workspace_id, uploaded_by, file_name, file_type, file_size) values (pg_temp.tid('ws'), pg_temp.tid('zed'), 'x', 'x', 0);
    raise exception 'CHECK FAILED: F3 a file is somewhere';
  exception when check_violation then null; end;
  begin
    insert into public.workspace_resources (workspace_id, uploaded_by, file_name, file_type, file_size, storage_path, external_url)
      values (pg_temp.tid('ws'), pg_temp.tid('zed'), 'x', 'x', 0, 'a/b', 'https://drive.google.com/x');
    raise exception 'CHECK FAILED: F4 and in one place';
  exception when check_violation then null; end;
end;
$$;
insert into public.workspace_resources (workspace_id, uploaded_by, file_name, file_type, file_size, external_url)
  values (pg_temp.tid('ws'), pg_temp.tid('zed'), 'Plan', 'application/vnd.google-apps.document', 0, 'https://docs.google.com/document/d/1/edit');
select public.delete_workspace_resource(id) from public.workspace_resources where file_name = 'Plan';
select pg_temp.check((select count(*) = 0 from public.workspace_resources where file_name = 'Plan'), 'F5 taken off the list like any other');
reset role;
-- A client who may see files gets the link.
insert into t_ids values ('proj', gen_random_uuid());
insert into public.projects (id, workspace_id, name, created_by) values (pg_temp.tid('proj'), pg_temp.tid('ws'), 'Site', pg_temp.tid('owner'));
insert into public.project_clients (project_id, workspace_id, user_id, access) values (pg_temp.tid('proj'), pg_temp.tid('ws'), pg_temp.tid('out'), '{files}');
insert into public.workspace_resources (workspace_id, project_id, uploaded_by, file_name, file_type, file_size, external_url)
  values (pg_temp.tid('ws'), pg_temp.tid('proj'), pg_temp.tid('owner'), 'Brief', 'application/vnd.google-apps.document', 0, 'https://docs.google.com/document/d/2/edit');
select pg_temp.act('out');
select pg_temp.check(public.get_client_project(pg_temp.tid('proj')) #>> '{files,0,external_url}' = 'https://docs.google.com/document/d/2/edit', 'F6 a client gets the link');
reset role;
select pg_temp.act('zed');
select pg_temp.check(public.get_client_project(pg_temp.tid('proj')) is null, 'F7 and nobody who is not its client reads it this way');
reset role;

select 'google: all checks passed' as result;
rollback;
