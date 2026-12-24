-- Several GitHub repositories per workspace.
--
-- Until now a workspace tracked exactly one repository: the repository_* columns
-- on workspace_github_connections. A team often works across several (web, api,
-- mobile...), so the repositories now live in their own table,
-- workspace_github_repositories, one row per (workspace, repository).
--
-- What stays the same:
--   - workspace_github_connections is still the installation (one per
--     workspace) and its status is still what the UI shows. Its repository_*
--     columns are kept, as the workspace's FIRST repository, maintained by
--     sync_github_connection_repositories() -- so older clients and anything
--     that only needs "a" repository keep working.
--   - A Development Task is still tracked in exactly one repository: whichever
--     one its branch first appears in (task_development.repository_id, set by
--     apply_development_branch_seen). Branch names carry a per-workspace task
--     number (OT-<n>), so the same name turning up in two repositories is not
--     a realistic collision; once a task has a repository, events from any
--     other repository are ignored for it.
--
-- Writes still happen only from the server with the service role, after it has
-- checked the caller owns the workspace.

create table if not exists public.workspace_github_repositories (
  workspace_id uuid not null
    references public.workspace_github_connections(workspace_id) on delete cascade,
  repository_id bigint not null,
  repository_full_name text not null,
  repository_url text,
  status text not null default 'connected' check (status in (
    'connected',              -- events are tracked
    'repository_access_lost'  -- the installation no longer covers it
  )),
  added_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (workspace_id, repository_id)
);

create index if not exists workspace_github_repositories_repository_idx
  on public.workspace_github_repositories (repository_id);

drop trigger if exists trg_workspace_github_repositories_updated_at
  on public.workspace_github_repositories;
create trigger trg_workspace_github_repositories_updated_at
  before update on public.workspace_github_repositories
  for each row execute function public.set_updated_at();

alter table public.workspace_github_repositories enable row level security;

drop policy if exists "workspace_github_repositories_select_member"
  on public.workspace_github_repositories;
create policy "workspace_github_repositories_select_member"
  on public.workspace_github_repositories
  for select to authenticated
  using (public.is_workspace_member(workspace_id));

revoke all on public.workspace_github_repositories from public, anon, authenticated;
grant select on public.workspace_github_repositories to authenticated;

do $$
begin
  begin
    alter publication supabase_realtime add table public.workspace_github_repositories;
  exception
    when duplicate_object then null;
    when undefined_object then null;
  end;
end;
$$;

-- Existing single-repository connections become a one-row list.
insert into public.workspace_github_repositories (
  workspace_id, repository_id, repository_full_name, repository_url, status,
  added_by, created_at
)
select c.workspace_id, c.repository_id, c.repository_full_name, c.repository_url,
       case when c.status = 'repository_access_lost' then 'repository_access_lost'
            else 'connected' end,
       c.connected_by, c.created_at
from public.workspace_github_connections c
where c.repository_id is not null
  and c.repository_full_name is not null
on conflict (workspace_id, repository_id) do nothing;

-- ── keep the connection row in step with its repositories ───────────────────
-- The connection's status and its legacy repository_* columns are derived from
-- the list:
--   suspended / disconnected   -> left alone (that is about the installation);
--   any repository connected   -> connected;
--   repositories, none usable  -> repository_access_lost;
--   no repositories            -> repository_required.
-- repository_* = the first connected repository (else the first one at all).
-- Always touches updated_at, so the members' realtime subscription on the
-- connection row also hears about repository changes.
create or replace function public.sync_github_connection_repositories(p_workspace_id uuid)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_first record;
  v_any_connected boolean;
  v_any boolean;
begin
  select r.repository_id, r.repository_full_name, r.repository_url into v_first
    from public.workspace_github_repositories r
    where r.workspace_id = p_workspace_id
    order by (r.status = 'connected') desc, r.created_at asc, r.repository_id asc
    limit 1;

  select coalesce(bool_or(status = 'connected'), false), count(*) > 0
    into v_any_connected, v_any
    from public.workspace_github_repositories
    where workspace_id = p_workspace_id;

  update public.workspace_github_connections c
    set repository_id = v_first.repository_id,
        repository_full_name = v_first.repository_full_name,
        repository_url = v_first.repository_url,
        status = case
          when c.status in ('suspended', 'disconnected') then c.status
          when v_any_connected then 'connected'
          when v_any then 'repository_access_lost'
          else 'repository_required'
        end,
        updated_at = now()
    where c.workspace_id = p_workspace_id;
