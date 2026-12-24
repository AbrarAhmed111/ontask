-- Phase 11 — Automatic Daily Reports (rolling 24h, workspace-configured time)
-- Run this once in Supabase Dashboard → SQL Editor, after 0001-0017.
--
-- Moves the AI workspace summary from "a member clicks Generate for a
-- calendar day" to "OnTask automatically produces a report at a
-- workspace-configured time of day, in the workspace's own timezone,
-- covering the exact previous rolling 24 hours." Adapts
-- workspace_daily_summaries (and workspaces) and their RPCs in place rather
-- than introducing a parallel table/pipeline — the structured-snapshot ->
-- LLM -> validated-report shape from 0014/0016 is unchanged, only the
-- window it's computed over (explicit report_start/report_end instants
-- instead of a summary_date + midnight/midnight+1day derivation) and who's
-- allowed to create a report (a new service_role-only scheduler path,
-- alongside the existing authenticated-member path for manual
-- regeneration).

-- ── workspaces: configurable report time ────────────────────────────────────
-- 12:00 (noon) is only the DEFAULT -- the owner can change it per-workspace
-- the same way they already change timezone (EditWorkspaceModal.tsx), and
-- the scheduler below reads this column instead of a hardcoded time.
alter table public.workspaces
  add column if not exists report_time time not null default '12:00:00';

-- create_workspace (0011) gains an optional p_report_time, defaulting to
-- '12:00:00' so every existing caller keeps working unchanged.
create or replace function public.create_workspace(
  p_name text, p_description text default null, p_timezone text default 'UTC',
  p_report_time time default '12:00:00'
)
returns public.workspaces
language plpgsql security definer set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_result public.workspaces%rowtype;
begin
  if v_user_id is null then
    raise exception 'not authenticated';
  end if;

  insert into public.workspaces (name, description, owner_id, timezone, report_time)
  values (p_name, p_description, v_user_id, coalesce(p_timezone, 'UTC'), coalesce(p_report_time, '12:00:00'))
  returning * into v_result;

  return v_result;
end;
$$;

drop function if exists public.create_workspace(text, text, text);
grant execute on function public.create_workspace(text, text, text, time) to authenticated;

-- ── workspace_daily_summaries: rolling-window + generation-lifecycle columns ─

-- Every clause below is its own IF NOT EXISTS/IF EXISTS-guarded statement
-- (rather than one bare ALTER TABLE ... ADD COLUMN list) so this migration
-- can be safely re-run after a partial failure without erroring on whatever
-- already landed from the earlier attempt.
alter table public.workspace_daily_summaries
  add column if not exists report_start timestamptz;
alter table public.workspace_daily_summaries
  add column if not exists report_end timestamptz;
alter table public.workspace_daily_summaries
  add column if not exists report_timezone text;
alter table public.workspace_daily_summaries
  add column if not exists generation_type text not null default 'manual';
alter table public.workspace_daily_summaries
  add column if not exists generation_status text not null default 'completed';
alter table public.workspace_daily_summaries
  add column if not exists attempt_count integer not null default 0;
alter table public.workspace_daily_summaries
  add column if not exists error_message text;
alter table public.workspace_daily_summaries
  add column if not exists regenerated_by uuid references public.profiles(id) on delete set null;
alter table public.workspace_daily_summaries
  add column if not exists regenerated_at timestamptz;
alter table public.workspace_daily_summaries
  add column if not exists updated_at timestamptz not null default now();

alter table public.workspace_daily_summaries
  drop constraint if exists workspace_daily_summaries_generation_type_check;
alter table public.workspace_daily_summaries
  add constraint workspace_daily_summaries_generation_type_check
    check (generation_type in ('automatic', 'manual'));
alter table public.workspace_daily_summaries
  drop constraint if exists workspace_daily_summaries_generation_status_check;
alter table public.workspace_daily_summaries
  add constraint workspace_daily_summaries_generation_status_check
    check (generation_status in ('pending', 'completed', 'failed'));

