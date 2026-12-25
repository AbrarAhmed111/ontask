-- Projects: Goals grouped, with people, clients, updates and files.
--
-- Two kinds of people see a project. Members of the workspace read the tables
-- themselves. Clients are not in workspace_members, so every rule there is goes
-- on refusing them; they read one project through get_client_project(), which
-- returns what their switches allow (project_clients.access).
--
-- can_see_project() and can_manage_project() decide for members,
-- is_project_client() for clients. lib/projects/access.ts repeats them in the
-- browser.
--
-- Needs 20261226130000_team_access.sql.

-- ── what is stored ──────────────────────────────────────────────────────────
create table if not exists public.projects (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  name text not null check (name = btrim(name) and char_length(name) between 1 and 120),
  description text check (char_length(description) <= 4000),
  -- Who it is for, as the team writes it ("Acme Ltd").
  client_name text check (client_name = btrim(client_name) and char_length(client_name) between 1 and 80),
  status text not null default 'active'
    check (status in ('planned', 'active', 'on_hold', 'completed', 'archived')),
  -- From the newest update that had one.
  health text check (health in ('on_track', 'at_risk', 'off_track')),
  start_on date,
  due_on date,
  is_private boolean not null default false,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  completed_at timestamptz,
  check (due_on >= start_on)
);
create index if not exists projects_workspace_idx on public.projects (workspace_id);
create index if not exists projects_created_by_idx on public.projects (created_by);

alter table public.goals
  add column if not exists project_id uuid references public.projects(id) on delete set null;
create index if not exists goals_project_idx on public.goals (project_id)
  where project_id is not null;

alter table public.workspace_resources
  add column if not exists project_id uuid references public.projects(id) on delete set null;
create index if not exists workspace_resources_project_idx on public.workspace_resources (project_id)
  where project_id is not null;

-- Members of the workspace who work on it. Leaving the workspace ends this too.
create table if not exists public.project_members (
  project_id uuid not null references public.projects(id) on delete cascade,
  workspace_id uuid not null,
  user_id uuid not null,
  -- Their part in this project, in the team's words ("Design lead").
  role text check (role = btrim(role) and char_length(role) between 1 and 60),
  is_lead boolean not null default false,
  added_at timestamptz not null default now(),
  primary key (project_id, user_id),
  foreign key (workspace_id, user_id)
    references public.workspace_members (workspace_id, user_id) on delete cascade
);
create index if not exists project_members_member_idx
  on public.project_members (workspace_id, user_id);
create unique index if not exists project_members_one_lead_idx
  on public.project_members (project_id) where is_lead;

