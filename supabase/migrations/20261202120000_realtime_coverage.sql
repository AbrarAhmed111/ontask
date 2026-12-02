-- Realtime coverage for the invitation, workspace-settings, workspace-list and
-- Slack screens, which previously loaded once and went stale.
--
-- Filtered postgres_changes subscriptions (filter: workspace_id=eq.X or
-- user_id=eq.X) only deliver DELETE events when the old row carries the
-- filtered column. REPLICA IDENTITY FULL puts the whole old row in the WAL for
-- these tables so a removal (member removed, invitation deleted, Slack
-- disconnected) reaches the subscriber. Row cost is small on these tables.
--
-- Realtime still applies RLS per subscriber, so publishing a table never shows
-- a user rows they cannot already SELECT.

alter table public.workspace_members replica identity full;
alter table public.workspace_invitations replica identity full;
alter table public.workspace_slack_connections replica identity full;

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public'
      and tablename = 'workspace_invitations'
  ) then
    alter publication supabase_realtime add table public.workspace_invitations;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public'
      and tablename = 'workspaces'
  ) then
    alter publication supabase_realtime add table public.workspaces;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public'
      and tablename = 'workspace_slack_connections'
  ) then
    alter publication supabase_realtime add table public.workspace_slack_connections;
  end if;
end;
$$;