end;
$$;

revoke all on function public.sync_github_connection_repositories(uuid)
  from public, anon, authenticated;
grant execute on function public.sync_github_connection_repositories(uuid) to service_role;

create or replace function public.trg_sync_github_connection_repositories()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if tg_op = 'DELETE' then
    perform public.sync_github_connection_repositories(old.workspace_id);
    return old;
  end if;
  perform public.sync_github_connection_repositories(new.workspace_id);
  return new;
end;
$$;

revoke all on function public.trg_sync_github_connection_repositories()
  from public, anon, authenticated;

drop trigger if exists trg_workspace_github_repositories_sync
  on public.workspace_github_repositories;
create trigger trg_workspace_github_repositories_sync
  after insert or update or delete on public.workspace_github_repositories
  for each row execute function public.trg_sync_github_connection_repositories();

-- ── GitHub events, now matched against the repository list ──────────────────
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
  v_workspace_ids uuid[];
  v_workspace_id uuid;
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
    select coalesce(array_agg(workspace_id), '{}') into v_workspace_ids
      from public.workspace_github_connections
      where installation_id = v_installation_id and status = 'suspended';
    -- Clear the suspension, then let the repository list decide the status.
    update public.workspace_github_connections set status = 'repository_required'
      where workspace_id = any(v_workspace_ids);
    foreach v_workspace_id in array v_workspace_ids loop
      perform public.sync_github_connection_repositories(v_workspace_id);
    end loop;
    return jsonb_build_object('outcome', 'installation_unsuspended');
  elsif v_kind in ('repositories_removed', 'repositories_added') then
    select coalesce(array_agg(value::bigint), array[]::bigint[]) into v_repository_ids
      from jsonb_array_elements_text(coalesce(p_event->'repository_ids', '[]'::jsonb));
    -- The trigger on workspace_github_repositories re-derives each
    -- connection's status.
    update public.workspace_github_repositories r
      set status = case when v_kind = 'repositories_removed'
                        then 'repository_access_lost' else 'connected' end
      from public.workspace_github_connections c
      where c.workspace_id = r.workspace_id
        and c.installation_id = v_installation_id
        and r.repository_id = any(v_repository_ids)
        and r.status = case when v_kind = 'repositories_removed'
                            then 'connected' else 'repository_access_lost' end;
    return jsonb_build_object('outcome', v_kind);
  end if;

  if v_kind not in ('branch', 'branch_deleted', 'pull_request') or v_repository_id is null then
    return jsonb_build_object('outcome', 'ignored');
  end if;

  -- Every workspace tracking this repository through this installation.
  for v_conn in
    select r.workspace_id, r.repository_full_name
    from public.workspace_github_repositories r
    join public.workspace_github_connections c on c.workspace_id = r.workspace_id
    join public.workspaces w on w.id = r.workspace_id
    where r.repository_id = v_repository_id
      and r.status = 'connected'
      and c.installation_id = v_installation_id
      and c.status = 'connected'
      and w.development_enabled
  loop
    v_task_id := null;

    if v_kind in ('branch', 'branch_deleted') then
      -- Exact name only, and only in the task's own repository once it has
      -- one: the same branch name in another tracked repository is not it.
      select task_id into v_task_id from public.task_development
        where workspace_id = v_conn.workspace_id
          and branch_name = p_event->>'branch'
          and branch_released_at is null
          and (repository_id is null or repository_id = v_repository_id);
      if v_task_id is not null and v_kind = 'branch' then
        v_outcome := case when public.apply_development_branch_seen(
          v_task_id, v_repository_id, v_conn.repository_full_name,
          nullif(p_event->>'seen_at', '')::timestamptz
        ) then 'branch_detected' else 'unchanged' end;
      elsif v_task_id is not null then
        v_outcome := case when public.apply_development_branch_deleted(v_task_id)
          then 'needs_attention' else 'unchanged' end;
      end if;
    else
      -- The PR's stable id first; its source branch only for a PR not yet linked.
      select task_id into v_task_id from public.task_development
        where workspace_id = v_conn.workspace_id
          and pr_id = (p_event->'pull_request'->>'id')::bigint;
      if v_task_id is null then
        select task_id into v_task_id from public.task_development
          where workspace_id = v_conn.workspace_id
            and branch_name = p_event->>'branch'
            and branch_released_at is null
            and (repository_id is null or repository_id = v_repository_id);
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

