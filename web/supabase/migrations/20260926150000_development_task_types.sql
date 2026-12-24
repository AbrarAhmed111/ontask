-- Development Tasks: a work type (Feature, Bug, ...) and "always a new task".
-- Follows 20260926120000_development_module.sql.
--
--  - task_development.work_type says what kind of change it is. It also picks
--    the branch prefix the app generates (feature/, fix/, ...), so the
--    branch-name check below accepts every prefix.
--  - A Development Task is always created as one: turning an existing task into
--    a Development Task is withdrawn (enable_task_development is dropped).
--    Rows it already created stay as they are.

alter table public.task_development
  add column if not exists work_type text not null default 'feature';
alter table public.task_development
  drop constraint if exists task_development_work_type_check;
alter table public.task_development
  add constraint task_development_work_type_check check (work_type in (
    'feature', 'bug', 'hotfix', 'improvement', 'refactor', 'chore', 'docs'
  ));

drop function if exists public.enable_task_development(uuid, text);

drop function if exists public.create_development_task(
  uuid, uuid, text, text, uuid, uuid, text, text
);

create or replace function public.create_development_task(
  p_id uuid,
  p_workspace_id uuid,
  p_title text,
  p_description text,
  p_goal_id uuid,
  p_assignee_id uuid,
  p_priority text,
  p_work_type text,
  p_branch_name text
)
returns public.task_development
language plpgsql security definer set search_path = public
as $$
declare
  v_actor_id uuid := auth.uid();
  v_task public.workspace_tasks%rowtype;
  v_result public.task_development%rowtype;
begin
  perform public.assert_development_enabled(p_workspace_id, v_actor_id);

  if p_priority is not null and p_priority not in ('low', 'medium', 'high', 'urgent') then
    raise exception 'invalid priority' using errcode = '22023';
  end if;

  if coalesce(p_work_type, '') not in (
    'feature', 'bug', 'hotfix', 'improvement', 'refactor', 'chore', 'docs'
  ) then
    raise exception 'invalid task type' using errcode = '22023';
  end if;

  if p_goal_id is not null and not exists (
    select 1 from public.goals
    where id = p_goal_id and workspace_id = p_workspace_id and status = 'active'
  ) then
    raise exception 'goal not found in this workspace' using errcode = '22023';
  end if;

  v_task := public.create_workspace_task_with_collaborators(
    p_id, p_workspace_id, null, p_goal_id, null,
    p_title, nullif(btrim(coalesce(p_description, '')), ''),
    null, null, null,
    case when p_assignee_id is null then array[]::uuid[] else array[p_assignee_id] end
  );

  if p_priority is not null then
    update public.workspace_tasks set priority = p_priority where id = v_task.id;
  end if;

  insert into public.task_development (task_id, workspace_id, branch_name, work_type, created_by)
  values (
    v_task.id, p_workspace_id,
    public.claim_development_branch_name(p_workspace_id, p_branch_name, v_task.id),
    p_work_type,
    v_actor_id
  )
  returning * into v_result;

  return v_result;
end;
$$;

revoke all on function public.create_development_task(
  uuid, uuid, text, text, uuid, uuid, text, text, text
) from public, anon;
grant execute on function public.create_development_task(
  uuid, uuid, text, text, uuid, uuid, text, text, text
) to authenticated;