-- People outside the workspace. What they always see is not in here.
create table if not exists public.project_clients (
  project_id uuid not null references public.projects(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  access text[] not null default '{comment}'
    check (access <@ array['tasks', 'team', 'files', 'comment']),
  added_at timestamptz not null default now(),
  primary key (project_id, user_id)
);
create index if not exists project_clients_user_idx on public.project_clients (user_id);
create index if not exists project_clients_workspace_idx
  on public.project_clients (workspace_id, user_id);

create table if not exists public.project_posts (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  kind text not null check (kind in ('update', 'comment')),
  body text not null check (char_length(btrim(body)) between 1 and 4000),
  health text check (health in ('on_track', 'at_risk', 'off_track')),
  -- Only the team sees it.
  internal boolean not null default false,
  author_id uuid references public.profiles(id) on delete set null,
  -- Written down, because team and clients cannot read each other's profiles.
  author_name text not null default '',
  by_client boolean not null default false,
  created_at timestamptz not null default now(),
  check (kind = 'update' or health is null)
);
create index if not exists project_posts_project_idx
  on public.project_posts (project_id, created_at desc);
create index if not exists project_posts_workspace_idx on public.project_posts (workspace_id);
create index if not exists project_posts_author_idx on public.project_posts (author_id);

-- An invitation to one project, for somebody outside the workspace.
alter table public.workspace_invitations
  add column if not exists project_id uuid references public.projects(id) on delete cascade,
  add column if not exists client_access text[];
create index if not exists workspace_invitations_project_idx
  on public.workspace_invitations (project_id) where project_id is not null;
alter table public.workspace_invitations drop constraint if exists workspace_invitations_role_check;
alter table public.workspace_invitations
  add constraint workspace_invitations_role_check check (role in ('member', 'admin', 'client'));
alter table public.workspace_invitations drop constraint if exists workspace_invitations_client_check;
alter table public.workspace_invitations add constraint workspace_invitations_client_check check (
  (role = 'client') = (project_id is not null)
  and (role = 'client') = (client_access is not null)
  and client_access <@ array['tasks', 'team', 'files', 'comment']
);

-- ── who may do what ─────────────────────────────────────────────────────────
create or replace function public.is_on_project(p_project_id uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.project_members
    where project_id = p_project_id and user_id = auth.uid()
  );
$$;

-- For members of the workspace.
create or replace function public.can_see_project(p_project_id uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.projects p
    where p.id = p_project_id
      and public.is_workspace_member(p.workspace_id)
      and (
        not p.is_private
        or public.is_workspace_admin(p.workspace_id)
        or public.is_on_project(p.id)
      )
  );
$$;

-- Its lead, or whoever may change Goals.
create or replace function public.can_manage_project(p_project_id uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select public.can_see_project(p_project_id) and exists (
    select 1 from public.projects p
    where p.id = p_project_id and (
      public.has_workspace_permission(p.workspace_id, 'manage_goals')
      or exists (
        select 1 from public.project_members m
        where m.project_id = p.id and m.user_id = auth.uid() and m.is_lead
      )
    )
  );
$$;

create or replace function public.can_invite_project_clients(p_project_id uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select public.can_see_project(p_project_id) and exists (
    select 1 from public.projects p
    where p.id = p_project_id
      and public.has_workspace_permission(p.workspace_id, 'invite_members')
  );
$$;

-- For people outside it. Without an access: a client at all.
create or replace function public.is_project_client(p_project_id uuid, p_access text default null)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.project_clients
    where project_id = p_project_id and user_id = auth.uid()
      and (p_access is null or p_access = any (access))
  );
$$;

-- A stored file. Its path starts with the workspace; the list entry says
-- whether it belongs to a project.
create or replace function public.can_read_workspace_file(p_path text)
returns boolean
language plpgsql stable security definer set search_path = public
as $$
declare
  v_project_id uuid;
begin
  select project_id into v_project_id
    from public.workspace_resources where storage_path = p_path;
  if v_project_id is null then
    return public.is_workspace_member(split_part(p_path, '/', 1)::uuid);
  end if;
  return public.can_see_project(v_project_id)
    or public.is_project_client(v_project_id, 'files');
end;
$$;

revoke all on function public.is_on_project(uuid) from public, anon;
revoke all on function public.can_see_project(uuid) from public, anon;
revoke all on function public.can_manage_project(uuid) from public, anon;
revoke all on function public.can_invite_project_clients(uuid) from public, anon;
revoke all on function public.is_project_client(uuid, text) from public, anon;
revoke all on function public.can_read_workspace_file(text) from public, anon;
grant execute on function public.is_on_project(uuid) to authenticated;
grant execute on function public.can_see_project(uuid) to authenticated;
grant execute on function public.can_manage_project(uuid) to authenticated;
grant execute on function public.can_invite_project_clients(uuid) to authenticated;
grant execute on function public.is_project_client(uuid, text) to authenticated;
grant execute on function public.can_read_workspace_file(text) to authenticated;

-- ── projects ────────────────────────────────────────────────────────────────
alter table public.projects enable row level security;
revoke all on public.projects from anon, authenticated;
grant select, delete on public.projects to authenticated;
grant insert (
  id, workspace_id, name, description, client_name, status, start_on, due_on, is_private, created_by
) on public.projects to authenticated;
grant update (
  name, description, client_name, status, start_on, due_on, is_private
) on public.projects to authenticated;

-- Not can_see_project(id): the row being added is not in the table yet.
drop policy if exists "projects_select" on public.projects;
create policy "projects_select" on public.projects
  for select using (
    public.is_workspace_member(workspace_id)
    and (
      not is_private
      or public.is_workspace_admin(workspace_id)
      or public.is_on_project(id)
    )
  );

drop policy if exists "projects_insert" on public.projects;
create policy "projects_insert" on public.projects
  for insert with check (
    created_by = (select auth.uid())
    and public.has_workspace_permission(workspace_id, 'manage_goals')
    and not public.is_personal_workspace(workspace_id)
  );

drop policy if exists "projects_update" on public.projects;
create policy "projects_update" on public.projects
  for update using (public.can_manage_project(id));

drop policy if exists "projects_delete" on public.projects;
create policy "projects_delete" on public.projects
  for delete using (
    public.can_see_project(id)
    and public.has_workspace_permission(workspace_id, 'manage_goals')
    and (
      created_by = (select auth.uid())
      or public.has_workspace_permission(workspace_id, 'delete_others_work')
    )
  );

create or replace function public.prepare_project()
returns trigger
language plpgsql set search_path = public
as $$
begin
  new.updated_at := now();
  if new.status <> 'completed' then
    new.completed_at := null;
  elsif tg_op = 'INSERT' or old.status <> 'completed' then
    new.completed_at := now();
  end if;
  return new;
end;
$$;
drop trigger if exists trg_projects_prepare on public.projects;
create trigger trg_projects_prepare
  before insert or update on public.projects
  for each row execute function public.prepare_project();

-- Whoever starts a project leads it until somebody else does. The Activity,
-- which the whole workspace reads, does not mention private ones.
create or replace function public.after_project_change()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_project public.projects%rowtype;
  v_type text;
begin
  if tg_op = 'DELETE' then
    v_project := old;
    v_type := 'project_deleted';
  else
    v_project := new;
    if tg_op = 'INSERT' then
      v_type := 'project_created';
      if new.created_by is not null then
        insert into public.project_members (project_id, workspace_id, user_id, is_lead)
          values (new.id, new.workspace_id, new.created_by, true)
          on conflict do nothing;
      end if;
    elsif new.status = 'completed' and old.status <> 'completed' then
      v_type := 'project_completed';
    end if;
  end if;
  -- Not while the workspace itself is going.
  if v_type is not null and auth.uid() is not null and not v_project.is_private
     and exists (select 1 from public.workspaces where id = v_project.workspace_id) then
    insert into public.task_events (task_id, workspace_id, actor_id, event_type, metadata)
      values (null, v_project.workspace_id, auth.uid(), v_type,
        jsonb_build_object('project_id', v_project.id, 'name', v_project.name));
  end if;
  return null;
end;
$$;
drop trigger if exists trg_projects_after on public.projects;
create trigger trg_projects_after
  after insert or update or delete on public.projects
  for each row execute function public.after_project_change();

-- A Goal or a file goes into a project of its own workspace that the person can
-- see. Whether they may change the Goal is guard_goal_change()'s question.
create or replace function public.guard_project_link()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if new.project_id is not null
     and (tg_op = 'INSERT' or new.project_id is distinct from old.project_id)
     and not exists (
       select 1 from public.projects p
       where p.id = new.project_id and p.workspace_id = new.workspace_id
         and (auth.uid() is null or public.can_see_project(p.id))
     ) then
    raise exception 'this project is not in the workspace' using errcode = '42501';
  end if;
  return new;
end;
$$;
drop trigger if exists trg_goals_guard_project on public.goals;
create trigger trg_goals_guard_project
  before insert or update of project_id on public.goals
  for each row execute function public.guard_project_link();
drop trigger if exists trg_workspace_resources_guard_project on public.workspace_resources;
create trigger trg_workspace_resources_guard_project
  before insert or update of project_id on public.workspace_resources
  for each row execute function public.guard_project_link();

revoke all on function public.prepare_project() from public, anon, authenticated;
revoke all on function public.after_project_change() from public, anon, authenticated;
revoke all on function public.guard_project_link() from public, anon, authenticated;

-- ── files ───────────────────────────────────────────────────────────────────
-- Adding one to a project is for its people and whoever manages it: clients may
-- see it there.
create or replace function public.can_add_project_files(p_project_id uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select public.is_on_project(p_project_id) or public.can_manage_project(p_project_id);
$$;
revoke all on function public.can_add_project_files(uuid) from public, anon;
grant execute on function public.can_add_project_files(uuid) to authenticated;

drop policy if exists "workspace_resources_select_member" on public.workspace_resources;
create policy "workspace_resources_select_member" on public.workspace_resources
  for select using (
    public.is_workspace_member(workspace_id)
    and (project_id is null or public.can_see_project(project_id))
  );
drop policy if exists "workspace_resources_insert_member" on public.workspace_resources;
create policy "workspace_resources_insert_member" on public.workspace_resources
  for insert with check (
    uploaded_by = (select auth.uid())
    and public.is_workspace_member(workspace_id)
    and (project_id is null or public.can_add_project_files(project_id))
  );
drop policy if exists "workspace_resources_update_own_or_owner" on public.workspace_resources;
create policy "workspace_resources_update_own_or_owner" on public.workspace_resources
  for update using (
    public.is_workspace_member(workspace_id)
    and (uploaded_by = (select auth.uid()) or public.is_workspace_admin(workspace_id))
  )
  with check (
    public.is_workspace_member(workspace_id)
    and (project_id is null or public.can_add_project_files(project_id))
  );

drop policy if exists "workspace_resources_storage_select" on storage.objects;
create policy "workspace_resources_storage_select" on storage.objects
  for select using (
    bucket_id = 'workspace-resources' and public.can_read_workspace_file(objects.name)
  );

-- ── people on the project ───────────────────────────────────────────────────
alter table public.project_members enable row level security;
revoke all on public.project_members from anon, authenticated;
grant select, delete on public.project_members to authenticated;

drop policy if exists "project_members_select" on public.project_members;
create policy "project_members_select" on public.project_members
  for select using (public.can_see_project(project_id));
-- Or step out yourself.
drop policy if exists "project_members_delete" on public.project_members;
create policy "project_members_delete" on public.project_members
  for delete using (
    user_id = (select auth.uid()) or public.can_manage_project(project_id)
  );

-- Adds somebody, or changes their part. Making one person the lead ends it for
-- the one before.
create or replace function public.set_project_member(
  p_project_id uuid, p_user_id uuid, p_role text default null, p_is_lead boolean default false
)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_project public.projects%rowtype;
begin
  if not public.can_manage_project(p_project_id) then
    raise exception 'not allowed to change this project' using errcode = '42501';
  end if;
  select * into v_project from public.projects where id = p_project_id for update;
  if not exists (
    select 1 from public.workspace_members
    where workspace_id = v_project.workspace_id and user_id = p_user_id
  ) then
    raise exception 'they are not in this workspace' using errcode = '22023';
  end if;
  if p_is_lead then
    update public.project_members set is_lead = false
      where project_id = p_project_id and is_lead and user_id <> p_user_id;
  end if;
  insert into public.project_members (project_id, workspace_id, user_id, role, is_lead)
    values (p_project_id, v_project.workspace_id, p_user_id,
      nullif(btrim(p_role), ''), coalesce(p_is_lead, false))
    on conflict (project_id, user_id) do update
      set role = excluded.role, is_lead = excluded.is_lead;
end;
$$;
revoke all on function public.set_project_member(uuid, uuid, text, boolean) from public, anon;
grant execute on function public.set_project_member(uuid, uuid, text, boolean) to authenticated;

-- ── clients ─────────────────────────────────────────────────────────────────
alter table public.project_clients enable row level security;
revoke all on public.project_clients from anon, authenticated;
grant select, delete on public.project_clients to authenticated;
grant update (access) on public.project_clients to authenticated;

drop policy if exists "project_clients_select" on public.project_clients;
create policy "project_clients_select" on public.project_clients
  for select using (
    user_id = (select auth.uid()) or public.can_see_project(project_id)
  );
drop policy if exists "project_clients_update" on public.project_clients;
create policy "project_clients_update" on public.project_clients
  for update using (public.can_invite_project_clients(project_id));
drop policy if exists "project_clients_delete" on public.project_clients;
create policy "project_clients_delete" on public.project_clients
  for delete using (
    user_id = (select auth.uid()) or public.can_invite_project_clients(project_id)
  );

-- Their names, which the team could not read otherwise.
create or replace function public.list_project_clients(p_project_id uuid)
returns table (
  user_id uuid, full_name text, email text, avatar_url text, access text[], added_at timestamptz
)
language sql stable security definer set search_path = public
as $$
  select c.user_id, p.full_name, p.email, p.avatar_url, c.access, c.added_at
  from public.project_clients c join public.profiles p on p.id = c.user_id
  where c.project_id = p_project_id and public.can_see_project(p_project_id)
  order by c.added_at;
$$;
revoke all on function public.list_project_clients(uuid) from public, anon;
grant execute on function public.list_project_clients(uuid) to authenticated;

-- Somebody who joins the workspace sees it all as a member from then on.
create or replace function public.end_client_access_on_joining()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  delete from public.project_clients
    where workspace_id = new.workspace_id and user_id = new.user_id;
  return null;
end;
$$;
drop trigger if exists trg_workspace_members_end_client_access on public.workspace_members;
create trigger trg_workspace_members_end_client_access
  after insert on public.workspace_members
  for each row execute function public.end_client_access_on_joining();
revoke all on function public.end_client_access_on_joining() from public, anon, authenticated;

-- ── inviting a client ───────────────────────────────────────────────────────
drop policy if exists "workspace_invitations_select" on public.workspace_invitations;
create policy "workspace_invitations_select" on public.workspace_invitations
  for select using (
    (
      (
        (status = 'pending' and public.is_workspace_member(workspace_id))
        or public.has_workspace_permission(workspace_id, 'invite_members')
      )
      and (project_id is null or public.can_see_project(project_id))
    )
    or invited_user_id = (select auth.uid())
    or lower(invited_email) = lower(coalesce((select auth.jwt()) ->> 'email', ''))
  );

drop policy if exists "workspace_invitations_insert_owner" on public.workspace_invitations;
create policy "workspace_invitations_insert_owner" on public.workspace_invitations
  for insert with check (
    invited_by = (select auth.uid())
    and status = 'pending'
    and public.has_workspace_permission(workspace_id, 'invite_members')
    and (role in ('member', 'client') or public.workspace_role(workspace_id) = 'owner')
    and (project_id is null or public.can_invite_project_clients(project_id))
  );

drop policy if exists "workspace_invitations_update_owner" on public.workspace_invitations;
create policy "workspace_invitations_update_owner" on public.workspace_invitations
  for update using (
    public.has_workspace_permission(workspace_id, 'invite_members')
    and (role in ('member', 'client') or public.workspace_role(workspace_id) = 'owner')
    and (project_id is null or public.can_invite_project_clients(project_id))
  )
  with check (status = 'cancelled');

drop policy if exists "workspace_invitations_delete_owner" on public.workspace_invitations;
create policy "workspace_invitations_delete_owner" on public.workspace_invitations
  for delete using (
    status <> 'pending'
    and public.has_workspace_permission(workspace_id, 'invite_members')
    and (role in ('member', 'client') or public.workspace_role(workspace_id) = 'owner')
    and (project_id is null or public.can_invite_project_clients(project_id))
  );

create or replace function public.guard_client_invitation()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if new.role <> 'client' then
    return new;
  end if;
  if not exists (
    select 1 from public.projects
    where id = new.project_id and workspace_id = new.workspace_id
  ) then
    raise exception 'this project is not in the workspace' using errcode = '42501';
  end if;
  if exists (
    select 1 from public.workspace_members m join public.profiles p on p.id = m.user_id
    where m.workspace_id = new.workspace_id and lower(p.email) = lower(new.invited_email)
  ) then
    raise exception 'they are already in this workspace: add them to the project instead'
      using errcode = '22023';
  end if;
  if exists (
    select 1 from public.project_clients c join public.profiles p on p.id = c.user_id
    where c.project_id = new.project_id and lower(p.email) = lower(new.invited_email)
  ) then
    raise exception 'they are already a client of this project' using errcode = '22023';
  end if;
  return new;
end;
$$;
drop trigger if exists trg_workspace_invitations_guard_client on public.workspace_invitations;
create trigger trg_workspace_invitations_guard_client
  before insert on public.workspace_invitations
  for each row execute function public.guard_client_invitation();
revoke all on function public.guard_client_invitation() from public, anon, authenticated;

-- The activity is read by the whole workspace and goes on to Slack. Who is asked
-- to follow a project is said on the project, to those who may see it.
create or replace function public.log_invitation_sent()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  if new.role = 'client' then
    return new;
  end if;
  insert into public.task_events (task_id, workspace_id, actor_id, event_type, metadata)
    values (null, new.workspace_id, new.invited_by, 'member_invited',
      jsonb_build_object('invited_email', new.invited_email));
  return new;
end;
$$;

create or replace function public.log_invitation_cancelled()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  if new.role <> 'client'
     and new.status = 'cancelled' and old.status is distinct from 'cancelled' then
    insert into public.task_events (task_id, workspace_id, actor_id, event_type, metadata)
      values (null, new.workspace_id, auth.uid(), 'invitation_cancelled',
        jsonb_build_object('invited_email', new.invited_email));
  end if;
  return new;
end;
$$;

create or replace function public.reject_workspace_invitation(
  p_invitation_id uuid, p_reason text default null
)
returns public.workspace_invitations
language plpgsql security definer set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
  v_invitation public.workspace_invitations%rowtype;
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

  update public.workspace_invitations
    set status = 'rejected',
        responded_at = now(),
        rejection_reason = nullif(p_reason, ''),
        invited_user_id = v_user_id
    where id = p_invitation_id
    returning * into v_invitation;

  if v_invitation.role <> 'client' then
    insert into public.task_events (task_id, workspace_id, actor_id, event_type, metadata)
      values (null, v_invitation.workspace_id, v_user_id, 'invitation_rejected',
        jsonb_build_object('invited_email', v_invitation.invited_email));
  end if;

  return v_invitation;
end;
$$;

-- As before, and a client becomes a client of the project instead of a member.
create or replace function public.accept_workspace_invitation(p_invitation_id uuid)
returns public.workspace_invitations
language plpgsql security definer set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
  v_invitation public.workspace_invitations%rowtype;
  v_display_name text;
  v_project public.projects%rowtype;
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

  select coalesce(nullif(btrim(full_name), ''), email, 'Someone') into v_display_name
    from public.profiles where id = v_user_id;

  if v_invitation.role = 'client' then
    select * into v_project from public.projects where id = v_invitation.project_id;
    -- Somebody who joined the workspace meanwhile sees the project already.
    if not public.is_workspace_member(v_invitation.workspace_id, v_user_id) then
      insert into public.project_clients (project_id, workspace_id, user_id, access)
        values (v_project.id, v_project.workspace_id, v_user_id, v_invitation.client_access)
        on conflict (project_id, user_id) do update set access = excluded.access;
    end if;
  else
    insert into public.workspace_members (workspace_id, user_id, role)
      values (v_invitation.workspace_id, v_user_id, v_invitation.role)
      on conflict (workspace_id, user_id) do nothing;
  end if;

  update public.workspace_invitations
    set status = 'accepted', responded_at = now(), invited_user_id = v_user_id
    where id = p_invitation_id
    returning * into v_invitation;

  if v_invitation.role = 'client' then
    if not v_project.is_private then
      insert into public.task_events (task_id, workspace_id, actor_id, event_type, metadata)
        values (null, v_invitation.workspace_id, v_user_id, 'project_client_joined',
          jsonb_build_object('project_id', v_project.id, 'name', v_project.name,
            'display_name', v_display_name));
    end if;
    insert into public.notifications
      (user_id, workspace_id, notification_type, entity_type, entity_id, title, body, actor_id)
    select m.user_id, v_project.workspace_id, 'project_client_joined', 'project', v_project.id,
      v_display_name || ' joined as a client', v_project.name, v_user_id
    from public.workspace_members m
    where m.workspace_id = v_project.workspace_id
      and (
        m.user_id = v_invitation.invited_by
        or exists (
          select 1 from public.project_members pm
          where pm.project_id = v_project.id and pm.user_id = m.user_id and pm.is_lead
        )
      );
    return v_invitation;
  end if;

  insert into public.task_events (task_id, workspace_id, actor_id, event_type, metadata)
    values (null, v_invitation.workspace_id, v_user_id, 'invitation_accepted',
      jsonb_build_object('invited_email', v_invitation.invited_email));
  insert into public.task_events (task_id, workspace_id, actor_id, event_type, metadata)
    values (null, v_invitation.workspace_id, v_user_id, 'member_joined',
      jsonb_build_object('display_name', v_display_name));

  return v_invitation;
end;
$$;

-- With what they are invited to: the workspace, or one project.
drop function if exists public.list_my_pending_invitations();
create function public.list_my_pending_invitations()
returns table (
  id uuid,
  workspace_id uuid,
  workspace_name text,
  invited_by uuid,
  inviter_name text,
  invited_email text,
  invited_user_id uuid,
  message text,
  status text,
  rejection_reason text,
  created_at timestamptz,
  responded_at timestamptz,
  expires_at timestamptz,
  role text,
  project_id uuid,
  project_name text
)
language sql security definer stable set search_path = public
as $$
  select i.id, i.workspace_id, w.name, i.invited_by,
    coalesce(nullif(p.full_name, ''), p.email),
    i.invited_email, i.invited_user_id, i.message, i.status, i.rejection_reason,
    i.created_at, i.responded_at, i.expires_at,
    i.role, i.project_id, j.name
  from public.workspace_invitations i
  join public.workspaces w on w.id = i.workspace_id
  left join public.profiles p on p.id = i.invited_by
  left join public.projects j on j.id = i.project_id
  where i.status = 'pending'
    and (
      i.invited_user_id = auth.uid()
      or lower(i.invited_email) = lower(coalesce(auth.jwt() ->> 'email', ''))
    )
  order by i.created_at desc;
$$;
revoke all on function public.list_my_pending_invitations() from public, anon;
grant execute on function public.list_my_pending_invitations() to authenticated;

-- ── updates and comments ────────────────────────────────────────────────────
alter table public.project_posts enable row level security;
revoke all on public.project_posts from anon, authenticated;
grant select, delete on public.project_posts to authenticated;
grant insert (id, project_id, workspace_id, kind, body, health, internal, author_id)
  on public.project_posts to authenticated;

drop policy if exists "project_posts_select" on public.project_posts;
create policy "project_posts_select" on public.project_posts
  for select using (
    public.can_see_project(project_id)
    or (not internal and public.is_project_client(project_id))
  );

drop policy if exists "project_posts_insert" on public.project_posts;
create policy "project_posts_insert" on public.project_posts
  for insert with check (
    author_id = (select auth.uid())
    and case
      when kind = 'update' then public.can_add_project_files(project_id)
      when public.can_see_project(project_id) then true
      else not internal and public.is_project_client(project_id, 'comment')
    end
  );

drop policy if exists "project_posts_delete" on public.project_posts;
create policy "project_posts_delete" on public.project_posts
  for delete using (
    (
      author_id = (select auth.uid())
      and (public.can_see_project(project_id) or public.is_project_client(project_id))
    )
    or (public.can_see_project(project_id) and public.is_workspace_admin(workspace_id))
  );

create or replace function public.prepare_project_post()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  select p.workspace_id into new.workspace_id from public.projects p where p.id = new.project_id;
  new.body := btrim(new.body);
  new.created_at := now();
  new.by_client := not public.is_workspace_member(new.workspace_id, new.author_id);
  -- A client never learns the address of somebody on the team.
  select coalesce(nullif(btrim(full_name), ''), case when new.by_client then email end, 'Someone')
    into new.author_name
    from public.profiles where id = new.author_id;
  return new;
end;
$$;
drop trigger if exists trg_project_posts_prepare on public.project_posts;
create trigger trg_project_posts_prepare
  before insert on public.project_posts
  for each row execute function public.prepare_project_post();

-- The people on the project hear of it, and its clients when they may see it.
create or replace function public.after_project_post()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_project public.projects%rowtype;
begin
  select * into v_project from public.projects where id = new.project_id;
  if new.kind = 'update' then
    if new.health is not null then
      update public.projects set health = new.health where id = new.project_id;
    end if;
    if not v_project.is_private then
      insert into public.task_events (task_id, workspace_id, actor_id, event_type, metadata)
        values (null, new.workspace_id, new.author_id, 'project_update_posted',
          jsonb_build_object('project_id', v_project.id, 'name', v_project.name,
            'health', new.health));
    end if;
  end if;
  insert into public.notifications
    (user_id, workspace_id, notification_type, entity_type, entity_id, title, body, actor_id)
  select person.user_id, new.workspace_id,
    case new.kind when 'update' then 'project_update' else 'project_comment' end,
    'project', v_project.id,
    new.author_name || case new.kind when 'update' then ' posted an update on ' else ' commented on ' end
      || v_project.name,
    left(new.body, 200), new.author_id
  from (
    select user_id from public.project_members where project_id = new.project_id
    union
    select user_id from public.project_clients
      where project_id = new.project_id and not new.internal
  ) person
  where person.user_id <> new.author_id;
  return null;
end;
$$;
drop trigger if exists trg_project_posts_after on public.project_posts;
create trigger trg_project_posts_after
  after insert on public.project_posts
  for each row execute function public.after_project_post();

create or replace function public.notify_project_member_added()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if auth.uid() is not null and new.user_id <> auth.uid() then
    insert into public.notifications
      (user_id, workspace_id, notification_type, entity_type, entity_id, title, body, actor_id)
    select new.user_id, new.workspace_id, 'project_added', 'project', p.id,
      coalesce(nullif(btrim(a.full_name), ''), a.email, 'Someone') || ' added you to a project',
      p.name || coalesce(' · ' || new.role, ''), a.id
    from public.projects p, public.profiles a
    where p.id = new.project_id and a.id = auth.uid();
  end if;
  return null;
end;
$$;
drop trigger if exists trg_project_members_notify on public.project_members;
create trigger trg_project_members_notify
  after insert on public.project_members
  for each row execute function public.notify_project_member_added();

revoke all on function public.prepare_project_post() from public, anon, authenticated;
revoke all on function public.after_project_post() from public, anon, authenticated;
revoke all on function public.notify_project_member_added() from public, anon, authenticated;

-- ── how far along ───────────────────────────────────────────────────────────
-- One row per Goal that is in a project. A skipped task counts as dealt with,
-- as on a Goal's own card. Row-level security decides what is counted.
create or replace function public.list_project_goal_progress(p_workspace_id uuid)
returns table (
  goal_id uuid, project_id uuid, total integer, done integer, overdue integer,
  blocked integer, worked_seconds bigint
)
language sql stable security invoker set search_path = public
as $$
  select g.id, g.project_id,
    count(t.id)::integer,
    (count(t.id) filter (where t.status in ('completed', 'skipped')))::integer,
    (count(t.id) filter (where t.status not in ('completed', 'skipped')
      and case when t.due_time is null
        then t.due_on < (now() at time zone w.timezone)::date
        else t.due_on + t.due_time < now() at time zone w.timezone end))::integer,
    (count(t.id) filter (where t.status = 'blocked'))::integer,
    coalesce(sum(t.actual_seconds), 0)::bigint
  from public.goals g
  join public.workspaces w on w.id = g.workspace_id
  left join public.workspace_tasks t on t.goal_id = g.id
  where g.workspace_id = p_workspace_id and g.project_id is not null and g.status <> 'archived'
  group by g.id;
$$;
revoke all on function public.list_project_goal_progress(uuid) from public, anon;
grant execute on function public.list_project_goal_progress(uuid) to authenticated;

-- ── what a client gets ──────────────────────────────────────────────────────
create or replace function public.list_my_client_projects()
returns table (
  id uuid, name text, client_name text, status text, health text, due_on date,
  workspace_name text, accent text, total integer, done integer
)
language sql stable security definer set search_path = public
as $$
  select p.id, p.name, p.client_name, p.status, p.health, p.due_on, w.name, w.accent,
    count(t.id)::integer,
    (count(t.id) filter (where t.status in ('completed', 'skipped')))::integer
  from public.project_clients c
  join public.projects p on p.id = c.project_id
  join public.workspaces w on w.id = p.workspace_id
  left join public.goals g on g.project_id = p.id and g.status <> 'archived'
  left join public.workspace_tasks t on t.goal_id = g.id
  where c.user_id = auth.uid()
  group by p.id, w.id
  order by p.status in ('completed', 'archived'), p.name, p.id;
$$;
revoke all on function public.list_my_client_projects() from public, anon;
grant execute on function public.list_my_client_projects() to authenticated;

-- The whole of a client's page. Null for anybody who is not one. An archived
-- Goal is left out.
create or replace function public.get_client_project(p_project_id uuid)
returns jsonb
language sql stable security definer set search_path = public
as $$
  select jsonb_build_object(
    'id', p.id, 'name', p.name, 'description', p.description, 'client_name', p.client_name,
    'status', p.status, 'health', p.health, 'start_on', p.start_on, 'due_on', p.due_on,
    'completed_at', p.completed_at,
    'workspace_name', w.name, 'accent', w.accent, 'access', to_jsonb(c.access),
    'goals', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', g.id, 'name', g.name, 'status', g.status, 'target_date', g.target_date,
        'total', (select count(*) from public.workspace_tasks t where t.goal_id = g.id),
        'done', (select count(*) from public.workspace_tasks t
          where t.goal_id = g.id and t.status in ('completed', 'skipped'))
      ) order by g.position, g.id)
      from public.goals g where g.project_id = p.id and g.status <> 'archived'
    ), '[]'),
    'tasks', case when 'tasks' = any (c.access) then coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', t.id, 'goal_id', t.goal_id, 'parent_task_id', t.parent_task_id,
        'title', t.title, 'status', t.status, 'due_on', t.due_on,
        'assignee', case when 'team' = any (c.access)
          then (select coalesce(nullif(btrim(a.full_name), ''), 'Someone')
            from public.profiles a where a.id = t.assigned_to) end
      ) order by t.position, t.id)
      from public.workspace_tasks t join public.goals g on g.id = t.goal_id
      where g.project_id = p.id and g.status <> 'archived'
    ), '[]') end,
    'team', case when 'team' = any (c.access) then coalesce((
      select jsonb_agg(jsonb_build_object(
        'name', coalesce(nullif(btrim(a.full_name), ''), 'Someone'), 'avatar_url', a.avatar_url,
        'role', m.role, 'is_lead', m.is_lead
      ) order by m.is_lead desc, m.added_at, m.user_id)
      from public.project_members m join public.profiles a on a.id = m.user_id
      where m.project_id = p.id
    ), '[]') end,
    'files', case when 'files' = any (c.access) then coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', r.id, 'file_name', r.file_name, 'file_type', r.file_type, 'file_size', r.file_size,
        'storage_path', r.storage_path, 'created_at', r.created_at
      ) order by r.created_at desc, r.id)
      from public.workspace_resources r where r.project_id = p.id
    ), '[]') end
  )
  from public.project_clients c
  join public.projects p on p.id = c.project_id
  join public.workspaces w on w.id = p.workspace_id
  where c.project_id = p_project_id and c.user_id = auth.uid();
