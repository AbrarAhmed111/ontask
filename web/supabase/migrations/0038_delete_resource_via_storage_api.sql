-- Resources: remove files through the Storage API, not SQL
-- Run this once in Supabase Dashboard → SQL Editor, after 0037.
--
-- Why: delete_workspace_resource() (0026) removed the file by running
--   delete from storage.objects where ...
-- Supabase Storage now rejects that -- "Direct deletion from storage tables is
-- not allowed. Use the Storage API instead." -- so the whole function raised
-- and no resource could be deleted. Even where SQL deletes are still allowed,
-- deleting the row this way leaves the file's bytes behind in the underlying
-- object store, so the "deleted" file was never really gone.
--
-- Now the work is split:
--   1. delete_workspace_resource() keeps its authorisation (only the uploader
--      or the workspace owner) but removes just the metadata row and logs the
--      deletion. Same name and signature, so callers don't change.
--   2. The client then removes the object with the Storage API, which deletes
--      the bytes as well. That runs under the caller's own permissions, so
--      storage needs a DELETE policy (below) that mirrors the rule in (1): the
--      member who uploaded the object, or the workspace owner.
--
-- If step 2 ever fails the resource is still gone from the app (step 1
-- committed); at worst an unreachable file is left in the bucket.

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

  delete from public.workspace_resources where id = p_resource_id;

  insert into public.task_events (task_id, workspace_id, goal_id, actor_id, event_type, metadata)
    values (null, v_row.workspace_id, v_row.goal_id, v_user_id, 'resource_deleted',
      jsonb_build_object('file_name', v_row.file_name));
end;
$$;

grant execute on function public.delete_workspace_resource(uuid) to authenticated;

-- Path convention '{workspace_id}/{uuid}-{filename}' (see 0026) again lets
-- the workspace be read straight from the object's name. `owner_id` is the
-- user the Storage API recorded as the uploader.
drop policy if exists "workspace_resources_storage_delete" on storage.objects;
create policy "workspace_resources_storage_delete" on storage.objects
  for delete using (
    bucket_id = 'workspace-resources'
    and public.is_workspace_member(((storage.foldername(name))[1])::uuid)
    and (
      owner_id = (select auth.uid())::text
      or exists (
        select 1 from public.workspaces w
        where w.id = ((storage.foldername(name))[1])::uuid
          and w.owner_id = (select auth.uid())
      )
    )
  );
