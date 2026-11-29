-- Phase 13 (cont.) — Daily Reports for personal workspaces
-- Run this once in Supabase Dashboard → SQL Editor, after 0029.
--
-- Every workspace gets an automatic AI Daily Report (0018) — and now every
-- registered user has a personal workspace, including people who signed up
-- once and never came back. Generating a report for each of those, every
-- day, would send an LLM request per registered user per day just to say
-- "nothing happened".
--
-- So the scheduler's "who's due?" query (0020) gains ONE rule: a PERSONAL
-- workspace is only due when something actually happened in the report
-- window (any activity-log event). Shared workspaces behave exactly as
-- before — quiet ones still get their "nothing recorded" report.
--
-- Everything else in this function is copied verbatim from 0020 (including
-- its qualified column references — see that file for why they matter).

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
      w.type as ws_type,
      w.timezone as tz,
      w.report_time,
      w.created_at,
      (p_now at time zone w.timezone) as local_ts
    from public.workspaces w
  ),
  candidate_dates as (
    select
      local_now.workspace_id, local_now.workspace_name, ws_type, tz, report_time, created_at,
      case when local_ts::time >= report_time
        then local_ts::date
        else local_ts::date - 1
      end as candidate_date
    from local_now
  ),
  windows as (
    select
      candidate_dates.workspace_id, candidate_dates.workspace_name, ws_type, tz, created_at,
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
    and (
      w.ws_type <> 'personal'
      or exists (
        select 1 from public.task_events te
        where te.workspace_id = w.workspace_id
          and te.created_at >= w.report_end - interval '24 hours'
          and te.created_at < w.report_end
      )
    )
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
