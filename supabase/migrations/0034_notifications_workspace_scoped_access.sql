-- Workspace-scoped notification access.
-- Run this once in Supabase Dashboard → SQL Editor, after 0033.
--
-- A notification belongs to a workspace (notifications.workspace_id, 0025) and
-- the app now shows it only in that workspace's bell -- plus, for the Personal
-- Workspace, every shared workspace's. Two gaps in 0025 meant the database
-- didn't enforce what the UI promises:
--
-- 1. The policies only checked `user_id = auth.uid()`. Someone removed from a
--    workspace (or who left it) kept read access to every notification it had
--    ever sent them -- task titles, goal names, member names -- for a workspace
--    they're no longer authorised to see. The policies now also require
--    CURRENT membership of the notification's workspace, the same rule every
--    other workspace-owned table uses (is_workspace_member, 0009).
--
-- 2. The update grant covered every column, so a user could rewrite their own
--    notification's workspace_id/title/body, breaking the workspace
--    association the bell groups and filters on. Marking read/unread is the
--    only update the client ever makes, so the grant narrows to read_at.

drop policy if exists "notifications_select_own" on public.notifications;
create policy "notifications_select_own" on public.notifications
  for select using (
    user_id = auth.uid() and public.is_workspace_member(workspace_id)
  );

drop policy if exists "notifications_update_own" on public.notifications;
create policy "notifications_update_own" on public.notifications
  for update
  using (user_id = auth.uid() and public.is_workspace_member(workspace_id))
  with check (user_id = auth.uid() and public.is_workspace_member(workspace_id));

revoke update on public.notifications from authenticated;
grant update (read_at) on public.notifications to authenticated;

-- A shared workspace's bell queries one (user, workspace) pair, newest first.
-- The existing (user_id, created_at) indexes would scan every one of the
-- user's notifications across all workspaces and filter.
create index if not exists notifications_user_workspace_created_idx
  on public.notifications (user_id, workspace_id, created_at desc);
