-- Development module: connect a workspace task to the GitHub branch and Pull
-- Request that deliver it (project_document/development-section-feature.md).
--
-- A Development Task is NOT a second task system. It is an ordinary
-- workspace_tasks row (so timers, notes, blockers, Goals, Activity, Daily
-- Reports and Slack keep working on it unchanged) plus one row in
-- task_development holding what only development needs: the branch name OnTask
-- generated, and what GitHub has since told us about that branch and its PR.
--
-- Status mapping. The task's own `status` stays the execution status it always
-- was (queued/working/paused/blocked/completed/skipped -- timers depend on it).
-- GitHub progress is the separate `tracking_status` below; the UI reads the two
-- together as Queued -> In Development -> In Review -> Completed. The one place
-- GitHub changes the task itself is a merged PR, which completes it through the
-- same collaborator/timer path complete_workspace_task() uses.
--
-- OnTask never creates branches and never holds a GitHub credential: the
-- connection row stores only the GitHub App installation id and the chosen
-- repository; short-lived installation tokens are minted server-side on demand.

-- ── the module switch ───────────────────────────────────────────────────────
-- Owner-only through the existing workspaces_update_owner policy. Turning it
-- off only hides the module; nothing below is deleted.
alter table public.workspaces
  add column if not exists development_enabled boolean not null default false;

-- ── priority ────────────────────────────────────────────────────────────────
-- OnTask had no priority system. One nullable column on the task itself, so
-- any task can carry one later without a second, competing system.
alter table public.workspace_tasks add column if not exists priority text;
alter table public.workspace_tasks drop constraint if exists workspace_tasks_priority_check;
alter table public.workspace_tasks add constraint workspace_tasks_priority_check
  check (priority is null or priority in ('low', 'medium', 'high', 'urgent'));

-- ── GitHub connection (one repository per workspace) ────────────────────────
create table if not exists public.workspace_github_connections (
  workspace_id uuid primary key references public.workspaces(id) on delete cascade,
  installation_id bigint not null,
  account_login text,
  repository_id bigint,
  repository_full_name text,
  repository_url text,
  status text not null default 'repository_required' check (status in (
    'connected',               -- repository chosen, events are tracked
    'repository_required',     -- app installed, no repository chosen yet
    'repository_access_lost',  -- the installation no longer covers the repository
    'suspended',               -- the installation was suspended on GitHub
    'disconnected'             -- the app was uninstalled on GitHub
  )),
  connected_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint workspace_github_connections_repository_complete check (
    (repository_id is null) = (repository_full_name is null)
  )
);

create index if not exists workspace_github_connections_installation_idx
  on public.workspace_github_connections (installation_id);
create index if not exists workspace_github_connections_repository_idx
  on public.workspace_github_connections (repository_id)
  where repository_id is not null;

drop trigger if exists trg_workspace_github_connections_updated_at
  on public.workspace_github_connections;
create trigger trg_workspace_github_connections_updated_at
  before update on public.workspace_github_connections
  for each row execute function public.set_updated_at();

alter table public.workspace_github_connections enable row level security;

-- Nothing secret lives here, so every member may read it (the UI needs the
-- repository name to link branches). Writes happen only from the server with
-- the service role, after it has checked the caller is the workspace owner.
drop policy if exists "workspace_github_connections_select_member"
  on public.workspace_github_connections;
create policy "workspace_github_connections_select_member"
  on public.workspace_github_connections
  for select to authenticated
  using (public.is_workspace_member(workspace_id));

revoke all on public.workspace_github_connections from public, anon, authenticated;
grant select on public.workspace_github_connections to authenticated;

