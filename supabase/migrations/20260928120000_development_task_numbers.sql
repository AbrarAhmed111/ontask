-- Development Tasks: sequential task IDs in branch names. Follows
-- 20260927140000_event_start_alert.sql.
--
-- Every Development Task gets a number, counted per workspace (OT-1, OT-2,
-- ...), and its branch name carries it right after the type:
--
--   <type>/OT-<n>-<task title>-<assignee>
--   feature/OT-123-phase-2-llm-dm-generation-abrar
--
--   - The number is allocated here, never by the app: create_development_task
--     takes the next one from development_task_counters and writes it into
--     the branch name, whatever number the app previewed. A deleted task's
--     number is never handed out again.
--   - Existing Development Tasks are numbered in the order they were created.
--     Their stored branch names are NOT rewritten -- a developer may already
--     have that branch, and renaming it would detach the task. Before GitHub
--     sees the branch, the task's detail still offers the new-format name.
--   - "OT" is the one uppercase part a branch name may have, so names are no
--     longer lowercased as a whole (see development_branch_with_task_number).

-- ── the numbers ─────────────────────────────────────────────────────────────
-- Last number handed out per workspace. Only the security-definer functions
-- below touch it.
create table if not exists public.development_task_counters (
  workspace_id uuid primary key references public.workspaces(id) on delete cascade,
  last_number integer not null default 0 check (last_number >= 0)
);

alter table public.development_task_counters enable row level security;
revoke all on public.development_task_counters from public, anon, authenticated;

alter table public.task_development
  add column if not exists task_number integer;

with numbered as (
  select task_id,
    row_number() over (partition by workspace_id order by created_at, task_id) as n
  from public.task_development
)
update public.task_development d
  set task_number = numbered.n
  from numbered
  where d.task_id = numbered.task_id
    and d.task_number is null;

insert into public.development_task_counters (workspace_id, last_number)
  select workspace_id, max(task_number)
  from public.task_development
  group by workspace_id
on conflict (workspace_id) do update
  set last_number = greatest(development_task_counters.last_number, excluded.last_number);

alter table public.task_development
  alter column task_number set not null;
alter table public.task_development
  drop constraint if exists task_development_task_number_check;
alter table public.task_development
  add constraint task_development_task_number_check check (task_number > 0);
create unique index if not exists task_development_task_number_uniq
  on public.task_development (workspace_id, task_number);

create or replace function public.next_development_task_number(p_workspace_id uuid)
returns integer
language sql set search_path = public
as $$
  insert into public.development_task_counters as c (workspace_id, last_number)
  values (p_workspace_id, 1)
  on conflict (workspace_id) do update set last_number = c.last_number + 1
  returning last_number
$$;

revoke all on function public.next_development_task_number(uuid)
  from public, anon, authenticated;

-- ── branch names ────────────────────────────────────────────────────────────
-- Lowercase, Git-safe, and optionally an OT-<n> right after the type. The ID
-- is optional only so names stored before this migration stay valid.
alter table public.task_development
  drop constraint if exists task_development_branch_name_check;
alter table public.task_development
  add constraint task_development_branch_name_check check (
    char_length(branch_name) between 3 and 100
    and branch_name ~ '^[a-z0-9]+(/OT-[0-9]+)?([-/][a-z0-9]+)*$'
  );

-- '<type>/<rest>' -> '<type>/OT-<n>-<rest>', lowercased apart from the "OT".
-- Any OT-<n> already after the type is replaced, so the name always carries
-- the task's own number, never one the client chose. Anything else wrong with
-- the name is left for claim_development_branch_name to reject.
create or replace function public.development_branch_with_task_number(
  p_branch_name text, p_task_number integer
)
returns text
language plpgsql immutable set search_path = public
as $$
declare
  v_name text := lower(btrim(coalesce(p_branch_name, '')));
