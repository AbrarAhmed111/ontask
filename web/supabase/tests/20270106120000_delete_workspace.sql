-- Manual verification for migration 20270106120000_delete_workspace.sql.
--
-- Every check raises on failure (`is not true`, so a NULL fails too).

begin;
create temp table t_ids (name text primary key, id uuid);
grant select, insert on t_ids to public;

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
  perform set_config('request.jwt.claims', json_build_object(
    'sub', pg_temp.tid(p_name), 'role', 'authenticated')::text, true);
  set local role authenticated;
end;
$$;
create or replace function pg_temp.service()
returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  set local role service_role;
end;
$$;
create or replace function pg_temp.refused(p_ws text, p_who text)
returns boolean language plpgsql as $$
begin
  perform public.delete_workspace(pg_temp.tid(p_ws), pg_temp.tid(p_who));
  return false;
exception when insufficient_privilege then return true;
end;
$$;

insert into t_ids select n, gen_random_uuid() from unnest(array['owner', 'adm', 'mem']) n;
insert into auth.users (id, email) select id, 'dw.' || name || '@example.com' from t_ids;
do $$ begin
  perform public.create_personal_workspace_for(pg_temp.tid('owner'), 'UTC');
end $$;
insert into t_ids select 'personal', id from public.workspaces
  where owner_id = pg_temp.tid('owner') and type = 'personal';

select pg_temp.act('owner');
insert into t_ids select 'ws', (public.create_workspace('Going', null, 'UTC', '12:00')).id;
insert into t_ids select 'kept', (public.create_workspace('Staying', null, 'UTC', '12:00')).id;
reset role;
insert into public.workspace_members (workspace_id, user_id, role) values
  (pg_temp.tid('ws'), pg_temp.tid('adm'), 'admin'),
  (pg_temp.tid('ws'), pg_temp.tid('mem'), 'member');
select pg_temp.act('owner');
insert into public.goals (workspace_id, name, created_by)
  values (pg_temp.tid('ws'), 'A goal', pg_temp.tid('owner')),
         (pg_temp.tid('kept'), 'Another', pg_temp.tid('owner'));
insert into public.workspace_tasks (workspace_id, goal_id, title, created_by)
  select workspace_id, id, 'A task', pg_temp.tid('owner') from public.goals
  where created_by = pg_temp.tid('owner');
reset role;
insert into storage.objects (bucket_id, name) values
  ('workspace-resources', pg_temp.tid('ws') || '/r/a.pdf'),
  ('workspace-resources', pg_temp.tid('kept') || '/r/b.pdf');
insert into storage.objects (bucket_id, name)
  select 'chat-files', id || '/m/u/' || case workspace_id when pg_temp.tid('ws') then 'c' else 'd' end || '.png'
  from public.conversations
  where workspace_id in (pg_temp.tid('ws'), pg_temp.tid('kept'));
select pg_temp.check((select count(*) = 2 from storage.objects where bucket_id = 'chat-files'), 'S1 both have a General');

-- Nobody reaches it from a browser, not even the Owner.
select pg_temp.act('owner');
select pg_temp.check(pg_temp.refused('ws', 'owner'), 'D1 not callable when signed in');
reset role;

select pg_temp.service();
select pg_temp.check(pg_temp.refused('ws', 'adm'), 'D2 an Admin cannot');
select pg_temp.check(pg_temp.refused('ws', 'mem'), 'D3 a Member cannot');
select pg_temp.check(pg_temp.refused('personal', 'owner'), 'D4 a Personal Workspace stays');
create temp table t_files as
  select public.delete_workspace(pg_temp.tid('ws'), pg_temp.tid('owner')) as files;
select pg_temp.check(pg_temp.refused('ws', 'owner'), 'D5 a second time there is nothing');
reset role;

select pg_temp.check(not exists (select 1 from public.workspaces where id = pg_temp.tid('ws')), 'D6 it is gone');
select pg_temp.check(
  not exists (select 1 from public.goals where workspace_id = pg_temp.tid('ws'))
  and not exists (select 1 from public.workspace_tasks where workspace_id = pg_temp.tid('ws'))
  and not exists (select 1 from public.workspace_members where workspace_id = pg_temp.tid('ws'))
  and not exists (select 1 from public.conversations where workspace_id = pg_temp.tid('ws')), 'D7 with what was in it');
select pg_temp.check(
  (select count(*) = 1 from public.goals where workspace_id = pg_temp.tid('kept'))
  and (select count(*) = 1 from public.workspace_tasks where workspace_id = pg_temp.tid('kept'))
  and exists (select 1 from public.workspaces where id = pg_temp.tid('personal')), 'D8 and nothing else');
select pg_temp.check((select jsonb_array_length(files) = 2
  and files @> jsonb_build_array(jsonb_build_object('bucket', 'workspace-resources', 'path', pg_temp.tid('ws') || '/r/a.pdf'))
  and files::text like '%/c.png%' from t_files), 'D9 its files are named, and only its');

rollback;
