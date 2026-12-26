-- Manual verification for migration 20270102120000_chat.sql.
--
--   G  General: everybody in the workspace, never a client
--   C  clients: whom they may write to, and what they can never see
--   M  what goes with a message: replies, threads, mentions, reactions, pins, saved
--   F  files: read by whoever reads the message, and by nobody else
--   A  groups: administrators, settings, leaving
--   P  one's own settings, blocking, presence
--   N  alerts
--   S  search
--   E  how it ends
--
-- People: owner, adm, sam, zed and nog are in the workspace; sam leads the
-- project "Site" that the clients cli and dee follow, zed the project "App" that
-- fay follows; out is somebody else's.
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
    'email', 'ch.' || p_name || '@example.com')::text, true);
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

create or replace function pg_temp.conv(p_name text)
returns jsonb language sql as $$
  select to_jsonb(c) from public.list_conversations(pg_temp.tid('ws')) c where c.id = pg_temp.tid(p_name)
$$;
create or replace function pg_temp.reads(p_conv text)
returns text language sql as $$
  select coalesce(string_agg(case when deleted_at is null then body else '-' end, '|' order by created_at), '')
  from public.messages where conversation_id = pg_temp.tid(p_conv) and kind = 'text'
$$;
create or replace function pg_temp.msg(p_name text)
returns public.messages language sql as $$ select * from public.messages where id = pg_temp.tid(p_name) $$;
-- Everything unread in the bell about conversations.
create or replace function pg_temp.bell()
returns text language sql as $$
  select coalesce(string_agg(title || ': ' || body, '|' order by created_at, title), '')
  from public.notifications where entity_type = 'conversation' and read_at is null and user_id = auth.uid()
$$;
create or replace function pg_temp.say(p_id text, p_conv text, p_body text)
returns void language sql as $$
  select public.send_message(pg_temp.tid(p_id), pg_temp.tid(p_conv), p_body)
$$;
create or replace function pg_temp.people()
returns text language sql as $$
  select coalesce(string_agg(coalesce(full_name, '?') || '/' || kind, ' ' order by full_name), '')
  from public.list_chat_people(pg_temp.tid('ws'))
$$;
create or replace function pg_temp.path(p_conv text, p_msg text, p_who text, p_file text)
returns text language sql as $$
  select pg_temp.tid(p_conv) || '/' || pg_temp.tid(p_msg) || '/' || pg_temp.tid(p_who) || '/' || p_file
$$;
create or replace function pg_temp.upload(p_path text)
returns void language sql as $$
  insert into storage.objects (bucket_id, name, metadata) values ('chat-files', p_path, '{"size": 1234}')
$$;
create or replace function pg_temp.files()
returns integer language sql as $$ select count(*)::int from storage.objects where bucket_id = 'chat-files' $$;
create or replace function pg_temp.found(p_query text, p_kind text default null, p_conv text default null)
returns text language sql as $$
  select coalesce(string_agg(body, '|' order by created_at), '')
  from public.find_messages(pg_temp.tid('ws'), pg_temp.tid(p_conv), p_query, p_kind)
$$;

grant insert on storage.objects to authenticated;

do $$
declare
  v_name text;
  v_ws uuid;
  v_id uuid;
begin
  foreach v_name in array array['owner', 'adm', 'sam', 'zed', 'nog', 'new', 'cli', 'dee', 'fay', 'out'] loop
    insert into t_ids values (v_name, gen_random_uuid());
    insert into auth.users (id, email) values (pg_temp.tid(v_name), 'ch.' || v_name || '@example.com');
    update public.profiles set full_name = initcap(v_name) where id = pg_temp.tid(v_name);
  end loop;
  -- Somebody without a name.
  update public.profiles set full_name = null where id = pg_temp.tid('nog');
  insert into public.workspaces (name, owner_id) values ('Acme', pg_temp.tid('owner')) returning id into v_ws;
  insert into t_ids values ('ws', v_ws);
  insert into public.workspaces (name, owner_id) values ('Other', pg_temp.tid('out')) returning id into v_ws;
  insert into t_ids values ('ws2', v_ws);
  insert into public.workspace_members (workspace_id, user_id, role)
    select pg_temp.tid('ws'), pg_temp.tid(n), case when n = 'adm' then 'admin' else 'member' end
    from unnest(array['adm', 'sam', 'zed', 'nog']) n;
  insert into public.projects (workspace_id, name, created_by) values (pg_temp.tid('ws'), 'Site', pg_temp.tid('owner')) returning id into v_id;
  insert into t_ids values ('site', v_id);
  insert into public.projects (workspace_id, name, created_by) values (pg_temp.tid('ws'), 'App', pg_temp.tid('owner')) returning id into v_id;
  insert into t_ids values ('app', v_id);
  delete from public.project_members where project_id in (pg_temp.tid('site'), pg_temp.tid('app'));
  insert into public.project_members (project_id, workspace_id, user_id, is_lead) values
    (pg_temp.tid('site'), pg_temp.tid('ws'), pg_temp.tid('sam'), true),
    (pg_temp.tid('app'), pg_temp.tid('ws'), pg_temp.tid('zed'), true);
  insert into public.project_clients (project_id, workspace_id, user_id) values
    (pg_temp.tid('site'), pg_temp.tid('ws'), pg_temp.tid('cli')),
    (pg_temp.tid('site'), pg_temp.tid('ws'), pg_temp.tid('dee')),
    (pg_temp.tid('app'), pg_temp.tid('ws'), pg_temp.tid('fay'));
  insert into t_ids select 'gen', id from public.conversations where workspace_id = pg_temp.tid('ws') and is_general;
  insert into t_ids select 'm' || n, gen_random_uuid() from generate_series(1, 60) n;
