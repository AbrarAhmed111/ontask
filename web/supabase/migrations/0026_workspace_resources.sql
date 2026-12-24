-- Phase 12 (cont.) — Workspace Resources
-- Run this once in Supabase Dashboard → SQL Editor, after 0021-0025.
--
-- Resources belong to the workspace, optionally associated with a Goal
-- (never duplicated per-goal — section 21). Files live in Supabase Storage;
-- this table stores only metadata. Storage path convention:
-- `{workspace_id}/{uuid}-{filename}` — chosen specifically so storage RLS
-- can check membership straight from the path itself
-- (storage.foldername(name)[1] = the workspace_id segment) without needing
-- a second lookup into this metadata table.

create table public.workspace_resources (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  goal_id uuid references public.goals(id) on delete set null,
  uploaded_by uuid not null references public.profiles(id) on delete cascade,
  file_name text not null,
  file_type text not null,
  file_size bigint not null check (file_size >= 0),
  storage_path text not null unique,
  description text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index workspace_resources_workspace_idx
  on public.workspace_resources (workspace_id, created_at desc);
create index workspace_resources_goal_idx
  on public.workspace_resources (goal_id) where goal_id is not null;

create trigger trg_workspace_resources_updated_at
  before update on public.workspace_resources
  for each row execute function public.set_updated_at();

alter table public.workspace_resources enable row level security;

create policy "workspace_resources_select_member" on public.workspace_resources
  for select using (public.is_workspace_member(workspace_id));
create policy "workspace_resources_insert_member" on public.workspace_resources
  for insert with check (
    uploaded_by = auth.uid() and public.is_workspace_member(workspace_id)
  );
create policy "workspace_resources_update_own_or_owner" on public.workspace_resources
  for update using (
    uploaded_by = auth.uid()
    or exists (select 1 from public.workspaces w where w.id = workspace_id and w.owner_id = auth.uid())
  ) with check (public.is_workspace_member(workspace_id));
-- Delete goes through delete_workspace_resource() below (it must also
-- remove the storage object atomically) -- no direct delete policy.
grant select, insert, update on public.workspace_resources to authenticated;
alter publication supabase_realtime add table public.workspace_resources;

-- Logs resource_uploaded/updated on the general activity log. Deletion is
-- logged inside delete_workspace_resource() itself, not a trigger, since by
-- the time an AFTER DELETE trigger fires the row (and any goal_id it had)
-- would still be readable via OLD -- either works, but keeping deletion's
-- log entry in the same RPC as the storage-object cleanup keeps both
-- side effects of "delete a resource" in one place.
create or replace function public.log_workspace_resource_change()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  insert into public.task_events (task_id, workspace_id, goal_id, actor_id, event_type, metadata)
    values (null, new.workspace_id, new.goal_id, new.uploaded_by,
      case when TG_OP = 'INSERT' then 'resource_uploaded' else 'resource_updated' end,
      jsonb_build_object('file_name', new.file_name));
  return new;
end;
$$;

create trigger trg_workspace_resources_log_insert
  after insert on public.workspace_resources
  for each row execute function public.log_workspace_resource_change();
create trigger trg_workspace_resources_log_update
  after update on public.workspace_resources
  for each row execute function public.log_workspace_resource_change();

-- Atomically removes both the storage object and its metadata row, and
-- logs the deletion -- SECURITY DEFINER because deleting from
-- storage.objects on the uploader's behalf needs to bypass its own RLS
-- (storage policies only allow a row's own uploader to touch it directly;
-- a workspace owner removing someone else's upload otherwise couldn't).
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
  if v_row.uploaded_by <> v_user_id and not exists (
    select 1 from public.workspaces w where w.id = v_row.workspace_id and w.owner_id = v_user_id
  ) then
    raise exception 'not authorized';
  end if;

  delete from storage.objects where bucket_id = 'workspace-resources' and name = v_row.storage_path;
  delete from public.workspace_resources where id = p_resource_id;

  insert into public.task_events (task_id, workspace_id, goal_id, actor_id, event_type, metadata)
    values (null, v_row.workspace_id, v_row.goal_id, v_user_id, 'resource_deleted',
      jsonb_build_object('file_name', v_row.file_name));
end;
$$;

grant execute on function public.delete_workspace_resource(uuid) to authenticated;

-- ── Supabase Storage ─────────────────────────────────────────────────────
-- Private bucket -- files are only ever reached through signed URLs the
-- frontend requests after an RLS-gated metadata read, never a public URL.
insert into storage.buckets (id, name, public)
values ('workspace-resources', 'workspace-resources', false)
on conflict (id) do nothing;

-- storage.objects already ships with row level security enabled; only
-- policies are needed. Path convention '{workspace_id}/{uuid}-{filename}'
-- means membership can be checked directly from the path's first segment,
-- with no join back to workspace_resources required.
create policy "workspace_resources_storage_select" on storage.objects
  for select using (
    bucket_id = 'workspace-resources'
    and public.is_workspace_member(((storage.foldername(name))[1])::uuid)
  );
create policy "workspace_resources_storage_insert" on storage.objects
  for insert with check (
    bucket_id = 'workspace-resources'
    and public.is_workspace_member(((storage.foldername(name))[1])::uuid)
  );
