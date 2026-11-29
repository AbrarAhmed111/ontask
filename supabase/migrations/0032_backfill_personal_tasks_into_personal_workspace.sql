-- Phase 13 (cont.) — Carry existing personal tasks into the Personal Workspace
-- Run this once in Supabase Dashboard → SQL Editor, after 0031.
--
-- Signed-in users used to have a "personal dashboard" at / backed by the
-- personal_tasks table. Their Personal Workspace (0028) replaces it, so
-- without this file every existing user's cloud tasks would silently vanish
-- from the app. This copies them across, once.
--
-- NON-DESTRUCTIVE: personal_tasks (and its time entries' history) is left
-- exactly where it is; the app just stops reading it. Drop it in a later
-- migration once you're happy with the result.
--
-- Mapping — same shape 0021 gave existing task hierarchies, and the same as
-- the guest import (0031):
--   * standalone personal task        -> ordinary workspace task
--   * parent task WITH subtasks       -> a Goal named after it, holding the
--                                        parent task and its subtasks
--   * pending -> queued, working -> paused (open timers are closed first —
--     the elapsed time is added to the task, nothing is lost)
--   * recorded time entries are re-pointed at the new workspace task, so the
--     history (and the Daily Report's view of it) survives with its ORIGINAL
--     timestamps.
-- The ids are reused (a personal task's id becomes its workspace task's id),
-- which is what makes this safe to re-run: anything already copied is skipped.
--
-- Activity: inserting tasks/goals fires the normal "created" activity events,
-- which would make years-old tasks look like they were created today. Those
-- specific events are removed again at the end so the activity feed and the
-- next Daily Report aren't polluted by a data copy.
--
-- Run it as one script (the SQL editor executes a pasted script atomically);
-- it uses session-scoped temp tables so it also works statement-by-statement.

drop table if exists _personal_backfill_run;
create temp table _personal_backfill_run as
  select clock_timestamp() as started_at;

-- ── 1. close open timers on legacy personal tasks ───────────────────────────
-- The single-open-timer-per-user index spans personal and workspace entries,
-- and an "open" entry can't be re-pointed at a workspace task cleanly, so
-- close them now and park the task, folding the elapsed time into the task.
do $$
declare
  r record;
  v_duration integer;
begin
  for r in
    select id, task_id, started_at
    from public.task_time_entries
    where task_kind = 'personal' and ended_at is null
  loop
    v_duration := greatest(0, extract(epoch from (now() - r.started_at))::integer);
    update public.task_time_entries
      set ended_at = now(), duration_seconds = v_duration
      where id = r.id;
    update public.personal_tasks
      set actual_seconds = actual_seconds + v_duration,
          status = 'paused',
          started_at = null
      where id = r.task_id;
  end loop;
end;
$$;

-- ── 2. one Goal per parent task that has subtasks ───────────────────────────
drop table if exists _personal_goal_map;
create temp table _personal_goal_map as
select
  p.id as parent_task_id,
  gen_random_uuid() as goal_id,
  ws.id as workspace_id,
  p.user_id,
  p.title,
  p.created_at,
  row_number() over (partition by p.user_id order by p.position, p.created_at) * 1000 as goal_offset
from public.personal_tasks p
join public.workspaces ws on ws.owner_id = p.user_id and ws.type = 'personal'
where exists (select 1 from public.personal_tasks c where c.parent_task_id = p.id)
  and not exists (select 1 from public.workspace_tasks wt where wt.id = p.id);

insert into public.goals (
  id, workspace_id, name, description, status, created_by, position, created_at
)
select
  m.goal_id,
  m.workspace_id,
  m.title,
  'Imported from your previous personal tasks.',
  'active',
  m.user_id,
  m.goal_offset + coalesce(
    (select max(g.position) from public.goals g where g.workspace_id = m.workspace_id), 0
  ),
  m.created_at
from _personal_goal_map m;

-- ── 3. tasks: roots and standalone first, then subtasks ─────────────────────
-- Two statements, not one, so a parent row is committed to the table before
-- the hierarchy trigger (0021) looks it up for its subtasks.
insert into public.workspace_tasks (
  id, workspace_id, parent_task_id, goal_id, created_by, assigned_to, title,
  description, planned_seconds, actual_seconds, status,
  progress_label, progress_percentage, position,
  started_at, completed_at, created_at, updated_at
)
select
  p.id,
  ws.id,
  null,
  m.goal_id,
  p.user_id,
  null,
  p.title,
  p.description,
  p.planned_seconds,
  p.actual_seconds,
  case p.status when 'pending' then 'queued' when 'working' then 'paused' else p.status end,
  p.progress_label,
  p.progress_percentage,
  p.position,
  null,
  p.completed_at,
  p.created_at,
  p.updated_at
from public.personal_tasks p
join public.workspaces ws on ws.owner_id = p.user_id and ws.type = 'personal'
left join _personal_goal_map m on m.parent_task_id = p.id
where p.parent_task_id is null
  and not exists (select 1 from public.workspace_tasks wt where wt.id = p.id);

insert into public.workspace_tasks (
  id, workspace_id, parent_task_id, goal_id, created_by, assigned_to, title,
  description, planned_seconds, actual_seconds, status,
  progress_label, progress_percentage, position,
  started_at, completed_at, created_at, updated_at
)
select
  p.id,
  ws.id,
  p.parent_task_id,
  m.goal_id,
  p.user_id,
  null,
  p.title,
  p.description,
  p.planned_seconds,
  p.actual_seconds,
  case p.status when 'pending' then 'queued' when 'working' then 'paused' else p.status end,
  p.progress_label,
  p.progress_percentage,
  p.position,
  null,
  p.completed_at,
  p.created_at,
  p.updated_at
from public.personal_tasks p
join public.workspaces ws on ws.owner_id = p.user_id and ws.type = 'personal'
join _personal_goal_map m on m.parent_task_id = p.parent_task_id
where p.parent_task_id is not null
  and not exists (select 1 from public.workspace_tasks wt where wt.id = p.id);

-- ── 4. keep recorded time, with its original timestamps ─────────────────────
update public.task_time_entries te
  set task_kind = 'workspace',
      workspace_id = wt.workspace_id
  from public.workspace_tasks wt
  where te.task_kind = 'personal'
    and te.task_id = wt.id;

-- ── 5. don't let a data copy masquerade as new activity ─────────────────────
delete from public.task_events te
  using public.personal_tasks p
  where te.task_id = p.id
    and te.event_type in ('created', 'goal_task_created', 'goal_subtask_created', 'assigned')
    and te.created_at >= (select started_at from _personal_backfill_run);

delete from public.task_events te
  where te.event_type = 'goal_created'
    and te.goal_id in (select goal_id from _personal_goal_map);

drop table if exists _personal_goal_map;
drop table if exists _personal_backfill_run;
