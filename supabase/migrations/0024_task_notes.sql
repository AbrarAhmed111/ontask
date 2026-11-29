-- Phase 12 (cont.) — Shared Task Notes
-- Run this once in Supabase Dashboard → SQL Editor, after 0021-0023.
--
-- Notes are shared, human-written context on a task -- visible to every
-- member who can already see that task (Rule 3). They apply to ANY
-- workspace task, flat or goal-scoped, since the spec's Rule 1 explicitly
-- lists "Shared notes" as something a flat task can have. RLS deliberately
-- has no direct workspace_id/goal_id column to trust or keep in sync --
-- membership is always re-derived from task_id via a join to
-- workspace_tasks, the same way every policy elsewhere in this schema
-- checks membership rather than trusting a client-supplied value.

create table public.task_notes (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references public.workspace_tasks(id) on delete cascade,
  author_id uuid not null references public.profiles(id) on delete cascade,
  content text not null check (char_length(content) between 1 and 4000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index task_notes_task_idx on public.task_notes (task_id, created_at asc);

create trigger trg_task_notes_updated_at
  before update on public.task_notes
  for each row execute function public.set_updated_at();

alter table public.task_notes enable row level security;

create policy "task_notes_select_member" on public.task_notes
  for select using (
    exists (
      select 1 from public.workspace_tasks wt
      where wt.id = task_notes.task_id
        and public.is_workspace_member(wt.workspace_id)
    )
  );
create policy "task_notes_insert_member" on public.task_notes
  for insert with check (
    author_id = auth.uid()
    and exists (
      select 1 from public.workspace_tasks wt
      where wt.id = task_notes.task_id
        and public.is_workspace_member(wt.workspace_id)
    )
  );
-- Edit/delete are author-only (section 12: "Edit own note" / "Delete own
-- note") -- no moderation role exists yet, matching the doc's "potentially
-- support... appropriate workspace permissions for moderation" as a stretch,
-- not a v1 requirement.
create policy "task_notes_update_own" on public.task_notes
  for update using (author_id = auth.uid()) with check (author_id = auth.uid());
create policy "task_notes_delete_own" on public.task_notes
  for delete using (author_id = auth.uid());
grant select, insert, update, delete on public.task_notes to authenticated;
alter publication supabase_realtime add table public.task_notes;

-- Logs note_added/note_updated/note_deleted into the general activity log.
-- workspace_id/goal_id are looked up fresh from workspace_tasks each time
-- rather than trusted from any column on task_notes itself (there isn't
-- one) -- consistent with how log_workspace_task_created resolves
-- parent/goal context via lookup rather than a stored denormalized value.
create or replace function public.log_task_note_change()
returns trigger language plpgsql security definer set search_path = public
as $$
declare
  v_task_id uuid;
  v_actor uuid;
  v_event_type text;
  v_workspace_id uuid;
  v_goal_id uuid;
  v_task_title text;
begin
  if TG_OP = 'DELETE' then
    v_task_id := old.task_id;
    v_actor := auth.uid();
    v_event_type := 'note_deleted';
  elsif TG_OP = 'INSERT' then
    v_task_id := new.task_id;
    v_actor := new.author_id;
    v_event_type := 'note_added';
  else
    v_task_id := new.task_id;
    v_actor := new.author_id;
    v_event_type := 'note_updated';
  end if;

  select workspace_id, goal_id, title into v_workspace_id, v_goal_id, v_task_title
    from public.workspace_tasks where id = v_task_id;
  if v_workspace_id is null or v_actor is null then
    return coalesce(new, old);
  end if;

  insert into public.task_events (task_id, workspace_id, goal_id, actor_id, event_type, metadata)
    values (v_task_id, v_workspace_id, v_goal_id, v_actor, v_event_type,
      jsonb_build_object('title', v_task_title));

  return coalesce(new, old);
end;
$$;

create trigger trg_task_notes_log_insert
  after insert on public.task_notes
  for each row execute function public.log_task_note_change();
create trigger trg_task_notes_log_update
  after update on public.task_notes
  for each row execute function public.log_task_note_change();
create trigger trg_task_notes_log_delete
  after delete on public.task_notes
  for each row execute function public.log_task_note_change();
