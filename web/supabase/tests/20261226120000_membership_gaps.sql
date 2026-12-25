-- Manual verification for migration 20261226120000_membership_gaps.sql.
--
--   1  the Owner cannot remove themselves; everyone else can still leave
--   2  nobody joins without accepting an invitation; one Owner per workspace
--   3  declined invitations and their reasons are the Owner's to read
--   4  an invitation is sent by the person who sends it
--   5  the Owner's delete also removes a colleague's stored file
--
-- Every check raises on failure (`is not true`, so a NULL fails too).

begin;
create temp table t_ids (name text primary key, id uuid);
grant select, insert on t_ids to public;

do $$
declare
  v_owner uuid := gen_random_uuid();
  v_amy uuid := gen_random_uuid();
  v_ben uuid := gen_random_uuid();
  v_out uuid := gen_random_uuid();
  v_ws uuid;
  v_other uuid;
begin
  insert into auth.users (id, email) values
    (v_owner, 'gap.owner@example.com'), (v_amy, 'gap.amy@example.com'),
    (v_ben, 'gap.ben@example.com'), (v_out, 'gap.out@example.com');
  -- A slash in the name used to make the storage rule fail outright.
  insert into public.workspaces (name, owner_id) values ('Design/Dev', v_owner) returning id into v_ws;
  insert into public.workspaces (name, owner_id) values ('Elsewhere', v_out) returning id into v_other;
  insert into public.workspace_members (workspace_id, user_id, role) values
    (v_ws, v_amy, 'member'), (v_ws, v_ben, 'member');
  insert into public.workspace_invitations (workspace_id, invited_by, invited_email, status, rejection_reason)
    values (v_ws, v_owner, 'gap.waiting@example.com', 'pending', null),
      (v_ws, v_owner, 'gap.no@example.com', 'rejected', 'A private reason');
  insert into t_ids values ('owner', v_owner), ('amy', v_amy), ('ben', v_ben),
    ('out', v_out), ('ws', v_ws), ('other', v_other);
  insert into storage.objects (bucket_id, name, owner_id) values
    ('workspace-resources', v_ws || '/a/amy.pdf', v_amy::text),
    ('workspace-resources', v_ws || '/b/owner.pdf', v_owner::text),
    ('workspace-resources', v_ws || '/c/ben.pdf', v_ben::text);
end;
$$;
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
  perform set_config('request.jwt.claims', json_build_object(
    'sub', pg_temp.tid(p_name), 'role', 'authenticated',
    'email', 'gap.' || p_name || '@example.com')::text, true);
  set local role authenticated;
end;
$$;

create or replace function pg_temp.refused(p_sql text, p_label text)
returns void language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when insufficient_privilege or check_violation or unique_violation then return;
  end;
  raise exception 'CHECK FAILED: allowed, %', p_label;
end;
$$;

create or replace function pg_temp.touched(p_sql text)
returns integer language plpgsql as $$
declare v_count integer;
begin
  execute p_sql;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
grant execute on all functions in schema pg_temp to public;

-- 1. Leaving -------------------------------------------------------------
select pg_temp.act('owner');
select pg_temp.check(pg_temp.touched(format(
  'delete from public.workspace_members where workspace_id = %L and user_id = %L',
  pg_temp.tid('ws'), pg_temp.tid('owner'))) = 0, '1a the Owner cannot leave');
select pg_temp.act('ben');
select pg_temp.check(pg_temp.touched(format(
  'delete from public.workspace_members where workspace_id = %L and user_id = %L',
  pg_temp.tid('ws'), pg_temp.tid('amy'))) = 0, '1b a Member cannot remove another');
select pg_temp.check(pg_temp.touched(format(
  'delete from public.workspace_members where workspace_id = %L and user_id = %L',
  pg_temp.tid('ws'), pg_temp.tid('owner'))) = 0, '1c a Member cannot remove the Owner');
select pg_temp.check(pg_temp.touched(format(
  'delete from public.workspace_members where workspace_id = %L and user_id = %L',
  pg_temp.tid('ws'), pg_temp.tid('ben'))) = 1, '1d a Member can leave');
reset role;
insert into public.workspace_members (workspace_id, user_id, role)
  values (pg_temp.tid('ws'), pg_temp.tid('ben'), 'member');
select pg_temp.act('owner');
select pg_temp.check(pg_temp.touched(format(
  'delete from public.workspace_members where workspace_id = %L and user_id = %L',
  pg_temp.tid('ws'), pg_temp.tid('ben'))) = 1, '1e the Owner can remove a Member');