$$;
revoke all on function public.get_client_project(uuid) from public, anon;
grant execute on function public.get_client_project(uuid) to authenticated;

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
    'project_created', 'project_completed', 'project_deleted',
    'project_update_posted', 'project_client_joined',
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

alter table public.notifications drop constraint if exists notifications_notification_type_check;
alter table public.notifications add constraint notifications_notification_type_check check (
  notification_type in (
    'assigned', 'reassigned', 'completed', 'reopened', 'task_unblocked',
    'goal_completed', 'invitation_accepted', 'invitation_rejected',
    'member_joined', 'member_removed', 'note_added', 'daily_report_ready',
    'role_changed', 'access_changed', 'ownership_received',
    'project_added', 'project_update', 'project_comment', 'project_client_joined',
    'timer_stopped', 'blocker_mention', 'blocker_resolved',
    'daily_update_mention',
    'development_branch_detected', 'development_pr_opened',
    'development_pr_merged', 'development_needs_attention',
    'event_reminder', 'personal_event_reminder',
    'event_updated', 'event_cancelled',
    'task_due_reminder', 'task_overdue'
  )
);
alter table public.notifications drop constraint if exists notifications_entity_type_check;
alter table public.notifications add constraint notifications_entity_type_check check (
  entity_type in (
    'task', 'goal', 'resource', 'note', 'workspace', 'daily_update', 'event', 'project'
  )
);

