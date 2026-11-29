-- Events: the owner chooses which event the Overview's "Upcoming event" card
-- features. Follows 20260927120000_development_clear_completed.sql.
--
-- Stored on the workspace, so it is written like every other Events setting:
-- by the owner, through workspaces_update_owner. Null = the default, the next
-- workspace event for each member. The app falls back to that default whenever
-- the featured event has nothing live or ahead (over, cancelled); deleting it
-- clears the choice here.
--
-- Only a WORKSPACE event of the same workspace can be featured: a personal
-- event is private to its creator, and another workspace's event isn't this
-- Overview's to show.

alter table public.workspaces
  add column if not exists events_featured_event_id uuid
    references public.workspace_events (id) on delete set null;

create or replace function public.check_workspace_featured_event()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if new.events_featured_event_id is null then
    return new;
  end if;
  if not exists (
    select 1 from public.workspace_events
    where id = new.events_featured_event_id
      and workspace_id = new.id
      and scope = 'workspace'
  ) then
    raise exception 'only a workspace event of this workspace can be shown on the Overview'
      using errcode = '23514';
  end if;
  return new;
end;
$$;

revoke all on function public.check_workspace_featured_event()
  from public, anon, authenticated;

drop trigger if exists workspaces_check_featured_event on public.workspaces;
create trigger workspaces_check_featured_event
  before insert or update of events_featured_event_id on public.workspaces
  for each row
  execute function public.check_workspace_featured_event();
