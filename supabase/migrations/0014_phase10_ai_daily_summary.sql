-- Phase 10 — Shared AI "Yesterday's Work" Summary
-- Run this once in Supabase Dashboard → SQL Editor, after 0001-0013.
--
-- One row per (workspace_id, summary_date): a structured, reproducible snapshot
-- aggregated from task_time_entries, plus the AI-narrated prose layered on top
-- of it by the ontask-llm service. The AI never touches this database directly
-- — Next.js builds the snapshot (via generate_workspace_daily_snapshot below),
-- calls ontask-llm for the narrative, then persists both together
-- (via upsert_workspace_daily_summary) so the two always travel as one unit.

create table public.workspace_daily_summaries (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  summary_date date not null,
  version integer not null default 1,
  -- The ground-truth aggregation this summary was narrated from — stored
  -- alongside the narrative so the artifact is traceable/reproducible
  -- independent of the AI's wording (10.2.4), and so a member can regenerate
  -- and see exactly what changed.
  structured_snapshot jsonb not null,
  -- { overall_summary, member_notes: [{user_id, note}], highlights: [] } —
  -- the ontask-llm service's SummaryNarrative, never the source of any fact.
  narrative jsonb not null,
  -- { provider, model, generated_at, usage, status_events,
  --   used_fallback_template, validation_warnings } — the ontask-llm
  -- service's GenerationMetadata, kept for traceability (10.4).
  meta jsonb not null,
  generated_by uuid not null references public.profiles(id) on delete cascade,
  generated_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  -- "Workspace + Date → one shared summary" (10.1) — the single constraint
  -- every idempotency/concurrency guarantee in this feature rests on.
  constraint workspace_daily_summaries_one_per_day unique (workspace_id, summary_date)
);

create index workspace_daily_summaries_workspace_date_idx
  on public.workspace_daily_summaries (workspace_id, summary_date desc);

alter table public.workspace_daily_summaries enable row level security;

create policy "workspace_daily_summaries_select_member" on public.workspace_daily_summaries
  for select using (
    exists (
      select 1 from public.workspace_members
      where workspace_id = workspace_daily_summaries.workspace_id and user_id = auth.uid()
    )
  );
-- Direct inserts/updates are members-only in principle, but in practice every
-- write goes through upsert_workspace_daily_summary (security definer, below)
-- since that's the only place that can also pass the RLS-bypassing read
-- needed at generation time; these policies exist for completeness/defense
-- in depth, not because the client writes this table directly.
create policy "workspace_daily_summaries_insert_member" on public.workspace_daily_summaries
  for insert with check (
    generated_by = auth.uid()
    and exists (
      select 1 from public.workspace_members
      where workspace_id = workspace_daily_summaries.workspace_id and user_id = auth.uid()
    )
  );
create policy "workspace_daily_summaries_update_member" on public.workspace_daily_summaries
  for update using (
    exists (
      select 1 from public.workspace_members
      where workspace_id = workspace_daily_summaries.workspace_id and user_id = auth.uid()
    )
  ) with check (
    generated_by = auth.uid()
    and exists (
      select 1 from public.workspace_members
      where workspace_id = workspace_daily_summaries.workspace_id and user_id = auth.uid()
    )
  );
grant select, insert, update on public.workspace_daily_summaries to authenticated;

alter publication supabase_realtime add table public.workspace_daily_summaries;

-- ── generate_workspace_daily_snapshot ──────────────────────────────────────
-- Aggregates task_time_entries into the StructuredSnapshot shape ontask-llm's
-- SummaryGenerateRequest expects (field names match its Pydantic schema
-- exactly, snake_case, so the Next.js route can forward this jsonb almost
-- verbatim). SECURITY DEFINER is required here — unlike every other RPC in
-- this app (security invoker), this one must read every member's
-- task_time_entries rows, and that table's RLS (0001) only ever grants
-- auth.uid() = user_id. Bypassing RLS means this function IS the security
-- boundary, so it re-checks membership itself before touching anything.
create or replace function public.generate_workspace_daily_snapshot(
  p_workspace_id uuid,
  p_summary_date date
)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_workspace_name text;
  v_timezone text;
  v_day_start timestamptz;
  v_day_end timestamptz;
  v_snapshot jsonb;
