-- Deleting a shared workspace.
--
-- Its Owner could never do it directly: the rows that go with it log "member
-- removed" and "Goal deleted" for whoever is signed in, into a workspace that
-- is no longer there, and the whole delete is refused. Those triggers say
-- nothing when nobody is signed in, so this runs for the service role only and
-- is told who asks. src/app/api/workspace-delete/route.ts has checked that.
--
-- Gives back the files that were the workspace's. They are deleted through the
-- Storage API afterwards: a row deleted here would leave the file itself.
create or replace function public.delete_workspace(p_workspace_id uuid, p_user_id uuid)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_files jsonb;
begin
  -- Locked: a handover at the same moment comes first or finds nothing.
  perform 1 from public.workspaces
    where id = p_workspace_id and owner_id = p_user_id and type = 'shared' for update;
  if not found then
    raise exception 'only the workspace owner can delete it' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('bucket', o.bucket_id, 'path', o.name)), '[]')
    into v_files
    from storage.objects o
    where (o.bucket_id = 'workspace-resources'
        and split_part(o.name, '/', 1) = p_workspace_id::text)
      or (o.bucket_id = 'chat-files' and split_part(o.name, '/', 1) in (
        select c.id::text from public.conversations c where c.workspace_id = p_workspace_id));

  delete from public.workspaces where id = p_workspace_id;
  return v_files;
end;
$$;

revoke all on function public.delete_workspace(uuid, uuid) from public, anon, authenticated;
grant execute on function public.delete_workspace(uuid, uuid) to service_role;
