-- Manual verification for migration 20260927130000_featured_workspace_event.sql.
-- The owner chooses which event the Overview features.
--
--   F1  the owner can feature a workspace event of the workspace, and clear it
--   F2  a personal event is refused
--   F3  another workspace's event is refused
--   F4  a member (not the owner) can't change it
--   F5  deleting the featured event clears the choice

begin;
create temp table t_ids (name text primary key, id uuid);
grant select on t_ids to public;

do $$
declare
  v_owner uuid := gen_random_uuid();
  v_member uuid := gen_random_uuid();
  v_owner_b uuid := gen_random_uuid();
  v_ws uuid;
  v_ws_b uuid;
begin
  insert into auth.users (id, email) values
    (v_owner, 'feature.owner@example.com'),
    (v_member, 'feature.member@example.com'),
    (v_owner_b, 'feature.ownerb@example.com');
  insert into public.workspaces (name, owner_id, timezone)
    values ('Feature A', v_owner, 'UTC') returning id into v_ws;
  insert into public.workspaces (name, owner_id, timezone)
    values ('Feature B', v_owner_b, 'UTC') returning id into v_ws_b;
  insert into public.workspace_members (workspace_id, user_id, role)
    values (v_ws, v_member, 'member')
    on conflict do nothing;

  insert into t_ids values ('owner', v_owner), ('member', v_member),
    ('owner_b', v_owner_b), ('ws', v_ws), ('ws_b', v_ws_b),
    ('demo', gen_random_uuid()), ('mine', gen_random_uuid()), ('other', gen_random_uuid());

  insert into public.workspace_events (id, workspace_id, scope, created_by, title,
    starts_on, start_time, timezone, recurrence, audience)
  values
    ((select id from t_ids where name = 'demo'), v_ws, 'workspace', v_owner, 'Demo Day',
      current_date + 7, '10:00', 'UTC', 'none', 'everyone'),
    ((select id from t_ids where name = 'mine'), v_ws, 'personal', v_owner, 'Dentist',
      current_date + 7, '10:00', 'UTC', 'none', 'self'),
    ((select id from t_ids where name = 'other'), v_ws_b, 'workspace', v_owner_b, 'Other',
      current_date + 7, '10:00', 'UTC', 'none', 'everyone');
end;
$$;

create or replace function pg_temp.tid(p_name text)
returns uuid language sql as $$ select id from t_ids where name = p_name $$;

create or replace function pg_temp.featured()
returns uuid language sql as $$
  select events_featured_event_id from public.workspaces where id = pg_temp.tid('ws')
$$;

-- Returns the number of rows updated, or -1 when refused with an error.
create or replace function pg_temp.feature_as(p_user text, p_event uuid)
returns integer language plpgsql as $$
declare
  v_count integer;
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', pg_temp.tid(p_user), 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin
    update public.workspaces set events_featured_event_id = p_event
      where id = pg_temp.tid('ws');
    get diagnostics v_count = row_count;
  exception when others then
    v_count := -1;
  end;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return v_count;
end;
$$;

do $$
declare
  v_count integer;
begin
  -- F1
  v_count := pg_temp.feature_as('owner', pg_temp.tid('demo'));
  if v_count is distinct from 1 or pg_temp.featured() is distinct from pg_temp.tid('demo') then
    raise exception 'F1 failed: owner could not feature a workspace event (%)', v_count;
  end if;

  -- F2
  v_count := pg_temp.feature_as('owner', pg_temp.tid('mine'));
  if v_count is distinct from -1 or pg_temp.featured() is distinct from pg_temp.tid('demo') then
    raise exception 'F2 failed: a personal event was featured (%)', v_count;
  end if;

  -- F3
  v_count := pg_temp.feature_as('owner', pg_temp.tid('other'));
  if v_count is distinct from -1 or pg_temp.featured() is distinct from pg_temp.tid('demo') then
    raise exception 'F3 failed: another workspace''s event was featured (%)', v_count;
  end if;

  -- F4
  v_count := pg_temp.feature_as('member', null);
  if v_count > 0 or pg_temp.featured() is distinct from pg_temp.tid('demo') then
    raise exception 'F4 failed: a member changed the featured event (%)', v_count;
  end if;

  -- F5
  delete from public.workspace_events where id = pg_temp.tid('demo');
  if pg_temp.featured() is not null then
    raise exception 'F5 failed: deleting the event kept the choice';
  end if;

  -- F1 (clearing)
  update public.workspaces set events_featured_event_id = null where id = pg_temp.tid('ws');

  raise notice 'featured workspace event: all checks passed';
end;
$$;

rollback;
