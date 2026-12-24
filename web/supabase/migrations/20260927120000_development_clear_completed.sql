-- Development Tasks: clear the board's Completed column. Follows
-- 20260926230000_github_repository_rename_metadata.sql.
--
-- Clearing only hides finished Development Tasks from the Development board.
-- It is recorded on task_development, not on workspace_tasks, so it is
-- independent of "Clear completed" on a Goal or the task list
-- (20260921145205_clear_completed_tasks.sql): a Development Task in a Goal
-- stays in that Goal until the Goal is cleared, and the other way round.
-- Nothing else changes -- the task, its branch, its PR, its events, time and
-- reports all stay. `?devtask=` links and the Code badge still open it.
--
-- Reopening the task (by hand, or any other way its status leaves
-- completed/skipped) puts it back on the board.

alter table public.task_development
  add column if not exists completed_cleared_at timestamptz;

create or replace function public.clear_completed_development_tasks(
  p_workspace_id uuid
)
returns integer
language plpgsql security definer set search_path = public
as $$
declare
  v_actor_id uuid := auth.uid();
  v_count integer;
begin
  perform public.assert_development_enabled(p_workspace_id, v_actor_id);

  update public.task_development d
    set completed_cleared_at = now()
    from public.workspace_tasks t
    where t.id = d.task_id
      and d.workspace_id = p_workspace_id
      and t.workspace_id = p_workspace_id
      and t.status in ('completed', 'skipped')
      and d.completed_cleared_at is null;

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.clear_completed_development_tasks(uuid)
  from public, anon;
grant execute on function public.clear_completed_development_tasks(uuid)
  to authenticated;

-- A reopened task is back on the board. Members can't write task_development
-- themselves, hence security definer.
create or replace function public.reset_development_completed_cleared()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  update public.task_development
    set completed_cleared_at = null
    where task_id = new.id and completed_cleared_at is not null;
  return new;
end;
$$;

revoke all on function public.reset_development_completed_cleared()
  from public, anon, authenticated;

drop trigger if exists workspace_tasks_reset_development_cleared
  on public.workspace_tasks;
create trigger workspace_tasks_reset_development_cleared
  after update of status on public.workspace_tasks
  for each row
  when (
    old.status in ('completed', 'skipped')
    and new.status not in ('completed', 'skipped')
  )
  execute function public.reset_development_completed_cleared();
