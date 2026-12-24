-- Several GitHub accounts (installations) per workspace.
--
-- Until now a workspace linked exactly one GitHub installation: its connection
-- row was keyed by workspace_id, so linking a second account replaced the first
-- and dropped its repositories. A team can keep repositories under more than
-- one account or organisation, so a workspace can now link several.
--
-- What changes:
--   - workspace_github_connections is keyed by (workspace_id, installation_id):
--     one row per linked account. Each row keeps its own status and its
--     legacy repository_* columns (its first repository).
--   - workspace_github_repositories records the installation each repository
--     belongs to, and references its connection (workspace_id,
--     installation_id). Repository ids are still unique per workspace.
--   - sync_github_connection_repositories() works on one connection at a time.
--   - The reconcile sweep asks each repository through its own installation.
--
-- What stays the same: webhooks already name the installation, so events still
-- reach every workspace that tracks the repository through it; a Development
-- Task still lives in exactly one repository.
--
-- Writes still happen only from the server with the service role, after it has
-- checked the caller owns the workspace.

-- ── keys ────────────────────────────────────────────────────────────────────
alter table public.workspace_github_repositories
  drop constraint if exists workspace_github_repositories_workspace_id_fkey;

alter table public.workspace_github_connections
  drop constraint if exists workspace_github_connections_pkey;
alter table public.workspace_github_connections
  add constraint workspace_github_connections_pkey
  primary key (workspace_id, installation_id);

alter table public.workspace_github_repositories
  add column if not exists installation_id bigint;

update public.workspace_github_repositories r
  set installation_id = c.installation_id
  from public.workspace_github_connections c
  where c.workspace_id = r.workspace_id
    and r.installation_id is null;

alter table public.workspace_github_repositories
  alter column installation_id set not null;

alter table public.workspace_github_repositories
  add constraint workspace_github_repositories_connection_fkey
  foreign key (workspace_id, installation_id)
  references public.workspace_github_connections (workspace_id, installation_id)
  on delete cascade;

create index if not exists workspace_github_repositories_connection_idx
  on public.workspace_github_repositories (workspace_id, installation_id);

-- ── keep each connection row in step with its own repositories ──────────────
-- Same rules as before, per connection:
--   suspended / disconnected   -> left alone (that is about the installation);
--   any repository connected   -> connected;
--   repositories, none usable  -> repository_access_lost;
--   no repositories            -> repository_required.
-- repository_* = the first connected repository of that installation.
drop function if exists public.sync_github_connection_repositories(uuid);

create or replace function public.sync_github_connection_repositories(
  p_workspace_id uuid, p_installation_id bigint
)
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
      and r.installation_id = p_installation_id
    order by (r.status = 'connected') desc, r.created_at asc, r.repository_id asc
    limit 1;

  select coalesce(bool_or(status = 'connected'), false), count(*) > 0
    into v_any_connected, v_any
    from public.workspace_github_repositories
    where workspace_id = p_workspace_id
      and installation_id = p_installation_id;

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
    where c.workspace_id = p_workspace_id
      and c.installation_id = p_installation_id;
end;
$$;

revoke all on function public.sync_github_connection_repositories(uuid, bigint)
  from public, anon, authenticated;
grant execute on function public.sync_github_connection_repositories(uuid, bigint)
  to service_role;

create or replace function public.trg_sync_github_connection_repositories()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if tg_op = 'DELETE' then
    perform public.sync_github_connection_repositories(old.workspace_id, old.installation_id);
    return old;
  end if;
  perform public.sync_github_connection_repositories(new.workspace_id, new.installation_id);
  return new;
end;
$$;

-- ── GitHub events ───────────────────────────────────────────────────────────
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
    -- Clear the suspension of this installation in each workspace, then let
    -- its repository list decide the status.
    for v_conn in
      select c.workspace_id from public.workspace_github_connections c
      where c.installation_id = v_installation_id
        and c.status = 'suspended'
    loop
      update public.workspace_github_connections set status = 'repository_required'
        where workspace_id = v_conn.workspace_id
          and installation_id = v_installation_id;
      perform public.sync_github_connection_repositories(
        v_conn.workspace_id, v_installation_id);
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
      where r.installation_id = v_installation_id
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
    join public.workspace_github_connections c
      on c.workspace_id = r.workspace_id and c.installation_id = r.installation_id
    join public.workspaces w on w.id = r.workspace_id
    where r.repository_id = v_repository_id
      and r.installation_id = v_installation_id
      and r.status = 'connected'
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

-- ── the reconcile sweep: one row per (task, repository to ask) ──────────────
-- Each repository is asked through the installation it belongs to, and only
-- while that installation's connection is usable.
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
         r.installation_id, r.repository_id, r.repository_full_name
  from due
  join public.workspace_github_repositories r on r.workspace_id = due.workspace_id
  join public.workspace_github_connections c
    on c.workspace_id = r.workspace_id and c.installation_id = r.installation_id
  where c.status in ('connected', 'repository_access_lost')
    and (due.task_repository_id is null or due.task_repository_id = r.repository_id)
  order by due.last_reconciled_at asc nulls first, due.created_at asc, r.created_at asc;
$$;

revoke all on function public.list_development_tasks_to_reconcile(integer)
  from public, anon, authenticated;
grant execute on function public.list_development_tasks_to_reconcile(integer)
  to service_role;
