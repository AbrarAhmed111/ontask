-- Any member of a workspace could read its Slack bot token through the API: 0045
-- let members select the whole row, and since 20261202120000 every change to the
-- row was also sent to their browsers, token included.
--
-- Can be applied before or after deploying the app, which never read the table
-- as the person signed in. It does not take back a token somebody already has:
-- for that, revoke the token in Slack and connect again.

-- Whole-table rights first, as they would outrank the ones per column.
revoke all on public.workspace_slack_connections from public, anon, authenticated;

-- What live updates need, and all they now carry: Realtime sends the columns the
-- subscriber may select, looks the row up by id, and filters on workspace_id.
-- Everything shown on screen comes from get_workspace_slack_status(). A column
-- added later stays private until it is granted here.
grant select (id, workspace_id) on public.workspace_slack_connections to authenticated;

-- Connecting, settings and disconnecting are routes that check the role and then
-- write as the service role. Nothing wrote as the Owner or an Admin.
drop policy if exists "workspace_slack_connections_insert_owner_admin" on public.workspace_slack_connections;
drop policy if exists "workspace_slack_connections_update_owner_admin" on public.workspace_slack_connections;
drop policy if exists "workspace_slack_connections_delete_owner_admin" on public.workspace_slack_connections;