-- Automatic reports have no generating user (11.11).
alter table public.workspace_daily_summaries alter column generated_by drop not null;

-- Backfill pre-existing rows. The only timezone recoverable for them is the
-- workspace's CURRENT timezone (report_timezone didn't exist before this
-- migration) -- treated as a best-effort midnight-to-midnight window, same
-- as how they were actually generated.
update public.workspace_daily_summaries wds
set
  report_timezone = w.timezone,
  report_start = (wds.summary_date::text || ' 00:00:00')::timestamp at time zone w.timezone,
  report_end = ((wds.summary_date::text || ' 00:00:00')::timestamp at time zone w.timezone) + interval '1 day',
  generation_type = 'manual',
  generation_status = 'completed',
  updated_at = wds.generated_at
from public.workspaces w
where w.id = wds.workspace_id and wds.report_start is null;

alter table public.workspace_daily_summaries
  alter column report_start set not null,
  alter column report_end set not null,
  alter column report_timezone set not null;

-- summary_date is kept (harmless) for any external/historical reference, but
-- new rows (automatic or manual) never populate it -- report_start/report_end
-- are now the source of truth for a report's window.
alter table public.workspace_daily_summaries alter column summary_date drop not null;

-- "Workspace + reporting window occurrence -> one shared report" replaces the
-- old "Workspace + calendar date" constraint -- a report is now identified by
-- when its rolling 24h window ends, which is what every idempotency
-- guarantee below rests on (11.10).
alter table public.workspace_daily_summaries
  drop constraint if exists workspace_daily_summaries_one_per_day;
alter table public.workspace_daily_summaries
  drop constraint if exists workspace_daily_summaries_one_per_report_end;
alter table public.workspace_daily_summaries
  add constraint workspace_daily_summaries_one_per_report_end unique (workspace_id, report_end);

drop trigger if exists trg_workspace_daily_summaries_updated_at
  on public.workspace_daily_summaries;
create trigger trg_workspace_daily_summaries_updated_at
  before update on public.workspace_daily_summaries
  for each row execute function public.set_updated_at();

drop index if exists public.workspace_daily_summaries_workspace_date_idx;
create index if not exists workspace_daily_summaries_report_end_idx
  on public.workspace_daily_summaries (workspace_id, report_end desc);

-- ── generate_workspace_daily_snapshot (replaced: date -> explicit window) ───
-- Identical aggregation logic to 0016 (events, task_activity, progress
-- bounds, workspace_changes, and critically the
-- greatest(started_at, window_start)/least(ended_at, window_end) session
-- clamp that already correctly splits a boundary-crossing time entry) --
-- only the boundary computation changes, from deriving midnight/midnight+1
-- from a date+timezone to taking the caller's exact instants directly.
-- Dual-mode auth: the existing authenticated-member path is unchanged; a new
-- service_role path (the automatic scheduler) is additionally allowed,
-- bypassing only this membership *gate* -- every query below stays scoped to
-- the explicit p_workspace_id param exactly as before, so this can never mix
-- data across workspaces (11.22).
drop function if exists public.generate_workspace_daily_snapshot(uuid, date);

create or replace function public.generate_workspace_daily_snapshot(
  p_workspace_id uuid,
  p_report_start timestamptz,
  p_report_end timestamptz,
  p_timezone text
)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_workspace_name text;
  v_snapshot jsonb;