end;
$$;

-- G. General --------------------------------------------------------------------
select pg_temp.check((select count(*) = 1 from public.conversations where workspace_id = pg_temp.tid('ws'))
  and (select count(*) = 5 from public.conversation_members where conversation_id = pg_temp.tid('gen')), 'G1 made with the workspace, with everybody in it');
select pg_temp.check(not exists (
  select 1 from public.conversations c join public.workspaces w on w.id = c.workspace_id where w.type = 'personal'), 'G2 none in a personal workspace');
select pg_temp.act('sam');
select pg_temp.say('m1', 'gen', 'Hello all');
select pg_temp.check(not pg_temp.may('select public.remove_from_conversation({gen}, {sam})')
  and not pg_temp.may('select public.remove_from_conversation({gen}, {zed})')
  and not pg_temp.may('select public.rename_conversation({gen}, ''x'')')
  and not pg_temp.may('select public.update_conversation({gen}, ''{"posting": "admins"}'')')
  and not pg_temp.may('select public.set_conversation_admin({gen}, {sam}, true)'), 'G3 nobody leaves it, and a Member does not run it');
reset role;
select pg_temp.act('owner');
select pg_temp.check(pg_temp.reads('gen') = 'Hello all' and (pg_temp.conv('gen') ->> 'is_admin')::boolean, 'G4 the Owner runs it');
select pg_temp.check(not pg_temp.may('select public.add_to_conversation({gen}, array[{cli}])')
  and not pg_temp.may('select public.set_conversation_admin({gen}, {sam}, true)')
  and not pg_temp.may('select public.remove_from_conversation({gen}, {sam})'), 'G5 but brings nobody in and takes nobody out');
select public.update_conversation(pg_temp.tid('gen'), '{"posting": "admins"}');
reset role;
select pg_temp.act('zed');
select pg_temp.check(not pg_temp.may('select public.send_message(gen_random_uuid(), {gen}, ''x'')')
  and not pg_temp.may('insert into public.messages (conversation_id, body) values ({gen}, ''x'')')
  and not (pg_temp.conv('gen') ->> 'can_write')::boolean, 'G6 announcements only: Members read');
reset role;
select pg_temp.act('adm');
select pg_temp.check(pg_temp.may('select public.send_message(gen_random_uuid(), {gen}, ''x'')'), 'G7 and Admins write');
select public.update_conversation(pg_temp.tid('gen'), '{"posting": "everyone"}');
reset role;
insert into public.workspace_members (workspace_id, user_id, role) values (pg_temp.tid('ws'), pg_temp.tid('new'), 'member');
select pg_temp.act('new');
select pg_temp.check(pg_temp.conv('gen') is not null and (pg_temp.conv('gen') ->> 'can_write')::boolean and pg_temp.reads('gen') = '', 'G8 whoever joins the workspace is in it, from then on');
reset role;
do $$
begin
  -- Not even as the service role.
  insert into public.conversation_members (conversation_id, user_id, workspace_id) values (pg_temp.tid('gen'), pg_temp.tid('cli'), pg_temp.tid('ws'));
  raise exception 'CHECK FAILED: G9 no client, whoever asks';
exception when insufficient_privilege then null; end;
$$;

-- Were one to get in all the same, it says nothing to them.
alter table public.conversation_members disable trigger trg_conversation_members_guard;
insert into public.conversation_members (conversation_id, user_id, workspace_id, joined_at) values (pg_temp.tid('gen'), pg_temp.tid('cli'), pg_temp.tid('ws'), '2020-01-01');
alter table public.conversation_members enable trigger trg_conversation_members_guard;
select pg_temp.act('cli');
select pg_temp.check((select count(*) = 0 from public.messages) and (select count(*) = 0 from public.conversations)
  and (select count(*) = 0 from public.list_conversations(pg_temp.tid('ws'))) and pg_temp.found('Hello') = '', 'G10 and nothing would be read there');
reset role;
delete from public.conversation_members where conversation_id = pg_temp.tid('gen') and user_id = pg_temp.tid('cli');

-- C. Clients --------------------------------------------------------------------
select pg_temp.act('sam');
select pg_temp.check(pg_temp.people() = 'Adm/member Cli/client Dee/client New/member Owner/member Zed/member ?/member', 'C1 a member finds everybody in the workspace, and the clients of their projects');
insert into t_ids values ('sc', public.start_direct_conversation(pg_temp.tid('ws'), pg_temp.tid('cli')));
select pg_temp.say('m2', 'sc', 'Hi Cli');
select pg_temp.check(not pg_temp.may('select public.start_direct_conversation({ws}, {fay})')
  and pg_temp.may('select public.start_direct_conversation({ws}, {dee})'), 'C2 and writes to no client of somebody else''s project');