begin
  if v_name !~ '^[a-z0-9]+/' then
    raise exception 'invalid branch name: it must start with its type, e.g. feature/'
      using errcode = '22023';
  end if;
  return regexp_replace(
    v_name,
    '^([a-z0-9]+)/(ot-[0-9]+(-|$))?',
    '\1/OT-' || p_task_number || '-'
  );
end;
$$;

-- As in 20260926200000, except that the name is no longer lowercased here
-- (callers pass it through development_branch_with_task_number) and may carry
-- the OT-<n>.
create or replace function public.claim_development_branch_name(
  p_workspace_id uuid, p_branch_name text, p_task_id uuid,
  p_take_over_finished boolean default false
)
returns text
language plpgsql set search_path = public
as $$
declare
  v_base text := btrim(coalesce(p_branch_name, ''));
  v_name text;
  v_n integer := 1;
  v_holder uuid;
  v_holder_status text;
begin
  if char_length(v_base) < 3 or char_length(v_base) > 90
     or v_base !~ '^[a-z0-9]+(/OT-[0-9]+)?([-/][a-z0-9]+)*$' then
    raise exception 'invalid branch name: use <type>/OT-<n>-<task>, with lowercase letters, numbers, "-" and "/"'
      using errcode = '22023';
  end if;

  select d.task_id, t.status into v_holder, v_holder_status
    from public.task_development d
    join public.workspace_tasks t on t.id = d.task_id
    where d.workspace_id = p_workspace_id
      and d.branch_name = v_base
      and d.branch_released_at is null
      and d.task_id is distinct from p_task_id
    for update of d;

  if v_holder is null then
    return v_base;
  end if;
  if p_take_over_finished and v_holder_status in ('completed', 'skipped') then
    update public.task_development set branch_released_at = now()
      where task_id = v_holder;
    return v_base;
  end if;

  v_name := v_base;
  while exists (
    select 1 from public.task_development
    where workspace_id = p_workspace_id
      and branch_name = v_name
      and branch_released_at is null
      and task_id is distinct from p_task_id
  ) loop
    v_n := v_n + 1;
    v_name := v_base || '-' || lpad(v_n::text, 2, '0');
  end loop;
  return v_name;
end;
$$;

revoke all on function public.claim_development_branch_name(uuid, text, uuid, boolean)
  from public, anon, authenticated;

-- ── creating a Development Task ─────────────────────────────────────────────
-- As in 20260926200000, plus the task number (allocated once the task passes
-- every check, so a rejected call does not use one up).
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
  p_take_over_branch boolean default false
)
returns public.task_development
language plpgsql security definer set search_path = public
as $$
declare
  v_actor_id uuid := auth.uid();
  v_task public.workspace_tasks%rowtype;
  v_result public.task_development%rowtype;
  v_number integer;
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
    task_id, workspace_id, task_number, branch_name, work_type, created_by
  )
  values (
    v_task.id, p_workspace_id, v_number,
    public.claim_development_branch_name(
      p_workspace_id,
      public.development_branch_with_task_number(p_branch_name, v_number),
      v_task.id, coalesce(p_take_over_branch, false)),
    p_work_type,
    v_actor_id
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
  uuid, uuid, text, text, uuid, uuid, text, text, text, boolean
) from public, anon;
grant execute on function public.create_development_task(
  uuid, uuid, text, text, uuid, uuid, text, text, text, boolean
) to authenticated;

-- ── renaming before tracking starts ─────────────────────────────────────────
-- As in 20260926120000; the new name always carries the task's own number.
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
    set branch_name = public.claim_development_branch_name(
      v_row.workspace_id,
      public.development_branch_with_task_number(p_branch_name, v_row.task_number),
      p_task_id)
    where task_id = p_task_id
    returning * into v_row;
  return v_row;
end;
$$;

revoke all on function public.update_development_branch_name(uuid, text) from public, anon;
grant execute on function public.update_development_branch_name(uuid, text) to authenticated;