begin
  if auth.uid() is null then
    raise exception 'not authenticated';
  end if;
  if not exists (
    select 1 from public.workspace_members
    where workspace_id = p_workspace_id and user_id = auth.uid()
  ) then
    raise exception 'not a member of this workspace';
  end if;

  select name, timezone into v_workspace_name, v_timezone
    from public.workspaces where id = p_workspace_id;
  if v_workspace_name is null then
    raise exception 'workspace not found';
  end if;

  -- Local midnight of p_summary_date in the workspace's own timezone,
  -- expressed as an absolute instant — this is the day boundary every entry
  -- below gets clamped against, which is what correctly "splits" a session
  -- that runs past midnight into the two days it actually belongs to (10.2.1).
  v_day_start := (p_summary_date::text || ' 00:00:00')::timestamp at time zone v_timezone;
  v_day_end := v_day_start + interval '1 day';

  with entries as (
    select
      te.user_id,
      te.task_id,
      greatest(te.started_at, v_day_start) as clamped_start,
      -- An entry still running (ended_at is null) contributes up to now(),
      -- clamped to the day boundary like everything else.
      least(coalesce(te.ended_at, now()), v_day_end) as clamped_end
    from public.task_time_entries te
    where te.workspace_id = p_workspace_id
      and te.task_kind = 'workspace'
      and te.started_at < v_day_end
      and coalesce(te.ended_at, now()) > v_day_start
  ),
  seconds_per_user_task as (
    select
      user_id,
      task_id,
      round(sum(extract(epoch from (clamped_end - clamped_start))))::bigint as focused_seconds
    from entries
    where clamped_end > clamped_start
    group by user_id, task_id
  ),
  task_rows as (
    select
      sput.user_id,
      wt.id as task_id,
      wt.title as name,
      wt.parent_task_id,
      -- Attribution always uses task_time_entries.user_id (who actually did
      -- the work), never workspace_tasks.assigned_to (10.2.3) -- a later
      -- reassignment must not rewrite history.
      case wt.status
        when 'completed' then 'completed'
        when 'skipped' then 'skipped'
        else 'in_progress' -- queued/working/paused all mean "not finished"
      end as status,
      sput.focused_seconds
    from seconds_per_user_task sput
    join public.workspace_tasks wt on wt.id = sput.task_id
  ),
  member_rows as (
    select
      tr.user_id,
      coalesce(p.full_name, p.email, 'Member') as display_name,
      sum(tr.focused_seconds)::bigint as focused_seconds,
      jsonb_agg(
        jsonb_build_object(
          'task_id', tr.task_id,
          'name', tr.name,
          'parent_task_id', tr.parent_task_id,
          'status', tr.status,
          'focused_seconds', tr.focused_seconds
        )
        order by tr.focused_seconds desc
      ) as tasks
    from task_rows tr
    join public.profiles p on p.id = tr.user_id
    group by tr.user_id, p.full_name, p.email
  )
  select jsonb_build_object(
    'workspace_id', p_workspace_id,
    'workspace_name', v_workspace_name,
    'summary_date', p_summary_date,
    'timezone', v_timezone,
    'total_focused_seconds', coalesce((select sum(focused_seconds) from member_rows), 0),
    'members', coalesce(
      (select jsonb_agg(
        jsonb_build_object(
          'user_id', mr.user_id,
          'display_name', mr.display_name,
          'focused_seconds', mr.focused_seconds,
          'tasks', mr.tasks
        )
        order by mr.focused_seconds desc
      ) from member_rows mr),
      '[]'::jsonb
    )
  ) into v_snapshot;

  return v_snapshot;
end;
$$;

grant execute on function public.generate_workspace_daily_snapshot(uuid, date) to authenticated;

-- ── upsert_workspace_daily_summary ─────────────────────────────────────────
-- Atomically persists a (structured_snapshot, narrative, meta) triple.
-- p_mode = 'generate': never overwrites an existing row -- if one already
--   exists (this member's click lost a race, or someone already generated
--   today's), returns THAT row unchanged (10.3: "show it, don't silently
--   create a duplicate").
-- p_mode = 'regenerate': always replaces it, bumping version.
-- Doing this as one INSERT ... ON CONFLICT statement (rather than
-- check-then-write from the API route) is what makes two near-simultaneous
-- "Generate" clicks resolve to a single winner without any extra locking —
-- the workspace_daily_summaries_one_per_day unique constraint does the
-- serializing.
create or replace function public.upsert_workspace_daily_summary(
  p_workspace_id uuid,
  p_summary_date date,
  p_structured_snapshot jsonb,
  p_narrative jsonb,
  p_meta jsonb,
  p_mode text default 'generate'
)
returns public.workspace_daily_summaries
language plpgsql security definer set search_path = public
as $$
declare
  v_row public.workspace_daily_summaries;
begin
  if auth.uid() is null then
    raise exception 'not authenticated';
  end if;
  if not exists (
    select 1 from public.workspace_members
    where workspace_id = p_workspace_id and user_id = auth.uid()
  ) then
    raise exception 'not a member of this workspace';
  end if;
  if p_mode not in ('generate', 'regenerate') then
    raise exception 'invalid mode: %', p_mode;
  end if;

  if p_mode = 'generate' then
    insert into public.workspace_daily_summaries (
      workspace_id, summary_date, version,
      structured_snapshot, narrative, meta, generated_by, generated_at
    ) values (
      p_workspace_id, p_summary_date, 1,
      p_structured_snapshot, p_narrative, p_meta, auth.uid(), now()
    )
    on conflict (workspace_id, summary_date) do nothing
    returning * into v_row;

    if v_row.id is null then
      select * into v_row from public.workspace_daily_summaries
        where workspace_id = p_workspace_id and summary_date = p_summary_date;
    end if;
  else
    insert into public.workspace_daily_summaries (
      workspace_id, summary_date, version,
      structured_snapshot, narrative, meta, generated_by, generated_at
    ) values (
      p_workspace_id, p_summary_date, 1,
      p_structured_snapshot, p_narrative, p_meta, auth.uid(), now()
    )
    on conflict (workspace_id, summary_date) do update set
      version = public.workspace_daily_summaries.version + 1,
      structured_snapshot = excluded.structured_snapshot,
      narrative = excluded.narrative,
      meta = excluded.meta,
      generated_by = excluded.generated_by,
      generated_at = excluded.generated_at
    returning * into v_row;
  end if;

  return v_row;
end;
$$;

grant execute on function public.upsert_workspace_daily_summary(uuid, date, jsonb, jsonb, jsonb, text) to authenticated;
