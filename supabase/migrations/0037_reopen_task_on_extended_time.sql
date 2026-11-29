-- Reopen a completed task when its planned time is raised.
-- Run this once in Supabase Dashboard → SQL Editor, after 0036.
--
-- A completed task whose planned time is edited UP, past the time already
-- worked, still has work left. Instead of staying "complete" it goes back to
-- 'paused' -- the state every card already offers Resume for -- with
-- completed_at cleared. Nothing starts on its own: the assignee resumes it.
--
--   * Only 'completed' reopens. A 'skipped' task was ended on purpose, so more
--     time doesn't undo that.
--   * The new plan must exceed actual_seconds; otherwise the task would sit
--     paused with nothing left to do.
--   * Lowering the time, or editing only the title/progress, changes nothing.
--
-- It lives in the database, in the same row write as the time edit, because
-- 0035 makes status client-unwritable (guard_workspace_task_timer_fields) --
-- a client can't PATCH the status back itself -- and because being one write
-- means every member's realtime feed sees the task reopen at once.
--
-- Reopening is task management, not timer control (it starts no timer and
-- books no time), so it isn't limited to the assignee: any member who can edit
-- a task's time can already do so under 0006's update policy, and this only
-- follows from that edit -- the same way finishing an idle task is open to any
-- member (0035).

create or replace function public.reopen_workspace_task_on_extend()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_parent_title text;
begin
  -- The guard (0035) rejects a status change outside the timer functions.
  -- The trigger's WHEN clause means this only runs for the reopen case, and
  -- the timer fields are pinned below, so a client can't ride this to write
  -- its own status / started_at / actual_seconds in the same statement.
  perform set_config('ontask.timer_write', 'on', true);

  new.status := 'paused';
  new.started_at := null;
  new.completed_at := null;
  new.actual_seconds := old.actual_seconds;

  -- actor_id is NOT NULL: skip the log line for service-role/FK-driven changes.
  if auth.uid() is not null then
    if new.parent_task_id is not null then
      select title into v_parent_title from public.workspace_tasks
        where id = new.parent_task_id;
    end if;
    -- 'reopened' is already an allowed event type (0021): the activity feed,
    -- daily report and the creator's notification (0025) all handle it.
    insert into public.task_events (task_id, workspace_id, goal_id, actor_id, event_type, metadata)
      values (new.id, new.workspace_id, new.goal_id, auth.uid(), 'reopened',
        jsonb_build_object('title', new.title, 'parent_title', v_parent_title));
  end if;

  return new;
end;
$$;

drop trigger if exists trg_workspace_tasks_reopen_on_extend on public.workspace_tasks;
create trigger trg_workspace_tasks_reopen_on_extend
  before update of planned_seconds on public.workspace_tasks
  for each row
  when (
    old.status = 'completed'
    and new.planned_seconds > old.planned_seconds
    and old.actual_seconds < new.planned_seconds
  )
  execute function public.reopen_workspace_task_on_extend();
