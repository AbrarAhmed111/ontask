-- Saves the order of a list in one request instead of one per task. Runs with
-- the caller's own rights, so the access rules decide which rows it may touch.
create or replace function public.save_task_order(p_task_ids uuid[])
returns void
language sql security invoker set search_path = public
as $$
  update public.workspace_tasks t
  set position = place.n * 1000
  from unnest(p_task_ids) with ordinality as place(id, n)
  where t.id = place.id and t.position is distinct from place.n * 1000;
$$;
revoke all on function public.save_task_order(uuid[]) from public, anon;
grant execute on function public.save_task_order(uuid[]) to authenticated;
