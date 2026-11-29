-- Migration 0050: Ideas & Things to Remember
-- Introduces Ideas & Things to Remember: a shared workspace entity that bridges thinking and execution.
-- An Idea exists independently and can optionally be referenced by Tasks and Goals.

-- ── 1. ideas ─────────────────────────────────────────────────────────────────
create table public.ideas (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  title text not null check (length(trim(title)) > 0),
  description text,
  type text not null default 'idea'
    check (type in ('idea', 'important', 'improvement', 'experiment', 'opportunity', 'problem', 'research', 'reminder', 'question')),
  status text not null default 'open'
    check (status in ('open', 'planned', 'in_progress', 'completed', 'archived')),
  created_by uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);

create index ideas_workspace_idx on public.ideas (workspace_id);
create index ideas_workspace_archived_idx on public.ideas (workspace_id, archived_at);

create trigger trg_ideas_updated_at
  before update on public.ideas
  for each row execute function public.set_updated_at();

-- ── 2. idea_credits ──────────────────────────────────────────────────────────
create table public.idea_credits (
  id uuid primary key default gen_random_uuid(),
  idea_id uuid not null references public.ideas(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  constraint idea_credits_unique_user unique (idea_id, user_id)
);

create index idea_credits_idea_idx on public.idea_credits (idea_id);
create index idea_credits_user_idx on public.idea_credits (user_id);

-- ── 3. Reference Idea in Tasks & Goals ───────────────────────────────────────
alter table public.workspace_tasks
  add column idea_id uuid references public.ideas(id) on delete set null;

create index workspace_tasks_idea_idx
  on public.workspace_tasks (idea_id) where idea_id is not null;

alter table public.goals
  add column idea_id uuid references public.ideas(id) on delete set null;

create index goals_idea_idx
  on public.goals (idea_id) where idea_id is not null;

-- ── 4. Deterministic Idea Status Recalculation ──────────────────────────────
create or replace function public.recalculate_idea_status(p_idea_id uuid)
returns void language plpgsql set search_path = public as $$
declare
  v_archived_at timestamptz;
  v_task_count int := 0;
  v_completed_task_count int := 0;
  v_active_task_count int := 0; -- working, paused, blocked
  v_goal_count int := 0;
  v_completed_goal_count int := 0;
  v_active_goal_count int := 0;
  v_new_status text;
begin
  if p_idea_id is null then
    return;
  end if;

  select archived_at into v_archived_at
  from public.ideas
  where id = p_idea_id;

  if not found then
    return;
  end if;

  -- If manually archived, status remains archived
  if v_archived_at is not null then
    update public.ideas
    set status = 'archived'
    where id = p_idea_id and status <> 'archived';
    return;
  end if;

  -- Count linked tasks
  select
    count(*),
    count(*) filter (where status in ('completed', 'skipped')),
    count(*) filter (where status in ('working', 'paused', 'blocked'))
  into v_task_count, v_completed_task_count, v_active_task_count
  from public.workspace_tasks
  where idea_id = p_idea_id;

  -- Count linked goals
  select
    count(*),
    count(*) filter (where status in ('completed', 'archived')),
    count(*) filter (where status = 'active')
  into v_goal_count, v_completed_goal_count, v_active_goal_count
  from public.goals
  where idea_id = p_idea_id;

  -- Determine status
  if (v_task_count + v_goal_count) = 0 then
    v_new_status := 'open';
  elsif (v_task_count = v_completed_task_count) and (v_goal_count = v_completed_goal_count) then
    v_new_status := 'completed';
  elsif v_active_task_count > 0 or (v_goal_count > 0 and v_completed_task_count < v_goal_count) or (v_task_count > 0 and v_completed_task_count > 0) then
    v_new_status := 'in_progress';
  else
    v_new_status := 'planned';
  end if;

  update public.ideas
  set status = v_new_status
  where id = p_idea_id and status <> v_new_status;
end;
$$;

-- Trigger functions for task & goal changes
create or replace function public.trg_workspace_tasks_idea_status()
returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op = 'UPDATE' or tg_op = 'DELETE' then
    if old.idea_id is not null then
      perform public.recalculate_idea_status(old.idea_id);
    end if;
  end if;

  if tg_op = 'INSERT' or tg_op = 'UPDATE' then
    if new.idea_id is not null then
      perform public.recalculate_idea_status(new.idea_id);
    end if;
  end if;

  return null;
end;
$$;

create trigger trg_workspace_tasks_idea_status
  after insert or update of idea_id, status or delete on public.workspace_tasks
  for each row execute function public.trg_workspace_tasks_idea_status();

create or replace function public.trg_goals_idea_status()
returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op = 'UPDATE' or tg_op = 'DELETE' then
    if old.idea_id is not null then
      perform public.recalculate_idea_status(old.idea_id);
    end if;
  end if;

  if tg_op = 'INSERT' or tg_op = 'UPDATE' then
    if new.idea_id is not null then
      perform public.recalculate_idea_status(new.idea_id);
    end if;
  end if;

  return null;
end;
$$;

create trigger trg_goals_idea_status
  after insert or update of idea_id, status or delete on public.goals
  for each row execute function public.trg_goals_idea_status();

-- Trigger on ideas table to re-evaluate when archived_at changes
create or replace function public.trg_ideas_archived_status()
returns trigger language plpgsql set search_path = public as $$
begin
  if (old.archived_at is null and new.archived_at is not null) or
     (old.archived_at is not null and new.archived_at is null) then
    perform public.recalculate_idea_status(new.id);
  end if;
  return new;
end;
$$;

create trigger trg_ideas_archived_status
  after update of archived_at on public.ideas
  for each row execute function public.trg_ideas_archived_status();

-- ── 5. Row Level Security ────────────────────────────────────────────────────
alter table public.ideas enable row level security;
alter table public.idea_credits enable row level security;

create policy "ideas_select_member" on public.ideas
  for select using (public.is_workspace_member(workspace_id));

create policy "ideas_insert_member" on public.ideas
  for insert with check (
    created_by = auth.uid() and public.is_workspace_member(workspace_id)
  );

create policy "ideas_update_member" on public.ideas
  for update using (public.is_workspace_member(workspace_id))
  with check (public.is_workspace_member(workspace_id));

create policy "ideas_delete_authorized" on public.ideas
  for delete using (
    created_by = auth.uid()
    or exists (
      select 1 from public.workspaces w
      where w.id = workspace_id and w.owner_id = auth.uid()
    )
  );

create policy "idea_credits_select_member" on public.idea_credits
  for select using (
    exists (
      select 1 from public.ideas i
      where i.id = idea_id and public.is_workspace_member(i.workspace_id)
    )
  );

create policy "idea_credits_insert_member" on public.idea_credits
  for insert with check (
    exists (
      select 1 from public.ideas i
      where i.id = idea_id and public.is_workspace_member(i.workspace_id)
    ) and public.is_workspace_member(
      (select workspace_id from public.ideas where id = idea_id), user_id
    )
  );

create policy "idea_credits_delete_member" on public.idea_credits
  for delete using (
    exists (
      select 1 from public.ideas i
      where i.id = idea_id and public.is_workspace_member(i.workspace_id)
    )
  );

grant select, insert, update, delete on public.ideas to authenticated;
grant select, insert, update, delete on public.idea_credits to authenticated;

-- ── 6. Realtime ─────────────────────────────────────────────────────────────
alter publication supabase_realtime add table public.ideas;