do $$
begin
  perform public.start_group_conversation(pg_temp.tid('ws'), 'x', array[pg_temp.tid('fay')]);
  raise exception 'CHECK FAILED: C3 nor puts them in a group';
exception when invalid_parameter_value then null; end;
$$;
insert into t_ids values ('cg', public.start_group_conversation(pg_temp.tid('ws'), 'Site talk', array[pg_temp.tid('cli'), pg_temp.tid('zed')]));
insert into t_ids values ('int', public.start_group_conversation(pg_temp.tid('ws'), 'Team only', array[pg_temp.tid('zed'), pg_temp.tid('nog')]));
select pg_temp.say('m3', 'cg', 'Welcome both');
select pg_temp.say('m4', 'int', 'About the client');
insert into t_ids values ('sz', public.start_direct_conversation(pg_temp.tid('ws'), pg_temp.tid('zed')));
select pg_temp.say('m5', 'sz', 'Private plan');
reset role;
select pg_temp.act('owner');
select pg_temp.check(pg_temp.people() not like '%client%' and not pg_temp.may('select public.start_direct_conversation({ws}, {cli})'), 'C4 not even the Owner, without being on the project');
reset role;

select pg_temp.act('cli');
select pg_temp.check(pg_temp.people() = 'Sam/member', 'C5 a client finds the people of their project, and no other client');
select pg_temp.check((select bool_and(email is null) from public.list_chat_people(pg_temp.tid('ws'))), 'C6 without their address');
select pg_temp.check((select string_agg(coalesce(name, 'direct'), ',' order by name) from public.list_conversations(pg_temp.tid('ws'))) = 'Site talk,direct'
  and (select count(*) = 2 from public.conversations), 'C7 sees the conversations they are in: not General, no internal group');
select pg_temp.check((select count(*) = 0 from public.conversations where id in (pg_temp.tid('gen'), pg_temp.tid('int'), pg_temp.tid('sz')))
  and (select count(*) = 0 from public.messages where conversation_id in (pg_temp.tid('gen'), pg_temp.tid('int'), pg_temp.tid('sz')))
  and (select count(*) = 0 from public.conversation_members where conversation_id in (pg_temp.tid('gen'), pg_temp.tid('int'), pg_temp.tid('sz')))
  and public.conversation_people(pg_temp.tid('gen')) = '[]' and public.conversation_people(pg_temp.tid('int')) = '[]', 'C8 nor by its id');
do $$
declare v_conv text;
begin
  foreach v_conv in array array['gen', 'int', 'sz'] loop
    perform pg_temp.check(not pg_temp.may('select public.send_message(gen_random_uuid(), {' || v_conv || '}, ''x'')')
      and not pg_temp.may('insert into public.messages (conversation_id, body) values ({' || v_conv || '}, ''x'')')
      and not pg_temp.may('select public.add_to_conversation({' || v_conv || '}, array[{cli}])')
      and not pg_temp.may('select public.remove_from_conversation({' || v_conv || '}, {zed})')
      and not pg_temp.may('select public.update_conversation({' || v_conv || '}, ''{"name": "x"}'')')
      and not public.can_join_presence_topic('presence:conversation:' || pg_temp.tid(v_conv)), 'C9 and does nothing in ' || v_conv);
  end loop;
  foreach v_conv in array array['m1', 'm4', 'm5'] loop
    perform pg_temp.check(not pg_temp.may('select public.react_to_message({' || v_conv || '}, ''👍'', true)')
      and not pg_temp.may('select public.pin_message({' || v_conv || '}, true)')
      and not pg_temp.may('select public.edit_message({' || v_conv || '}, ''x'')')
      and not pg_temp.may('select public.delete_message({' || v_conv || '})'), 'C10 nor with a message of it ' || v_conv);
    perform public.save_message(pg_temp.tid(v_conv), true);
  end loop;
end;
$$;
select pg_temp.check((select count(*) = 0 from public.saved_messages), 'C11 nor keeps one');
select pg_temp.check(not pg_temp.may('select public.start_direct_conversation({ws}, {dee})')
  and not pg_temp.may('select public.start_direct_conversation({ws}, {zed})')
  and not pg_temp.may('select public.start_direct_conversation({ws}, {owner})')
  and not pg_temp.may('select public.start_group_conversation({ws}, ''x'', array[{sam}])')
  and not pg_temp.may('select public.add_to_conversation({cg}, array[{sam}])')
  and not pg_temp.may('select public.rename_conversation({cg}, ''x'')')
  and not pg_temp.may('select public.pin_message({m3}, true)')
  and not pg_temp.may('select public.chat_role({ws}, {cli})')
  and not pg_temp.may('select public.are_connected({ws}, {cli}, {sam})')
  and not pg_temp.may('select public.put_in_group({cg}, array[{cli}])'), 'C12 writes to nobody they are not connected with, and runs no group');
select pg_temp.check((select count(*) = 0 from public.profiles where id <> pg_temp.tid('cli'))
  and (select count(*) = 0 from public.workspace_members where workspace_id = pg_temp.tid('ws')) and (select count(*) = 0 from public.workspaces where id = pg_temp.tid('ws')), 'C13 reads no profile and no list of members');
