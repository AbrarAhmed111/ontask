-- 1. Deletes reach filtered subscriptions.
--
-- The app subscribes with a filter (workspace_id=eq.X, goal_id=eq.X, ...). A
-- DELETE is only matched against the old row, and by default the WAL carries
-- just its primary key, so the filter has nothing to compare and a deleted
-- task stays on everyone else's screen. 20261202120000 fixed this for members,
-- invitations and Slack; these are the other subscribed tables that lose rows.
-- (task_events is left out on purpose: it is append-heavy and its rows only go
-- away with their workspace.)

alter table public.workspace_tasks replica identity full;
alter table public.task_collaborators replica identity full;
alter table public.task_dependencies replica identity full;
alter table public.task_notes replica identity full;
alter table public.task_blockers replica identity full;
alter table public.task_blocker_mentions replica identity full;
alter table public.task_development replica identity full;
alter table public.goals replica identity full;
alter table public.goal_repositories replica identity full;
alter table public.ideas replica identity full;
alter table public.workspace_resources replica identity full;
alter table public.workspace_events replica identity full;
alter table public.work_sessions replica identity full;
alter table public.daily_updates replica identity full;
alter table public.daily_update_items replica identity full;
alter table public.notifications replica identity full;
alter table public.workspace_github_connections replica identity full;
alter table public.workspace_github_repositories replica identity full;

-- 2. The Ideas list subscribes to idea_credits, which was never published.

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public'
      and tablename = 'idea_credits'
  ) then
    alter publication supabase_realtime add table public.idea_credits;
  end if;
end;
$$;

-- 3. Presence ("who's online", "who's editing") is for workspace members only.
--
-- The app joins these topics as private channels, which Realtime authorizes
-- against the policies on realtime.messages:
--   presence:workspace:<workspace id>
--   presence:task:<task id>

create or replace function public.can_join_presence_topic(p_topic text)
returns boolean
language plpgsql security definer stable set search_path = public
as $$
declare
  v_kind text := split_part(p_topic, ':', 2);
  v_id uuid;
begin
  if auth.uid() is null
    or p_topic is null
    or p_topic !~ '^presence:(workspace|task):[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$'
  then
    return false;
  end if;
  v_id := split_part(p_topic, ':', 3)::uuid;

  if v_kind = 'workspace' then
    return public.is_workspace_member(v_id, auth.uid());
  end if;
  return exists (
    select 1 from public.workspace_tasks t
    where t.id = v_id and public.is_workspace_member(t.workspace_id, auth.uid())
  );
end;
$$;

revoke all on function public.can_join_presence_topic(text) from public, anon;
grant execute on function public.can_join_presence_topic(text) to authenticated;

-- Reading covers 'broadcast' as well as 'presence': Realtime may check a
-- channel's broadcast read permission when it is joined. Nothing can be
-- broadcast, because only presence is writable.
drop policy if exists "presence_topics_select_member" on realtime.messages;
create policy "presence_topics_select_member" on realtime.messages
  for select to authenticated
  using (
    realtime.messages.extension in ('presence', 'broadcast')
    and public.can_join_presence_topic((select realtime.topic()))
  );

drop policy if exists "presence_topics_insert_member" on realtime.messages;
create policy "presence_topics_insert_member" on realtime.messages
  for insert to authenticated
  with check (
    realtime.messages.extension = 'presence'
    and public.can_join_presence_topic((select realtime.topic()))
  );
