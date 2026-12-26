-- Manual verification for migration 20270102120000_slack_token_private.sql:
-- nobody in a browser can read the Slack bot token, whatever their role, while
-- the Slack status, its live updates and the channel list keep working.
--
-- Every check raises on failure (`is not true`, so a NULL fails too).

begin;

create or replace function pg_temp.check(p_ok boolean, p_label text)
returns void language plpgsql as $$
begin
  if p_ok is not true then raise exception 'CHECK FAILED: %', p_label; end if;
end;
$$;

create temp table t_ids (name text primary key, id uuid not null);
insert into t_ids select name, gen_random_uuid()
  from unnest(array['owner', 'admin', 'member', 'outsider']) name;
create or replace function pg_temp.tid(p_name text)
returns uuid language sql stable security definer as $$ select id from pg_temp.t_ids where name = p_name $$;

create or replace function pg_temp.act(p_name text)
returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    jsonb_build_object('sub', pg_temp.tid(p_name), 'role', 'authenticated')::text, true);
  set local role authenticated;
end;
$$;

-- What a statement run as the current role comes to: 'refused', or how many rows.
create or replace function pg_temp.tries(p_sql text)
returns text language plpgsql as $$
declare v_rows int;
begin
  execute p_sql;
  get diagnostics v_rows = row_count;
  return v_rows::text;
exception when insufficient_privilege then
  return 'refused';
end;
$$;

insert into auth.users (id, email) select id, name || '.slack.token@example.com' from t_ids;
with w as (
  insert into public.workspaces (name, owner_id) values ('Acme', pg_temp.tid('owner')) returning id
) insert into t_ids select 'ws', id from w;
insert into public.workspace_members (workspace_id, user_id, role) values
  (pg_temp.tid('ws'), pg_temp.tid('admin'), 'admin'),
  (pg_temp.tid('ws'), pg_temp.tid('member'), 'member');
insert into public.workspace_slack_connections
  (workspace_id, slack_team_id, slack_team_name, bot_access_token, channel_id, channel_name)
  values (pg_temp.tid('ws'), 'T1', 'Acme', 'xoxb-secret', 'C1', 'general');

do $$
declare
  v_who text;
  v_sql text;
  v_status jsonb;
  v_ws text := quote_literal(pg_temp.tid('ws'));
begin
  foreach v_who in array array['member', 'admin', 'owner'] loop
    perform pg_temp.act(v_who);

    -- The token, directly and by the ways around naming it in a select list.
    foreach v_sql in array array[
      'select bot_access_token from public.workspace_slack_connections',
      'select * from public.workspace_slack_connections',
      'select to_jsonb(c) from public.workspace_slack_connections c',
      'select id from public.workspace_slack_connections where bot_access_token like ''xoxb-%''',
      'select id from public.workspace_slack_connections order by bot_access_token'
    ] loop
      perform pg_temp.check(pg_temp.tries(v_sql) = 'refused', format('T1 %s: %s', v_who, v_sql));
    end loop;

    -- Writing goes through the app's routes, for the Owner and Admins too.
    foreach v_sql in array array[
      'insert into public.workspace_slack_connections (workspace_id, slack_team_id, slack_team_name, bot_access_token) values (' || v_ws || ', ''T2'', ''Other'', ''xoxb-other'')',
      'update public.workspace_slack_connections set channel_id = ''C2'' where workspace_id = ' || v_ws,
      'delete from public.workspace_slack_connections where workspace_id = ' || v_ws,
      'truncate public.workspace_slack_connections'
    ] loop
      perform pg_temp.check(pg_temp.tries(v_sql) = 'refused', format('T2 %s: %s', v_who, v_sql));
    end loop;

    -- Status.
    v_status := public.get_workspace_slack_status(pg_temp.tid('ws'));
    perform pg_temp.check(
      (v_status ->> 'connected')::boolean and v_status ->> 'connection_status' = 'connected'
        and v_status ->> 'channel_name' = 'general'
        and (v_status ->> 'can_manage')::boolean = (v_who <> 'member'),
      format('T3 %s gets the status', v_who));
    perform pg_temp.check(v_status::text not like '%xoxb-%', format('T4 %s: without the token', v_who));

    -- Live updates: Realtime looks the changed row up by its primary key as the
    -- subscriber, and tells them only if they find it.
    perform pg_temp.check(
      pg_temp.tries('select id, workspace_id from public.workspace_slack_connections where workspace_id = ' || v_ws) = '1',
      format('T5 %s is told of a change', v_who));
    reset role;
  end loop;

  perform pg_temp.act('outsider');
  perform pg_temp.check(
    pg_temp.tries('select id, workspace_id from public.workspace_slack_connections') = '0',
    'T6 somebody else is not');
  reset role;
  perform set_config('request.jwt.claims', '{"role": "anon"}', true);
  set local role anon;
  perform pg_temp.check(
    pg_temp.tries('select id from public.workspace_slack_connections') = 'refused',
    'T7 nor somebody signed out');
  reset role;
end;
$$;

-- Live updates, the rest of what Realtime needs. It refuses a filter on a column
-- the subscriber may not select, and sends an error instead of the change when
-- that is so for the primary key. What it sends is every column they may select,
-- so this list is also the proof that the token is not in it.
select pg_temp.check(
  (select array_agg(attname::text order by attname) from pg_attribute
    where attrelid = 'public.workspace_slack_connections'::regclass and attnum > 0 and not attisdropped
      and has_column_privilege('authenticated', attrelid, attnum, 'select')) = '{id,workspace_id}',
  'T8 a change carries the ids and nothing else');
select pg_temp.check(
  exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime'
    and schemaname = 'public' and tablename = 'workspace_slack_connections')
  and (select relreplident = 'f' from pg_class where oid = 'public.workspace_slack_connections'::regclass),
  'T9 changes, also disconnecting, are still published');

-- The channel list and the other routes read and write as the service role.
set local role service_role;
select pg_temp.check(
  (select bot_access_token = 'xoxb-secret' from public.workspace_slack_connections
    where workspace_id = pg_temp.tid('ws')), 'T10 the channel list has the token');
select pg_temp.check(pg_temp.tries($q$
  insert into public.workspace_slack_connections (workspace_id, slack_team_id, slack_team_name, bot_access_token)
  values (pg_temp.tid('ws'), 'T1', 'Acme', 'xoxb-again')
  on conflict (workspace_id) do update set bot_access_token = excluded.bot_access_token$q$) = '1',
  'T11 connecting again');
select pg_temp.check(pg_temp.tries($q$
  update public.workspace_slack_connections set channel_id = 'C2' where workspace_id = pg_temp.tid('ws')$q$) = '1',
  'T12 saving the settings');
select pg_temp.check(pg_temp.tries($q$
  delete from public.workspace_slack_connections where workspace_id = pg_temp.tid('ws')$q$) = '1',
  'T13 disconnecting');

rollback;