-- Yours, from a workspace you are in or a project you are a client of.
create or replace function public.can_read_notification(
  p_workspace_id uuid, p_entity_type text, p_entity_id uuid
)
returns boolean
language sql stable security definer set search_path = public
as $$
  select public.is_workspace_member(p_workspace_id)
    or (p_entity_type = 'project' and public.is_project_client(p_entity_id));
$$;
revoke all on function public.can_read_notification(uuid, text, uuid) from public, anon;
grant execute on function public.can_read_notification(uuid, text, uuid) to authenticated;

drop policy if exists "notifications_select_own" on public.notifications;
create policy "notifications_select_own" on public.notifications
  for select using (
    user_id = (select auth.uid())
    and public.can_read_notification(workspace_id, entity_type, entity_id)
  );
drop policy if exists "notifications_update_own" on public.notifications;
create policy "notifications_update_own" on public.notifications
  for update
  using (
    user_id = (select auth.uid())
    and public.can_read_notification(workspace_id, entity_type, entity_id)
  );

alter table public.user_notification_preferences
  drop constraint if exists user_notification_preferences_key_check;
alter table public.user_notification_preferences
  add constraint user_notification_preferences_key_check check (
    preference_key in (
      'event_personal_reminders', 'event_workspace_reminders',
      'event_changes', 'event_cancellations',
      'task_assigned', 'task_status', 'task_notes', 'task_due',
      'development_branch', 'development_pr_opened', 'development_pr_merged',
      'development_attention',
      'mentions', 'blockers_resolved', 'goals', 'projects', 'members', 'daily_reports',
      'browser'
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
    when 'project_added' then 'projects'
    when 'project_update' then 'projects'
    when 'project_comment' then 'projects'
    when 'project_client_joined' then 'projects'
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

create or replace function public.workspace_permission_label(p_permission text)
returns text
language sql immutable
as $$
  select case p_permission
    when 'invite_members' then 'invite people'
    when 'manage_goals' then 'create and edit Projects and Goals'
    when 'assign_others' then 'assign work to other people'
    when 'edit_others_tasks' then 'edit other people''s tasks'
    when 'delete_others_work' then 'delete other people''s work'
    when 'manage_library' then 'manage labels, templates and shared views'
    when 'create_events' then 'create team events'
  end;
$$;

-- ── Ctrl+K ──────────────────────────────────────────────────────────────────
-- As before, and projects.
create or replace function public.search_my_workspaces(
  p_query text default '', p_limit integer default 20
)
returns table (
  kind text,
  id uuid,
  title text,
  status text,
  goal_id uuid,
  goal_name text,
  workspace_id uuid,
  workspace_name text,
  workspace_slug text,
  workspace_type text,
  workspace_accent text
)
language sql stable security invoker set search_path = public
as $$
  with asked as (
    select lower(btrim(coalesce(p_query, ''))) as q,
      array_remove(regexp_split_to_array(lower(btrim(coalesce(p_query, ''))), '\s+'), '') as words
  ),
  mine as (
    select w.id, w.name, w.slug, w.type, w.accent, w.events_enabled
    from public.workspace_members m
    join public.workspaces w on w.id = m.workspace_id
    where m.user_id = (select auth.uid())
  ),
  found as (
    select 'task' as kind, t.id, t.title, t.status, t.goal_id, g.name as goal_name,
      t.workspace_id, t.updated_at, t.status in ('completed', 'skipped') as is_over
    from mine join public.workspace_tasks t on t.workspace_id = mine.id
    left join public.goals g on g.id = t.goal_id
    -- One put away with "Clear completed" is on no page a result could open.
    where t.completed_cleared_at is null
    union all
    select 'goal', g.id, g.name, g.status, g.id, null, g.workspace_id, g.updated_at,
      g.status <> 'active'
    from mine join public.goals g on g.workspace_id = mine.id
    union all
    select 'project', p.id, p.name, p.status, null, null, p.workspace_id, p.updated_at,
      p.status in ('completed', 'archived')
    from mine join public.projects p on p.workspace_id = mine.id
    union all
    select 'event', e.id, e.title, e.status, null, null, e.workspace_id, e.updated_at, false
    from mine join public.workspace_events e on e.workspace_id = mine.id
    where e.status = 'scheduled' and (mine.events_enabled or mine.type = 'personal')
    union all
    select 'idea', i.id, i.title, i.status, null, null, i.workspace_id, i.updated_at,
      i.status = 'completed'
    from mine join public.ideas i on i.workspace_id = mine.id
    where i.archived_at is null
  )
  select f.kind, f.id, f.title, f.status, f.goal_id, f.goal_name,
    mine.id, mine.name, mine.slug, mine.type, mine.accent
  from found f
  join mine on mine.id = f.workspace_id
  cross join asked
  where not exists (
    select 1 from unnest(asked.words) as word where strpos(lower(f.title), word) = 0
  )
  order by
    case
      when asked.q = '' then 0
      when starts_with(lower(f.title), asked.q) then 0
      when strpos(' ' || lower(f.title), ' ' || asked.q) > 0 then 1
      else 2
    end,
    case when asked.q = '' then false else f.is_over end,
    f.updated_at desc, f.id
  limit least(greatest(coalesce(p_limit, 20), 1), 20);
$$;

-- ── live ────────────────────────────────────────────────────────────────────
alter table public.projects replica identity full;
alter table public.project_members replica identity full;
alter table public.project_clients replica identity full;
alter table public.project_posts replica identity full;

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'projects'
  ) then
    alter publication supabase_realtime add table public.projects;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'project_members'
  ) then
    alter publication supabase_realtime add table public.project_members;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'project_clients'
  ) then
    alter publication supabase_realtime add table public.project_clients;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'project_posts'
  ) then
    alter publication supabase_realtime add table public.project_posts;
  end if;
end;
$$;
