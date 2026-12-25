-- Team access: Admins, what Members may do, job titles, handing over.
--
-- A workspace has one Owner, any number of Admins, and Members. Owner and
-- Admins may do everything in the permissions list; for Members the workspace
-- has a setting per permission, and one person can have an exception to it.
--
-- workspace_role() and has_workspace_permission() are the only two places that
-- decide. Policies, triggers and functions ask them. lib/access.ts repeats the
-- same rules in the browser, so a button hides when the database would refuse;
-- keep the two in step.
--
-- Nothing changes for an existing workspace: the starting settings are what a
-- Member could do before.
--
-- Needs 20261226120000_membership_gaps.sql.

-- ── what is stored ──────────────────────────────────────────────────────────
alter table public.workspace_members drop constraint if exists workspace_members_role_check;
alter table public.workspace_members
  add constraint workspace_members_role_check check (role in ('owner', 'admin', 'member'));

-- What somebody does here, in their own words ("Software Engineer").
alter table public.workspace_members add column if not exists job_title text;
alter table public.workspace_members drop constraint if exists workspace_members_job_title_check;
alter table public.workspace_members add constraint workspace_members_job_title_check check (
  job_title is null
  or (char_length(job_title) between 1 and 60 and job_title = btrim(job_title))
);

-- What Members may do. 'create_events' is not in here: it is the older
-- events_members_can_create column, which keeps its value.
alter table public.workspaces add column if not exists member_permissions text[] not null
  default '{manage_goals,assign_others,edit_others_tasks}';
alter table public.workspaces drop constraint if exists workspaces_member_permissions_check;
alter table public.workspaces add constraint workspaces_member_permissions_check check (
  member_permissions <@ array[
    'invite_members', 'manage_goals', 'assign_others', 'edit_others_tasks',
    'delete_others_work', 'manage_library'
  ]
);

-- One person, one permission, not the team's setting.
create table if not exists public.workspace_member_permissions (
  workspace_id uuid not null,
  user_id uuid not null,
  permission text not null check (permission in (
    'invite_members', 'manage_goals', 'assign_others', 'edit_others_tasks',
    'delete_others_work', 'manage_library', 'create_events'
  )),
  allowed boolean not null,
  set_by uuid references public.profiles(id) on delete set null,
  set_at timestamptz not null default now(),
  primary key (workspace_id, user_id, permission),
  foreign key (workspace_id, user_id)
    references public.workspace_members (workspace_id, user_id) on delete cascade
);
create index if not exists workspace_member_permissions_set_by_idx
  on public.workspace_member_permissions (set_by);
alter table public.workspace_member_permissions enable row level security;

alter table public.workspace_invitations
  add column if not exists role text not null default 'member';
alter table public.workspace_invitations drop constraint if exists workspace_invitations_role_check;
alter table public.workspace_invitations
  add constraint workspace_invitations_role_check check (role in ('member', 'admin'));

-- ── who may do what ─────────────────────────────────────────────────────────
-- The caller's role, or null for somebody who is not in the workspace.
create or replace function public.workspace_role(p_workspace_id uuid)
returns text
language sql stable security definer set search_path = public
as $$
  select role from public.workspace_members
  where workspace_id = p_workspace_id and user_id = auth.uid();
$$;