select pg_temp.check((select string_agg(p ->> 'full_name', ',' order by p ->> 'full_name') from jsonb_array_elements(pg_temp.conv('cg') -> 'people') p) = 'Cli,Sam,Zed'
  and (select bool_and(p ->> 'email' is null) from jsonb_array_elements(pg_temp.conv('cg') -> 'people') p), 'C14 but who is in a group with them, without the address');
select pg_temp.check(pg_temp.reads('sc') = 'Hi Cli' and pg_temp.reads('cg') = 'Welcome both', 'C15 reads what is written to them');
select pg_temp.say('m6', 'sc', 'Hi Sam');
select pg_temp.say('m7', 'cg', 'Thank you');
select pg_temp.check(pg_temp.reads('sc') = 'Hi Cli|Hi Sam', 'C16 and answers');
select pg_temp.check(public.can_join_presence_topic('presence:conversation:' || pg_temp.tid('cg'))
  and not public.can_join_presence_topic('presence:workspace:' || pg_temp.tid('ws')), 'C17 sees who writes there, not who is in the workspace');
select pg_temp.check((select workspace_id = pg_temp.tid('ws') and workspace_name = 'Acme' from public.client_chat_workspace(pg_temp.tid('site')))
  and (select count(*) = 0 from public.client_chat_workspace(pg_temp.tid('app'))), 'C18 finds the chat of their project only');
reset role;
select pg_temp.act('dee');
select pg_temp.check((select count(*) = 0 from public.conversations) and (select count(*) = 0 from public.messages)
  and not pg_temp.may('select public.send_message(gen_random_uuid(), {cg}, ''x'')')
  and not pg_temp.may('select public.send_message(gen_random_uuid(), {sc}, ''x'')'), 'C19 a group of the same project says nothing to a client who was not asked in');
reset role;
do $$
declare v_name text;
begin
  foreach v_name in array array['out', 'fay'] loop
    perform pg_temp.act(v_name);
    perform pg_temp.check((select count(*) = 0 from public.conversations where workspace_id = pg_temp.tid('ws')) and (select count(*) = 0 from public.messages)
      and (select count(*) = 0 from public.list_conversations(pg_temp.tid('ws')))
      and (v_name = 'fay' or pg_temp.people() = '')
      and pg_temp.found('Welcome') = '', 'C20 nothing for ' || v_name);
    reset role;
  end loop;
end;
$$;
set local role anon;
select pg_temp.check(not pg_temp.may('select 1 from public.chat_presence') and not pg_temp.may('select 1 from public.saved_messages')
  and not pg_temp.may('select public.send_message(gen_random_uuid(), {cg}, ''x'')') and not pg_temp.may('select * from public.list_chat_people({ws})')
  and not pg_temp.may('select * from public.find_messages({ws})'), 'C21 nor for a visitor');
reset role;
select pg_temp.act('nog');
select pg_temp.say('m8', 'gen', 'Who am I');
select pg_temp.check((pg_temp.msg('m8')).author_name = 'Someone', 'C22 nobody is named after their address');
reset role;

-- M. What goes with a message -----------------------------------------------------
select pg_temp.act('zed');
select pg_temp.say('m10', 'int', ' First ');
select pg_temp.say('m10', 'int', 'First');
select pg_temp.check((select count(*) = 1 from public.messages where id = pg_temp.tid('m10')) and (pg_temp.msg('m10')).body = 'First', 'M1 sent twice, there once');
select public.send_message(pg_temp.tid('m11'), pg_temp.tid('int'), 'Answer', p_reply_to_id => pg_temp.tid('m4'));
select pg_temp.check((pg_temp.msg('m11')).reply_to_id = pg_temp.tid('m4'), 'M2 a reply');
select public.send_message(pg_temp.tid('m12'), pg_temp.tid('int'), 'Answer', p_reply_to_id => pg_temp.tid('m3'));
select pg_temp.check((pg_temp.msg('m12')).reply_to_id is null, 'M3 not to a message of another conversation');
do $$
begin
  perform public.send_message(gen_random_uuid(), pg_temp.tid('int'), 'x', p_thread_root_id => pg_temp.tid('m3'));
  raise exception 'CHECK FAILED: M4 nor a thread below one';
exception when invalid_parameter_value then null; end;
$$;
select public.send_message(pg_temp.tid('m13'), pg_temp.tid('int'), 'In the thread', p_thread_root_id => pg_temp.tid('m4'));
select pg_temp.check((pg_temp.msg('m4')).reply_count = 1 and (pg_temp.msg('m4')).last_reply_at = (pg_temp.msg('m13')).created_at, 'M5 a thread is counted on its first message');
do $$
begin
  perform public.send_message(gen_random_uuid(), pg_temp.tid('int'), 'x', p_thread_root_id => pg_temp.tid('m13'));
  raise exception 'CHECK FAILED: M6 one level deep';
