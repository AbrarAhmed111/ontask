-- Fix: the automatic Daily Report scheduler has never actually produced a
-- report -- every tick of daily-reports-tick calls
-- list_workspaces_due_for_daily_report (0018), which has always failed with:
--   column reference "workspace_id" is ambiguous
--
-- Cause: this is a plpgsql function declared with
-- `returns table (workspace_id uuid, workspace_name text, ...)`, which
-- implicitly declares workspace_id/workspace_name as plpgsql variables
-- visible through the whole function body. The local_now/candidate_dates/
-- windows CTEs pass those same two column names through UNQUALIFIED
-- ("select workspace_id, workspace_name, ..."), so Postgres can't tell
-- whether a bare `workspace_id` inside those CTEs means the plpgsql
-- variable or the query column -- and refuses to guess.
--
-- Fix: qualify every pass-through reference to those two columns with
-- their source CTE name. A qualified reference (`local_now.workspace_id`)
-- can never be mistaken for a bare plpgsql variable, so the ambiguity goes
-- away -- nothing else about the window logic changes.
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
      local_now.workspace_id, local_now.workspace_name, tz, report_time, created_at,
      case when local_ts::time >= report_time
        then local_ts::date
        else local_ts::date - 1
      end as candidate_date
    from local_now
  ),
  windows as (
    select
      candidate_dates.workspace_id, candidate_dates.workspace_name, tz, created_at,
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