-- 2. Joining -------------------------------------------------------------
select pg_temp.refused(format(
  'insert into public.workspace_members (workspace_id, user_id, role) values (%L, %L, %L)',
  pg_temp.tid('ws'), pg_temp.tid('out'), r), '2a the Owner adds somebody as ' || r)
from unnest(array['member', 'owner']) as r;
select pg_temp.act('out');
select pg_temp.refused(format(
  'insert into public.workspace_members (workspace_id, user_id, role) values (%L, %L, %L)',
  pg_temp.tid('ws'), pg_temp.tid('out'), 'member'), '2b an outsider adds themselves');
reset role;
select pg_temp.refused(format(
  'insert into public.workspace_members (workspace_id, user_id, role) values (%L, %L, %L)',
  pg_temp.tid('ws'), pg_temp.tid('out'), 'owner'), '2c a second Owner, by any route');
-- The normal ways in still work.
select pg_temp.act('out');
do $$
declare v_ws public.workspaces%rowtype;
begin
  v_ws := public.create_workspace('Made by hand');
  perform pg_temp.check(exists (select 1 from public.workspace_members
    where workspace_id = v_ws.id and user_id = pg_temp.tid('out') and role = 'owner'),
    '2d creating a workspace makes you its Owner');
end;
$$;

-- 3. Declined invitations --------------------------------------------------
select pg_temp.act('amy');
select pg_temp.check((select array_agg(status) from public.workspace_invitations
  where workspace_id = pg_temp.tid('ws')) = array['pending'], '3a a Member sees who is still waiting, and no more');
select pg_temp.act('owner');
select pg_temp.check((select count(*) from public.workspace_invitations
  where workspace_id = pg_temp.tid('ws')) = 2, '3b the Owner sees both');
select pg_temp.act('out');
select pg_temp.check((select count(*) from public.workspace_invitations
  where workspace_id = pg_temp.tid('ws')) = 0, '3c an outsider sees none');
-- A person sees an invitation to themselves, whatever became of it.
reset role;
insert into public.workspace_invitations (workspace_id, invited_by, invited_email, status)
  values (pg_temp.tid('ws'), pg_temp.tid('owner'), 'gap.out@example.com', 'rejected');
select pg_temp.act('out');
select pg_temp.check((select count(*) from public.workspace_invitations
  where workspace_id = pg_temp.tid('ws')) = 1, '3d the invited person sees their own');

-- 4. The sender ------------------------------------------------------------
select pg_temp.act('owner');
select pg_temp.refused(format(
  'insert into public.workspace_invitations (workspace_id, invited_by, invited_email) values (%L, %L, %L)',
  pg_temp.tid('ws'), pg_temp.tid('amy'), 'gap.x@example.com'), '4a an invitation in another name');
select pg_temp.check(pg_temp.touched(format(
  'insert into public.workspace_invitations (workspace_id, invited_by, invited_email) values (%L, %L, %L)',
  pg_temp.tid('ws'), pg_temp.tid('owner'), 'gap.x@example.com')) = 1, '4b the Owner invites');
select pg_temp.refused(format('update public.workspace_invitations set %s where workspace_id = %L', c, pg_temp.tid('ws')),
  '4c changing an invitation: ' || c)
from unnest(array[
  format('invited_by = %L', pg_temp.tid('amy')), 'invited_email = ''other@example.com''',
  'expires_at = now() + interval ''10 years''', 'status = ''accepted'''
]) as c;
select pg_temp.check(pg_temp.touched(
  'update public.workspace_invitations set status = ''cancelled'' where invited_email = ''gap.x@example.com''') = 1,
  '4d the Owner cancels one');
select pg_temp.act('amy');
select pg_temp.check(pg_temp.touched(
  'update public.workspace_invitations set status = ''cancelled'' where invited_email = ''gap.waiting@example.com''') = 0,
  '4e a Member cannot cancel one');

-- 5. Stored files ------------------------------------------------------------
select pg_temp.check(pg_temp.touched('delete from storage.objects where name like ''%/owner.pdf''') = 0,
  '5a a Member cannot delete the Owner''s file');
select pg_temp.check(pg_temp.touched('delete from storage.objects where name like ''%/amy.pdf''') = 1,
  '5b a Member deletes their own file');
select pg_temp.act('out');
select pg_temp.check(pg_temp.touched('delete from storage.objects where name like ''%/ben.pdf''') = 0,
  '5c an outsider deletes nothing');
select pg_temp.act('owner');
select pg_temp.check(pg_temp.touched('delete from storage.objects where name like ''%/ben.pdf''') = 1,
  '5d the Owner deletes a file somebody else uploaded');

reset role;
rollback;
