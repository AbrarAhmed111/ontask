-- Phase 3 — Guest → Account Migration
-- Run this once in Supabase Dashboard → SQL Editor, after 0001_phase2_personal_tasks.sql.

-- Inserts a batch of local guest tasks for the calling user in one atomic
-- transaction: either every task lands (and the client clears localStorage)
-- or none do (client leaves localStorage untouched and can safely retry —
-- no risk of duplicate rows from a retried partial failure). Positions are
-- appended after whatever the account already has, so migrating never
-- reorders or overwrites existing cloud tasks. Any task with recorded time
-- gets exactly one synthesized, already-closed task_time_entries row —
-- granular guest-era session history was never recorded locally, so this is
-- a best-effort backfill, not a reconstruction.
create or replace function public.migrate_guest_tasks(p_tasks jsonb)
returns setof public.personal_tasks
language plpgsql security invoker set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_position integer;
  v_task jsonb;
  v_status text;
  v_actual_seconds integer;
  v_row public.personal_tasks%rowtype;
begin
  if v_user_id is null then
    raise exception 'not authenticated';
  end if;

  select coalesce(max(position), 0) into v_position
    from public.personal_tasks where user_id = v_user_id;

  for v_task in select * from jsonb_array_elements(p_tasks)
  loop
    v_position := v_position + 1000;
    v_status := coalesce(v_task->>'status', 'pending');
    v_actual_seconds := greatest(0, coalesce((v_task->>'actual_seconds')::int, 0));

    insert into public.personal_tasks (
      id, user_id, title, planned_seconds, actual_seconds, status,
      goal_name, goal_percentage, position, completed_at
    ) values (
      coalesce(nullif(v_task->>'id', '')::uuid, gen_random_uuid()),
      v_user_id,
      v_task->>'title',
      greatest(0, coalesce((v_task->>'planned_seconds')::int, 0)),
      v_actual_seconds,
      v_status,
      nullif(v_task->>'goal_name', ''),
      nullif(v_task->>'goal_percentage', '')::smallint,
      v_position,
      case when v_status in ('completed', 'skipped') then now() else null end
    )
    returning * into v_row;

    if v_actual_seconds > 0 then
      insert into public.task_time_entries (
        task_id, task_kind, user_id, started_at, ended_at, duration_seconds
      ) values (
        v_row.id, 'personal', v_user_id,
        now() - make_interval(secs => v_actual_seconds),
        now(),
        v_actual_seconds
      );
    end if;

    return next v_row;
  end loop;

  return;
end;
$$;

grant execute on function public.migrate_guest_tasks(jsonb) to authenticated;
