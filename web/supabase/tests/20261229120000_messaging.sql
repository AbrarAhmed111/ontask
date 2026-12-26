-- Manual verification for migration 20261229120000_messaging.sql.
--
--   D  a direct conversation: one per pair, only within the workspace
--   R  who reads what: nobody but those in it, not even the Owner
--   W  writing, correcting and deleting; what cannot be faked
--   U  unread, read and seen
--   N  alerts: one per conversation, muted, turned off, taken back
--   G  groups: who joins later, who may change what, who came and went
--   E  how it ends: leaving a group, the workspace, the account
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
    'email', 'ms.' || p_name || '@example.com')::text, true);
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

-- What whoever is acting sees of a conversation in the list.
create or replace function pg_temp.conv(p_name text)
returns jsonb language sql as $$
  select to_jsonb(c) from public.list_conversations(pg_temp.tid('ws')) c where c.id = pg_temp.tid(p_name)
$$;
create or replace function pg_temp.reads(p_conv text)
returns text language sql as $$
  select coalesce(string_agg(case when deleted_at is null then body else '-' end, '|' order by created_at), '')
  from public.messages where conversation_id = pg_temp.tid(p_conv) and kind = 'text'
$$;
create or replace function pg_temp.info(p_conv text)
returns text language sql as $$
  select coalesce(string_agg(author_name || ' ' || body, '|' order by created_at), '')
  from public.messages where conversation_id = pg_temp.tid(p_conv) and kind = 'info'
$$;
create or replace function pg_temp.bell()
returns text language sql as $$
  select coalesce(string_agg(title || ': ' || body, '|' order by created_at, title), '')
  from public.notifications where user_id = auth.uid() and notification_type = 'message_received' and read_at is null
$$;
create or replace function pg_temp.say(p_id text, p_conv text, p_body text)
returns void language sql as $$
  insert into public.messages (id, conversation_id, body) values (pg_temp.tid(p_id), pg_temp.tid(p_conv), p_body)
$$;

do $$
declare
  v_name text;
  v_ws uuid;
begin
  foreach v_name in array array['owner', 'adm', 'sam', 'zed', 'nog', 'out'] loop
    insert into t_ids values (v_name, gen_random_uuid());
    insert into auth.users (id, email) values (pg_temp.tid(v_name), 'ms.' || v_name || '@example.com');
    update public.profiles set full_name = initcap(v_name) where id = pg_temp.tid(v_name);
  end loop;
  insert into public.workspaces (name, owner_id) values ('Acme', pg_temp.tid('owner')) returning id into v_ws;
  insert into t_ids values ('ws', v_ws);
  insert into public.workspaces (name, owner_id) values ('Other', pg_temp.tid('out')) returning id into v_ws;
  insert into t_ids values ('ws2', v_ws);
  insert into public.workspace_members (workspace_id, user_id, role)
    select pg_temp.tid('ws'), pg_temp.tid(n), case when n = 'adm' then 'admin' else 'member' end
    from unnest(array['adm', 'sam', 'zed', 'nog']) n;
  insert into t_ids select 'm' || n, gen_random_uuid() from generate_series(1, 30) n;
end;
$$;

-- D. A direct conversation ----------------------------------------------------
select pg_temp.act('sam');
insert into t_ids values ('dm', public.start_direct_conversation(pg_temp.tid('ws'), pg_temp.tid('zed')));
select pg_temp.check(public.start_direct_conversation(pg_temp.tid('ws'), pg_temp.tid('zed')) = pg_temp.tid('dm'), 'D1 asked for again, it is the same one');
select pg_temp.check(pg_temp.conv('dm') ->> 'kind' = 'direct' and jsonb_array_length(pg_temp.conv('dm') -> 'people') = 2, 'D2 between two');
select pg_temp.check(not pg_temp.may('select public.start_direct_conversation({ws}, {sam})'), 'D3 not with oneself');
select pg_temp.check(not pg_temp.may('select public.start_direct_conversation({ws}, {out})'), 'D4 not with somebody outside');
select pg_temp.check(not pg_temp.may('select public.start_direct_conversation({ws2}, {out})'), 'D5 not in a workspace one is not in');
select pg_temp.check(not pg_temp.may('select public.start_direct_conversation({ws}, null)'), 'D6 not with nobody');
reset role;
select pg_temp.act('zed');
select pg_temp.check(pg_temp.conv('dm') is null, 'D7 the other person sees it once something is written');
select pg_temp.check(public.start_direct_conversation(pg_temp.tid('ws'), pg_temp.tid('sam')) = pg_temp.tid('dm'), 'D8 from the other side it is the same one');
reset role;

