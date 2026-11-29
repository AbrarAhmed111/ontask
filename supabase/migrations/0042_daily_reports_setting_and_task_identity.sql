-- Daily Reports: an On/Off setting, and a snapshot that always knows who did
-- what to which task.
-- Run this once in Supabase Dashboard → SQL Editor, after 0041.
--
-- Two independent changes that both live in the Daily Report's data layer:
--
-- 1. A workspace-level "Daily Reports" switch (workspaces.daily_reports_enabled).
--    - Personal workspaces start OFF, shared workspaces start ON. The owner
--      changes it through the ordinary workspace update (workspaces_update_owner,
--      0010) -- there is deliberately no new permission model.
--    - The scheduler (list_workspaces_due_for_daily_report), the claim
--      (claim_daily_report) and a manual regeneration all refuse an OFF
--      workspace, so the switch is enforced here, not just hidden in the UI.
--    - Turning it OFF never touches stored reports. Turning it back ON records
--      daily_reports_enabled_since, and only report windows that END after that
--      moment are ever due -- so re-enabling resumes future reports instead of
--      back-filling the one that was missed while it was off.
--
-- 2. generate_workspace_daily_snapshot resolves identity in SQL, so nothing
--    downstream has to guess (or write "a task"):
--    - every event carries the task title it happened to (the title recorded on
--      the event, else the task's own, else the one its `deleted` event kept),
--      its actor's id and name, and -- for the goal/resource events that have no
--      task -- the goal or file name as `subject`. A title that genuinely cannot
--      be resolved stays null; it is never replaced with a placeholder.
--    - task_activity.current_status is the task's state AT report_end, taken from
--      the task record itself, and rebuilt from the event log only when the task
--      has changed since (a regenerated old report). status_end follows it, so a
--      task that was completed, reopened and is running again is `working`, not
--      `completed`, however many completion events the window holds.
--    - `metrics` holds the authoritative counts the UI shows: distinct tasks
--      worked on, and distinct tasks that were completed in the window AND are
--      still completed at its end (a completed-then-reopened task is not one).
--    - `workspace_type` lets the narrative treat a personal workspace as one
--      person's own work rather than a team of one.
--    - a task whose title cannot be resolved at all no longer appears in
--      task_activity under the invented name "Deleted task".

-- ── the setting ──────────────────────────────────────────────────────────────
alter table public.workspaces
  add column if not exists daily_reports_enabled boolean not null default true,
  add column if not exists daily_reports_enabled_since timestamptz;

-- Personal workspaces used to receive reports automatically (0030). They are now
-- opt-in, so every existing one starts OFF; nothing already stored is touched.
update public.workspaces
  set daily_reports_enabled = false
  where type = 'personal' and daily_reports_enabled;

-- A trigger, not a column default, so every way a workspace comes into being
-- (create_workspace, ensure_personal_workspace, the signup trigger, an import)
-- gets the right starting value without each of them having to know about it.
create or replace function public.apply_daily_reports_setting()
returns trigger language plpgsql set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    if new.type = 'personal' then
      new.daily_reports_enabled := false;
    end if;
  elsif new.daily_reports_enabled and not old.daily_reports_enabled then
    new.daily_reports_enabled_since := now();
  end if;
  return new;
end;
$$;

drop trigger if exists trg_workspaces_daily_reports_setting on public.workspaces;
create trigger trg_workspaces_daily_reports_setting
  before insert or update on public.workspaces
  for each row execute function public.apply_daily_reports_setting();

-- ── the scheduler ────────────────────────────────────────────────────────────
-- 0030's function plus the two new conditions, and nothing else changed.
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
      w.daily_reports_enabled_since as enabled_since,
      (p_now at time zone w.timezone) as local_ts
    from public.workspaces w
    where w.daily_reports_enabled
  ),
  candidate_dates as (
    select
      local_now.workspace_id, local_now.workspace_name, ws_type, tz, report_time, created_at,
      enabled_since,
      case when local_ts::time >= report_time
        then local_ts::date
        else local_ts::date - 1
      end as candidate_date
    from local_now
  ),
  windows as (
    select
      candidate_dates.workspace_id, candidate_dates.workspace_name, ws_type, tz, created_at,
      enabled_since,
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
    -- Only windows that end after the switch was last turned on: re-enabling
    -- resumes future reports, it does not back-fill the one missed while off.
    and (w.enabled_since is null or w.report_end > w.enabled_since)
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

-- ── the claim ────────────────────────────────────────────────────────────────
-- 0018's atomic claim, refusing a workspace whose reports were switched off
-- between the "who is due" query and now. Null means "skip", exactly as it
-- already does for a window someone else holds.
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

  if not exists (
    select 1 from public.workspaces w
    where w.id = p_workspace_id and w.daily_reports_enabled
  ) then
    return null;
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

-- ── manual regeneration ──────────────────────────────────────────────────────
-- 0018's function, refusing an OFF workspace: the Regenerate button is hidden
-- with the rest of the section, and this is what stops a direct call.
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
  if not exists (
    select 1 from public.workspaces w
    where w.id = p_workspace_id and w.daily_reports_enabled
  ) then
    raise exception 'daily reports are turned off for this workspace';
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

-- ── the snapshot ─────────────────────────────────────────────────────────────
-- 0041's snapshot with identity, current state and metrics added. Everything not
-- listed in the header above is unchanged.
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
  v_workspace_type text;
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

  select name, type into v_workspace_name, v_workspace_type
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

  -- Tasks completed at some point in the window, and tasks that were worked on
  -- in any way. Distinct TASKS: completing, reopening and completing again is one.
  completed_tasks as (
    select distinct te.task_id
    from public.task_events te
    where te.workspace_id = p_workspace_id
      and te.event_type = 'completed'
      and te.task_id is not null
      and te.created_at >= p_report_start and te.created_at < p_report_end
  ),
  worked_tasks as (
    select task_id from task_touchpoints
    union
    select te.task_id
    from public.task_events te
    where te.workspace_id = p_workspace_id
      and te.task_id is not null
      and te.created_at >= p_report_start and te.created_at < p_report_end
      and te.event_type in (
        'started', 'resumed', 'paused', 'completed', 'skipped', 'reopened', 'progress_changed'
      )
  ),

  -- Each such task's status AT report_end. The task record is authoritative
  -- whenever nothing has changed since; once the log holds a later status change
  -- (a report regenerated after the fact) or the task is gone, the status is
  -- rebuilt from the last status-changing event before report_end.
  status_targets as (
    select task_id from task_touchpoints
    union
    select task_id from completed_tasks
  ),
  task_status_at_end as (
    select
      st.task_id,
      case
        when wt.id is null and del.deleted_at is not null and del.deleted_at < p_report_end
          then 'deleted'
        when wt.id is null or later.has_later
          then coalesce(lc.status, 'queued')
        else wt.status
      end as status
    from status_targets st
    left join public.workspace_tasks wt on wt.id = st.task_id
    left join lateral (
      select max(d.created_at) as deleted_at
      from public.task_events d
      where d.task_id = st.task_id and d.event_type = 'deleted'
    ) del on true
    left join lateral (
      select exists (
        select 1 from public.task_events l
        where l.task_id = st.task_id
          and l.created_at >= p_report_end
          and l.event_type in (
            'created', 'goal_task_created', 'goal_subtask_created',
            'started', 'resumed', 'paused', 'completed', 'skipped', 'reopened',
            'task_blocker_added', 'task_blocker_resolved'
          )
      ) as has_later
    ) later on true
    left join lateral (
      select
        case l.event_type
          when 'started' then 'working'
          when 'resumed' then 'working'
          when 'paused' then 'paused'
          when 'reopened' then 'paused'
          when 'completed' then 'completed'
          when 'skipped' then 'skipped'
          when 'task_blocker_added' then 'blocked'
          else 'queued'
        end as status
      from public.task_events l
      where l.task_id = st.task_id
        and l.created_at < p_report_end
        and l.event_type in (
          'created', 'goal_task_created', 'goal_subtask_created',
          'started', 'resumed', 'paused', 'completed', 'skipped', 'reopened',
          'task_blocker_added', 'task_blocker_resolved'
        )
      order by l.created_at desc, l.id desc
      limit 1
    ) lc on true
  ),

  task_rows as (
    select
      tt.user_id,
      tt.task_id,
      coalesce(wt.title, del.title) as name,
      wt.parent_task_id,
      coalesce(parent.title, del.parent_title) as parent_title,
      wt.goal_id,
      g.name as goal_name,
      s.status as current_status,
      case
        when s.status = 'completed' then 'completed'
        when s.status = 'skipped' then 'skipped'
        else 'in_progress'
      end as status,
      coalesce(sput.focused_seconds, 0) as focused_seconds,
      pb.progress_start,
      pb.progress_end
    from task_touchpoints tt
    left join public.workspace_tasks wt on wt.id = tt.task_id
    left join public.workspace_tasks parent on parent.id = wt.parent_task_id
    left join public.goals g on g.id = wt.goal_id
    left join task_status_at_end s on s.task_id = tt.task_id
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
    -- A task whose title cannot be found anywhere is left out rather than shown
    -- under an invented one.
    where coalesce(wt.title, del.title) is not null
  ),

  member_events_raw as (
    select
      te.actor_id as user_id,
      te.event_type as type,
      te.created_at as ts,
      te.task_id,
      coalesce(nullif(btrim(te.metadata ->> 'title'), ''), wt.title, del.title) as task_title,
      coalesce(nullif(btrim(te.metadata ->> 'parent_title'), ''), parent.title, del.parent_title) as parent_title,
      case
        when te.task_id is null then coalesce(
          nullif(btrim(te.metadata ->> 'name'), ''),
          nullif(btrim(te.metadata ->> 'file_name'), ''),
          eg.name
        )
      end as subject,
      coalesce(nullif(btrim(ap.full_name), ''), ap.email, 'Member') as actor_name,
      te.metadata
    from public.task_events te
    left join public.workspace_tasks wt on wt.id = te.task_id
    left join public.workspace_tasks parent on parent.id = wt.parent_task_id
    left join public.goals eg on eg.id = te.goal_id
    left join public.profiles ap on ap.id = te.actor_id
    left join lateral (
      select
        d.metadata ->> 'title' as title,
        d.metadata ->> 'parent_title' as parent_title
      from public.task_events d
      where d.task_id = te.task_id and d.event_type = 'deleted' and wt.id is null
      order by d.created_at desc
      limit 1
    ) del on true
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
      wi.invited_email as subject,
      coalesce(nullif(btrim(ip.full_name), ''), ip.email, 'Member') as actor_name,
      jsonb_build_object('invited_email', wi.invited_email, 'status', wi.status) as metadata,
      wi.invited_email,
      wi.status,
      wi.responded_at,
      wi.invited_by
    from public.workspace_invitations wi
    left join public.profiles ip on ip.id = wi.invited_by
    where wi.workspace_id = p_workspace_id
      and (
        (wi.created_at >= p_report_start and wi.created_at < p_report_end)
        or (wi.responded_at is not null and wi.responded_at >= p_report_start and wi.responded_at < p_report_end)
      )
  ),

  member_events_combined as (
    select user_id, type, ts, task_id, task_title, parent_title, subject, actor_name, metadata
    from member_events_raw
    union all
    select user_id, type, ts, task_id, task_title, parent_title, subject, actor_name, metadata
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
          'subject', subject,
          'actor_user_id', user_id,
          'actor_name', actor_name,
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
          'goal_id', goal_id,
          'goal_name', goal_name,
          'focused_seconds', focused_seconds,
          'progress_start', progress_start,
          'progress_end', progress_end,
          'status_end', status,
          'current_status', current_status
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
      coalesce(nullif(btrim(p.full_name), ''), p.email, 'Member') as display_name,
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
      coalesce(nullif(btrim(p.full_name), ''), p.email, 'Member') as invited_by_name,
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
    select wm.user_id, coalesce(nullif(btrim(p.full_name), ''), p.email, 'Member') as display_name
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
  ),

  blockers_in_window as (
    select
      b.id,
      b.task_id,
      wt.title as task_title,
      parent.title as parent_title,
      wt.goal_id,
      g.name as goal_name,
      b.reason,
      b.created_by,
      coalesce(nullif(btrim(cp.full_name), ''), cp.email, 'Member') as created_by_name,
      b.created_at,
      (b.resolved_at is not null and b.resolved_at < p_report_end) as resolved_in_window,
      b.resolved_at,
      b.resolved_by,
      coalesce(nullif(btrim(rp.full_name), ''), rp.email, 'Member') as resolved_by_name,
      b.resolution_note,
      round(extract(epoch from (
        least(coalesce(b.resolved_at, p_report_end), p_report_end)
        - greatest(b.created_at, p_report_start)
      )))::bigint as blocked_seconds
    from public.task_blockers b
    join public.workspace_tasks wt on wt.id = b.task_id
    left join public.workspace_tasks parent on parent.id = wt.parent_task_id
    left join public.goals g on g.id = wt.goal_id
    left join public.profiles cp on cp.id = b.created_by
    left join public.profiles rp on rp.id = b.resolved_by
    where b.workspace_id = p_workspace_id
      and b.created_at < p_report_end
      and (b.resolved_at is null or b.resolved_at > p_report_start)
  )

  select jsonb_build_object(
    'workspace_id', p_workspace_id,
    'workspace_name', v_workspace_name,
    'workspace_type', v_workspace_type,
    'report_start', p_report_start,
    'report_end', p_report_end,
    'timezone', p_timezone,
    'total_focused_seconds', coalesce((select sum(focused_seconds) from member_rows), 0),
    'metrics', jsonb_build_object(
      'tasks_worked_on', (select count(*) from worked_tasks),
      'tasks_completed', (
        select count(*) from completed_tasks ct
        join task_status_at_end s on s.task_id = ct.task_id
        where s.status = 'completed'
      )
    ),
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
    ),
    'blockers', coalesce(
      (select jsonb_agg(
        jsonb_build_object(
          'blocker_id', bw.id,
          'task_id', bw.task_id,
          'task_title', bw.task_title,
          'parent_title', bw.parent_title,
          'goal_id', bw.goal_id,
          'goal_name', bw.goal_name,
          'reason', bw.reason,
          'blocked_by_user_id', bw.created_by,
          'blocked_by_name', bw.created_by_name,
          'blocked_at', bw.created_at,
          'mentioned', coalesce(
            (select jsonb_agg(
              jsonb_build_object(
                'user_id', m.mentioned_user_id,
                'display_name', coalesce(nullif(btrim(mp.full_name), ''), mp.email, 'Member')
              )
              order by m.created_at
            )
            from public.task_blocker_mentions m
            join public.profiles mp on mp.id = m.mentioned_user_id
            where m.blocker_id = bw.id and m.removed_at is null),
            '[]'::jsonb
          ),
          'resolved_at', case when bw.resolved_in_window then bw.resolved_at end,
          'resolved_by_user_id', case when bw.resolved_in_window then bw.resolved_by end,
          'resolved_by_name', case when bw.resolved_in_window then bw.resolved_by_name end,
          'resolution_note', case when bw.resolved_in_window then bw.resolution_note end,
          'still_blocked_at_report_end', not bw.resolved_in_window,
          'blocked_seconds', greatest(bw.blocked_seconds, 0)
        )
        order by bw.created_at asc
      ) from blockers_in_window bw),
      '[]'::jsonb
    )
  ) into v_snapshot;

  return v_snapshot;
end;
$$;

grant execute on function public.generate_workspace_daily_snapshot(uuid, timestamptz, timestamptz, text)
  to authenticated, service_role;
