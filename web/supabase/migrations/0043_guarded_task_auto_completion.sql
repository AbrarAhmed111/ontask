-- Server-side guard for automatic task completion.
-- Run this once in Supabase Dashboard -> SQL Editor, after 0042.
--
-- When a running task's planned time runs out, the app completes it by itself
-- -- nobody clicks Finish. The only function it could call was
-- complete_workspace_task (what a manual Finish uses), and that one completes
-- whatever it is pointed at: it never checks that the task is still running or
-- that its time is up, and every call completes it again and logs another
-- `completed` event (which feeds the Activity feed, notifications and the Daily
-- Report). That is right for a person pressing a button. It is wrong for
-- automation acting on what a browser last saw: a tab holding stale data could
-- complete a task another device had since paused, extended or reassigned, and
-- a retry or a redelivered request would log the completion twice.
--
-- This adds the guarded form -- a compare-and-set. The caller names the run it
-- saw (the task's started_at); the database, holding the task's row lock,
-- checks on ITS clock that the task is still working, is still that run, and is
-- really out of time, and only then completes it, through the same
-- complete_workspace_task (so there is still one implementation of completion).
-- Anything else is a no-op that says why and hands back the task as it is now,
-- so the caller can correct itself without another read.
--
-- Result: { "outcome": ..., "task": <the workspace_tasks row, or null> }
--   completed      it was due and is now completed (task = the completed row)
--   not_found      no such task, or the caller can't see it
--   not_running    it is not `working` (paused, blocked, already completed, ...)
--   different_run  it is working, but from another start than the caller saw
--   not_due        the same run, but its planned time has not run out yet
--
-- Concurrency: the row lock makes two calls for one run (two tabs, a retry) queue
-- up, and the second sees the first's result (`not_running`), never a second
-- completion. The caller's timestamp is compared to the millisecond, because
-- that is all a browser's Date can hold; the database keeps microseconds.

create or replace function public.auto_complete_workspace_task(
  p_task_id uuid,
  p_expected_started_at timestamptz
)
returns jsonb
language plpgsql security invoker set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_task public.workspace_tasks%rowtype;
  v_result public.workspace_tasks%rowtype;
  v_same_run boolean;
  v_worked numeric;
begin
  if v_user_id is null then
    raise exception 'not authenticated';
  end if;

  select * into v_task from public.workspace_tasks where id = p_task_id for update;
  if not found then
    return jsonb_build_object('outcome', 'not_found', 'task', null);
  end if;

  if v_task.status <> 'working' then
    return jsonb_build_object('outcome', 'not_running', 'task', to_jsonb(v_task));
  end if;

  v_same_run :=
    (v_task.started_at is null and p_expected_started_at is null)
    or (
      v_task.started_at is not null
      and p_expected_started_at is not null
      and abs(extract(epoch from (v_task.started_at - p_expected_started_at))) <= 0.001
    );
  if not v_same_run then
    return jsonb_build_object('outcome', 'different_run', 'task', to_jsonb(v_task));
  end if;

  -- Time worked so far: what was booked before this run, plus this run so far,
  -- on the database's clock (not the browser's, which may be minutes off).
  v_worked := v_task.actual_seconds
    + case
        when v_task.started_at is null then 0
        else greatest(0, extract(epoch from (now() - v_task.started_at)))
      end;
  if v_worked < v_task.planned_seconds then
    return jsonb_build_object('outcome', 'not_due', 'task', to_jsonb(v_task));
  end if;

  -- Only the timer's own controller completes it, as for every timer action.
  perform public.assert_workspace_task_timer_controller(
    v_task.workspace_id, v_task.assigned_to, v_user_id
  );

  select * into v_result from public.complete_workspace_task(p_task_id, false);
  return jsonb_build_object('outcome', 'completed', 'task', to_jsonb(v_result));
end;
$$;

revoke all on function public.auto_complete_workspace_task(uuid, timestamptz)
  from public, anon;
grant execute on function public.auto_complete_workspace_task(uuid, timestamptz)
  to authenticated;