-- R and W. Writing and reading ------------------------------------------------
select pg_temp.act('sam');
select pg_temp.say('m1', 'dm', 'Hello Zed');
select pg_temp.check(pg_temp.reads('dm') = 'Hello Zed', 'W1 written');
select pg_temp.check((select author_id = pg_temp.tid('sam') and author_name = 'Sam' and workspace_id = pg_temp.tid('ws') and kind = 'text'
  from public.messages where id = pg_temp.tid('m1')), 'W2 with who, and where');
do $$
begin
  perform pg_temp.say('m1', 'dm', 'Hello Zed');
  raise exception 'CHECK FAILED: W3 sent twice is there once';
exception when unique_violation then null; end;
$$;
select pg_temp.check(not pg_temp.may('insert into public.messages (conversation_id, body, author_id) values ({dm}, ''x'', {zed})')
  and not pg_temp.may('insert into public.messages (conversation_id, body, created_at) values ({dm}, ''x'', ''2020-01-01'')')
  and not pg_temp.may('insert into public.messages (conversation_id, body, kind) values ({dm}, ''x'', ''info'')')
  and not pg_temp.may('update public.messages set body = ''x'' where id = {m1}')
  and not pg_temp.may('delete from public.messages where id = {m1}')
  and not pg_temp.may('update public.conversation_members set last_read_at = now()')
  and not pg_temp.may('insert into public.conversation_members (conversation_id, user_id, workspace_id) values ({dm}, {nog}, {ws})')
  and not pg_temp.may('delete from public.conversation_members')
  and not pg_temp.may('insert into public.conversations (workspace_id, kind, name) values ({ws}, ''group'', ''x'')')
  and not pg_temp.may('update public.conversations set name = ''x''')
  and not pg_temp.may('select public.add_conversation_info({dm}, ''x'')')
  and not pg_temp.may('select public.put_in_group({dm}, array[{nog}])'), 'W4 nothing of it can be made up');
do $$
declare v_body text;
begin
  foreach v_body in array array['', '   ', repeat('a', 4001)] loop
    begin
      insert into public.messages (conversation_id, body) values (pg_temp.tid('dm'), v_body);
      raise exception 'CHECK FAILED: W5 a message says something, up to a length';
    exception when check_violation then null; end;
  end loop;
end;
$$;
reset role;
do $$
declare v_name text;
begin
  foreach v_name in array array['owner', 'adm', 'nog', 'out'] loop
    perform pg_temp.act(v_name);
    perform pg_temp.check((select count(*) = 0 from public.messages) and (select count(*) = 0 from public.conversations where id = pg_temp.tid('dm'))
      and (select count(*) = 0 from public.conversation_members where conversation_id = pg_temp.tid('dm'))
      and pg_temp.conv('dm') is null, 'R1 ' || v_name || ' reads nothing of it');
    perform pg_temp.check(not pg_temp.may('insert into public.messages (conversation_id, body) values ({dm}, ''x'')'), 'R2 ' || v_name || ' writes nothing in it');
    perform pg_temp.check(not pg_temp.may('select public.edit_message({m1}, ''x'')') and not pg_temp.may('select public.delete_message({m1})'), 'R3 ' || v_name || ' changes nothing in it');
    perform public.mark_conversation_read(pg_temp.tid('dm'), now());
    perform public.mute_conversation(pg_temp.tid('dm'), true);
    reset role;
  end loop;
end;
$$;
select pg_temp.check((select bool_and(not muted) from public.conversation_members where conversation_id = pg_temp.tid('dm')), 'R4 and mutes it for nobody');
set local role anon;
select pg_temp.check(not pg_temp.may('select 1 from public.messages') and not pg_temp.may('select * from public.list_conversations({ws})')
  and not pg_temp.may('select 1 from public.conversations') and not pg_temp.may('select 1 from public.conversation_members'), 'R5 a visitor is refused');
reset role;
select pg_temp.act('zed');
select pg_temp.check(pg_temp.reads('dm') = 'Hello Zed' and pg_temp.conv('dm') is not null, 'R6 the other person reads it');
select pg_temp.check(not pg_temp.may('select public.edit_message({m1}, ''x'')') and not pg_temp.may('select public.delete_message({m1})'), 'W6 nobody changes what somebody else wrote');