create or replace function public.is_workspace_admin(p_workspace_id uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select coalesce(public.workspace_role(p_workspace_id) in ('owner', 'admin'), false);
$$;

-- For anybody, so for other functions only: a Member's exceptions are between
-- them, the Owner and the Admins.
create or replace function public.workspace_permission_for(
  p_workspace_id uuid, p_user_id uuid, p_permission text
)
returns boolean
language sql stable security definer set search_path = public
as $$
  select coalesce((
    select m.role in ('owner', 'admin')
      or coalesce(x.allowed, case p_permission
        when 'create_events' then w.events_members_can_create
        else p_permission = any (w.member_permissions)
      end)
    from public.workspace_members m
    join public.workspaces w on w.id = m.workspace_id
    left join public.workspace_member_permissions x
      on x.workspace_id = m.workspace_id and x.user_id = m.user_id
      and x.permission = p_permission
    where m.workspace_id = p_workspace_id and m.user_id = p_user_id
  ), false);
$$;

create or replace function public.has_workspace_permission(p_workspace_id uuid, p_permission text)
returns boolean
language sql stable security definer set search_path = public
as $$
  select public.workspace_permission_for(p_workspace_id, auth.uid(), p_permission);
$$;

-- A task the caller made, is on, or that nobody is on is theirs to change.
create or replace function public.can_edit_workspace_task(p_task_id uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.workspace_tasks t
    where t.id = p_task_id
      and public.is_workspace_member(t.workspace_id, auth.uid())
      and (
        t.created_by = auth.uid()
        or public.has_workspace_permission(t.workspace_id, 'edit_others_tasks')
        or public.is_workspace_task_collaborator(t.id, auth.uid())
      )
  );
$$;

revoke all on function public.workspace_role(uuid) from public, anon;
revoke all on function public.is_workspace_admin(uuid) from public, anon;
revoke all on function public.has_workspace_permission(uuid, text) from public, anon;
grant execute on function public.workspace_role(uuid) to authenticated;
grant execute on function public.is_workspace_admin(uuid) to authenticated;
grant execute on function public.has_workspace_permission(uuid, text) to authenticated;
revoke all on function public.workspace_permission_for(uuid, uuid, text)
  from public, anon, authenticated;
revoke all on function public.can_edit_workspace_task(uuid) from public, anon, authenticated;

-- ── members ─────────────────────────────────────────────────────────────────
drop policy if exists "workspace_member_permissions_select" on public.workspace_member_permissions;
create policy "workspace_member_permissions_select" on public.workspace_member_permissions
  for select using (
    user_id = (select auth.uid()) or public.is_workspace_admin(workspace_id)
  );
revoke all on public.workspace_member_permissions from anon, authenticated;
grant select on public.workspace_member_permissions to authenticated;

-- Leave, or remove somebody below you. The Owner's row never goes.
drop policy if exists "workspace_members_delete_self_or_owner" on public.workspace_members;
create policy "workspace_members_delete_self_or_owner" on public.workspace_members
  for delete using (
    role <> 'owner'
    and not public.is_personal_workspace(workspace_id)
    and (
      user_id = (select auth.uid())
      or public.workspace_role(workspace_id) = 'owner'
      or (role = 'member' and public.workspace_role(workspace_id) = 'admin')
    )
  );

-- Availability and job title: your own, or of somebody below you. The role is
-- not among the columns that can be written.
drop policy if exists "workspace_members_update_availability_self_or_owner" on public.workspace_members;
create policy "workspace_members_update_availability_self_or_owner" on public.workspace_members
  for update using (
    user_id = (select auth.uid())
    or public.workspace_role(workspace_id) = 'owner'
    or (role = 'member' and public.workspace_role(workspace_id) = 'admin')
  );
grant update (job_title) on public.workspace_members to authenticated;

-- ── the workspace itself ────────────────────────────────────────────────────
-- Everything on the Settings page. owner_id, type, slug and member_permissions
-- are not in the list: they change through functions, or not at all.
drop policy if exists "workspaces_update_owner" on public.workspaces;
drop policy if exists "workspaces_update_admin" on public.workspaces;
create policy "workspaces_update_admin" on public.workspaces
  for update using (public.is_workspace_admin(id));
revoke update on public.workspaces from anon, authenticated;
grant update (
  name, description, timezone, accent, report_time,
  daily_reports_enabled, development_enabled,
  events_enabled, events_overview_enabled, events_countdown_enabled,
  events_notifications_enabled, events_members_can_create,
  events_featured_event_id
) on public.workspaces to authenticated;

-- ── invitations ─────────────────────────────────────────────────────────────
-- Whoever may invite sees what became of the invitations, and can cancel or
-- clear them. Only the Owner deals in Admins.
drop policy if exists "workspace_invitations_select" on public.workspace_invitations;
create policy "workspace_invitations_select" on public.workspace_invitations
  for select using (
    (status = 'pending' and public.is_workspace_member(workspace_id))
    or public.has_workspace_permission(workspace_id, 'invite_members')
    or invited_user_id = (select auth.uid())
    or lower(invited_email) = lower(coalesce((select auth.jwt()) ->> 'email', ''))
  );

drop policy if exists "workspace_invitations_insert_owner" on public.workspace_invitations;
create policy "workspace_invitations_insert_owner" on public.workspace_invitations
  for insert with check (
    invited_by = (select auth.uid())
    and status = 'pending'
    and public.has_workspace_permission(workspace_id, 'invite_members')
    and (role = 'member' or public.workspace_role(workspace_id) = 'owner')
  );

drop policy if exists "workspace_invitations_update_owner" on public.workspace_invitations;
create policy "workspace_invitations_update_owner" on public.workspace_invitations
  for update using (
    public.has_workspace_permission(workspace_id, 'invite_members')
    and (role = 'member' or public.workspace_role(workspace_id) = 'owner')
  )
  with check (status = 'cancelled');

drop policy if exists "workspace_invitations_delete_owner" on public.workspace_invitations;
create policy "workspace_invitations_delete_owner" on public.workspace_invitations
  for delete using (
    status <> 'pending'
    and public.has_workspace_permission(workspace_id, 'invite_members')
    and (role = 'member' or public.workspace_role(workspace_id) = 'owner')
  );

-- The role now comes from the invitation; the rest is as 0016 had it.
create or replace function public.accept_workspace_invitation(p_invitation_id uuid)
returns public.workspace_invitations
language plpgsql security definer set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
  v_invitation public.workspace_invitations%rowtype;
  v_display_name text;
begin
  if v_user_id is null then
    raise exception 'not authenticated';
  end if;

  select * into v_invitation from public.workspace_invitations
    where id = p_invitation_id
    for update;

  if not found then
    raise exception 'invitation not found';
  end if;

  if v_invitation.invited_user_id is distinct from v_user_id
     and lower(v_invitation.invited_email) is distinct from v_email then
    raise exception 'this invitation is not addressed to you';
  end if;

  if v_invitation.status <> 'pending' then
    raise exception 'this invitation is no longer pending';
  end if;

  if v_invitation.expires_at < now() then
    update public.workspace_invitations
      set status = 'expired'
      where id = p_invitation_id;
    raise exception 'this invitation has expired';
  end if;

  insert into public.workspace_members (workspace_id, user_id, role)
    values (v_invitation.workspace_id, v_user_id, v_invitation.role)
    on conflict (workspace_id, user_id) do nothing;

  update public.workspace_invitations
    set status = 'accepted', responded_at = now(), invited_user_id = v_user_id
    where id = p_invitation_id
    returning * into v_invitation;

  select coalesce(full_name, email, 'Member') into v_display_name
    from public.profiles where id = v_user_id;

  insert into public.task_events (task_id, workspace_id, actor_id, event_type, metadata)
    values (null, v_invitation.workspace_id, v_user_id, 'invitation_accepted',
      jsonb_build_object('invited_email', v_invitation.invited_email));
  insert into public.task_events (task_id, workspace_id, actor_id, event_type, metadata)
    values (null, v_invitation.workspace_id, v_user_id, 'member_joined',
      jsonb_build_object('display_name', coalesce(v_display_name, 'Member')));

  return v_invitation;
end;
$$;

-- ── tasks and Goals ─────────────────────────────────────────────────────────
-- Changing one is checked by triggers rather than by the policies, for two
-- reasons: a refused change is an error instead of "0 rows changed", and the
-- functions that write on somebody's behalf are covered as well.
--
-- On tasks only the first level counts (pg_trigger_depth() = 1): what a change
-- sets off by itself -- the next copy of a repeating task, the assignee list
-- following the main assignee, rows that go with a deleted task -- is not the
-- person's doing. Without a signed-in user (webhooks, scheduled jobs) nothing
-- is checked.

-- The argument names the column that holds the task.
create or replace function public.guard_task_change()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_row jsonb;
begin
  -- The timer functions have their own rules about who may use them.
  if auth.uid() is not null and pg_trigger_depth() = 1
     and coalesce(current_setting('ontask.timer_write', true), '') <> 'on' then
    v_row := case when tg_op = 'INSERT' then to_jsonb(new) else to_jsonb(old) end;
    if not public.can_edit_workspace_task((v_row ->> tg_argv[0])::uuid) then
      raise exception 'not allowed to change this task' using errcode = '42501';
    end if;
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_workspace_tasks_guard_change on public.workspace_tasks;
create trigger trg_workspace_tasks_guard_change
  before update on public.workspace_tasks
  for each row execute function public.guard_task_change('id');

-- What a task waits for is part of that task.
drop trigger if exists trg_task_dependencies_guard_change on public.task_dependencies;
create trigger trg_task_dependencies_guard_change
  before insert or delete on public.task_dependencies
  for each row execute function public.guard_task_change('blocked_task_id');

drop trigger if exists trg_task_development_guard_change on public.task_development;
create trigger trg_task_development_guard_change
  before update of branch_name, completed_cleared_at on public.task_development
  for each row execute function public.guard_task_change('task_id');

-- Who is on a task: yourself, or with the permission anybody.
create or replace function public.guard_task_people()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_me uuid := auth.uid();
  -- set_workspace_task_collaborators() writes the whole list: first the main
  -- person on the task, then whoever goes, then whoever comes.
  v_list boolean := coalesce(current_setting('ontask.skip_assignee_collaborator_sync', true), '') = 'on';
  v_others boolean;
begin
  if v_me is null or pg_trigger_depth() > 1 then
    return new;
  end if;

  if tg_table_name = 'task_collaborators' then
    -- The list names everybody, and this also runs for those who are on the
    -- task already and stay as they are.
    if tg_op = 'INSERT' and exists (
      select 1 from public.task_collaborators
      where task_id = new.task_id and user_id = new.user_id and removed_at is null
    ) then
      return new;
    end if;
    -- For a list this was checked with the main person, below. By now somebody
    -- handing their task over is no longer on it.
    if not v_list and not public.can_edit_workspace_task(new.task_id) then
      raise exception 'not allowed to change this task' using errcode = '42501';
    end if;
    v_others := new.user_id <> v_me;
  elsif tg_op = 'INSERT' then
    v_others := new.assigned_to is not null and new.assigned_to <> v_me;
  elsif v_list then
    -- Each person added or removed is checked above.
    if not public.can_edit_workspace_task(new.id) then
      raise exception 'not allowed to change this task' using errcode = '42501';
    end if;
    return new;
  elsif new.assigned_to is not distinct from old.assigned_to then
    return new;
  else
    v_others := coalesce(old.assigned_to <> v_me, false) or coalesce(new.assigned_to <> v_me, false);
  end if;

  if v_others and not public.has_workspace_permission(new.workspace_id, 'assign_others') then
    raise exception 'not allowed to assign other people' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_workspace_tasks_guard_people on public.workspace_tasks;
create trigger trg_workspace_tasks_guard_people
  before insert or update of assigned_to on public.workspace_tasks
  for each row execute function public.guard_task_people();

drop trigger if exists trg_task_collaborators_guard_people on public.task_collaborators;
create trigger trg_task_collaborators_guard_people
  before insert or update of removed_at on public.task_collaborators
  for each row execute function public.guard_task_people();

-- Goals, and the repository a Goal works in.
create or replace function public.guard_goal_change()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_workspace_id uuid := case when tg_op = 'DELETE' then old.workspace_id else new.workspace_id end;
begin
  if auth.uid() is not null
     and not public.has_workspace_permission(v_workspace_id, 'manage_goals') then
    raise exception 'not allowed to change Goals' using errcode = '42501';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_goals_guard_change on public.goals;
create trigger trg_goals_guard_change
  before insert or update on public.goals
  for each row execute function public.guard_goal_change();

drop trigger if exists trg_goal_repositories_guard_change on public.goal_repositories;
create trigger trg_goal_repositories_guard_change
  before insert or update or delete on public.goal_repositories
  for each row execute function public.guard_goal_change();

revoke all on function public.guard_task_change() from public, anon, authenticated;
revoke all on function public.guard_task_people() from public, anon, authenticated;
revoke all on function public.guard_goal_change() from public, anon, authenticated;

-- ── deleting ────────────────────────────────────────────────────────────────
drop policy if exists "workspace_tasks_delete_authorized" on public.workspace_tasks;
create policy "workspace_tasks_delete_authorized" on public.workspace_tasks
  for delete using (
    public.is_workspace_member(workspace_id)
    and (
      created_by = (select auth.uid())
      or assigned_to = (select auth.uid())
      or public.has_workspace_permission(workspace_id, 'delete_others_work')
    )
  );

drop policy if exists "goals_delete_authorized" on public.goals;
create policy "goals_delete_authorized" on public.goals
  for delete using (
    public.has_workspace_permission(workspace_id, 'manage_goals')
    and (
      created_by = (select auth.uid())
      or public.has_workspace_permission(workspace_id, 'delete_others_work')
    )
  );

drop policy if exists "ideas_delete_authorized" on public.ideas;
create policy "ideas_delete_authorized" on public.ideas
  for delete using (
    public.is_workspace_member(workspace_id)
    and (
      created_by = (select auth.uid())
      or public.has_workspace_permission(workspace_id, 'delete_others_work')
    )
  );

-- Files: the list entry, then the stored file.
create or replace function public.delete_workspace_resource(p_resource_id uuid)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_row public.workspace_resources%rowtype;
begin
  if v_user_id is null then
    raise exception 'not authenticated';
  end if;

  select * into v_row from public.workspace_resources where id = p_resource_id;
  if v_row.id is null then
    raise exception 'resource not found';
  end if;
  if not (
    v_row.uploaded_by = v_user_id and public.is_workspace_member(v_row.workspace_id)
    or public.has_workspace_permission(v_row.workspace_id, 'delete_others_work')
  ) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  delete from public.workspace_resources where id = p_resource_id;

  insert into public.task_events (task_id, workspace_id, goal_id, actor_id, event_type, metadata)
    values (null, v_row.workspace_id, v_row.goal_id, v_user_id, 'resource_deleted',
      jsonb_build_object('file_name', v_row.file_name, 'resource_id', v_row.id));
end;
$$;

drop policy if exists "workspace_resources_update_own_or_owner" on public.workspace_resources;
create policy "workspace_resources_update_own_or_owner" on public.workspace_resources
  for update using (
    public.is_workspace_member(workspace_id)
    and (uploaded_by = (select auth.uid()) or public.is_workspace_admin(workspace_id))
  )
  with check (public.is_workspace_member(workspace_id));

drop policy if exists "workspace_resources_storage_delete" on storage.objects;
create policy "workspace_resources_storage_delete" on storage.objects
  for delete using (
    bucket_id = 'workspace-resources'
    and public.is_workspace_member(((storage.foldername(objects.name))[1])::uuid)
    and (
      objects.owner_id = (select auth.uid())::text
      or public.has_workspace_permission(
        ((storage.foldername(objects.name))[1])::uuid, 'delete_others_work')
    )
  );

-- ── labels, shared views and templates ──────────────────────────────────────
drop policy if exists "workspace_labels_update_owner" on public.workspace_labels;
create policy "workspace_labels_update_owner" on public.workspace_labels
  for update using (public.has_workspace_permission(workspace_id, 'manage_library'));

drop policy if exists "workspace_labels_delete_owner" on public.workspace_labels;
create policy "workspace_labels_delete_owner" on public.workspace_labels
  for delete using (public.has_workspace_permission(workspace_id, 'manage_library'));

drop policy if exists "task_views_delete_own_or_owner" on public.task_views;
create policy "task_views_delete_own_or_owner" on public.task_views
  for delete using (
    created_by = (select auth.uid())
    or (shared and public.has_workspace_permission(workspace_id, 'manage_library'))
  );

create or replace function public.can_manage_task_template(p_workspace_id uuid, p_created_by uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select public.has_workspace_permission(p_workspace_id, 'manage_library')
    or (p_created_by = auth.uid() and public.is_workspace_member(p_workspace_id, auth.uid()));
$$;

-- ── events ──────────────────────────────────────────────────────────────────
create or replace function public.can_create_workspace_events(
  p_workspace_id uuid, p_user_id uuid default auth.uid()
)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.workspaces w
    where w.id = p_workspace_id
      and w.type = 'shared'
      and w.events_enabled
      and public.workspace_permission_for(w.id, p_user_id, 'create_events')
  );
$$;
-- It answers for anybody, which would show one person another's exceptions.
revoke all on function public.can_create_workspace_events(uuid, uuid)
  from public, anon, authenticated;

create or replace function public.can_manage_workspace_event(
  p_event public.workspace_events, p_user_id uuid
)
returns boolean
language sql stable security definer set search_path = public
as $$
  select case p_event.scope
    when 'personal' then
      p_event.created_by = p_user_id
      and public.is_workspace_member(p_event.workspace_id, p_user_id)
    else exists (
      select 1
      from public.workspaces w
      join public.workspace_members m
        on m.workspace_id = w.id and m.user_id = p_user_id
      where w.id = p_event.workspace_id
        and w.events_enabled
        and (
          m.role in ('owner', 'admin')
          or (p_event.created_by = p_user_id
            and public.workspace_permission_for(w.id, p_user_id, 'create_events'))
        )
    )
  end;
$$;

-- ── stopping a timer ────────────────────────────────────────────────────────
create or replace function public.emergency_stop_workspace_task(p_task_id uuid)
returns public.workspace_tasks
language plpgsql security definer set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_task public.workspace_tasks%rowtype;
  v_entry public.task_time_entries%rowtype;
  v_duration int;
  v_total int := 0;
  v_stopped_user uuid;
  v_stopped_name text;
  v_result public.workspace_tasks%rowtype;
begin
  if v_user_id is null then
    raise exception 'not authenticated';
  end if;

  select * into v_task from public.workspace_tasks where id = p_task_id for update;
  if v_task.id is null then
    raise exception 'task not found';
  end if;

  if not public.is_workspace_admin(v_task.workspace_id) then
    raise exception 'only the workspace owner or an admin can emergency-stop a timer'
      using errcode = '42501';
  end if;

  for v_entry in
    select * from public.task_time_entries
    where task_id = p_task_id and task_kind = 'workspace' and ended_at is null
    for update
  loop
    v_duration := greatest(0, extract(epoch from (now() - v_entry.started_at))::int);
    update public.task_time_entries
      set ended_at = now(), duration_seconds = v_duration
      where id = v_entry.id;
    v_total := v_total + v_duration;
    v_stopped_user := v_entry.user_id;
  end loop;

  if v_stopped_user is null and v_task.status <> 'working' then
    raise exception 'this task''s timer is not running';
  end if;

  v_stopped_user := coalesce(v_stopped_user, v_task.assigned_to);
  select coalesce(nullif(full_name, ''), email) into v_stopped_name
    from public.profiles where id = v_stopped_user;

  perform set_config('ontask.timer_write', 'on', true);
  update public.workspace_tasks
    set actual_seconds = actual_seconds + v_total,
        status = case when status = 'working' then 'paused' else status end,
        started_at = null
    where id = p_task_id
    returning * into v_result;

  insert into public.task_events (task_id, workspace_id, goal_id, actor_id, event_type, metadata)
    values (p_task_id, v_task.workspace_id, v_task.goal_id, v_user_id, 'paused',
      jsonb_build_object(
        'title', v_result.title,
        'reason', 'emergency_stop',
        'stopped_user_id', v_stopped_user,
        'stopped_user_name', v_stopped_name
      ));

  return v_result;
end;
$$;

-- ── telling people ──────────────────────────────────────────────────────────
alter table public.task_events drop constraint if exists task_events_event_type_check;
alter table public.task_events add constraint task_events_event_type_check check (
  event_type in (
    'created', 'edited', 'deleted',
    'assigned', 'reassigned', 'unassigned',
    'started', 'paused', 'resumed', 'completed', 'skipped', 'reopened',
    'progress_changed', 'parent_changed', 'reordered',
    'member_invited', 'invitation_accepted', 'invitation_rejected',
    'invitation_cancelled', 'member_joined', 'member_removed',
    'member_role_changed', 'ownership_transferred',
    'goal_created', 'goal_updated', 'goal_completed', 'goal_archived',
    'goal_deleted',
    'goal_task_created', 'goal_subtask_created',
    'dependency_added', 'dependency_removed', 'task_blocked', 'task_unblocked',
    'note_added', 'note_updated', 'note_deleted',
    'resource_uploaded', 'resource_updated', 'resource_deleted',
    'task_blocker_added', 'task_blocker_updated', 'task_blocker_mention',
    'task_blocker_resolved',
    'work_session_started', 'work_session_ended',
    'development_tracking_enabled',
    'development_branch_detected',
    'development_pr_opened',
    'development_pr_closed',
    'development_pr_merged',
    'development_branch_deleted',
    'development_branch_restored',
    'event_created', 'event_updated', 'event_cancelled', 'event_deleted'
  )
);

-- Members write some events from the browser. Never these two: they say who is
-- in charge.
drop policy if exists "task_events_insert_member" on public.task_events;
create policy "task_events_insert_member" on public.task_events
  for insert with check (
    actor_id = (select auth.uid())
    and workspace_id is not null
    and public.is_workspace_member(workspace_id)
    and event_type not in ('member_role_changed', 'ownership_transferred')
  );

alter table public.notifications drop constraint if exists notifications_notification_type_check;
alter table public.notifications add constraint notifications_notification_type_check check (
  notification_type in (
    'assigned', 'reassigned', 'completed', 'reopened', 'task_unblocked',
    'goal_completed', 'invitation_accepted', 'invitation_rejected',
    'member_joined', 'member_removed', 'note_added', 'daily_report_ready',
    'role_changed', 'access_changed', 'ownership_received',
    'timer_stopped', 'blocker_mention', 'blocker_resolved',
    'daily_update_mention',
    'development_branch_detected', 'development_pr_opened',
    'development_pr_merged', 'development_needs_attention',
    'event_reminder', 'personal_event_reminder',
    'event_updated', 'event_cancelled',
    'task_due_reminder', 'task_overdue'
  )
);

create or replace function public.notification_preference_key(p_type text)
returns text
language sql immutable
as $$
  select case p_type
    when 'personal_event_reminder' then 'event_personal_reminders'
    when 'event_reminder' then 'event_workspace_reminders'
    when 'event_updated' then 'event_changes'
    when 'event_cancelled' then 'event_cancellations'
    when 'assigned' then 'task_assigned'
    when 'reassigned' then 'task_assigned'
    when 'completed' then 'task_status'
    when 'reopened' then 'task_status'
    when 'task_unblocked' then 'task_status'
    when 'timer_stopped' then 'task_status'
    when 'task_due_reminder' then 'task_due'
    when 'task_overdue' then 'task_due'
    when 'note_added' then 'task_notes'
    when 'development_branch_detected' then 'development_branch'
    when 'development_pr_opened' then 'development_pr_opened'
    when 'development_pr_merged' then 'development_pr_merged'
    when 'development_needs_attention' then 'development_attention'
    when 'blocker_mention' then 'mentions'
    when 'daily_update_mention' then 'mentions'
    when 'blocker_resolved' then 'blockers_resolved'
    when 'goal_completed' then 'goals'
    when 'member_joined' then 'members'
    when 'role_changed' then 'members'
    when 'access_changed' then 'members'
    when 'ownership_received' then 'members'
    when 'invitation_accepted' then 'members'
    when 'invitation_rejected' then 'members'
    when 'daily_report_ready' then 'daily_reports'
    else null
  end;
$$;

-- As 0041 had it, plus the last branch, and a stopped timer now names who
-- stopped it.
create or replace function public.notify_from_task_event()
returns trigger language plpgsql security definer set search_path = public
as $$
declare
  v_recipient uuid;
  v_task_title text;
  v_actor_name text;
begin
  if new.event_type in ('assigned', 'reassigned') then
    v_recipient := nullif(new.metadata->>'to_user_id', '')::uuid;
    if v_recipient is not null and v_recipient <> new.actor_id then
      insert into public.notifications (user_id, workspace_id, event_id, goal_id, notification_type, entity_type, entity_id, title, body, actor_id)
      values (v_recipient, new.workspace_id, new.id, new.goal_id, new.event_type, 'task', new.task_id,
        'You were assigned a task', coalesce(new.metadata->>'title', 'A task'), new.actor_id);
    end if;

  elsif new.event_type = 'task_unblocked' then
    select assigned_to, title into v_recipient, v_task_title from public.workspace_tasks where id = new.task_id;
    if v_recipient is not null and v_recipient <> new.actor_id then
      insert into public.notifications (user_id, workspace_id, event_id, goal_id, notification_type, entity_type, entity_id, title, body, actor_id)
      values (v_recipient, new.workspace_id, new.id, new.goal_id, 'task_unblocked', 'task', new.task_id,
        'A task you''re assigned to is now ready', coalesce(v_task_title, 'A task'), new.actor_id);
    end if;

  elsif new.event_type = 'note_added' then
    select assigned_to, title into v_recipient, v_task_title from public.workspace_tasks where id = new.task_id;
    if v_recipient is not null and v_recipient <> new.actor_id then
      insert into public.notifications (user_id, workspace_id, event_id, goal_id, notification_type, entity_type, entity_id, title, body, actor_id)
      values (v_recipient, new.workspace_id, new.id, new.goal_id, 'note_added', 'task', new.task_id,
        'New note on a task you''re assigned to', coalesce(v_task_title, 'A task'), new.actor_id);
    end if;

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
$$;

-- ── changing it ─────────────────────────────────────────────────────────────
create or replace function public.workspace_permission_label(p_permission text)
returns text
language sql immutable
as $$
  select case p_permission
    when 'invite_members' then 'invite people'
    when 'manage_goals' then 'create and edit Goals'
    when 'assign_others' then 'assign work to other people'
    when 'edit_others_tasks' then 'edit other people''s tasks'
    when 'delete_others_work' then 'delete other people''s work'
    when 'manage_library' then 'manage labels, templates and shared views'
    when 'create_events' then 'create team events'
  end;
$$;
revoke all on function public.workspace_permission_label(text) from public, anon, authenticated;

-- What Members may do, all of it at once.
create or replace function public.set_workspace_member_permissions(
  p_workspace_id uuid, p_permissions text[]
)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  if not public.is_workspace_admin(p_workspace_id)
     or public.is_personal_workspace(p_workspace_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_permissions is null or exists (
    select 1 from unnest(p_permissions) k
    where k is null or public.workspace_permission_label(k) is null
  ) then
    raise exception 'unknown permission' using errcode = '22023';
  end if;
  update public.workspaces
    set member_permissions = array(
          select distinct k from unnest(p_permissions) k where k <> 'create_events' order by k),
        events_members_can_create = 'create_events' = any (p_permissions)
    where id = p_workspace_id;
end;
$$;

-- One person's role and exceptions, saved together. Null leaves that half as it
-- is; the exceptions given replace the ones there were.
create or replace function public.set_workspace_member_access(
  p_workspace_id uuid, p_user_id uuid, p_role text default null, p_exceptions jsonb default null
)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_actor_id uuid := auth.uid();
  v_actor_role text;
  v_target public.workspace_members%rowtype;
  v_role text;
  v_name text;
  v_before text[];
  v_after text[];
  v_gained text;
  v_lost text;
begin
  -- Locked, so that an Admin who is losing the role right now cannot get one
  -- more change in.
  select role into v_actor_role from public.workspace_members
    where workspace_id = p_workspace_id and user_id = v_actor_id for share;
  if coalesce(v_actor_role, 'member') = 'member' then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select * into v_target from public.workspace_members
    where workspace_id = p_workspace_id and user_id = p_user_id for update;
  if v_target.id is null then
    raise exception 'they are not in this workspace' using errcode = '22023';
  end if;
  if p_role is not null and p_role not in ('admin', 'member') then
    raise exception 'unknown role' using errcode = '22023';
  end if;
  v_role := coalesce(p_role, v_target.role);
  -- That includes your own: an Admin is an Admin, and the Owner the Owner.
  if v_target.role = 'owner'
     or (v_actor_role <> 'owner' and (v_target.role = 'admin' or v_role = 'admin')) then
    raise exception 'only the Owner can make or change an Admin' using errcode = '42501';
  end if;
  -- Anything but {"permission": true or false} does not get past here or the cast.
  if exists (
    select 1 from jsonb_each(p_exceptions) e
    where public.workspace_permission_label(e.key) is null
  ) then
    raise exception 'unknown permission' using errcode = '22023';
  end if;

  v_before := public.workspace_permissions_of(p_workspace_id, p_user_id);

  -- An Admin may do everything, so an exception means nothing. They start clean
  -- if they become a Member again.
  if p_exceptions is not null or v_role = 'admin' then
    delete from public.workspace_member_permissions x
      where x.workspace_id = p_workspace_id and x.user_id = p_user_id
        and (v_role = 'admin' or not p_exceptions ? x.permission);
  end if;
  if p_exceptions is not null and v_role = 'member' then
    insert into public.workspace_member_permissions as x
      (workspace_id, user_id, permission, allowed, set_by)
    select p_workspace_id, p_user_id, e.key, e.value::boolean, v_actor_id
    from jsonb_each(p_exceptions) e
    on conflict (workspace_id, user_id, permission) do update
      set allowed = excluded.allowed, set_by = excluded.set_by, set_at = now()
      where x.allowed <> excluded.allowed;
  end if;

  -- Written even when the role stays: this row is what open pages listen to.
  update public.workspace_members set role = v_role where id = v_target.id;

  if v_role <> v_target.role then
    select coalesce(nullif(btrim(full_name), ''), email, 'A member') into v_name
      from public.profiles where id = p_user_id;
    -- notify_from_task_event() tells them.
    insert into public.task_events (task_id, workspace_id, actor_id, event_type, metadata)
      values (null, p_workspace_id, v_actor_id, 'member_role_changed', jsonb_build_object(
        'member_user_id', p_user_id, 'member_name', v_name,
        'from_role', v_target.role, 'to_role', v_role));
    return;
  end if;

  v_after := public.workspace_permissions_of(p_workspace_id, p_user_id);
  select string_agg(public.workspace_permission_label(k), ', ') into v_gained
    from unnest(v_after) k where k <> all (v_before);
  select string_agg(public.workspace_permission_label(k), ', ') into v_lost
    from unnest(v_before) k where k <> all (v_after);
  if v_gained is null and v_lost is null then
    return;
  end if;
  insert into public.notifications
    (user_id, workspace_id, notification_type, entity_type, title, body, actor_id)
  select p_user_id, w.id, 'access_changed', 'workspace',
    'What you can do in ' || w.name || ' changed',
    concat_ws(E'\n', 'You can now ' || v_gained || '.', 'You can no longer ' || v_lost || '.'),
    v_actor_id
  from public.workspaces w where w.id = p_workspace_id;
end;
$$;

-- Everything somebody may do, in the order of the list.
create or replace function public.workspace_permissions_of(p_workspace_id uuid, p_user_id uuid)
returns text[]
language sql stable security definer set search_path = public
as $$
  select coalesce(array_agg(k order by n), '{}')
  from unnest(array[
    'invite_members', 'manage_goals', 'assign_others', 'edit_others_tasks',
    'delete_others_work', 'manage_library', 'create_events'
  ]) with ordinality as p(k, n)
  where public.workspace_permission_for(p_workspace_id, p_user_id, k);
$$;
revoke all on function public.workspace_permissions_of(uuid, uuid) from public, anon, authenticated;

-- The Owner becomes an Admin; the other person becomes the Owner.
create or replace function public.transfer_workspace_ownership(p_workspace_id uuid, p_user_id uuid)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_actor_id uuid := auth.uid();
  v_name text;
begin
  -- Locked: of two handovers at once, the second finds it is not the Owner's.
  perform 1 from public.workspaces
    where id = p_workspace_id and owner_id = v_actor_id and type = 'shared' for update;
  if not found or p_user_id = v_actor_id then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  perform 1 from public.workspace_members
    where workspace_id = p_workspace_id and user_id = p_user_id for update;
  if not found then
    raise exception 'they are not in this workspace' using errcode = '22023';
  end if;

  delete from public.workspace_member_permissions
    where workspace_id = p_workspace_id and user_id = p_user_id;
  -- In this order: there is never more than one Owner.
  update public.workspace_members set role = 'admin'
    where workspace_id = p_workspace_id and user_id = v_actor_id;
  update public.workspace_members set role = 'owner'
    where workspace_id = p_workspace_id and user_id = p_user_id;
  update public.workspaces set owner_id = p_user_id where id = p_workspace_id;

  select coalesce(nullif(btrim(full_name), ''), email, 'A member') into v_name
    from public.profiles where id = p_user_id;
  insert into public.task_events (task_id, workspace_id, actor_id, event_type, metadata)
    values (null, p_workspace_id, v_actor_id, 'ownership_transferred',
      jsonb_build_object('member_user_id', p_user_id, 'member_name', v_name));
end;
$$;

revoke all on function public.set_workspace_member_permissions(uuid, text[]) from public, anon;
revoke all on function public.set_workspace_member_access(uuid, uuid, text, jsonb) from public, anon;
revoke all on function public.transfer_workspace_ownership(uuid, uuid) from public, anon;
grant execute on function public.set_workspace_member_permissions(uuid, text[]) to authenticated;
grant execute on function public.set_workspace_member_access(uuid, uuid, text, jsonb) to authenticated;
grant execute on function public.transfer_workspace_ownership(uuid, uuid) to authenticated;