begin
  if auth.role() <> 'service_role' then
    if auth.uid() is null then
      raise exception 'not authenticated';
    end if;
    if not exists (
      select 1 from public.workspace_members
      where workspace_id = p_workspace_id and user_id = auth.uid()
    ) then
      raise exception 'not a member of this workspace';
    end if;
  end if;

  if p_report_end <= p_report_start then
    raise exception 'report_end must be after report_start';
  end if;

  select name into v_workspace_name
    from public.workspaces where id = p_workspace_id;
  if v_workspace_name is null then
    raise exception 'workspace not found';
  end if;

  with entries as (
    select
      te.user_id,
      te.task_id,
      greatest(te.started_at, p_report_start) as clamped_start,
      least(coalesce(te.ended_at, now()), p_report_end) as clamped_end
    from public.task_time_entries te
    where te.workspace_id = p_workspace_id
      and te.task_kind = 'workspace'
      and te.started_at < p_report_end
      and coalesce(te.ended_at, now()) > p_report_start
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

  progress_events as (
    select
      te.actor_id as user_id,
      te.task_id,
      te.created_at,
      nullif(te.metadata ->> 'from', '')::int as from_value,
      nullif(te.metadata ->> 'to', '')::int as to_value
    from public.task_events te
    where te.workspace_id = p_workspace_id
      and te.event_type = 'progress_changed'
      and te.task_id is not null
      and te.created_at >= p_report_start and te.created_at < p_report_end
  ),
  progress_bounds as (
    select
      user_id,
      task_id,
      (array_agg(from_value order by created_at asc))[1] as progress_start,
      (array_agg(to_value order by created_at desc))[1] as progress_end
    from progress_events
    group by user_id, task_id
  ),

  task_touchpoints as (
    select user_id, task_id from seconds_per_user_task
    union
    select user_id, task_id from progress_bounds
  ),
  task_rows as (
    select
      tt.user_id,
      tt.task_id,
      coalesce(wt.title, del.title, 'Deleted task') as name,
      wt.parent_task_id,
      coalesce(parent.title, del.parent_title) as parent_title,
      case
        when wt.status = 'completed' then 'completed'
        when wt.status = 'skipped' then 'skipped'
        else 'in_progress'
      end as status,
      coalesce(sput.focused_seconds, 0) as focused_seconds,
      pb.progress_start,
      pb.progress_end
    from task_touchpoints tt
    left join public.workspace_tasks wt on wt.id = tt.task_id
    left join public.workspace_tasks parent on parent.id = wt.parent_task_id
    left join seconds_per_user_task sput on sput.user_id = tt.user_id and sput.task_id = tt.task_id
    left join progress_bounds pb on pb.user_id = tt.user_id and pb.task_id = tt.task_id
    left join lateral (
      select
        te.metadata ->> 'title' as title,
        te.metadata ->> 'parent_title' as parent_title
      from public.task_events te
      where te.task_id = tt.task_id and te.event_type = 'deleted'
      order by te.created_at desc
      limit 1
    ) del on true
  ),

  member_events_raw as (
    select
      te.actor_id as user_id,
      te.event_type as type,
      te.created_at as ts,
      te.task_id,
      coalesce(te.metadata ->> 'title', wt.title) as task_title,
      coalesce(te.metadata ->> 'parent_title', parent.title) as parent_title,
      te.metadata
    from public.task_events te
    left join public.workspace_tasks wt on wt.id = te.task_id
    left join public.workspace_tasks parent on parent.id = wt.parent_task_id
    where te.workspace_id = p_workspace_id
      and te.created_at >= p_report_start and te.created_at < p_report_end
      and te.event_type not in (
        'member_invited', 'invitation_accepted', 'invitation_rejected',
        'invitation_cancelled', 'member_joined', 'member_removed'
      )
  ),

  invitation_activity as (
    select
      wi.invited_by as user_id,
      'invitation_sent'::text as type,
      coalesce(wi.responded_at, wi.created_at) as ts,
      null::uuid as task_id,
      null::text as task_title,
      null::text as parent_title,
      jsonb_build_object('invited_email', wi.invited_email, 'status', wi.status) as metadata,
      wi.invited_email,
      wi.status,
      wi.responded_at,
      wi.invited_by
    from public.workspace_invitations wi
    where wi.workspace_id = p_workspace_id
      and (
        (wi.created_at >= p_report_start and wi.created_at < p_report_end)
        or (wi.responded_at is not null and wi.responded_at >= p_report_start and wi.responded_at < p_report_end)
      )
  ),

  member_events_combined as (
    select user_id, type, ts, task_id, task_title, parent_title, metadata
    from member_events_raw
    union all
    select user_id, type, ts, task_id, task_title, parent_title, metadata
    from invitation_activity
  ),
  member_events as (
    select
      user_id,
      jsonb_agg(
        jsonb_build_object(
          'type', type,
          'timestamp', ts,
          'task_id', task_id,
          'task_title', task_title,
          'parent_title', parent_title,
          'metadata', metadata
        )
        order by ts asc
      ) as events
    from member_events_combined
    group by user_id
  ),

  task_activity_by_member as (
    select
      user_id,
      jsonb_agg(
        jsonb_build_object(
          'task_id', task_id,
          'title', name,
          'parent_task_id', parent_task_id,
          'parent_title', parent_title,
          'focused_seconds', focused_seconds,
          'progress_start', progress_start,
          'progress_end', progress_end,
          'status_end', status
        )
        order by focused_seconds desc
      ) as task_activity
    from task_rows
    group by user_id
  ),

  all_member_ids as (
    select user_id from seconds_per_user_task
    union
    select user_id from member_events
    union
    select user_id from task_activity_by_member
  ),
  member_rows as (
    select
      am.user_id,
      coalesce(p.full_name, p.email, 'Member') as display_name,
      coalesce((select sum(focused_seconds) from seconds_per_user_task s where s.user_id = am.user_id), 0)::bigint
        as focused_seconds,
      coalesce(me.events, '[]'::jsonb) as events,
      coalesce(tam.task_activity, '[]'::jsonb) as task_activity
    from all_member_ids am
    join public.profiles p on p.id = am.user_id
    left join member_events me on me.user_id = am.user_id
    left join task_activity_by_member tam on tam.user_id = am.user_id
  ),

  invitations_that_day as (
    select
      wi.invited_email,
      wi.invited_by as invited_by_user_id,
      coalesce(p.full_name, p.email, 'Member') as invited_by_name,
      wi.status,
      wi.responded_at
    from public.workspace_invitations wi
    join public.profiles p on p.id = wi.invited_by
    where wi.workspace_id = p_workspace_id
      and (
        (wi.created_at >= p_report_start and wi.created_at < p_report_end)
        or (wi.responded_at is not null and wi.responded_at >= p_report_start and wi.responded_at < p_report_end)
      )
  ),
  members_joined_that_day as (
    select wm.user_id, coalesce(p.full_name, p.email, 'Member') as display_name
    from public.workspace_members wm
    join public.profiles p on p.id = wm.user_id
    where wm.workspace_id = p_workspace_id
      and wm.joined_at >= p_report_start and wm.joined_at < p_report_end
  ),
  members_removed_that_day as (
    select
      (te.metadata ->> 'removed_user_id')::uuid as user_id,
      coalesce(te.metadata ->> 'removed_display_name', 'Member') as display_name
    from public.task_events te
    where te.workspace_id = p_workspace_id
      and te.event_type = 'member_removed'
      and te.created_at >= p_report_start and te.created_at < p_report_end
  ),
  task_event_counts as (
    select
      count(*) filter (where event_type = 'created') as tasks_created,
      count(*) filter (where event_type = 'completed') as tasks_completed,
      count(*) filter (where event_type = 'skipped') as tasks_skipped,
      count(*) filter (where event_type = 'deleted') as tasks_deleted
    from public.task_events
    where workspace_id = p_workspace_id
      and created_at >= p_report_start and created_at < p_report_end
  )

  select jsonb_build_object(
    'workspace_id', p_workspace_id,
    'workspace_name', v_workspace_name,
    'report_start', p_report_start,
    'report_end', p_report_end,
    'timezone', p_timezone,
    'total_focused_seconds', coalesce((select sum(focused_seconds) from member_rows), 0),
    'members', coalesce(
      (select jsonb_agg(
        jsonb_build_object(
          'user_id', mr.user_id,
          'display_name', mr.display_name,
          'focused_seconds', mr.focused_seconds,
          'events', mr.events,
          'task_activity', mr.task_activity
        )
        order by mr.focused_seconds desc
      ) from member_rows mr),
      '[]'::jsonb
    ),
    'workspace_changes', jsonb_build_object(
      'invitations', coalesce(
        (select jsonb_agg(
          jsonb_build_object(
            'invited_email', i.invited_email,
            'invited_by_user_id', i.invited_by_user_id,
            'invited_by_name', i.invited_by_name,
            'status', i.status,
            'responded_at', i.responded_at
          )
        ) from invitations_that_day i),
        '[]'::jsonb
      ),
      'members_joined', coalesce(
        (select jsonb_agg(jsonb_build_object('user_id', j.user_id, 'display_name', j.display_name))
         from members_joined_that_day j),
        '[]'::jsonb
      ),
      'members_removed', coalesce(
        (select jsonb_agg(jsonb_build_object('user_id', r.user_id, 'display_name', r.display_name))
         from members_removed_that_day r),
        '[]'::jsonb
      ),
      'tasks_created', (select coalesce(tasks_created, 0) from task_event_counts),
      'tasks_completed', (select coalesce(tasks_completed, 0) from task_event_counts),
      'tasks_skipped', (select coalesce(tasks_skipped, 0) from task_event_counts),
      'tasks_deleted', (select coalesce(tasks_deleted, 0) from task_event_counts)
    )
  ) into v_snapshot;

  return v_snapshot;
end;
$$;

grant execute on function public.generate_workspace_daily_snapshot(uuid, timestamptz, timestamptz, text)
  to authenticated, service_role;

-- ── list_workspaces_due_for_daily_report ────────────────────────────────────
-- service_role-only: the automatic scheduler's "who needs a report right
-- now" query. For every workspace, finds the most recent local occurrence of
-- its OWN configured report_time <= now (report_end), derives
-- report_start = report_end - 24h (11.3's exact formula -- NOT "yesterday's
-- local report_time", which could differ across a DST boundary), and
-- excludes windows that predate the workspace or already have a settled
-- report.
create or replace function public.list_workspaces_due_for_daily_report(
  p_now timestamptz default now()
)
returns table (
  workspace_id uuid,
  workspace_name text,
  timezone text,
  report_start timestamptz,
  report_end timestamptz
)
language plpgsql security definer set search_path = public
as $$
begin
  if auth.role() <> 'service_role' then
    raise exception 'not authorized';
  end if;

  return query
  with local_now as (
    select
      w.id as workspace_id,
      w.name as workspace_name,
      w.timezone as tz,
      w.report_time,
      w.created_at,
      (p_now at time zone w.timezone) as local_ts
    from public.workspaces w
  ),
  candidate_dates as (
    select
      workspace_id, workspace_name, tz, report_time, created_at,
      case when local_ts::time >= report_time
        then local_ts::date
        else local_ts::date - 1
      end as candidate_date
    from local_now
  ),
  windows as (
    select
      workspace_id, workspace_name, tz, created_at,
      (candidate_date::text || ' ' || report_time::text)::timestamp at time zone tz as report_end
    from candidate_dates
  )
  select
    w.workspace_id,
    w.workspace_name,
    w.tz as timezone,
    w.report_end - interval '24 hours' as report_start,
    w.report_end
  from windows w
  where w.report_end > w.created_at
    and w.report_end <= p_now
    and not exists (
      select 1 from public.workspace_daily_summaries wds
      where wds.workspace_id = w.workspace_id
        and wds.report_end = w.report_end
        and (
          wds.generation_status = 'completed'
          or (wds.generation_status = 'pending' and wds.updated_at >= p_now - interval '5 minutes')
          or (wds.generation_status = 'failed' and wds.attempt_count >= 5)
        )
    );
end;
$$;

revoke all on function public.list_workspaces_due_for_daily_report(timestamptz) from public;
grant execute on function public.list_workspaces_due_for_daily_report(timestamptz) to service_role;

-- ── claim_daily_report ───────────────────────────────────────────────────────
-- service_role-only. The single atomic statement every idempotency/
-- concurrency guarantee rests on (11.10/11.22): a plain
-- INSERT ... ON CONFLICT (workspace_id, report_end) DO UPDATE ... WHERE
-- <retryable> means two overlapping scheduler ticks (or pg_net retries) can
-- never both "win" the same window -- the loser's UPDATE predicate fails,
-- FOUND is false, and it returns null for the caller to skip.
create or replace function public.claim_daily_report(
  p_workspace_id uuid,
  p_report_start timestamptz,
  p_report_end timestamptz,
  p_timezone text
)
returns public.workspace_daily_summaries
language plpgsql security definer set search_path = public
as $$
declare
  v_row public.workspace_daily_summaries;
begin
  if auth.role() <> 'service_role' then
    raise exception 'not authorized';
  end if;

  insert into public.workspace_daily_summaries (
    workspace_id, report_start, report_end, report_timezone,
    generation_type, generation_status, attempt_count,
    structured_snapshot, narrative, meta,
    generated_by, generated_at, updated_at
  ) values (
    p_workspace_id, p_report_start, p_report_end, p_timezone,
    'automatic', 'pending', 1,
    '{}'::jsonb, '{}'::jsonb, '{}'::jsonb,
    null, now(), now()
  )
  on conflict (workspace_id, report_end) do update
    set generation_status = 'pending',
        attempt_count = public.workspace_daily_summaries.attempt_count + 1,
        updated_at = now()
    where (
      public.workspace_daily_summaries.generation_status = 'failed'
      and public.workspace_daily_summaries.attempt_count < 5
    ) or (
      public.workspace_daily_summaries.generation_status = 'pending'
      and public.workspace_daily_summaries.updated_at < now() - interval '5 minutes'
    )
  returning * into v_row;

  if not found then
    return null;
  end if;

  return v_row;
end;
$$;

revoke all on function public.claim_daily_report(uuid, timestamptz, timestamptz, text) from public;
grant execute on function public.claim_daily_report(uuid, timestamptz, timestamptz, text) to service_role;

-- ── finish_daily_report / fail_daily_report ─────────────────────────────────
-- service_role-only. Settle a previously claimed row one way or the other;
-- fail_daily_report deliberately leaves attempt_count as claim_daily_report
-- set it, so the next tick's list/claim pair can retry (up to 5 attempts).
create or replace function public.finish_daily_report(
  p_workspace_id uuid,
  p_report_end timestamptz,
  p_structured_snapshot jsonb,
  p_narrative jsonb,
  p_meta jsonb
)
returns public.workspace_daily_summaries
language plpgsql security definer set search_path = public
as $$
declare
  v_row public.workspace_daily_summaries;
begin
  if auth.role() <> 'service_role' then
    raise exception 'not authorized';
  end if;

  update public.workspace_daily_summaries
    set generation_status = 'completed',
        structured_snapshot = p_structured_snapshot,
        narrative = p_narrative,
        meta = p_meta,
        error_message = null,
        generated_at = now(),
        updated_at = now()
    where workspace_id = p_workspace_id and report_end = p_report_end
    returning * into v_row;

  if not found then
    raise exception 'no claimed report found for workspace % at %', p_workspace_id, p_report_end;
  end if;

  return v_row;
end;
$$;

revoke all on function public.finish_daily_report(uuid, timestamptz, jsonb, jsonb, jsonb) from public;
grant execute on function public.finish_daily_report(uuid, timestamptz, jsonb, jsonb, jsonb) to service_role;

create or replace function public.fail_daily_report(
  p_workspace_id uuid,
  p_report_end timestamptz,
  p_error_message text
)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  if auth.role() <> 'service_role' then
    raise exception 'not authorized';
  end if;

  update public.workspace_daily_summaries
    set generation_status = 'failed',
        error_message = left(p_error_message, 2000),
        updated_at = now()
    where workspace_id = p_workspace_id and report_end = p_report_end;
end;
$$;

revoke all on function public.fail_daily_report(uuid, timestamptz, text) from public;
grant execute on function public.fail_daily_report(uuid, timestamptz, text) to service_role;

-- ── regenerate_workspace_daily_report ────────────────────────────────────────
-- Replaces the old upsert_workspace_daily_summary's 'regenerate' mode.
-- authenticated-only (same membership model as before -- any member who
-- could regenerate can still regenerate, 11.16). Requires an existing row:
-- manual regeneration is strictly secondary to automatic generation, never a
-- way to conjure a brand-new window. Deliberately leaves generation_type,
-- generated_by, report_start/report_end/report_timezone untouched -- a
-- report's original provenance and window survive being regenerated
-- (11.16/11.19); regenerated_by/regenerated_at record the manual action
-- as an additional fact layered on top.
create or replace function public.regenerate_workspace_daily_report(
  p_workspace_id uuid,
  p_report_end timestamptz,
  p_structured_snapshot jsonb,
  p_narrative jsonb,
  p_meta jsonb
)
returns public.workspace_daily_summaries
language plpgsql security definer set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_row public.workspace_daily_summaries;
begin
  if v_user_id is null then
    raise exception 'not authenticated';
  end if;
  if not exists (
    select 1 from public.workspace_members
    where workspace_id = p_workspace_id and user_id = v_user_id
  ) then
    raise exception 'not a member of this workspace';
  end if;

  update public.workspace_daily_summaries
    set version = version + 1,
        structured_snapshot = p_structured_snapshot,
        narrative = p_narrative,
        meta = p_meta,
        generation_status = 'completed',
        error_message = null,
        regenerated_by = v_user_id,
        regenerated_at = now(),
        updated_at = now()
    where workspace_id = p_workspace_id and report_end = p_report_end
    returning * into v_row;

  if not found then
    raise exception 'no existing report for this workspace/window to regenerate';
  end if;

  return v_row;
end;
$$;

grant execute on function public.regenerate_workspace_daily_report(uuid, timestamptz, jsonb, jsonb, jsonb)
  to authenticated;

drop function if exists public.upsert_workspace_daily_summary(uuid, date, jsonb, jsonb, jsonb, text);

-- ── pg_cron + pg_net wiring ──────────────────────────────────────────────────
-- Every 5 minutes, ping the Next.js cron route, which does the actual
-- orchestration (list -> claim -> snapshot -> ontask-llm -> finish/fail).
-- Scheduling lives in Postgres rather than the app host, so it isn't subject
-- to any cron-frequency limits an app-hosting plan might impose.
create extension if not exists pg_cron;
create extension if not exists pg_net;

-- Holds the deployed app URL + shared secret the cron job authenticates
-- with. Deliberately not hardcoded into this versioned migration (it can't
-- know your production URL) -- set these once after deploying:
--   update public.app_cron_config
--   set target_url = 'https://<your-deployed-app>/api/cron/daily-reports',
--       cron_secret = '<the CRON_SECRET env var value>';
-- Until target_url is set, the scheduled job runs but is a no-op.
create table if not exists public.app_cron_config (
  id boolean primary key default true check (id),
  target_url text,
  cron_secret text
);
insert into public.app_cron_config (id) values (true) on conflict (id) do nothing;

alter table public.app_cron_config enable row level security;
-- No select/insert/update policies for anon/authenticated: this table holds
-- an internal shared secret and must never be reachable via PostgREST.
revoke all on public.app_cron_config from anon, authenticated;

-- Re-runnable: drop any existing job of this name before (re)scheduling, so
-- applying this migration twice never creates duplicate cron jobs.
select cron.unschedule(jobid) from cron.job where jobname = 'daily-reports-tick';

select cron.schedule(
  'daily-reports-tick',
  '*/5 * * * *',
  $cron$
  select net.http_post(
    url := (select target_url from public.app_cron_config limit 1),
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select cron_secret from public.app_cron_config limit 1)
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 60000
  )
  where (select target_url from public.app_cron_config limit 1) is not null;
  $cron$
);
