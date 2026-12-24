-- A repository per goal, and Development Tasks that take their repository from
-- their goal.
--
-- A goal is connected to (at most) one tracked repository. Every Development
-- Task created in that goal is tracked in that repository from the start, so
-- connecting the goal is enough: no repository step per task.
--
-- A task can attach its own repository only when its goal has none:
--   - the goal has a repository  -> the task uses it; a repository chosen for the
--     task is refused ("... is already attached through the goal");
--   - no goal, or a goal without one -> the task may take any repository the
--     workspace tracks (optional).
--
-- Connecting a goal also binds its open Development Tasks that have no
-- repository yet and whose branch has not been seen anywhere. Tasks already
-- bound keep their repository.
--
-- Writes go through security definer RPCs that check workspace membership and
-- that Development is on; the table itself is read-only for members.

create table if not exists public.goal_repositories (
  goal_id uuid primary key references public.goals(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  repository_id bigint not null,
  installation_id bigint not null,
  repository_full_name text not null,
  repository_url text,
  set_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- The repository must be one the workspace tracks; untracking it detaches
  -- it from its goals.
  constraint goal_repositories_tracked_fkey
    foreign key (workspace_id, repository_id)
    references public.workspace_github_repositories (workspace_id, repository_id)
    on delete cascade
);

create index if not exists goal_repositories_workspace_idx
  on public.goal_repositories (workspace_id);

drop trigger if exists trg_goal_repositories_updated_at on public.goal_repositories;
create trigger trg_goal_repositories_updated_at
  before update on public.goal_repositories
  for each row execute function public.set_updated_at();

alter table public.goal_repositories enable row level security;

drop policy if exists "goal_repositories_select_member" on public.goal_repositories;
create policy "goal_repositories_select_member" on public.goal_repositories
  for select to authenticated
  using (public.is_workspace_member(workspace_id));

revoke all on public.goal_repositories from public, anon, authenticated;
grant select on public.goal_repositories to authenticated;

do $$
begin
  begin
    alter publication supabase_realtime add table public.goal_repositories;
  exception
    when duplicate_object then null;
    when undefined_object then null;
  end;
end;
$$;

-- ── connect / change / disconnect a goal's repository ───────────────────────
create or replace function public.set_goal_repository(
  p_goal_id uuid, p_repository_id bigint
)
returns public.goal_repositories
language plpgsql security definer set search_path = public
as $$
declare
  v_actor_id uuid := auth.uid();
  v_goal public.goals%rowtype;
  v_repo public.workspace_github_repositories%rowtype;
  v_result public.goal_repositories%rowtype;
begin
  select * into v_goal from public.goals where id = p_goal_id;
  if v_goal.id is null then
    raise exception 'goal not found' using errcode = '22023';
  end if;
  perform public.assert_development_enabled(v_goal.workspace_id, v_actor_id);

  select * into v_repo from public.workspace_github_repositories
    where workspace_id = v_goal.workspace_id
      and repository_id = p_repository_id
      and status = 'connected';
  if v_repo.repository_id is null then
    raise exception 'That repository is not tracked in this workspace.'
      using errcode = '22023';
  end if;

  insert into public.goal_repositories (
    goal_id, workspace_id, repository_id, installation_id,
    repository_full_name, repository_url, set_by
  ) values (
    v_goal.id, v_goal.workspace_id, v_repo.repository_id, v_repo.installation_id,
    v_repo.repository_full_name, v_repo.repository_url, v_actor_id
  )
  on conflict (goal_id) do update
    set repository_id = excluded.repository_id,
        installation_id = excluded.installation_id,
        repository_full_name = excluded.repository_full_name,
        repository_url = excluded.repository_url,
        set_by = excluded.set_by
  returning * into v_result;

  -- Open Development Tasks of this goal that nothing has been matched to yet
  -- start in this repository.
  update public.task_development d
    set repository_id = v_result.repository_id,
        repository_full_name = v_result.repository_full_name,
        repository_url = v_result.repository_url
    from public.workspace_tasks t
    where t.id = d.task_id
      and t.goal_id = v_goal.id
      and d.repository_id is null
      and d.branch_detected_at is null
      and d.tracking_status <> 'merged'
      and t.status not in ('completed', 'skipped');

  return v_result;
end;
$$;

revoke all on function public.set_goal_repository(uuid, bigint) from public, anon;
grant execute on function public.set_goal_repository(uuid, bigint) to authenticated;

create or replace function public.clear_goal_repository(p_goal_id uuid)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_goal public.goals%rowtype;
begin
  select * into v_goal from public.goals where id = p_goal_id;
  if v_goal.id is null then
    raise exception 'goal not found' using errcode = '22023';
  end if;
  perform public.assert_development_enabled(v_goal.workspace_id, auth.uid());
  delete from public.goal_repositories where goal_id = p_goal_id;
end;
$$;

revoke all on function public.clear_goal_repository(uuid) from public, anon;
grant execute on function public.clear_goal_repository(uuid) to authenticated;

-- ── create a Development Task: the repository comes from the goal, or the
-- optional p_repository_id when the goal has none ──────────────────────────
drop function if exists public.create_development_task(
  uuid, uuid, text, text, uuid, uuid, text, text, text, boolean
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
  p_branch_name text,
  p_take_over_branch boolean default false,
  p_repository_id bigint default null
)
returns public.task_development
language plpgsql security definer set search_path = public
as $$
declare
  v_actor_id uuid := auth.uid();
  v_task public.workspace_tasks%rowtype;
  v_result public.task_development%rowtype;
  v_number integer;
  v_goal_repo public.goal_repositories%rowtype;
  v_repo_id bigint;
  v_repo_name text;
  v_repo_url text;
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

  if p_goal_id is not null then
    select * into v_goal_repo from public.goal_repositories where goal_id = p_goal_id;
  end if;

  if v_goal_repo.goal_id is not null then
    if p_repository_id is not null then
      raise exception '% is already attached through the goal. The optional repository field of this task can''t be used.',
        v_goal_repo.repository_full_name
        using errcode = '22023';
    end if;
    v_repo_id := v_goal_repo.repository_id;
    v_repo_name := v_goal_repo.repository_full_name;
    v_repo_url := v_goal_repo.repository_url;
  elsif p_repository_id is not null then
    select r.repository_id, r.repository_full_name, r.repository_url
      into v_repo_id, v_repo_name, v_repo_url
      from public.workspace_github_repositories r
      where r.workspace_id = p_workspace_id
        and r.repository_id = p_repository_id
        and r.status = 'connected';
    if v_repo_id is null then
      raise exception 'That repository is not tracked in this workspace.'
        using errcode = '22023';
    end if;
  end if;

  -- The shared task RPC writes the ordinary created/goal_task_created event
  -- before task_development exists. Suppress only that Slack payload in this
  -- transaction, then write the Development-specific event below once the
  -- branch/work type are available.
  perform set_config('ontask.suppress_development_task_base_created_slack', 'on', true);

  v_task := public.create_workspace_task_with_collaborators(
    p_id, p_workspace_id, null, p_goal_id, null,
    p_title, nullif(btrim(coalesce(p_description, '')), ''),
    null, null, null,
    case when p_assignee_id is null then array[]::uuid[] else array[p_assignee_id] end
  );

  if p_priority is not null then
    update public.workspace_tasks set priority = p_priority where id = v_task.id;
  end if;

  v_number := public.next_development_task_number(p_workspace_id);

  insert into public.task_development (
    task_id, workspace_id, task_number, branch_name, work_type, created_by,
    repository_id, repository_full_name, repository_url
  )
  values (
    v_task.id, p_workspace_id, v_number,
    public.claim_development_branch_name(
      p_workspace_id,
      public.development_branch_with_task_number(p_branch_name, v_number),
      v_task.id, coalesce(p_take_over_branch, false)),
    p_work_type,
    v_actor_id,
    v_repo_id, v_repo_name, v_repo_url
  )
  returning * into v_result;

  insert into public.task_events (task_id, workspace_id, goal_id, actor_id, event_type, metadata)
  values (
    v_task.id, v_task.workspace_id, v_task.goal_id, v_actor_id,
    'development_tracking_enabled',
    jsonb_build_object(
      'title', v_task.title,
      'branch', v_result.branch_name,
      'work_type', v_result.work_type,
      'source', 'create_development_task'
    )
  );

  return v_result;
end;
$$;

revoke all on function public.create_development_task(
  uuid, uuid, text, text, uuid, uuid, text, text, text, boolean, bigint
) from public, anon;
grant execute on function public.create_development_task(
  uuid, uuid, text, text, uuid, uuid, text, text, text, boolean, bigint
) to authenticated;