-- U. Unread and seen ------------------------------------------------------------
select pg_temp.check((pg_temp.conv('dm') ->> 'unread')::int = 1 and pg_temp.conv('dm') #>> '{last_message,body}' = 'Hello Zed', 'U1 one waits');
select pg_temp.check(pg_temp.bell() = 'Sam: Hello Zed', 'N1 and the bell says so');
reset role;
select pg_temp.act('sam');
select pg_temp.check((pg_temp.conv('dm') ->> 'unread')::int = 0 and pg_temp.bell() = '', 'U2 not for whoever wrote it');
select pg_temp.say('m2', 'dm', 'Are you there?');
reset role;
select pg_temp.act('zed');
select pg_temp.check((pg_temp.conv('dm') ->> 'unread')::int = 2 and pg_temp.bell() = 'Sam: Are you there?', 'N2 two messages, one entry in the bell');
select public.mark_conversation_read(pg_temp.tid('dm'), (select created_at from public.messages where id = pg_temp.tid('m1')));
select pg_temp.check((pg_temp.conv('dm') ->> 'unread')::int = 1 and pg_temp.bell() <> '', 'U3 read as far as was seen');
select public.mark_conversation_read(pg_temp.tid('dm'), (select created_at from public.messages where id = pg_temp.tid('m2')));
select pg_temp.check((pg_temp.conv('dm') ->> 'unread')::int = 0 and pg_temp.bell() = '', 'U4 all read, nothing in the bell');
select public.mark_conversation_read(pg_temp.tid('dm'), '2020-01-01');
select pg_temp.check((pg_temp.conv('dm') ->> 'unread')::int = 0, 'U5 never unread again');
select public.mark_conversation_read(pg_temp.tid('dm'), '2099-01-01');
select pg_temp.check((select last_read_at <= clock_timestamp() from public.conversation_members where conversation_id = pg_temp.tid('dm') and user_id = pg_temp.tid('zed')), 'U6 nor read ahead');
reset role;
select pg_temp.act('sam');
select pg_temp.check((select (p ->> 'last_read_at')::timestamptz >= (select created_at from public.messages where id = pg_temp.tid('m2'))
  from jsonb_array_elements(pg_temp.conv('dm') -> 'people') p where p ->> 'user_id' = pg_temp.tid('zed')::text), 'U7 whoever wrote it sees that it was seen');

-- W. Correcting and deleting ------------------------------------------------------
select pg_temp.say('m3', 'dm', 'Teh plan');
select public.edit_message(pg_temp.tid('m3'), ' The plan ');
select pg_temp.check((select body = 'The plan' and edited_at is not null from public.messages where id = pg_temp.tid('m3')), 'W7 corrected');
do $$
begin
  perform public.edit_message(pg_temp.tid('m3'), '  ');
  raise exception 'CHECK FAILED: W8 not to nothing';
exception when invalid_parameter_value then null; end;
$$;
reset role;
select pg_temp.act('zed');
select pg_temp.check(pg_temp.bell() = 'Sam: The plan', 'N3 the bell has the correction');
reset role;
select pg_temp.act('sam');
select public.delete_message(pg_temp.tid('m3'));
select pg_temp.check(pg_temp.reads('dm') = 'Hello Zed|Are you there?|-' and (select body = '' from public.messages where id = pg_temp.tid('m3')), 'W9 deleted, and the text is gone');
select pg_temp.check(not pg_temp.may('select public.edit_message({m3}, ''back'')') and not pg_temp.may('select public.delete_message({m3})'), 'W10 for good');
reset role;
select pg_temp.act('zed');
select pg_temp.check(pg_temp.bell() = '' and (pg_temp.conv('dm') ->> 'unread')::int = 0 and pg_temp.conv('dm') #>> '{last_message,deleted}' = 'true', 'W11 nothing waits, and the bell has forgotten it');

-- N. Alerts ---------------------------------------------------------------------
select public.mute_conversation(pg_temp.tid('dm'), true);
reset role;
select pg_temp.act('sam');
select pg_temp.say('m4', 'dm', 'Muted?');
reset role;
select pg_temp.act('zed');
select pg_temp.check(pg_temp.bell() = '' and (pg_temp.conv('dm') ->> 'unread')::int = 1 and (pg_temp.conv('dm') ->> 'muted')::boolean, 'N4 muted: it waits, but does not ring');
select public.mute_conversation(pg_temp.tid('dm'), false);
insert into public.user_notification_preferences (user_id, preference_key, enabled) values (pg_temp.tid('zed'), 'messages', false);
reset role;
select pg_temp.act('sam');
select pg_temp.say('m5', 'dm', 'Off?');
reset role;
select pg_temp.act('zed');
select pg_temp.check(pg_temp.bell() = '', 'N5 turned off in the settings');
delete from public.user_notification_preferences where user_id = pg_temp.tid('zed');
reset role;

-- G. Groups ---------------------------------------------------------------------
select pg_temp.act('sam');
insert into t_ids values ('grp', public.start_group_conversation(pg_temp.tid('ws'), '  Launch ', array[pg_temp.tid('zed'), pg_temp.tid('zed')]));
select pg_temp.check(pg_temp.conv('grp') ->> 'name' = 'Launch' and jsonb_array_length(pg_temp.conv('grp') -> 'people') = 2 and pg_temp.info('grp') = 'Sam started the group', 'G1 started, each person once');
select pg_temp.say('m6', 'grp', 'Between us');
do $$
declare v_sql text;
begin
  foreach v_sql in array array[
    'select public.start_group_conversation({ws}, ''  '', array[{zed}])',
    'select public.start_group_conversation({ws}, ''x'', array[{out}])',
    'select public.add_to_conversation({grp}, array[{out}])',
    'select public.rename_conversation({grp}, '' '')'] loop
    begin
      execute pg_temp.fill(v_sql);
      raise exception 'CHECK FAILED: G2 %', v_sql;
    exception when invalid_parameter_value then null; end;
  end loop;
end;
$$;
select pg_temp.check(not pg_temp.may('select public.start_group_conversation({ws2}, ''x'', ''{}'')'), 'G3 not in a workspace one is not in');
select pg_temp.check(not pg_temp.may('select public.add_to_conversation({dm}, array[{nog}])')
  and not pg_temp.may('select public.rename_conversation({dm}, ''x'')')
  and not pg_temp.may('select public.remove_from_conversation({dm}, {sam})')
  and not pg_temp.may('select public.remove_from_conversation({dm}, {zed})'), 'G4 a direct one stays between two');
reset role;
select pg_temp.act('zed');
select pg_temp.check(pg_temp.bell() = 'Sam in Launch: Between us' and (pg_temp.conv('grp') ->> 'unread')::int = 1, 'G5 told of the message, not of who started it');
select public.add_to_conversation(pg_temp.tid('grp'), array[pg_temp.tid('nog'), pg_temp.tid('sam')]);
select pg_temp.check(pg_temp.info('grp') = 'Sam started the group|Zed added Nog', 'G6 anybody in it adds others, and it is said');
select public.add_to_conversation(pg_temp.tid('grp'), array[pg_temp.tid('nog')]);
select pg_temp.check(pg_temp.info('grp') = 'Sam started the group|Zed added Nog', 'G7 not said again');
select pg_temp.check(not pg_temp.may('select public.remove_from_conversation({grp}, {nog})'), 'G8 taking out is for whoever started it');
select public.rename_conversation(pg_temp.tid('grp'), 'Launch day');
select pg_temp.say('m7', 'grp', 'Welcome');
reset role;
select pg_temp.act('nog');
select pg_temp.check(pg_temp.reads('grp') = 'Welcome' and pg_temp.info('grp') = 'Zed added Nog|Zed named the group Launch day', 'G9 whoever comes later reads from then on');
select pg_temp.check((pg_temp.conv('grp') ->> 'unread')::int = 1, 'G10 and only that is unread');
select public.mark_conversation_read(pg_temp.tid('grp'), clock_timestamp());
reset role;
select pg_temp.act('sam');
select pg_temp.check((pg_temp.conv('grp') ->> 'unread')::int = 1 and pg_temp.bell() = 'Zed in Launch day: Welcome', 'U8 read by one is not read by another');
reset role;
select pg_temp.act('owner');
select pg_temp.check(not pg_temp.may('select public.add_to_conversation({grp}, array[{owner}])')
  and not pg_temp.may('select public.rename_conversation({grp}, ''x'')')
  and not pg_temp.may('select public.remove_from_conversation({grp}, {owner})')
  and not pg_temp.may('select public.remove_from_conversation({grp}, {nog})')
  and (select count(*) = 0 from public.messages), 'G11 not even the Owner lets themself in');
reset role;
select pg_temp.act('sam');
select public.remove_from_conversation(pg_temp.tid('grp'), pg_temp.tid('nog'));
select pg_temp.check(pg_temp.info('grp') like '%|Sam took out Nog', 'G12 taken out, and it is said');
reset role;
select pg_temp.act('nog');
select pg_temp.check((select count(*) = 0 from public.messages) and pg_temp.bell() = '' and not pg_temp.may('insert into public.messages (conversation_id, body) values ({grp}, ''x'')'), 'G13 out is out');
reset role;

-- E. How it ends ------------------------------------------------------------------
select pg_temp.act('sam');
select public.remove_from_conversation(pg_temp.tid('grp'), pg_temp.tid('sam'));
select pg_temp.check(pg_temp.conv('grp') is null, 'E1 left');
reset role;
select pg_temp.act('zed');
select pg_temp.check(pg_temp.info('grp') like '%|Sam left' and pg_temp.conv('grp') ->> 'created_by' = pg_temp.tid('zed')::text, 'E2 it is said, and the next looks after the group');
select public.add_to_conversation(pg_temp.tid('grp'), array[pg_temp.tid('nog')]);
select pg_temp.check(pg_temp.may('select public.remove_from_conversation({grp}, {nog})'), 'E3 with the same say');
reset role;
-- Zed leaves the workspace.
delete from public.workspace_members where workspace_id = pg_temp.tid('ws') and user_id = pg_temp.tid('zed');
select pg_temp.check((select created_by = pg_temp.tid('nog') from public.conversations where id = pg_temp.tid('grp'))
  and (select count(*) = 1 from public.conversation_members where conversation_id = pg_temp.tid('grp')), 'E4 out of the workspace, out of its groups');
select pg_temp.act('zed');
select pg_temp.check((select count(*) = 0 from public.messages) and (select count(*) = 0 from public.conversation_members)
  and (select count(*) = 0 from public.list_conversations(pg_temp.tid('ws')))
  and not pg_temp.may('insert into public.messages (conversation_id, body) values ({dm}, ''x'')')
  and not pg_temp.may('select public.edit_message({m7}, ''x'')') and not pg_temp.may('select public.delete_message({m7})'), 'E5 and reads nothing more');
reset role;
select pg_temp.act('sam');
select pg_temp.check(pg_temp.reads('dm') like 'Hello Zed|%' and (select p ->> 'in_workspace' = 'false' from jsonb_array_elements(pg_temp.conv('dm') -> 'people') p where p ->> 'user_id' = pg_temp.tid('zed')::text), 'E6 what they wrote to each other stays with the other');
select pg_temp.check(not pg_temp.may('insert into public.messages (conversation_id, body) values ({dm}, ''x'')'), 'E7 but nobody is left to write to');
reset role;
insert into public.workspace_members (workspace_id, user_id, role) values (pg_temp.tid('ws'), pg_temp.tid('zed'), 'member');
select pg_temp.act('zed');
select pg_temp.check(pg_temp.may('insert into public.messages (conversation_id, body) values ({dm}, ''Back'')') and pg_temp.conv('grp') is null, 'E8 back in the workspace: the direct one goes on, a group asks again');
reset role;
-- The last one in a group.
select pg_temp.act('nog');
select public.remove_from_conversation(pg_temp.tid('grp'), pg_temp.tid('nog'));
reset role;
select pg_temp.check(not exists (select 1 from public.conversations where id = pg_temp.tid('grp')) and not exists (select 1 from public.messages where id = pg_temp.tid('m7')), 'E9 an empty group is gone');
-- The account.
select pg_temp.system();
delete from auth.users where id = pg_temp.tid('zed');
select pg_temp.act('sam');
select pg_temp.check(pg_temp.reads('dm') like 'Hello Zed|%' and not pg_temp.may('insert into public.messages (conversation_id, body) values ({dm}, ''x'')'), 'E10 the account is gone, the conversation is not');
reset role;
-- The workspace, with a group and a direct one in it.
select pg_temp.act('sam');
select public.start_group_conversation(pg_temp.tid('ws'), 'Last', array[pg_temp.tid('nog'), pg_temp.tid('adm')]);
reset role;
select pg_temp.system();
delete from public.workspaces where id = pg_temp.tid('ws');
select pg_temp.check((select count(*) = 0 from public.conversations where workspace_id = pg_temp.tid('ws')) and (select count(*) = 0 from public.messages), 'E11 a workspace takes its conversations along');

rollback;
