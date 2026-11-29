-- Phase 12 (cont.) — Daily Report Goal Awareness
-- Run this once in Supabase Dashboard → SQL Editor, after 0021-0026.
--
-- New activity from Goals/dependencies/notes/resources already flows into
-- Daily Reports for free through the existing unfiltered per-member event
-- CTE in generate_workspace_daily_snapshot (0018) — no event_type is
-- excluded there except the workspace/membership ones already handled
-- separately. This migration only adds `goal_id`/`goal_name` onto each
-- `task_activity` entry, so the report can say a task belongs to a Goal
-- without inventing anything (the name always comes from the `goals` table
-- itself, joined the same way parent_title already is).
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
      wt.goal_id,
      g.name as goal_name,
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
    left join public.goals g on g.id = wt.goal_id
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
          'goal_id', goal_id,
          'goal_name', goal_name,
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
