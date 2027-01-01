-- Leaving OnTask, getting deleted work back, files on tasks, what happened to
-- the workspace's settings, and telling everybody on a task that it can start.

-- ── a person who left ───────────────────────────────────────────────────────
-- Deleting an account used to delete, through 31 foreign keys, every task, goal,
-- idea and note that person ever made, in everybody's workspaces. The profile
-- now outlives the account, without anything that says who it was.
alter table public.profiles drop constraint if exists profiles_id_fkey;
alter table public.profiles add column if not exists deleted_at timestamptz;
alter table public.task_time_entries drop constraint if exists task_time_entries_user_id_fkey;
alter table public.task_time_entries add constraint task_time_entries_user_id_fkey
  foreign key (user_id) references public.profiles (id) on delete cascade not valid;

-- What the app needs before it deletes an account: the shared workspaces that
-- would be left without an Owner, and the files only this person had.
create or replace function public.account_delete_plan(p_user_id uuid)
returns jsonb
language sql stable security definer set search_path = public
as $$
  select jsonb_build_object(
    'owned', coalesce((
      select jsonb_agg(w.name order by w.name) from public.workspaces w
      where w.owner_id = p_user_id and w.type = 'shared'), '[]'),
    'files', coalesce((
      select jsonb_agg(jsonb_build_object('bucket', o.bucket_id, 'path', o.name))
      from storage.objects o
      join public.workspaces w on w.id::text = split_part(o.name, '/', 1)
      where o.bucket_id = 'workspace-resources'
        and w.owner_id = p_user_id and w.type = 'personal'), '[]'));
$$;
revoke all on function public.account_delete_plan(uuid) from public, anon, authenticated;
grant execute on function public.account_delete_plan(uuid) to service_role;

-- Runs when the account itself is deleted, whoever deletes it.
create or replace function public.forget_person()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_table text;
begin
  if exists (select 1 from public.workspaces where owner_id = old.id and type = 'shared') then
    raise exception 'this person still owns a shared workspace' using errcode = '55000';
  end if;

  delete from public.workspaces where owner_id = old.id and type = 'personal';
  -- Work in progress goes back to the team. Finished work stays as it was.
  update public.workspace_tasks set assigned_to = null
    where assigned_to = old.id and status not in ('completed', 'skipped', 'blocked');
  update public.task_collaborators set removed_at = now()
    where user_id = old.id and removed_at is null and participation_status <> 'completed';
  delete from public.workspace_members where user_id = old.id;
  delete from public.project_members where user_id = old.id;
  delete from public.project_clients where user_id = old.id;
  delete from public.workspace_invitations
    where invited_user_id = old.id or lower(invited_email) = lower(old.email);

  foreach v_table in array array[
    'ai_uses', 'alert_emails', 'alert_queue', 'chat_presence', 'conversation_members',
    'daily_todo_settings', 'daily_todos', 'google_connections', 'notifications',
    'private_notes', 'push_subscriptions', 'saved_messages', 'time_blocks',
    'user_notification_preferences', 'user_tour_progress', 'workspace_event_audience'
  ] loop
    execute format('delete from public.%I where user_id = $1', v_table) using old.id;
  end loop;
  delete from public.chat_blocks where old.id in (blocker_id, blocked_id);
  delete from public.task_views where created_by = old.id and not shared;

  update public.messages set author_name = 'Former member' where author_id = old.id;
  update public.project_posts set author_name = 'Former member' where author_id = old.id;
  update public.project_approvals set requested_by_name = 'Former member' where requested_by = old.id;
  update public.project_approvals set answered_by_name = 'Former member' where answered_by = old.id;
  update public.profiles
    set full_name = 'Former member', email = null, avatar_url = null, deleted_at = now()
    where id = old.id;
  return old;
end;
$$;
revoke all on function public.forget_person() from public, anon, authenticated;
drop trigger if exists on_auth_user_deleted on auth.users;
create trigger on_auth_user_deleted before delete on auth.users
  for each row execute function public.forget_person();

-- ── getting deleted work back ───────────────────────────────────────────────
-- A deleted goal, project, task or idea is kept whole for 30 days.
create table if not exists public.trash (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  kind text not null check (kind in ('goal', 'project', 'task', 'idea')),
  item_id uuid not null,
  title text not null,
  -- How many tasks went with it.
  task_count integer not null default 0,
  -- Rows deleted together come back together.
  batch bigint not null,
  deleted_by uuid references public.profiles (id) on delete set null,
  deleted_at timestamptz not null default now(),
  rows jsonb not null
);
create index if not exists trash_workspace_idx on public.trash (workspace_id, deleted_at desc);
create index if not exists trash_item_idx on public.trash (item_id);
create index if not exists trash_deleted_by_idx on public.trash (deleted_by);
create index if not exists trash_deleted_at_idx on public.trash (deleted_at);

