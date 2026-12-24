-- Contextual onboarding tours — remembering who has seen which tour
-- Run this once in Supabase Dashboard → SQL Editor, after 0038.
--
-- OnTask shows a short guided tour the first time someone opens their Personal
-- Workspace, and another the first time they open each Shared Workspace. This
-- table is the "have they already seen it?" memory.
--
--   one row per (user, workspace, tour)   -> a tour is offered per workspace,
--                                            not once globally: workspace B's
--                                            people and layout are new even
--                                            if workspace A's tour was done
--   outcome 'completed' | 'skipped'       -> either way it is not shown again
--                                            on its own; it can always be
--                                            replayed from Settings
--
-- A person's Personal Workspace is an ordinary workspace row, so the personal
-- tour is just another (user, workspace, tour) row -- no per-user column or
-- second mechanism.
--
-- Stored here rather than in the browser so it holds across devices and after
-- clearing site data (the same reason profiles.personal_welcome_seen_at is on
-- the profile, 0029). Rows go away with the user or the workspace.
--
-- Everyone who is already a member of a workspace when this runs is treated as
-- onboarded there, exactly as 0029 did for the welcome dialog: a long-standing
-- user should not get a "first time here" tour of a workspace they use daily.
-- The backfill only runs on the run that creates the table, so re-running this
-- file later can never mark a genuinely new member as onboarded. To offer the
-- tours to existing members too, delete the INSERT below before running.

do $$
begin
  if to_regclass('public.user_tour_progress') is null then
    create table public.user_tour_progress (
      user_id uuid not null references public.profiles(id) on delete cascade,
      workspace_id uuid not null references public.workspaces(id) on delete cascade,
      -- Which tour ('personal-workspace', 'shared-workspace'). Free text on
      -- purpose: the application owns the list, and a new tour shouldn't need
      -- a migration.
      tour_id text not null,
      outcome text not null check (outcome in ('completed', 'skipped')),
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      primary key (user_id, workspace_id, tour_id)
    );

    insert into public.user_tour_progress (user_id, workspace_id, tour_id, outcome)
    select
      m.user_id,
      m.workspace_id,
      case when w.type = 'personal' then 'personal-workspace' else 'shared-workspace' end,
      'skipped'
    from public.workspace_members m
    join public.workspaces w on w.id = m.workspace_id
    on conflict do nothing;
  end if;
end;
$$;

drop trigger if exists trg_user_tour_progress_updated_at on public.user_tour_progress;
create trigger trg_user_tour_progress_updated_at
  before update on public.user_tour_progress
  for each row execute function public.set_updated_at();

alter table public.user_tour_progress enable row level security;

-- Your own progress, and only in workspaces you belong to. Nobody can read or
-- write anyone else's, and nothing here is visible to other members.
drop policy if exists "user_tour_progress_select_own" on public.user_tour_progress;
create policy "user_tour_progress_select_own" on public.user_tour_progress
  for select using (user_id = auth.uid());

drop policy if exists "user_tour_progress_insert_own" on public.user_tour_progress;
create policy "user_tour_progress_insert_own" on public.user_tour_progress
  for insert with check (
    user_id = auth.uid()
    and public.is_workspace_member(workspace_id)
  );

drop policy if exists "user_tour_progress_update_own" on public.user_tour_progress;
create policy "user_tour_progress_update_own" on public.user_tour_progress
  for update using (user_id = auth.uid())
  with check (
    user_id = auth.uid()
    and public.is_workspace_member(workspace_id)
  );

-- No delete: rows are removed by the foreign-key cascades above.
grant select, insert, update on public.user_tour_progress to authenticated;