-- ── the development side of a task ──────────────────────────────────────────
create table if not exists public.task_development (
  task_id uuid primary key references public.workspace_tasks(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  -- Exactly what the developer must name their branch. Lowercase, Git-safe.
  branch_name text not null check (
    char_length(branch_name) between 3 and 100
    and branch_name ~ '^[a-z0-9]+([-/][a-z0-9]+)*$'
  ),
  -- Stable GitHub identifiers, recorded once the branch/PR has been matched,
  -- so later events are matched by id rather than by name.
  repository_id bigint,
  repository_full_name text,
  branch_detected_at timestamptz,
  pr_id bigint,
  pr_number integer,
  pr_url text,
  pr_title text,
  pr_state text check (pr_state is null or pr_state in ('open', 'closed', 'merged')),
  pr_opened_at timestamptz,
  pr_closed_at timestamptz,
  pr_merged_at timestamptz,
  -- GitHub's own updated_at for the PR, so an out-of-order (older) event can
  -- never overwrite a newer state.
  pr_updated_at timestamptz,
  tracking_status text not null default 'waiting' check (tracking_status in (
    'waiting',          -- branch not seen yet
    'branch_detected',  -- In Development
    'in_review',        -- PR open
    'pr_closed',        -- PR closed WITHOUT merging: back to In Development
    'merged'            -- PR merged
  )),
  last_reconciled_at timestamptz,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- A branch name identifies one task per workspace (and so per repository).
create unique index if not exists task_development_branch_uniq
  on public.task_development (workspace_id, branch_name);
create index if not exists task_development_pr_idx
  on public.task_development (workspace_id, pr_id)
  where pr_id is not null;

drop trigger if exists trg_task_development_updated_at on public.task_development;
create trigger trg_task_development_updated_at
  before update on public.task_development
  for each row execute function public.set_updated_at();

-- The row's workspace is always its task's.
create or replace function public.enforce_task_development_workspace()
returns trigger
language plpgsql set search_path = public
as $$
begin
  if not exists (
    select 1 from public.workspace_tasks
    where id = new.task_id and workspace_id = new.workspace_id
  ) then
    raise exception 'task_development.workspace_id must match its task';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_task_development_workspace on public.task_development;
create trigger trg_task_development_workspace
  before insert or update of task_id, workspace_id on public.task_development
  for each row execute function public.enforce_task_development_workspace();

alter table public.task_development enable row level security;

drop policy if exists "task_development_select_member" on public.task_development;
create policy "task_development_select_member" on public.task_development
  for select to authenticated
  using (public.is_workspace_member(workspace_id));

-- Written only by the RPCs below (members) and the GitHub event processor
-- (service role): GitHub state is never something a browser gets to assert.
revoke all on public.task_development from public, anon, authenticated;
grant select on public.task_development to authenticated;

do $$
begin
  begin
    alter publication supabase_realtime add table public.task_development;
  exception
    when duplicate_object then null;
    when undefined_object then null;
  end;
  begin
    alter publication supabase_realtime add table public.workspace_github_connections;
  exception
    when duplicate_object then null;
    when undefined_object then null;
  end;
end;
$$;

-- ── webhook idempotency ─────────────────────────────────────────────────────
-- GitHub retries deliveries and may send one more than once; each
-- X-GitHub-Delivery id is processed at most once.
create table if not exists public.github_webhook_deliveries (
  delivery_id text primary key,
  event_kind text,
  received_at timestamptz not null default now()
);
create index if not exists github_webhook_deliveries_received_idx
  on public.github_webhook_deliveries (received_at);

alter table public.github_webhook_deliveries enable row level security;
revoke all on public.github_webhook_deliveries from public, anon, authenticated;

-- ── activity + notification vocabularies ────────────────────────────────────
alter table public.task_events drop constraint if exists task_events_event_type_check;
alter table public.task_events add constraint task_events_event_type_check check (
  event_type in (
    'created', 'edited', 'deleted',
    'assigned', 'reassigned', 'unassigned',
    'started', 'paused', 'resumed', 'completed', 'skipped', 'reopened',
    'progress_changed', 'parent_changed', 'reordered',
    'member_invited', 'invitation_accepted', 'invitation_rejected',
    'invitation_cancelled', 'member_joined', 'member_removed',
    'goal_created', 'goal_updated', 'goal_completed', 'goal_archived',
    'goal_deleted',
    'goal_task_created', 'goal_subtask_created',
    'dependency_added', 'dependency_removed', 'task_blocked', 'task_unblocked',
    'note_added', 'note_updated', 'note_deleted',
    'resource_uploaded', 'resource_updated', 'resource_deleted',
    'task_blocker_added', 'task_blocker_updated', 'task_blocker_mention',
    'task_blocker_resolved',
    'work_session_started', 'work_session_ended',
    'development_tracking_enabled',
    'development_branch_detected',
    'development_pr_opened',
    'development_pr_closed',
    'development_pr_merged'
  )
);

alter table public.notifications drop constraint if exists notifications_notification_type_check;
alter table public.notifications add constraint notifications_notification_type_check check (
  notification_type in (
    'assigned', 'reassigned', 'completed', 'reopened', 'task_unblocked',
    'goal_completed', 'invitation_accepted', 'invitation_rejected',
    'member_joined', 'member_removed', 'note_added', 'daily_report_ready',
    'timer_stopped', 'blocker_mention', 'blocker_resolved',
    'daily_update_mention',
    'development_branch_detected', 'development_pr_opened',
    'development_pr_merged'
  )
);

-- ── branch names ────────────────────────────────────────────────────────────
-- The name itself is generated in the app (src/lib/development/branchName.ts,
-- so the form can preview it before anything is saved). The database is what
-- decides it is acceptable, and what makes it unique in the workspace: a name
-- already used by another task gets -2, -3, ...
create or replace function public.claim_development_branch_name(
  p_workspace_id uuid, p_branch_name text, p_task_id uuid
)
returns text
language plpgsql stable set search_path = public
as $$
declare
  v_base text := lower(btrim(coalesce(p_branch_name, '')));
  v_name text;
  v_n integer := 1;
begin
  if char_length(v_base) < 3 or char_length(v_base) > 90
     or v_base !~ '^[a-z0-9]+([-/][a-z0-9]+)*$' then
    raise exception 'invalid branch name: use lowercase letters, numbers, "-" and "/"'
      using errcode = '22023';
  end if;

  v_name := v_base;
  while exists (
    select 1 from public.task_development
    where workspace_id = p_workspace_id
      and branch_name = v_name
      and task_id is distinct from p_task_id
  ) loop
    v_n := v_n + 1;
    v_name := v_base || '-' || v_n;
  end loop;
  return v_name;
end;
$$;

revoke all on function public.claim_development_branch_name(uuid, text, uuid)
  from public, anon, authenticated;

-- Who may use the module in a workspace right now: a member of a shared
-- workspace that has it switched on.
create or replace function public.assert_development_enabled(
  p_workspace_id uuid, p_user_id uuid
)
returns void
language plpgsql stable security definer set search_path = public
as $$
begin
  if p_user_id is null then
    raise exception 'not authenticated';
  end if;
  if not public.is_workspace_member(p_workspace_id, p_user_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.workspaces
    where id = p_workspace_id and type = 'shared' and development_enabled
  ) then
    raise exception 'the Development module is turned off for this workspace'
      using errcode = '55000';
  end if;
end;
$$;

revoke all on function public.assert_development_enabled(uuid, uuid)
  from public, anon, authenticated;

-- ── create a Development Task ───────────────────────────────────────────────
-- An ordinary task (through the same RPC the task form uses, so it gets its
-- collaborator row and its created/assigned events) plus its development row,
-- in one transaction.
create or replace function public.create_development_task(
  p_id uuid,
  p_workspace_id uuid,
  p_title text,
  p_description text,
  p_goal_id uuid,
  p_assignee_id uuid,
  p_priority text,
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

  insert into public.task_development (task_id, workspace_id, branch_name, created_by)
  values (
    v_task.id, p_workspace_id,
    public.claim_development_branch_name(p_workspace_id, p_branch_name, v_task.id),
    v_actor_id
  )
  returning * into v_result;

  return v_result;
end;
$$;

revoke all on function public.create_development_task(
  uuid, uuid, text, text, uuid, uuid, text, text
) from public, anon;
grant execute on function public.create_development_task(
  uuid, uuid, text, text, uuid, uuid, text, text
) to authenticated;

-- ── turn an existing task into a Development Task ───────────────────────────
create or replace function public.enable_task_development(
  p_task_id uuid, p_branch_name text
)
returns public.task_development
language plpgsql security definer set search_path = public
as $$
declare
  v_actor_id uuid := auth.uid();
  v_task public.workspace_tasks%rowtype;
  v_result public.task_development%rowtype;
begin
  select * into v_task from public.workspace_tasks where id = p_task_id for update;
  if v_task.id is null then
    raise exception 'task not found';
  end if;
  perform public.assert_development_enabled(v_task.workspace_id, v_actor_id);

  if exists (select 1 from public.task_development where task_id = p_task_id) then
    raise exception 'this task is already a Development Task' using errcode = '23505';
  end if;

  insert into public.task_development (task_id, workspace_id, branch_name, created_by)
  values (
    p_task_id, v_task.workspace_id,
    public.claim_development_branch_name(v_task.workspace_id, p_branch_name, p_task_id),
    v_actor_id
  )
  returning * into v_result;

  insert into public.task_events (task_id, workspace_id, goal_id, actor_id, event_type, metadata)
  values (p_task_id, v_task.workspace_id, v_task.goal_id, v_actor_id,
    'development_tracking_enabled',
    jsonb_build_object('title', v_task.title, 'branch', v_result.branch_name));

  return v_result;
end;
$$;

revoke all on function public.enable_task_development(uuid, text) from public, anon;
grant execute on function public.enable_task_development(uuid, text) to authenticated;

-- ── change the branch name before tracking starts ───────────────────────────
-- Once GitHub has seen the branch the relationship is fixed: renaming it then
-- would silently detach the task from the work already under way.
create or replace function public.update_development_branch_name(
  p_task_id uuid, p_branch_name text
)
returns public.task_development
language plpgsql security definer set search_path = public
as $$
declare
  v_actor_id uuid := auth.uid();
  v_row public.task_development%rowtype;
begin
  select * into v_row from public.task_development where task_id = p_task_id for update;
  if v_row.task_id is null then
    raise exception 'not a Development Task';
  end if;
  perform public.assert_development_enabled(v_row.workspace_id, v_actor_id);

  if v_row.branch_detected_at is not null or v_row.pr_id is not null then
    raise exception 'the branch is already being tracked and can no longer be renamed'
      using errcode = '55000';
  end if;

  update public.task_development
    set branch_name = public.claim_development_branch_name(v_row.workspace_id, p_branch_name, p_task_id)
    where task_id = p_task_id
    returning * into v_row;
  return v_row;
end;
$$;

revoke all on function public.update_development_branch_name(uuid, text) from public, anon;
grant execute on function public.update_development_branch_name(uuid, text) to authenticated;

-- ── GitHub -> OnTask ────────────────────────────────────────────────────────

-- Notify the task's assignee about their own development work (branch seen,
-- PR opened, PR merged) -- three notifications per task at most, never one per
-- commit.
create or replace function public.notify_development_assignee(
  p_task public.workspace_tasks, p_event_id uuid, p_type text, p_title text, p_body text
)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  if p_task.assigned_to is null
     or not public.is_workspace_member(p_task.workspace_id, p_task.assigned_to) then
    return;
  end if;
  insert into public.notifications (
    user_id, workspace_id, event_id, goal_id, notification_type,
    entity_type, entity_id, title, body, actor_id
  )
  values (
    p_task.assigned_to, p_task.workspace_id, p_event_id, p_task.goal_id, p_type,
    'task', p_task.id, p_title, p_body, null
  );
end;
$$;

revoke all on function public.notify_development_assignee(
  public.workspace_tasks, uuid, text, text, text
) from public, anon, authenticated;

-- Complete a task because its Pull Request was merged. The same steps as
-- complete_workspace_task(), applied to every active collaborator rather than
-- the caller (there is no caller -- GitHub is the source): open timers are
-- closed and booked, each collaborator is marked completed, and the overall
-- status is resolved the usual way. A task with an active blocker is left
-- alone, as complete_workspace_task() would refuse it too.
create or replace function public.complete_task_from_merged_pr(
  p_task_id uuid, p_actor_id uuid, p_metadata jsonb
)
returns public.workspace_tasks
language plpgsql security definer set search_path = public
as $$
declare
  v_task public.workspace_tasks%rowtype;
  v_entry public.task_time_entries%rowtype;
  v_duration int;
  v_total int := 0;
  v_result public.workspace_tasks%rowtype;
  v_dep record;
begin
  select * into v_task from public.workspace_tasks where id = p_task_id for update;
  if v_task.id is null or v_task.status in ('completed', 'skipped', 'blocked') then
    return v_task;
  end if;

  for v_entry in
    select * from public.task_time_entries
    where task_id = p_task_id and task_kind = 'workspace' and ended_at is null
    for update
  loop
    v_duration := greatest(0, extract(epoch from (now() - v_entry.started_at))::int);
    update public.task_time_entries
      set ended_at = now(), duration_seconds = v_duration
      where id = v_entry.id;
    v_total := v_total + v_duration;
  end loop;

  perform set_config('ontask.timer_write', 'on', true);
  update public.workspace_tasks
    set actual_seconds = actual_seconds + v_total
    where id = p_task_id;

  update public.task_collaborators
    set participation_status = 'completed', started_at = null, completed_at = now()
    where task_id = p_task_id
      and removed_at is null
      and participation_status <> 'completed';

  if exists (
    select 1 from public.task_collaborators
    where task_id = p_task_id and removed_at is null
  ) then
    v_result := public.apply_workspace_task_status_resolution(p_task_id);
  else
    -- An unassigned task has nobody to resolve from.
    update public.workspace_tasks
      set status = 'completed', started_at = null, completed_at = now()
      where id = p_task_id
      returning * into v_result;
  end if;

  if v_result.status <> 'completed' then
    return v_result;
  end if;

  insert into public.task_events (task_id, workspace_id, goal_id, actor_id, event_type, metadata)
  values (p_task_id, v_task.workspace_id, v_task.goal_id, p_actor_id, 'completed',
    jsonb_build_object(
      'title', v_result.title,
      'task_overall_status', v_result.status,
      'remaining_user_ids', '[]'::jsonb,
      'source', 'github'
    ) || coalesce(p_metadata, '{}'::jsonb));

  if v_task.goal_id is not null then
    for v_dep in
      select td.blocked_task_id, wt.title, wt.workspace_id
      from public.task_dependencies td
      join public.workspace_tasks wt on wt.id = td.blocked_task_id
      where td.blocking_task_id = p_task_id
    loop
      if not exists (
        select 1
        from public.task_dependencies td2
        join public.workspace_tasks bt on bt.id = td2.blocking_task_id
        where td2.blocked_task_id = v_dep.blocked_task_id
          and bt.status not in ('completed', 'skipped')
      ) then
        insert into public.task_events (task_id, workspace_id, goal_id, actor_id, event_type, metadata)
          values (v_dep.blocked_task_id, v_dep.workspace_id, v_task.goal_id, p_actor_id,
            'task_unblocked', jsonb_build_object('title', v_dep.title));
      end if;
    end loop;
  end if;

  return v_result;
end;
$$;

revoke all on function public.complete_task_from_merged_pr(uuid, uuid, jsonb)
  from public, anon, authenticated;

-- The branch named on this row exists on GitHub. Returns true when that is news.
create or replace function public.apply_development_branch_seen(
  p_task_id uuid, p_repository_id bigint, p_repository_full_name text, p_seen_at timestamptz
)
returns boolean
language plpgsql security definer set search_path = public
as $$
declare
  v_row public.task_development%rowtype;
  v_task public.workspace_tasks%rowtype;
  v_event_id uuid;
begin
  select * into v_row from public.task_development where task_id = p_task_id for update;
  if v_row.task_id is null or v_row.branch_detected_at is not null then
    return false;
  end if;

  update public.task_development
    set branch_detected_at = coalesce(p_seen_at, now()),
        repository_id = p_repository_id,
        repository_full_name = p_repository_full_name,
        tracking_status = case when tracking_status = 'waiting' then 'branch_detected' else tracking_status end
    where task_id = p_task_id;

  select * into v_task from public.workspace_tasks where id = p_task_id;
  -- A finished task keeps what GitHub says, without new activity or alerts.
  if v_task.status in ('completed', 'skipped') then
    return true;
  end if;

  insert into public.task_events (task_id, workspace_id, goal_id, actor_id, event_type, metadata)
  values (p_task_id, v_task.workspace_id, v_task.goal_id,
    coalesce(v_task.assigned_to, v_task.created_by), 'development_branch_detected',
    jsonb_build_object('title', v_task.title, 'branch', v_row.branch_name,
      'repository', p_repository_full_name, 'source', 'github'))
  returning id into v_event_id;

  perform public.notify_development_assignee(v_task, v_event_id,
    'development_branch_detected', 'Your branch was detected',
    v_task.title || E'\n' || v_row.branch_name);
  return true;
end;
$$;

revoke all on function public.apply_development_branch_seen(uuid, bigint, text, timestamptz)
  from public, anon, authenticated;

-- A Pull Request from this task's branch changed. `p_pr` is the normalised
-- shape the server builds (src/lib/integrations/github/events.ts):
--   id, number, url, title, state ('open' | 'closed'), merged (bool),
--   created_at, closed_at, merged_at, updated_at.
-- Returns what happened: 'stale', 'unchanged', 'updated' or the new stage.
create or replace function public.apply_development_pull_request(
  p_task_id uuid, p_repository_id bigint, p_repository_full_name text, p_pr jsonb
)
returns text
language plpgsql security definer set search_path = public
as $$
declare
  v_row public.task_development%rowtype;
  v_task public.workspace_tasks%rowtype;
  v_pr_id bigint := (p_pr->>'id')::bigint;
  v_updated_at timestamptz := nullif(p_pr->>'updated_at', '')::timestamptz;
  v_merged boolean := coalesce((p_pr->>'merged')::boolean, false);
  v_state text;
  v_tracking text;
  v_same_pr boolean;
  v_event_type text;
  v_event_id uuid;
  v_actor uuid;
  v_meta jsonb;
begin
  select * into v_row from public.task_development where task_id = p_task_id for update;
  if v_row.task_id is null or v_pr_id is null then
    return 'unchanged';
  end if;

  v_same_pr := v_row.pr_id is not distinct from v_pr_id;

  -- One task -> one PR. A different PR only replaces the linked one when that
  -- one was closed without merging (the developer opened a fresh PR).
  if v_row.pr_id is not null and not v_same_pr
     and v_row.pr_state is distinct from 'closed' then
    return 'unchanged';
  end if;

  if v_same_pr then
    -- Merged is final for a PR, and an older event never overwrites a newer one.
    if v_row.pr_state = 'merged' then
      return 'unchanged';
    end if;
    if v_updated_at is not null and v_row.pr_updated_at is not null
       and v_updated_at < v_row.pr_updated_at then
      return 'stale';
    end if;
  end if;

  v_state := case
    when v_merged then 'merged'
    when p_pr->>'state' = 'closed' then 'closed'
    else 'open'
  end;
  v_tracking := case v_state
    when 'merged' then 'merged'
    when 'closed' then 'pr_closed'
    else 'in_review'
  end;

  update public.task_development
    set pr_id = v_pr_id,
        pr_number = (p_pr->>'number')::integer,
        pr_url = p_pr->>'url',
        pr_title = p_pr->>'title',
        pr_state = v_state,
        pr_opened_at = coalesce(nullif(p_pr->>'created_at', '')::timestamptz, pr_opened_at),
        pr_closed_at = nullif(p_pr->>'closed_at', '')::timestamptz,
        pr_merged_at = nullif(p_pr->>'merged_at', '')::timestamptz,
        pr_updated_at = coalesce(v_updated_at, pr_updated_at),
        tracking_status = v_tracking,
        -- A PR from the branch proves the branch exists, even if its own
        -- event was missed.
        branch_detected_at = coalesce(branch_detected_at,
          nullif(p_pr->>'created_at', '')::timestamptz, now()),
        repository_id = coalesce(repository_id, p_repository_id),
        repository_full_name = coalesce(repository_full_name, p_repository_full_name)
    where task_id = p_task_id;

  -- Same PR, same stage (a new commit, an edited title): nothing to announce.
  if v_same_pr and v_row.tracking_status = v_tracking then
    return 'updated';
  end if;

  select * into v_task from public.workspace_tasks where id = p_task_id;
  if v_task.status in ('completed', 'skipped') then
    return v_tracking;
  end if;

  v_actor := coalesce(v_task.assigned_to, v_task.created_by);
  v_event_type := case v_state
    when 'merged' then 'development_pr_merged'
    when 'closed' then 'development_pr_closed'
    else 'development_pr_opened'
  end;
  v_meta := jsonb_build_object(
    'title', v_task.title,
    'branch', v_row.branch_name,
    'pr_number', (p_pr->>'number')::integer,
    'pr_url', p_pr->>'url',
    'pr_title', p_pr->>'title',
    'reopened', v_same_pr and v_row.pr_state = 'closed',
    'source', 'github'
  );

  insert into public.task_events (task_id, workspace_id, goal_id, actor_id, event_type, metadata)
  values (p_task_id, v_task.workspace_id, v_task.goal_id, v_actor, v_event_type, v_meta)
  returning id into v_event_id;

  if v_state = 'open' then
    perform public.notify_development_assignee(v_task, v_event_id,
      'development_pr_opened', 'Your Pull Request was opened',
      v_task.title || E'\n#' || (p_pr->>'number') || ' ' || coalesce(p_pr->>'title', ''));
  elsif v_state = 'merged' then
    perform public.notify_development_assignee(v_task, v_event_id,
      'development_pr_merged', 'Your Pull Request was merged',
      v_task.title || E'\n#' || (p_pr->>'number') || ' ' || coalesce(p_pr->>'title', ''));
    perform public.complete_task_from_merged_pr(p_task_id, v_actor,
      jsonb_build_object('pr_number', (p_pr->>'number')::integer, 'pr_url', p_pr->>'url'));
  end if;

  return v_tracking;
end;
$$;

revoke all on function public.apply_development_pull_request(uuid, bigint, text, jsonb)
  from public, anon, authenticated;

-- The one entry point for GitHub state, used by the webhook and by
-- reconciliation (both server-side, service role only). `p_event` is the
-- normalised event (src/lib/integrations/github/events.ts); `p_delivery_id`
-- is GitHub's X-GitHub-Delivery (null for reconciliation, which is idempotent
-- by construction). Everything happens in this one transaction, so a failure
-- leaves task state exactly as it was.
create or replace function public.apply_github_development_event(
  p_delivery_id text, p_event jsonb
)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_kind text := p_event->>'kind';
  v_installation_id bigint := nullif(p_event->>'installation_id', '')::bigint;
  v_repository_id bigint := nullif(p_event->>'repository_id', '')::bigint;
  v_repository_ids bigint[];
  v_conn record;
  v_task_id uuid;
  v_outcome text;
  v_results jsonb := '[]'::jsonb;
begin
  if p_delivery_id is not null then
    insert into public.github_webhook_deliveries (delivery_id, event_kind)
      values (p_delivery_id, v_kind)
      on conflict (delivery_id) do nothing;
    if not found then
      return jsonb_build_object('outcome', 'duplicate');
    end if;
    delete from public.github_webhook_deliveries
      where received_at < now() - interval '14 days';
  end if;

  if v_kind = 'installation_deleted' then
    update public.workspace_github_connections set status = 'disconnected'
      where installation_id = v_installation_id;
    return jsonb_build_object('outcome', 'installation_deleted');
  elsif v_kind = 'installation_suspended' then
    update public.workspace_github_connections set status = 'suspended'
      where installation_id = v_installation_id and status <> 'disconnected';
    return jsonb_build_object('outcome', 'installation_suspended');
  elsif v_kind = 'installation_unsuspended' then
    update public.workspace_github_connections
      set status = case when repository_id is null then 'repository_required' else 'connected' end
      where installation_id = v_installation_id and status = 'suspended';
    return jsonb_build_object('outcome', 'installation_unsuspended');
  elsif v_kind in ('repositories_removed', 'repositories_added') then
    select coalesce(array_agg(value::bigint), array[]::bigint[]) into v_repository_ids
      from jsonb_array_elements_text(coalesce(p_event->'repository_ids', '[]'::jsonb));
    if v_kind = 'repositories_removed' then
      update public.workspace_github_connections set status = 'repository_access_lost'
        where installation_id = v_installation_id
          and repository_id = any(v_repository_ids)
          and status = 'connected';
    else
      update public.workspace_github_connections set status = 'connected'
        where installation_id = v_installation_id
          and repository_id = any(v_repository_ids)
          and status = 'repository_access_lost';
    end if;
    return jsonb_build_object('outcome', v_kind);
  end if;

  if v_kind not in ('branch', 'pull_request') or v_repository_id is null then
    return jsonb_build_object('outcome', 'ignored');
  end if;

  -- Every workspace tracking this repository through this installation.
  for v_conn in
    select c.workspace_id, c.repository_full_name
    from public.workspace_github_connections c
    join public.workspaces w on w.id = c.workspace_id
    where c.repository_id = v_repository_id
      and c.installation_id = v_installation_id
      and c.status = 'connected'
      and w.development_enabled
  loop
    v_task_id := null;

    if v_kind = 'branch' then
      -- Exact name only: a branch named differently is never adopted.
      select task_id into v_task_id from public.task_development
        where workspace_id = v_conn.workspace_id
          and branch_name = p_event->>'branch';
      if v_task_id is not null then
        v_outcome := case when public.apply_development_branch_seen(
          v_task_id, v_repository_id, v_conn.repository_full_name,
          nullif(p_event->>'seen_at', '')::timestamptz
        ) then 'branch_detected' else 'unchanged' end;
      end if;
    else
      -- The PR's stable id first; its source branch only for a PR not yet linked.
      select task_id into v_task_id from public.task_development
        where workspace_id = v_conn.workspace_id
          and pr_id = (p_event->'pull_request'->>'id')::bigint;
      if v_task_id is null then
        select task_id into v_task_id from public.task_development
          where workspace_id = v_conn.workspace_id
            and branch_name = p_event->>'branch';
      end if;
      if v_task_id is not null then
        v_outcome := public.apply_development_pull_request(
          v_task_id, v_repository_id, v_conn.repository_full_name,
          p_event->'pull_request');
      end if;
    end if;

    if v_task_id is not null then
      v_results := v_results || jsonb_build_object('task_id', v_task_id, 'outcome', v_outcome);
    end if;
  end loop;

  return jsonb_build_object('outcome', 'processed', 'tasks', v_results);
end;
$$;

revoke all on function public.apply_github_development_event(text, jsonb)
  from public, anon, authenticated;
grant execute on function public.apply_github_development_event(text, jsonb) to service_role;

-- Reconciliation is throttled per task (the server checks GitHub at most once a
-- minute per task, whoever opens it).
create or replace function public.claim_development_reconcile(p_task_id uuid)
returns boolean
language plpgsql security definer set search_path = public
as $$
begin
  update public.task_development
    set last_reconciled_at = now()
    where task_id = p_task_id
      and (last_reconciled_at is null or last_reconciled_at < now() - interval '60 seconds');
  return found;
end;
$$;

revoke all on function public.claim_development_reconcile(uuid) from public, anon, authenticated;
grant execute on function public.claim_development_reconcile(uuid) to service_role;
