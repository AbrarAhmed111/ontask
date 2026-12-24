-- Phase 5 — Shared Workspace Foundation
-- Run this once in Supabase Dashboard → SQL Editor, after 0001-0003.

create table public.workspaces (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  description text,
  -- References profiles, not auth.users directly, so PostgREST can embed
  -- owner name/avatar in a single select (profiles.id mirrors auth.users.id
  -- 1:1 via its own FK+cascade, so this is equally safe and always in sync).
  owner_id uuid not null references public.profiles(id) on delete cascade,
  timezone text not null default 'UTC',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger trg_workspaces_updated_at
  before update on public.workspaces
  for each row execute function public.set_updated_at();

create table public.workspace_members (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  role text not null default 'member' check (role in ('owner', 'member')),
  joined_at timestamptz not null default now(),
  unique (workspace_id, user_id)
);

create index workspace_members_user_idx on public.workspace_members (user_id);
create index workspace_members_workspace_idx on public.workspace_members (workspace_id);

alter table public.workspaces enable row level security;
alter table public.workspace_members enable row level security;

-- Visible only to members — checked against workspace_members, not owner_id
-- alone, so members (not just the owner) can see workspace metadata.
create policy "workspaces_select_member" on public.workspaces
  for select using (
    exists (
      select 1 from public.workspace_members
      where workspace_id = workspaces.id and user_id = auth.uid()
    )
  );
create policy "workspaces_insert_self" on public.workspaces
  for insert with check (auth.uid() = owner_id);
create policy "workspaces_update_owner" on public.workspaces
  for update using (auth.uid() = owner_id) with check (auth.uid() = owner_id);
create policy "workspaces_delete_owner" on public.workspaces
  for delete using (auth.uid() = owner_id);
grant select, insert, update, delete on public.workspaces to authenticated;

-- Self-referencing on purpose: lets any member see the full member list of a
-- workspace they belong to (a safe, standard RLS pattern — the EXISTS check
-- only ever needs "is auth.uid() a member of this workspace", which doesn't
-- recurse into itself circularly).
create policy "workspace_members_select_member" on public.workspace_members
  for select using (
    exists (
      select 1 from public.workspace_members m2
      where m2.workspace_id = workspace_members.workspace_id
        and m2.user_id = auth.uid()
    )
  );
-- Direct inserts are owner-only for now — Phase 6's invitation-accept flow
-- adds members through its own SECURITY DEFINER function, not this policy.
create policy "workspace_members_insert_owner" on public.workspace_members
  for insert with check (
    exists (
      select 1 from public.workspaces w
      where w.id = workspace_id and w.owner_id = auth.uid()
    )
  );
create policy "workspace_members_delete_self_or_owner" on public.workspace_members
  for delete using (
    user_id = auth.uid()
    or exists (
      select 1 from public.workspaces w
      where w.id = workspace_id and w.owner_id = auth.uid()
    )
  );
grant select, insert, delete on public.workspace_members to authenticated;

-- Auto-adds the creator as the owner member — sidesteps the bootstrapping
-- problem where the first member row can't be inserted by a normal
-- membership-checked policy because no membership exists yet.
create or replace function public.handle_new_workspace()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  insert into public.workspace_members (workspace_id, user_id, role)
  values (new.id, new.owner_id, 'owner');
  return new;
end;
$$;

create trigger on_workspace_created
  after insert on public.workspaces
  for each row execute function public.handle_new_workspace();
