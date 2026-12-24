-- Lets a workspace owner clear out invitation history — cancelled,
-- rejected, or expired rows — that 0005 never gave a way to delete.
-- Deliberately excludes 'pending': cancelling a live invitation still goes
-- through the existing update-to-'cancelled' path (workspace_invitations_
-- update_owner from 0005), never a hard delete, so there's always a
-- consistent trail of what was sent while it's still outstanding.
create policy "workspace_invitations_delete_owner" on public.workspace_invitations
  for delete using (
    status <> 'pending'
    and exists (
      select 1 from public.workspaces w
      where w.id = workspace_id and w.owner_id = auth.uid()
    )
  );

grant delete on public.workspace_invitations to authenticated;