exception when invalid_parameter_value then null; end;
$$;
select public.send_message(pg_temp.tid('m14'), pg_temp.tid('int'), 'Look @Sam', p_mentions => array[pg_temp.tid('sam'), pg_temp.tid('cli'), pg_temp.tid('zed')], p_mentions_all => false);
select pg_temp.check((pg_temp.msg('m14')).mentions = array[pg_temp.tid('sam')], 'M7 only people of the conversation are mentioned');
reset role;
select pg_temp.act('nog');
select pg_temp.check((pg_temp.conv('int') ->> 'unread')::int = 5 and pg_temp.conv('int') #>> '{last_message,body}' = 'Look @Sam', 'M8 a thread is not unread in the conversation');
select public.react_to_message(pg_temp.tid('m4'), '👍', true);
select public.react_to_message(pg_temp.tid('m4'), '👍', true);
reset role;
select pg_temp.act('zed');
select public.react_to_message(pg_temp.tid('m4'), '👍', true);
select pg_temp.check((pg_temp.msg('m4')).reactions = jsonb_build_object('👍', jsonb_build_array(pg_temp.tid('nog'), pg_temp.tid('zed'))), 'M9 reactions, each person once');
select public.react_to_message(pg_temp.tid('m4'), '👍', false);
reset role;
select pg_temp.act('nog');
select public.react_to_message(pg_temp.tid('m4'), '👍', false);
select pg_temp.check((pg_temp.msg('m4')).reactions = '{}', 'M10 and taken back');
do $$
begin
  perform public.react_to_message(pg_temp.tid('m4'), '<b>', true);
  raise exception 'CHECK FAILED: M11 an emoji, not anything';
exception when invalid_parameter_value then null; end;
$$;
select public.pin_message(pg_temp.tid('m4'), true);
select public.save_message(pg_temp.tid('m4'), true);
select pg_temp.check((pg_temp.msg('m4')).pinned_by = pg_temp.tid('nog') and pg_temp.found(null, 'pinned') = 'About the client' and pg_temp.found(null, 'saved') = 'About the client', 'M12 pinned for all, kept for oneself');
select pg_temp.check(not pg_temp.may('update public.messages set reactions = ''{}''') and not pg_temp.may('insert into public.messages (conversation_id, body, pinned_at) values ({int}, ''x'', now())')
  and not pg_temp.may('insert into public.messages (conversation_id, body, attachments) values ({int}, ''x'', ''[{}]'')')
  and not pg_temp.may('insert into public.saved_messages values ({zed}, {m4})'), 'M13 nothing of it can be made up');
select pg_temp.check(not pg_temp.may('select public.delete_message({m4})'), 'M14 somebody else''s stays');
reset role;
select pg_temp.act('sam');
select pg_temp.check(pg_temp.found(null, 'saved') = '' and (select count(*) = 0 from public.saved_messages), 'M15 what somebody kept is theirs');
select public.delete_message(pg_temp.tid('m13'));
select pg_temp.check((pg_temp.msg('m13')).deleted_at is not null and (pg_temp.msg('m4')).reply_count = 0, 'M16 an administrator takes down anybody''s, and the thread counts one less');
select public.delete_message(pg_temp.tid('m4'));
select pg_temp.check((pg_temp.msg('m4')).pinned_at is null and (pg_temp.msg('m4')).body = '', 'M17 deleted: no longer pinned');
reset role;

-- F. Files --------------------------------------------------------------------------
select pg_temp.act('sam');
select pg_temp.upload(pg_temp.path('int', 'm20', 'sam', 'plan.pdf'));
select pg_temp.check(not pg_temp.may('select pg_temp.upload(pg_temp.path(''int'', ''m20'', ''zed'', ''x.pdf''))')
  and not pg_temp.may('select pg_temp.upload(''x/y/z.pdf'')')
  and not pg_temp.may('insert into storage.objects (bucket_id, name) values (''chat-files'', {int} || ''/'' || {m10} || ''/'' || {sam} || ''/late.pdf'')'), 'F1 put there as oneself, for a message not sent yet');
reset role;
select pg_temp.act('zed');
select pg_temp.check(pg_temp.files() = 0, 'F2 nobody sees a file before it is sent');
do $$
begin
  perform public.send_message(gen_random_uuid(), pg_temp.tid('int'), '', p_attachments => jsonb_build_array(jsonb_build_object('path', pg_temp.path('int', 'm20', 'sam', 'plan.pdf'), 'name', 'x')));
  raise exception 'CHECK FAILED: F3 nor sends somebody else''s';
exception when invalid_parameter_value then null; end;
$$;
reset role;
select pg_temp.act('sam');
do $$
begin
  perform public.send_message(pg_temp.tid('m20'), pg_temp.tid('int'), 'Here it is', p_attachments => jsonb_build_array(jsonb_build_object('path', pg_temp.path('int', 'm20', 'sam', 'missing.pdf'))));
  raise exception 'CHECK FAILED: F4 a file that did not arrive is not sent';
exception when invalid_parameter_value then null; end;
$$;
select public.send_message(pg_temp.tid('m20'), pg_temp.tid('int'), '', p_attachments => jsonb_build_array(
  jsonb_build_object('path', pg_temp.path('int', 'm20', 'sam', 'plan.pdf'), 'name', 'plan.pdf', 'type', 'application/pdf', 'size', 5)));
select pg_temp.check((pg_temp.msg('m20')).attachments #>> '{0,name}' = 'plan.pdf' and (pg_temp.msg('m20')).attachments #>> '{0,size}' = '1234', 'F5 sent, as large as it really is');
select pg_temp.check(not pg_temp.may('delete from storage.objects where bucket_id = ''chat-files'''), 'F6 a sent file stays');
-- One for the client.
select pg_temp.upload(pg_temp.path('sc', 'm21', 'sam', 'offer.docx'));
select public.send_message(pg_temp.tid('m21'), pg_temp.tid('sc'), 'The offer', p_attachments => jsonb_build_array(
  jsonb_build_object('path', pg_temp.path('sc', 'm21', 'sam', 'offer.docx'), 'name', 'offer.docx')));
reset role;
select pg_temp.act('zed');
select pg_temp.check(pg_temp.files() = 1 and pg_temp.conv('int') #>> '{last_message,body}' = 'Sent plan.pdf' and pg_temp.found('PLAN.pdf') = '', 'F7 read by the group');
select pg_temp.check((select count(*) = 1 from public.find_messages(pg_temp.tid('ws'), p_query => 'PLAN.pdf')) and (select count(*) = 1 from public.find_messages(pg_temp.tid('ws'), p_kind => 'files')), 'F8 found by its name');
select pg_temp.check(not pg_temp.may('delete from storage.objects where bucket_id = ''chat-files'''), 'F9 removed by nobody else');
reset role;
select pg_temp.act('cli');
select pg_temp.check((select string_agg(name, ',') from storage.objects where bucket_id = 'chat-files') = pg_temp.path('sc', 'm21', 'sam', 'offer.docx')
  and (select count(*) = 1 from public.find_messages(pg_temp.tid('ws'), p_kind => 'files')), 'F10 a client reads the files of their conversations, and no other');
reset role;
do $$
declare v_name text;
begin
  foreach v_name in array array['owner', 'dee', 'fay', 'out'] loop
    perform pg_temp.act(v_name);
    perform pg_temp.check(pg_temp.files() = 0 and not pg_temp.may('select pg_temp.upload(pg_temp.path(''int'', ''m22'', ''' || v_name || ''', ''x.pdf''))'), 'F11 none for ' || v_name);
    reset role;
  end loop;
end;
$$;
select pg_temp.act('sam');
select public.add_to_conversation(pg_temp.tid('int'), array[pg_temp.tid('new')]);
reset role;
select pg_temp.act('new');
select pg_temp.check(pg_temp.files() = 0, 'F12 nor of before somebody came');
reset role;
select pg_temp.act('sam');
select public.delete_message(pg_temp.tid('m20'));
select pg_temp.check(pg_temp.may('delete from storage.objects where bucket_id = ''chat-files'''), 'F13 the message deleted, its file can go');
reset role;
select pg_temp.act('zed');
select pg_temp.check(pg_temp.files() = 0, 'F14 and is read by nobody');
reset role;

-- A. Groups -----------------------------------------------------------------------------
select pg_temp.act('nog');
select pg_temp.check(not pg_temp.may('select public.set_conversation_admin({int}, {nog}, true)')
  and not pg_temp.may('select public.update_conversation({int}, ''{"adding": "admins"}'')')
  and pg_temp.may('select public.update_conversation({int}, ''{"description": "Ours"}'')'), 'A1 settings are for administrators');
reset role;
select pg_temp.act('sam');
select public.update_conversation(pg_temp.tid('int'), '{"description": " Ours ", "adding": "admins", "editing": "admins"}');
select pg_temp.check(pg_temp.conv('int') ->> 'description' = 'Ours' and pg_temp.conv('int') ->> 'name' = 'Team only', 'A2 what is not named stays');
select pg_temp.check(not pg_temp.may('select public.update_conversation({int}, ''{"avatar_path": "elsewhere/x.png"}'')'), 'A3 a picture of this group');
do $$
begin
  perform public.set_conversation_admin(pg_temp.tid('int'), pg_temp.tid('sam'), false);
  raise exception 'CHECK FAILED: A4 never without an administrator';
exception when invalid_parameter_value then null; end;
$$;
select pg_temp.check(not pg_temp.may('select public.set_conversation_admin({cg}, {cli}, true)'), 'A5 a client is none');
reset role;
select pg_temp.act('nog');
select pg_temp.check(not pg_temp.may('select public.add_to_conversation({int}, array[{adm}])')
  and not pg_temp.may('select public.rename_conversation({int}, ''x'')') and not pg_temp.may('select public.pin_message({m10}, true)')
  and not pg_temp.may('select public.remove_from_conversation({int}, {zed})')
  and not (pg_temp.conv('int') ->> 'can_add')::boolean, 'A6 kept to administrators');
reset role;
select pg_temp.act('sam');
select public.set_conversation_admin(pg_temp.tid('int'), pg_temp.tid('zed'), true);
reset role;
select pg_temp.act('zed');
select pg_temp.check(pg_temp.may('select public.remove_from_conversation({int}, {nog})') and pg_temp.may('select public.add_to_conversation({int}, array[{adm}])'), 'A7 and then somebody else is one');
select public.remove_from_conversation(pg_temp.tid('int'), pg_temp.tid('nog'));
reset role;
select pg_temp.act('nog');
select pg_temp.check(pg_temp.conv('int') is null and pg_temp.reads('int') = '' and pg_temp.found('First') = '' and pg_temp.found(null, 'saved') = '', 'A8 taken out: nothing of it is left to read');
reset role;

-- P. One's own --------------------------------------------------------------------------
select pg_temp.act('zed');
select public.set_conversation_preferences(pg_temp.tid('gen'), 'mentions', true, true);
select pg_temp.check(pg_temp.conv('gen') ->> 'notify' = 'mentions' and (pg_temp.conv('gen') ->> 'pinned')::boolean and (pg_temp.conv('gen') ->> 'archived')::boolean and not (pg_temp.conv('gen') ->> 'muted')::boolean, 'P1 set');
reset role;
select pg_temp.act('sam');
select pg_temp.check(pg_temp.conv('gen') ->> 'notify' = 'all' and not (pg_temp.conv('gen') ->> 'pinned')::boolean, 'P2 for oneself');
select pg_temp.say('m30', 'gen', 'Nothing special');
reset role;
select pg_temp.act('zed');
select pg_temp.check(not (pg_temp.conv('gen') ->> 'archived')::boolean and pg_temp.bell() not like '%Nothing special%', 'P3 a new message brings it back, quietly');
reset role;
select pg_temp.act('sam');
select public.send_message(pg_temp.tid('m31'), pg_temp.tid('gen'), 'Now @Zed', p_mentions => array[pg_temp.tid('zed')]);
reset role;
select pg_temp.act('zed');
select pg_temp.check(pg_temp.bell() like '%Sam mentioned you in General: Now @Zed%' and (pg_temp.conv('gen') ->> 'unread_mentions')::int = 1 and pg_temp.found(null, 'mentions') = 'Now @Zed', 'P4 but a mention rings');
select public.mark_conversation_read(pg_temp.tid('gen'), clock_timestamp());
select public.set_conversation_preferences(pg_temp.tid('gen'), 'none');
reset role;
select pg_temp.act('sam');
select public.send_message(pg_temp.tid('m32'), pg_temp.tid('gen'), 'Psst @everyone', p_mentions_all => true);
reset role;
select pg_temp.act('zed');
select pg_temp.check(pg_temp.bell() not like '%Psst%', 'P5 muted is muted');
select public.block_person(pg_temp.tid('ws'), pg_temp.tid('sam'), true);
select pg_temp.check((pg_temp.conv('sz') ->> 'blocked')::boolean and not (pg_temp.conv('sz') ->> 'can_write')::boolean, 'P6 blocked');
reset role;
select pg_temp.act('sam');
select pg_temp.check(not pg_temp.may('select public.send_message(gen_random_uuid(), {sz}, ''x'')') and not (pg_temp.conv('sz') ->> 'blocked')::boolean
  and (select count(*) = 0 from public.chat_blocks) and pg_temp.may('select public.send_message(gen_random_uuid(), {int}, ''x'')'), 'P7 between the two only, and the other is not told');
select public.block_person(pg_temp.tid('ws'), pg_temp.tid('zed'), false);
select pg_temp.check(not pg_temp.may('select public.send_message(gen_random_uuid(), {sz}, ''x'')'), 'P8 nor can they undo it');
select public.set_presence('online');
reset role;
select pg_temp.act('zed');
select public.block_person(pg_temp.tid('ws'), pg_temp.tid('sam'), false);
select pg_temp.check((pg_temp.conv('sz') ->> 'can_write')::boolean, 'P9 undone');
select public.set_presence('online');
reset role;
select pg_temp.act('fay');
select public.set_presence('online');
select pg_temp.check((select count(*) = 2 from public.chat_presence), 'P10 a client sees who they are connected with');
reset role;
select pg_temp.act('cli');
select public.set_presence('online');
select pg_temp.check((select array_agg(user_id order by user_id) = (select array_agg(id order by id) from t_ids where name in ('cli', 'sam', 'zed')) from public.chat_presence), 'P11 and who shares a group with them');
select pg_temp.check(not pg_temp.may('update public.chat_presence set state = ''away'''), 'P12 and says nothing for others');
reset role;
select pg_temp.act('owner');
select pg_temp.check((select count(*) = 2 from public.chat_presence), 'P13 whoever is not connected does not see a client');
reset role;

-- N. Alerts -----------------------------------------------------------------------------
select pg_temp.act('sam');
select pg_temp.say('m40', 'cg', '**Bold** and `code`');
reset role;
select pg_temp.act('cli');
select pg_temp.check(pg_temp.bell() like '%Sam added you to Site talk%' and pg_temp.bell() like '%Sam in Site talk: Bold and code%', 'N1 a client is told, in plain words');
select pg_temp.check((select bool_and(metadata ->> 'projectId' = pg_temp.tid('site')::text) from public.notifications where entity_type = 'conversation'), 'N2 and where to open it');
select public.send_message(pg_temp.tid('m41'), pg_temp.tid('cg'), 'Good', p_reply_to_id => pg_temp.tid('m40'));
select public.send_message(pg_temp.tid('m42'), pg_temp.tid('cg'), 'About this', p_thread_root_id => pg_temp.tid('m40'));
reset role;
select pg_temp.act('sam');
select pg_temp.check(pg_temp.bell() like '%Cli replied to you in Site talk: Good|Cli replied to you in Site talk: About this%', 'N3 told of a reply');
select public.mark_conversation_read(pg_temp.tid('cg'), clock_timestamp());
select pg_temp.check(pg_temp.bell() not like '%Good%' and pg_temp.bell() like '%About this%', 'N4 a thread is read by opening it');
select public.mark_thread_read(pg_temp.tid('cg'), pg_temp.tid('m40'));
select pg_temp.check(pg_temp.bell() not like '%About this%', 'N5 read');
reset role;
select pg_temp.act('zed');
select pg_temp.check(pg_temp.bell() not like '%About this%', 'N6 a thread tells who is in it');
reset role;
-- Pushed, unless somebody asked not to be disturbed.
insert into public.push_subscriptions (user_id, endpoint, p256dh, auth)
  select pg_temp.tid(n), 'https://push.example.com/' || n, 'k', 'a' from unnest(array['zed', 'cli']) n;
select pg_temp.act('zed');
select public.set_presence_choice('dnd', now() + interval '1 hour');
reset role;
select pg_temp.act('sam');
select pg_temp.say('m43', 'cg', 'Ring');
reset role;
select pg_temp.check((select array_agg(q.user_id) = array[pg_temp.tid('cli')] from public.alert_queue q join public.notifications n on n.id = q.notification_id
  where q.channel = 'push' and n.metadata ->> 'messageId' = pg_temp.tid('m43')::text), 'N7 pushed, unless not to be disturbed');
select pg_temp.check((select bool_and(public.may_still_be_alerted(n)) from public.notifications n where n.metadata ->> 'messageId' = pg_temp.tid('m43')::text), 'N8 also to a client');

-- S. Search -------------------------------------------------------------------------------
select pg_temp.act('cli');
select pg_temp.check(pg_temp.found('plan') = '' and pg_temp.found('client') = '' and pg_temp.found('Hello') = '' and pg_temp.found('hi c') = 'Hi Cli', 'S1 finds only what one may read');
select pg_temp.check(pg_temp.found('plan', null, 'sz') = '' and pg_temp.found('%') = '', 'S2 nor by asking for the conversation; signs are signs');
reset role;

-- E. How it ends ---------------------------------------------------------------------------
select pg_temp.act('cli');
select pg_temp.upload(pg_temp.path('sc', 'm44', 'cli', 'mine.png'));
select pg_temp.check(pg_temp.files() = 2, 'E0 a client sends files too');
reset role;
-- The client is off the project.
delete from public.project_clients where user_id = pg_temp.tid('cli');
select pg_temp.act('cli');
select pg_temp.check((select count(*) = 0 from public.conversations) and (select count(*) = 0 from public.messages) and (select count(*) = 0 from public.conversation_members)
  and pg_temp.files() = 0 and pg_temp.people() = '' and (select count(*) = 0 from public.list_conversations(pg_temp.tid('ws')))
  and (select count(*) = 0 from public.notifications) and pg_temp.found(null) = ''
  and not pg_temp.may('select public.send_message(gen_random_uuid(), {sc}, ''x'')') and not pg_temp.may('select public.edit_message({m6}, ''x'')')
  and not public.can_join_presence_topic('presence:conversation:' || pg_temp.tid('sc')), 'E1 a client who is out reads nothing, files included');
reset role;
select pg_temp.check((select bool_and(not public.may_still_be_alerted(n)) is not false from public.notifications n where n.user_id = pg_temp.tid('cli')), 'E2 and is alerted to nothing');
select pg_temp.act('sam');
select pg_temp.check(pg_temp.reads('sc') like 'Hi Cli|Hi Sam%' and not (pg_temp.conv('sc') ->> 'can_write')::boolean
  and jsonb_array_length(pg_temp.conv('cg') -> 'people') = 2, 'E3 what was written stays with the other');
-- Sam leaves the project; Dee is in a group with Sam only.
insert into t_ids values ('dg', public.start_group_conversation(pg_temp.tid('ws'), 'With Dee', array[pg_temp.tid('dee')]));
insert into t_ids values ('sd', public.start_direct_conversation(pg_temp.tid('ws'), pg_temp.tid('dee')));
select pg_temp.say('m50', 'sd', 'Hi Dee');
reset role;
delete from public.project_members where user_id = pg_temp.tid('sam');
select pg_temp.act('dee');
select pg_temp.check(pg_temp.conv('dg') is null and not pg_temp.may('select public.send_message(gen_random_uuid(), {sd}, ''x'')') and pg_temp.people() = '', 'E4 no longer connected: out of the group, and the direct one is closed');
reset role;
-- Fay joins the workspace.
insert into public.workspace_members (workspace_id, user_id, role) values (pg_temp.tid('ws'), pg_temp.tid('fay'), 'member');
select pg_temp.act('fay');
select pg_temp.check(pg_temp.conv('gen') is not null, 'E5 a client who joins the workspace is in General');
reset role;
-- Somebody leaves the workspace.
delete from public.workspace_members where user_id = pg_temp.tid('zed') and workspace_id = pg_temp.tid('ws');
select pg_temp.act('zed');
select pg_temp.check((select count(*) = 0 from public.conversations where workspace_id = pg_temp.tid('ws')) and (select count(*) = 0 from public.messages) and pg_temp.files() = 0 and pg_temp.people() = '', 'E6 out of the workspace, out of everything');
reset role;
select pg_temp.system();
delete from public.workspaces where id = pg_temp.tid('ws');
select pg_temp.check(not exists (select 1 from public.conversations where workspace_id = pg_temp.tid('ws')), 'E7 a workspace takes General along');

rollback;