-- ── renames: refresh the cached name/URL in the list too ────────────────────
create or replace function public.refresh_github_repository_metadata(
  p_installation_id bigint,
  p_repository_id bigint,
  p_repository_full_name text,
  p_repository_url text
)
returns integer
language plpgsql security definer set search_path = public
as $$
declare
  v_workspace_ids uuid[];
  v_count integer := 0;
begin
  if p_installation_id is null
     or p_repository_id is null
     or nullif(btrim(coalesce(p_repository_full_name, '')), '') is null
     or nullif(btrim(coalesce(p_repository_url, '')), '') is null then
    return 0;
  end if;

  -- GitHub still lists the repository under this installation, so it is
  -- reachable again whatever was recorded before.
  update public.workspace_github_repositories r
  set repository_full_name = btrim(p_repository_full_name),
      repository_url = btrim(p_repository_url),
      status = 'connected'
  from public.workspace_github_connections c
  where c.workspace_id = r.workspace_id
    and c.installation_id = p_installation_id
    and r.repository_id = p_repository_id;

  select coalesce(array_agg(r.workspace_id), '{}') into v_workspace_ids
  from public.workspace_github_repositories r
  join public.workspace_github_connections c on c.workspace_id = r.workspace_id
  where c.installation_id = p_installation_id
    and r.repository_id = p_repository_id
    and c.status = 'connected';

  if cardinality(v_workspace_ids) = 0 then
    return 0;
  end if;

  update public.task_development
  set repository_full_name = btrim(p_repository_full_name),
      repository_url = btrim(p_repository_url)
  where workspace_id = any(v_workspace_ids)
    and repository_id = p_repository_id;

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.refresh_github_repository_metadata(bigint, bigint, text, text)
  from public, anon, authenticated;
grant execute on function public.refresh_github_repository_metadata(bigint, bigint, text, text)
  to service_role;

-- ── the reconcile sweep: one row per (task, repository to ask) ──────────────
-- A task whose branch was already seen is asked about in its own repository
-- only; one not seen yet in every repository the workspace tracks. The caller
-- claims each task once and checks all of its rows.
drop function if exists public.list_development_tasks_to_reconcile(integer);
create or replace function public.list_development_tasks_to_reconcile(p_limit integer)
returns table (
  task_id uuid,
  workspace_id uuid,
  branch_name text,
  branch_detected_at timestamptz,
  pr_number integer,
  pr_state text,
  installation_id bigint,
  repository_id bigint,
  repository_full_name text
)
language sql stable security definer set search_path = public
as $$
  with due as (
    select d.task_id, d.workspace_id, d.branch_name, d.branch_detected_at,
           d.pr_number, d.pr_state, d.repository_id as task_repository_id,
           d.last_reconciled_at, d.created_at
    from public.task_development d
    join public.workspace_tasks t on t.id = d.task_id
    join public.workspaces w on w.id = d.workspace_id
    where w.development_enabled
      and d.tracking_status <> 'merged'
      and t.status not in ('completed', 'skipped')
      and (d.last_reconciled_at is null or d.last_reconciled_at < now() - interval '30 minutes')
      and exists (
        select 1 from public.workspace_github_connections c
        where c.workspace_id = d.workspace_id
          and c.status in ('connected', 'repository_access_lost')
      )
    order by d.last_reconciled_at asc nulls first, d.created_at asc
    limit greatest(1, least(coalesce(p_limit, 25), 100))
  )
  select due.task_id, due.workspace_id, due.branch_name, due.branch_detected_at,
         due.pr_number, due.pr_state,
         c.installation_id, r.repository_id, r.repository_full_name
  from due
  join public.workspace_github_connections c on c.workspace_id = due.workspace_id
  join public.workspace_github_repositories r on r.workspace_id = due.workspace_id
  where (due.task_repository_id is null or due.task_repository_id = r.repository_id)
  order by due.last_reconciled_at asc nulls first, due.created_at asc, r.created_at asc;
$$;

revoke all on function public.list_development_tasks_to_reconcile(integer)
  from public, anon, authenticated;
grant execute on function public.list_development_tasks_to_reconcile(integer)
  to service_role;
