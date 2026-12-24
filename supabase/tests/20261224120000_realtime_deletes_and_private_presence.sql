-- Manual verification for migration
-- 20261224120000_realtime_deletes_and_private_presence.sql.
--
--   P1  a member may join their workspace's and their task's presence topics
--   P2  a signed-in non-member may not
--   P3  malformed and unknown topics are refused, without an error
--   P4  the policies let a member track presence, but not broadcast
--   P5  the policies refuse a non-member, and anon entirely
--   P6  subscribed tables log the whole old row; idea_credits is published

begin;
create temp table t_ids (name text primary key, id uuid);
grant select on t_ids to public;

do $$
declare
  v_owner uuid := gen_random_uuid();
  v_other uuid := gen_random_uuid();
  v_ws uuid;
  v_task uuid := gen_random_uuid();
begin
  insert into auth.users (id, email) values
    (v_owner, 'presence.owner@example.com'),
    (v_other, 'presence.other@example.com');
  insert into public.workspaces (name, owner_id, timezone)
    values ('Presence', v_owner, 'UTC') returning id into v_ws;
  insert into public.workspace_tasks
    (id, workspace_id, created_by, assigned_to, title, planned_seconds, position)
    values (v_task, v_ws, v_owner, v_owner, 'Task', 600, 1);
  insert into t_ids values
    ('owner', v_owner), ('other', v_other), ('ws', v_ws), ('task', v_task);
end;
$$;

create function pg_temp.act_as(p_name text, p_topic text) returns void
language sql as $$
  select
    set_config('request.jwt.claims', json_build_object(
      'sub', (select id from t_ids where name = p_name), 'role', 'authenticated')::text, true),
    set_config('realtime.topic', p_topic, true);
$$;

do $$
declare
  v_ws text := 'presence:workspace:' || (select id from t_ids where name = 'ws');
  v_task text := 'presence:task:' || (select id from t_ids where name = 'task');
  v_bad text;
begin
  perform pg_temp.act_as('owner', v_ws);
  if public.can_join_presence_topic(v_ws) is distinct from true
    or public.can_join_presence_topic(v_task) is distinct from true then
    raise exception 'P1 failed: a member was refused';
  end if;
  foreach v_bad in array array[
    '', 'presence', 'presence:workspace:', 'presence:workspace:not-a-uuid',
    v_ws || ':x', 'x' || v_ws, replace(v_ws, 'workspace', 'goal'),
    'presence:task:' || gen_random_uuid()
  ] loop
    if public.can_join_presence_topic(v_bad) is distinct from false then
      raise exception 'P3 failed: % was allowed', v_bad;
    end if;
  end loop;
  if public.can_join_presence_topic(null) is distinct from false then
    raise exception 'P3 failed: null was allowed';
  end if;

  perform pg_temp.act_as('other', v_ws);
  if public.can_join_presence_topic(v_ws) is distinct from false
    or public.can_join_presence_topic(v_task) is distinct from false then
    raise exception 'P2 failed: a non-member was allowed';
  end if;
  raise notice 'P1-P3 passed';
end;
$$;

do $$
declare
  v_ws text := 'presence:workspace:' || (select id from t_ids where name = 'ws');
  v_count integer;
begin
  perform pg_temp.act_as('owner', v_ws);
  set local role authenticated;
  insert into realtime.messages (topic, extension) values (v_ws, 'presence');
  select count(*) into v_count from realtime.messages where topic = v_ws;
  if v_count is distinct from 1 then
    raise exception 'P4 failed: a member cannot read presence';
  end if;
  begin
    insert into realtime.messages (topic, extension) values (v_ws, 'broadcast');
    raise exception 'P4 failed: a member could broadcast';
  exception when insufficient_privilege then null;
  end;

  perform pg_temp.act_as('other', v_ws);
  select count(*) into v_count from realtime.messages where topic = v_ws;
  if v_count is distinct from 0 then
    raise exception 'P5 failed: a non-member can read presence';
  end if;
  begin
    insert into realtime.messages (topic, extension) values (v_ws, 'presence');
    raise exception 'P5 failed: a non-member could track presence';
  exception when insufficient_privilege then null;
  end;
  reset role;

  if has_function_privilege('anon', 'public.can_join_presence_topic(text)', 'execute') then
    raise exception 'P5 failed: anon can call can_join_presence_topic';
  end if;
  raise notice 'P4-P5 passed';
end;
$$;

do $$
declare
  v_missing text;
begin
  select string_agg(c.relname, ', ') into v_missing
  from pg_class c
  where c.relnamespace = 'public'::regnamespace
    and c.relname in (
      'workspace_tasks', 'task_collaborators', 'task_dependencies', 'task_notes',
      'task_blockers', 'task_blocker_mentions', 'task_development', 'goals',
      'goal_repositories', 'ideas', 'workspace_resources', 'workspace_events',
      'work_sessions', 'daily_updates', 'daily_update_items', 'notifications',
      'workspace_github_connections', 'workspace_github_repositories')
    and c.relreplident is distinct from 'f';
  if v_missing is not null then
    raise exception 'P6 failed: no full replica identity on %', v_missing;
  end if;
  if not exists (select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'idea_credits') then
    raise exception 'P6 failed: idea_credits is not published';
  end if;
  raise notice 'P6 passed';
end;
$$;

rollback;
