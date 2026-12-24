-- GitHub repository renames: repository_id is identity, name/URL are cache.
--
-- GitHub keeps a repository's numeric id stable when the repository is renamed.
-- OnTask already stores that id, but reconciliation used the cached
-- owner/name for REST calls and could mistake an old name's 404 for lost
-- installation access. This helper refreshes mutable repository metadata for a
-- connected installation/repository pair without touching task, branch or PR
-- history.

alter table public.task_development
  add column if not exists repository_url text;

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

  update public.workspace_github_connections
  set repository_full_name = btrim(p_repository_full_name),
      repository_url = btrim(p_repository_url),
      status = 'connected'
  where installation_id = p_installation_id
    and repository_id = p_repository_id
    and status in ('connected', 'repository_access_lost');

  select coalesce(array_agg(workspace_id), '{}') into v_workspace_ids
  from public.workspace_github_connections
  where installation_id = p_installation_id
    and repository_id = p_repository_id
    and status = 'connected';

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

-- A connection that was falsely marked repository_access_lost because the
-- repository was renamed must still be eligible for the safety-net
-- reconciliation. If GitHub still lists the same repository_id, the app calls
-- refresh_github_repository_metadata() and this becomes connected again. If it
-- truly is gone, reconciliation re-applies repositories_removed idempotently.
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
  select d.task_id, d.workspace_id, d.branch_name, d.branch_detected_at,
         d.pr_number, d.pr_state,
         c.installation_id, c.repository_id, c.repository_full_name
  from public.task_development d
  join public.workspace_tasks t on t.id = d.task_id
  join public.workspaces w on w.id = d.workspace_id
  join public.workspace_github_connections c on c.workspace_id = d.workspace_id
  where w.development_enabled
    and c.status in ('connected', 'repository_access_lost')
    and c.repository_id is not null
    and c.repository_full_name is not null
    and (d.repository_id is null or d.repository_id = c.repository_id)
    and d.tracking_status <> 'merged'
    and t.status not in ('completed', 'skipped')
    and (d.last_reconciled_at is null or d.last_reconciled_at < now() - interval '30 minutes')
  order by d.last_reconciled_at asc nulls first, d.created_at asc
  limit greatest(1, least(coalesce(p_limit, 25), 100));
$$;

revoke all on function public.list_development_tasks_to_reconcile(integer)
  from public, anon, authenticated;
grant execute on function public.list_development_tasks_to_reconcile(integer)
  to service_role;