-- Whoever deleted it, and whoever may delete other people's work.
create or replace function public.can_restore_from_trash(p_workspace_id uuid, p_kind text, p_deleted_by uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select public.is_workspace_member(p_workspace_id, auth.uid())
    and (p_deleted_by = auth.uid() or public.is_workspace_admin(p_workspace_id));
$$;
revoke all on function public.can_restore_from_trash(uuid, text, uuid) from public, anon;
grant execute on function public.can_restore_from_trash(uuid, text, uuid) to authenticated, service_role;

alter table public.trash enable row level security;
revoke all on public.trash from anon, authenticated;
-- Not `rows`: it holds other people's private notes.
grant select (id, workspace_id, kind, item_id, title, task_count, batch, deleted_by, deleted_at)
  on public.trash to authenticated;
drop policy if exists "trash_select" on public.trash;
create policy "trash_select" on public.trash for select to authenticated
  using (public.can_restore_from_trash(workspace_id, kind, deleted_by));

create or replace function public.keep_in_trash()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_kind text := tg_argv[0];
  v_title text := coalesce(to_jsonb(old) ->> 'title', to_jsonb(old) ->> 'name');
  v_tasks uuid[] := '{}';
  v_rows jsonb := '{}';
  v_table text;
begin
  -- Only what somebody deletes themselves: not what goes with a goal (kept with
  -- it), nor with a whole workspace.
  if pg_trigger_depth() > 1
     or not exists (select 1 from public.workspaces where id = old.workspace_id) then
    return old;
  end if;

  if v_kind = 'task' then
    v_tasks := array[old.id];
    v_rows := jsonb_build_object('children', (
      select jsonb_agg(id) from public.workspace_tasks where parent_task_id = old.id));
  elsif v_kind = 'goal' then
    select coalesce(array_agg(id), '{}') into v_tasks
      from public.workspace_tasks where goal_id = old.id;
    v_rows := jsonb_build_object(
      'goals', jsonb_build_array(to_jsonb(old)),
      'goal_repositories', (select jsonb_agg(to_jsonb(x)) from public.goal_repositories x where x.goal_id = old.id),
      'files', (select jsonb_agg(id) from public.workspace_resources where goal_id = old.id));
  elsif v_kind = 'project' then
    v_rows := jsonb_build_object(
      'projects', jsonb_build_array(to_jsonb(old)),
      'project_members', (select jsonb_agg(to_jsonb(x)) from public.project_members x where x.project_id = old.id),
      'project_clients', (select jsonb_agg(to_jsonb(x)) from public.project_clients x where x.project_id = old.id),
      'project_posts', (select jsonb_agg(to_jsonb(x)) from public.project_posts x where x.project_id = old.id),
      'project_approvals', (select jsonb_agg(to_jsonb(x)) from public.project_approvals x where x.project_id = old.id),
      'goals_of_project', (select jsonb_agg(id) from public.goals where project_id = old.id),
      'files', (select jsonb_agg(id) from public.workspace_resources where project_id = old.id));
  else
    v_rows := jsonb_build_object(
      'ideas', jsonb_build_array(to_jsonb(old)),
      'idea_credits', (select jsonb_agg(to_jsonb(x)) from public.idea_credits x where x.idea_id = old.id),
      'goals_of_idea', (select jsonb_agg(id) from public.goals where idea_id = old.id),
      'tasks_of_idea', (select jsonb_agg(id) from public.workspace_tasks where idea_id = old.id));
  end if;

  if cardinality(v_tasks) > 0 then
    v_rows := v_rows || jsonb_build_object(
      'workspace_tasks', (select jsonb_agg(to_jsonb(x)) from public.workspace_tasks x where x.id = any (v_tasks)),
      'task_dependencies', (select jsonb_agg(to_jsonb(x)) from public.task_dependencies x
        where x.blocking_task_id = any (v_tasks) or x.blocked_task_id = any (v_tasks)),
      'task_blocker_mentions', (select jsonb_agg(to_jsonb(x)) from public.task_blocker_mentions x
        join public.task_blockers b on b.id = x.blocker_id where b.task_id = any (v_tasks)),
      'todos', (select jsonb_agg(jsonb_build_object('id', id, 'task_id', task_id))
        from public.daily_todos where task_id = any (v_tasks)),
      'task_files', (select jsonb_agg(jsonb_build_object('id', id, 'task_id', task_id))
        from public.workspace_resources where task_id = any (v_tasks)));
    foreach v_table in array array['task_collaborators', 'task_notes', 'task_blockers',
      'task_development', 'private_notes', 'time_blocks'] loop
      execute format(
        'select $1 || jsonb_build_object(%L, (select jsonb_agg(to_jsonb(x)) from public.%I x where x.task_id = any ($2)))',
        v_table, v_table) into v_rows using v_rows, v_tasks;
    end loop;
  end if;

  insert into public.trash (workspace_id, kind, item_id, title, task_count, batch, deleted_by, rows)
    values (old.workspace_id, v_kind, old.id, coalesce(v_title, 'Untitled'),
      case when v_kind = 'goal' then cardinality(v_tasks) else 0 end,
      txid_current(), auth.uid(), jsonb_strip_nulls(v_rows));
  return old;
end;
$$;
revoke all on function public.keep_in_trash() from public, anon, authenticated;

-- "zz": after the triggers that refuse a delete.
drop trigger if exists trg_zz_keep_in_trash on public.goals;
create trigger trg_zz_keep_in_trash before delete on public.goals
  for each row execute function public.keep_in_trash('goal');
drop trigger if exists trg_zz_keep_in_trash on public.projects;
create trigger trg_zz_keep_in_trash before delete on public.projects
  for each row execute function public.keep_in_trash('project');
drop trigger if exists trg_zz_keep_in_trash on public.workspace_tasks;
create trigger trg_zz_keep_in_trash before delete on public.workspace_tasks
  for each row execute function public.keep_in_trash('task');
drop trigger if exists trg_zz_keep_in_trash on public.ideas;
create trigger trg_zz_keep_in_trash before delete on public.ideas
  for each row execute function public.keep_in_trash('idea');

-- ── files on a task ─────────────────────────────────────────────────────────
alter table public.workspace_resources
  add column if not exists task_id uuid references public.workspace_tasks (id) on delete set null;
create index if not exists workspace_resources_task_idx on public.workspace_resources (task_id)
  where task_id is not null;

create or replace function public.guard_file_task()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if new.task_id is not null and not exists (
    select 1 from public.workspace_tasks where id = new.task_id and workspace_id = new.workspace_id
  ) then
    raise exception 'this task is not in this workspace' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function public.guard_file_task() from public, anon, authenticated;
drop trigger if exists trg_workspace_resources_guard_task on public.workspace_resources;
create trigger trg_workspace_resources_guard_task
  before insert or update of task_id on public.workspace_resources
  for each row execute function public.guard_file_task();

-- Puts saved rows back, leaving out what can no longer be: a person who is gone,
-- a parent deleted since.
create or replace function public.put_rows_back(p_table text, p_rows jsonb)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  if p_rows is null or jsonb_array_length(p_rows) = 0 then return; end if;
  execute format(
    'insert into public.%I select * from jsonb_populate_recordset(null::public.%I, $1) on conflict do nothing',
    p_table, p_table) using p_rows;
end;
$$;
revoke all on function public.put_rows_back(text, jsonb) from public, anon, authenticated;

create or replace function public.restore_from_trash(p_item_id uuid)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_found public.trash%rowtype;
  v_item public.trash%rowtype;
  v_tasks jsonb := '[]';
  v_rows jsonb := '{}';
  v_key text;
  v_ids uuid[];
begin
  select * into v_found from public.trash where item_id = p_item_id
    order by deleted_at desc limit 1 for update;
  if not found or not public.can_restore_from_trash(v_found.workspace_id, v_found.kind, v_found.deleted_by) then
    raise exception 'this is no longer in the trash' using errcode = 'P0002';
  end if;

  -- Nobody is told again about things that happened before.
  perform set_config('ontask.restoring', 'on', true);

  for v_item in
    select * from public.trash
    where batch = v_found.batch and workspace_id = v_found.workspace_id
      and public.can_restore_from_trash(workspace_id, kind, deleted_by)
    for update
  loop
    for v_key in select jsonb_object_keys(v_item.rows) loop
      v_rows := jsonb_set(v_rows, array[v_key],
        coalesce(v_rows -> v_key, '[]') || (v_item.rows -> v_key));
    end loop;
  end loop;

  perform public.put_rows_back('ideas', v_rows -> 'ideas');
  perform public.put_rows_back('projects', v_rows -> 'projects');
  perform public.put_rows_back('goals', (
    select jsonb_agg(g || jsonb_build_object(
      'idea_id', (select id from public.ideas where id = (g ->> 'idea_id')::uuid),
      'project_id', (select id from public.projects where id = (g ->> 'project_id')::uuid)))
    from jsonb_array_elements(v_rows -> 'goals') g));

  select coalesce(jsonb_agg(t || jsonb_build_object(
      'goal_id', (select id from public.goals where id = (t ->> 'goal_id')::uuid),
      'idea_id', (select id from public.ideas where id = (t ->> 'idea_id')::uuid),
      'assigned_to', (select user_id from public.workspace_members
        where workspace_id = v_found.workspace_id and user_id = (t ->> 'assigned_to')::uuid),
      -- Its timer stopped when it was deleted.
      'status', case when t ->> 'status' = 'working' then 'paused' else t ->> 'status' end,
      'started_at', null)), '[]')
    into v_tasks from jsonb_array_elements(v_rows -> 'workspace_tasks') t;
  -- Parents before their subtasks.
  perform public.put_rows_back('workspace_tasks',
    (select jsonb_agg(t) from jsonb_array_elements(v_tasks) t where t ->> 'parent_task_id' is null));
  perform public.put_rows_back('workspace_tasks', (
    select jsonb_agg(t || jsonb_build_object('parent_task_id',
      (select id from public.workspace_tasks where id = (t ->> 'parent_task_id')::uuid)))
    from jsonb_array_elements(v_tasks) t where t ->> 'parent_task_id' is not null));
  select array_agg((value #>> '{}')::uuid) into v_ids from jsonb_array_elements(v_rows -> 'children');
  update public.workspace_tasks set parent_task_id = p_item_id
    where id = any (v_ids) and parent_task_id is null and workspace_id = v_found.workspace_id
      and exists (select 1 from public.workspace_tasks where id = p_item_id);

  foreach v_key in array array['idea_credits', 'goal_repositories', 'task_notes', 'task_blockers',
    'task_development', 'project_posts', 'project_approvals'] loop
    perform public.put_rows_back(v_key, v_rows -> v_key);
  end loop;
  perform public.put_rows_back('task_collaborators', (
    select jsonb_agg(c || jsonb_build_object(
      'participation_status', case when c ->> 'participation_status' = 'working' then 'paused' else c ->> 'participation_status' end,
      'started_at', null))
    from jsonb_array_elements(v_rows -> 'task_collaborators') c
    where c ->> 'removed_at' is not null
      or public.is_workspace_member(v_found.workspace_id, (c ->> 'user_id')::uuid)));
  perform public.put_rows_back('task_blocker_mentions', v_rows -> 'task_blocker_mentions');
  -- Both ends have to be back.
  perform public.put_rows_back('task_dependencies', (
    select jsonb_agg(d || jsonb_build_object('goal_id', (select id from public.goals where id = (d ->> 'goal_id')::uuid)))
    from jsonb_array_elements(v_rows -> 'task_dependencies') d
    where exists (select 1 from public.workspace_tasks where id = (d ->> 'blocking_task_id')::uuid)
      and exists (select 1 from public.workspace_tasks where id = (d ->> 'blocked_task_id')::uuid)));
  foreach v_key in array array['private_notes', 'time_blocks', 'project_members'] loop
    perform public.put_rows_back(v_key, (
      select jsonb_agg(x) from jsonb_array_elements(v_rows -> v_key) x
      where public.is_workspace_member(v_found.workspace_id, (x ->> 'user_id')::uuid)));
  end loop;
  perform public.put_rows_back('project_clients', (
    select jsonb_agg(x) from jsonb_array_elements(v_rows -> 'project_clients') x
    join public.profiles p on p.id = (x ->> 'user_id')::uuid and p.deleted_at is null));

  -- What only pointed at it.
  select array_agg((value #>> '{}')::uuid) into v_ids from jsonb_array_elements(v_rows -> 'goals_of_project');
  update public.goals set project_id = p_item_id where id = any (v_ids) and project_id is null;
  select array_agg((value #>> '{}')::uuid) into v_ids from jsonb_array_elements(v_rows -> 'goals_of_idea');
  update public.goals set idea_id = p_item_id where id = any (v_ids) and idea_id is null;
  select array_agg((value #>> '{}')::uuid) into v_ids from jsonb_array_elements(v_rows -> 'tasks_of_idea');
  update public.workspace_tasks set idea_id = p_item_id where id = any (v_ids) and idea_id is null;
  select array_agg((value #>> '{}')::uuid) into v_ids from jsonb_array_elements(v_rows -> 'files');
  update public.workspace_resources r
    set goal_id = case when v_found.kind = 'goal' then p_item_id else goal_id end,
        project_id = case when v_found.kind = 'project' then p_item_id else project_id end
    where id = any (v_ids);
  update public.daily_todos d set task_id = (x ->> 'task_id')::uuid
    from jsonb_array_elements(v_rows -> 'todos') x
    where d.id = (x ->> 'id')::uuid and d.task_id is null;
  update public.workspace_resources r set task_id = (x ->> 'task_id')::uuid
    from jsonb_array_elements(v_rows -> 'task_files') x
    where r.id = (x ->> 'id')::uuid and r.task_id is null;

  delete from public.trash
    where batch = v_found.batch and workspace_id = v_found.workspace_id
      and public.can_restore_from_trash(workspace_id, kind, deleted_by);
  perform public.note_workspace_change(v_found.workspace_id, 'restored', v_found.kind, v_found.title);
  perform set_config('ontask.restoring', '', true);
  return jsonb_build_object('kind', v_found.kind, 'title', v_found.title);
end;
$$;
revoke all on function public.restore_from_trash(uuid) from public, anon;
grant execute on function public.restore_from_trash(uuid) to authenticated, service_role;

-- While rows are put back, the triggers that greet a new one stay quiet: no
-- "created" in Activity, no notifications, no Slack, nothing renumbered.
do $$
declare
  v_trigger record;
begin
  for v_trigger in
    select t.tgname, t.tgrelid::regclass as rel, pg_get_triggerdef(t.oid) as def
    from pg_trigger t
    where not t.tgisinternal and t.tgtype & 4 = 4 and t.tgqual is null
      and t.tgrelid in (
        'public.goals'::regclass, 'public.projects'::regclass, 'public.ideas'::regclass,
        'public.workspace_tasks'::regclass, 'public.task_collaborators'::regclass,
        'public.task_notes'::regclass, 'public.task_dependencies'::regclass,
        'public.task_development'::regclass, 'public.project_members'::regclass,
        'public.project_posts'::regclass)
      and t.tgname <> 'trg_workspace_tasks_due_alerts_insert'
  loop
    execute format('drop trigger %I on %s', v_trigger.tgname, v_trigger.rel);
    execute replace(v_trigger.def, ' EXECUTE FUNCTION ',
      ' WHEN (current_setting(''ontask.restoring'', true) is distinct from ''on'') EXECUTE FUNCTION ');
  end loop;
end;
$$;

select cron.unschedule(jobid) from cron.job where jobname = 'empty-trash';
select cron.schedule('empty-trash', '17 3 * * *',
  $cron$ delete from public.trash where deleted_at < now() - interval '30 days' $cron$);

-- ── what was changed, by whom ───────────────────────────────────────────────
-- For the Owner and Admins: people, rights, settings, connections, deletions.
create table if not exists public.workspace_changes (
  id bigint generated always as identity primary key,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  actor_id uuid references public.profiles (id) on delete set null,
  action text not null,
  subject text not null,
  detail text,
  created_at timestamptz not null default now()
);
create index if not exists workspace_changes_idx on public.workspace_changes (workspace_id, created_at desc);
create index if not exists workspace_changes_actor_idx on public.workspace_changes (actor_id);
alter table public.workspace_changes enable row level security;
revoke all on public.workspace_changes from anon, authenticated;
grant select on public.workspace_changes to authenticated;
drop policy if exists "workspace_changes_select_admin" on public.workspace_changes;
create policy "workspace_changes_select_admin" on public.workspace_changes for select to authenticated
  using (public.is_workspace_admin(workspace_id));

create or replace function public.note_workspace_change(p_workspace_id uuid, p_action text, p_subject text, p_detail text)
returns void
language sql security definer set search_path = public
as $$
  insert into public.workspace_changes (workspace_id, actor_id, action, subject, detail)
  select w.id, auth.uid(), p_action, p_subject, left(p_detail, 300)
  from public.workspaces w where w.id = p_workspace_id and w.type = 'shared';
$$;
revoke all on function public.note_workspace_change(uuid, text, text, text) from public, anon, authenticated;

create or replace function public.record_workspace_change()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_new jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) else '{}'::jsonb end;
  v_old jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) else '{}'::jsonb end;
  v_row jsonb := case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end;
  v_workspace uuid := (v_row ->> 'workspace_id')::uuid;
  v_who text;
  v_changed text;
begin
  if tg_table_name = 'workspaces' then
    select string_agg(replace(n.key, '_', ' '), ', ' order by n.key) into v_changed
      from jsonb_each(v_new) n
      where n.value is distinct from v_old -> n.key
        and n.key not in ('updated_at', 'owner_id', 'slug', 'member_permissions', 'daily_reports_enabled_since', 'weekly_report_enabled_since', 'events_featured_event_id');
    if v_new ->> 'owner_id' is distinct from v_old ->> 'owner_id' then
      perform public.note_workspace_change(new.id, 'handed over', 'workspace', public.chat_name((v_new ->> 'owner_id')::uuid));
    end if;
    if v_new -> 'member_permissions' is distinct from v_old -> 'member_permissions' then
      perform public.note_workspace_change(new.id, 'changed', 'what Members may do', null);
    end if;
    if v_changed is not null then
      perform public.note_workspace_change(new.id, 'changed', 'settings', v_changed);
    end if;
    return null;
  end if;

  if tg_table_name = 'trash' then
    perform public.note_workspace_change(v_workspace, 'deleted', v_row ->> 'kind', v_row ->> 'title');
  elsif tg_table_name = 'workspace_members' then
    v_who := public.chat_name((v_row ->> 'user_id')::uuid);
    if tg_op = 'UPDATE' then
      if v_new ->> 'role' = v_old ->> 'role' then return null; end if;
      perform public.note_workspace_change(v_workspace, 'changed', 'role', v_who || ': ' || (v_old ->> 'role') || ' to ' || (v_new ->> 'role'));
    else
      perform public.note_workspace_change(v_workspace, case tg_op when 'INSERT' then 'added' else 'removed' end, 'member', v_who);
    end if;
  elsif tg_table_name = 'workspace_member_permissions' then
    perform public.note_workspace_change(v_workspace, 'changed', 'rights of one person', public.chat_name((v_row ->> 'user_id')::uuid));
  elsif tg_table_name = 'workspace_invitations' then
    perform public.note_workspace_change(v_workspace, case tg_op when 'INSERT' then 'sent' else 'withdrew' end, 'invitation', v_row ->> 'invited_email');
  else
    perform public.note_workspace_change(v_workspace, case tg_op when 'INSERT' then 'connected' else 'disconnected' end,
      case tg_table_name when 'workspace_slack_connections' then 'Slack' else 'GitHub' end,
      coalesce(v_row ->> 'slack_team_name', v_row ->> 'account_login'));
  end if;
  return null;
end;
$$;
revoke all on function public.record_workspace_change() from public, anon, authenticated;

create trigger trg_record_change after update on public.workspaces
  for each row execute function public.record_workspace_change();
create trigger trg_record_change after insert on public.trash
  for each row execute function public.record_workspace_change();
create trigger trg_record_change after insert or delete or update of role on public.workspace_members
  for each row execute function public.record_workspace_change();
create trigger trg_record_change after insert or delete or update of allowed on public.workspace_member_permissions
  for each row execute function public.record_workspace_change();
create trigger trg_record_change after insert or delete on public.workspace_invitations
  for each row execute function public.record_workspace_change();
create trigger trg_record_change after insert or delete on public.workspace_slack_connections
  for each row execute function public.record_workspace_change();
create trigger trg_record_change after insert or delete on public.workspace_github_connections
  for each row execute function public.record_workspace_change();

-- ── everybody on a task hears about it ──────────────────────────────────────
CREATE OR REPLACE FUNCTION public.notify_from_task_event()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_recipient uuid;
  v_task_title text;
  v_actor_name text;
begin
  if new.event_type in ('assigned', 'reassigned') then
    -- Everybody the task was given to who was not on it already.
    insert into public.notifications (user_id, workspace_id, event_id, goal_id, notification_type, entity_type, entity_id, title, body, actor_id)
    select person.id, new.workspace_id, new.id, new.goal_id, new.event_type, 'task', new.task_id,
      'You were assigned a task', coalesce(new.metadata->>'title', 'A task'), new.actor_id
    from (
      select value::uuid as id from jsonb_array_elements_text(coalesce(new.metadata->'to_user_ids', '[]'))
      union
      select nullif(new.metadata->>'to_user_id', '')::uuid
    ) person
    where person.id is not null and person.id <> new.actor_id
      and not coalesce(new.metadata->'from_user_ids', '[]') ? person.id::text
      and public.is_workspace_member(new.workspace_id, person.id);

  elsif new.event_type in ('task_unblocked', 'note_added') then
    insert into public.notifications (user_id, workspace_id, event_id, goal_id, notification_type, entity_type, entity_id, title, body, actor_id)
    select person.id, new.workspace_id, new.id, new.goal_id, new.event_type, 'task', new.task_id,
      case new.event_type when 'task_unblocked' then 'You can start this now'
        else 'New note on a task you''re assigned to' end,
      t.title, new.actor_id
    from public.workspace_tasks t
    cross join lateral (
      select t.assigned_to as id
      union
      select c.user_id from public.task_collaborators c
        where c.task_id = t.id and c.removed_at is null
          and (new.event_type = 'note_added' or c.participation_status <> 'completed')
    ) person
    where t.id = new.task_id and person.id is not null and person.id <> new.actor_id
      -- Somebody mentioned in the note is told that instead.
      and not coalesce(new.metadata->'mentions', '[]') ? person.id::text
      and public.is_workspace_member(new.workspace_id, person.id);

  elsif new.event_type = 'completed' then
    select created_by, title into v_recipient, v_task_title from public.workspace_tasks where id = new.task_id;
    if v_recipient is not null and v_recipient <> new.actor_id then
      insert into public.notifications (user_id, workspace_id, event_id, goal_id, notification_type, entity_type, entity_id, title, body, actor_id)
      values (v_recipient, new.workspace_id, new.id, new.goal_id, 'completed', 'task', new.task_id,
        'A task you created was completed', coalesce(v_task_title, 'A task'), new.actor_id);
    end if;

  elsif new.event_type = 'reopened' then
    select created_by, title into v_recipient, v_task_title from public.workspace_tasks where id = new.task_id;
    if v_recipient is not null and v_recipient <> new.actor_id then
      insert into public.notifications (user_id, workspace_id, event_id, goal_id, notification_type, entity_type, entity_id, title, body, actor_id)
      values (v_recipient, new.workspace_id, new.id, new.goal_id, 'reopened', 'task', new.task_id,
        'A task you created was reopened', coalesce(v_task_title, 'A task'), new.actor_id);
    end if;

  elsif new.event_type = 'goal_completed' then
    insert into public.notifications (user_id, workspace_id, event_id, goal_id, notification_type, entity_type, entity_id, title, body, actor_id)
    select wm.user_id, new.workspace_id, new.id, new.goal_id, 'goal_completed', 'goal', new.goal_id,
      'A goal was completed', coalesce(new.metadata->>'name', 'A goal'), new.actor_id
    from public.workspace_members wm
    where wm.workspace_id = new.workspace_id and wm.user_id <> new.actor_id;

  elsif new.event_type = 'invitation_accepted' then
    select invited_by into v_recipient from public.workspace_invitations
      where workspace_id = new.workspace_id
        and lower(invited_email) = lower(new.metadata->>'invited_email')
      order by created_at desc limit 1;
    if v_recipient is not null and v_recipient <> new.actor_id then
      insert into public.notifications (user_id, workspace_id, event_id, goal_id, notification_type, entity_type, entity_id, title, body, actor_id)
      values (v_recipient, new.workspace_id, new.id, null, 'invitation_accepted', 'workspace', null,
        'Your invitation was accepted', new.metadata->>'invited_email', new.actor_id);
    end if;

  elsif new.event_type = 'invitation_rejected' then
    select invited_by into v_recipient from public.workspace_invitations
      where workspace_id = new.workspace_id
        and lower(invited_email) = lower(new.metadata->>'invited_email')
      order by created_at desc limit 1;
    if v_recipient is not null and v_recipient <> new.actor_id then
      insert into public.notifications (user_id, workspace_id, event_id, goal_id, notification_type, entity_type, entity_id, title, body, actor_id)
      values (v_recipient, new.workspace_id, new.id, null, 'invitation_rejected', 'workspace', null,
        'Your invitation was declined', new.metadata->>'invited_email', new.actor_id);
    end if;

  elsif new.event_type = 'member_joined' then
    insert into public.notifications (user_id, workspace_id, event_id, goal_id, notification_type, entity_type, entity_id, title, body, actor_id)
    select wm.user_id, new.workspace_id, new.id, null, 'member_joined', 'workspace', null,
      'Someone joined the workspace', new.metadata->>'display_name', new.actor_id
    from public.workspace_members wm
    where wm.workspace_id = new.workspace_id and wm.user_id <> new.actor_id;

  elsif new.event_type = 'member_removed' then
    insert into public.notifications (user_id, workspace_id, event_id, goal_id, notification_type, entity_type, entity_id, title, body, actor_id)
    select wm.user_id, new.workspace_id, new.id, null, 'member_removed', 'workspace', null,
      'A member left the workspace', new.metadata->>'removed_display_name', new.actor_id
    from public.workspace_members wm
    where wm.workspace_id = new.workspace_id and wm.user_id <> new.actor_id;

  -- The Owner or an Admin stopped someone else's running timer
  -- (emergency_stop_workspace_task). The recipient is the person whose timer it
  -- was, never whoever stopped it.
  elsif new.event_type = 'paused' and new.metadata->>'reason' = 'emergency_stop' then
    v_recipient := nullif(new.metadata->>'stopped_user_id', '')::uuid;
    if v_recipient is not null and v_recipient <> new.actor_id then
      select coalesce(nullif(btrim(full_name), ''), email, 'Someone') into v_actor_name
        from public.profiles where id = new.actor_id;
      insert into public.notifications (user_id, workspace_id, event_id, goal_id, notification_type, entity_type, entity_id, title, body, actor_id)
      values (v_recipient, new.workspace_id, new.id, new.goal_id, 'timer_stopped', 'task', new.task_id,
        coalesce(v_actor_name, 'Someone') || ' stopped your timer', coalesce(new.metadata->>'title', 'A task'), new.actor_id);
    end if;

  -- Someone was asked, by name, to help unblock a task. Title carries who asked
  -- (the notification list is otherwise anonymous); the body is the task and the
  -- reason, one per line.
  elsif new.event_type = 'task_blocker_mention' then
    v_recipient := nullif(new.metadata->>'mentioned_user_id', '')::uuid;
    if v_recipient is not null
       and v_recipient <> new.actor_id
       and public.is_workspace_member(new.workspace_id, v_recipient) then
      select coalesce(nullif(btrim(full_name), ''), email, 'Someone') into v_actor_name
        from public.profiles where id = new.actor_id;
      insert into public.notifications (user_id, workspace_id, event_id, goal_id, notification_type, entity_type, entity_id, title, body, actor_id)
      values (v_recipient, new.workspace_id, new.id, new.goal_id, 'blocker_mention', 'task', new.task_id,
        coalesce(v_actor_name, 'Someone') || ' mentioned you in a blocker',
        coalesce(new.metadata->>'title', 'A task') || E'\n' || coalesce(new.metadata->>'reason', ''),
        new.actor_id)
      on conflict do nothing;
    end if;

  elsif new.event_type = 'task_blocker_resolved' then
    v_recipient := nullif(new.metadata->>'assignee_id', '')::uuid;
    if v_recipient is not null
       and v_recipient <> new.actor_id
       and public.is_workspace_member(new.workspace_id, v_recipient) then
      select coalesce(nullif(btrim(full_name), ''), email, 'Someone') into v_actor_name
        from public.profiles where id = new.actor_id;
      insert into public.notifications (user_id, workspace_id, event_id, goal_id, notification_type, entity_type, entity_id, title, body, actor_id)
      values (v_recipient, new.workspace_id, new.id, new.goal_id, 'blocker_resolved', 'task', new.task_id,
        coalesce(v_actor_name, 'Someone') || ' resolved a blocker on your task',
        coalesce(new.metadata->>'title', 'A task') || E'\n'
          || coalesce(nullif(new.metadata->>'resolution_note', ''), 'Ready to start again.'),
        new.actor_id)
      on conflict do nothing;
    end if;

  -- The person whose role changed is told; everybody else reads it in Activity.
  elsif new.event_type in ('member_role_changed', 'ownership_transferred') then
    v_recipient := nullif(new.metadata->>'member_user_id', '')::uuid;
    if v_recipient is not null and v_recipient <> new.actor_id then
      select coalesce(nullif(btrim(full_name), ''), email, 'Someone') into v_actor_name
        from public.profiles where id = new.actor_id;
      insert into public.notifications (user_id, workspace_id, event_id, goal_id, notification_type, entity_type, entity_id, title, body, actor_id)
      select v_recipient, w.id, new.id, null,
        case when new.event_type = 'ownership_transferred' then 'ownership_received' else 'role_changed' end,
        'workspace', null,
        case
          when new.event_type = 'ownership_transferred' then 'You are now the Owner of ' || w.name
          when new.metadata->>'to_role' = 'admin' then 'You are now an Admin of ' || w.name
          else 'You are no longer an Admin of ' || w.name
        end,
        case when new.event_type = 'ownership_transferred'
          then coalesce(v_actor_name, 'Someone') || ' handed the workspace over to you'
          else 'Changed by ' || coalesce(v_actor_name, 'someone')
        end,
        new.actor_id
      from public.workspaces w where w.id = new.workspace_id;
    end if;
  end if;

  return new;
end;
$function$;
