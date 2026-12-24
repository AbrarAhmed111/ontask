-- Phase 10 (revised) — Richer AI Workspace Activity Summary
-- Run this once in Supabase Dashboard → SQL Editor, after 0001-0015.
--
-- Expands the AI "Yesterday's Work" summary from a pure time/status report
-- into a fuller daily activity narrative: who created/assigned/reassigned/
-- completed what, what invitations went out and how they were answered, who
-- joined or left, and how task progress moved during the day — per
-- project_document/update-ai.md. Everything here is additive to the Phase 10
-- schema (0014): `workspace_daily_summaries` itself is untouched, and
-- `generate_workspace_daily_snapshot`'s signature is unchanged, so
-- src/app/api/workspace-summaries/generate/route.ts needs no changes at all
-- — only the JSON shape it forwards to ontask-llm gets richer.
--
-- ── fix a pre-existing schema gap this feature depends on ──────────────────
-- task_time_entries.task_id (0001) still references personal_tasks(id) only
-- — it predates workspace_tasks (0006), which reuses the same table via
-- task_kind='workspace' but was never given its own FK update. task_id is
-- polymorphic (personal_tasks OR workspace_tasks depending on task_kind),
-- which a single FK can't express anyway, so this drops it rather than
-- repointing it — the same reasoning task_events.task_id (0006) already
-- documents for having no FK at all. If the live database already had this
-- hotfixed outside of a tracked migration, this is a harmless no-op.
alter table public.task_time_entries drop constraint if exists task_time_entries_task_id_fkey;

-- ── task_events becomes the general workspace event log ────────────────────
-- It already had workspace_id/actor_id/event_type/metadata; the only schema
-- change needed is making task_id nullable, since workspace-level events
-- (an invitation, a member leaving) have no task to attach to.

alter table public.task_events alter column task_id drop not null;

alter table public.task_events drop constraint if exists task_events_event_type_check;
alter table public.task_events add constraint task_events_event_type_check check (
  event_type in (
    -- task events (existing + new)
    'created', 'edited', 'deleted',
    'assigned', 'reassigned', 'unassigned',
    'started', 'paused', 'resumed', 'completed', 'skipped', 'reopened',
    'progress_changed', 'parent_changed', 'reordered',
    -- workspace events (new)
    'member_invited', 'invitation_accepted', 'invitation_rejected',
    'invitation_cancelled', 'member_joined', 'member_removed'
  )
);

-- ── log invitation lifecycle events ─────────────────────────────────────────
-- Sent/cancelled happen via plain client-side insert/update (see
-- useWorkspaceInvitations.ts) rather than an RPC, so they're captured here
-- as triggers — the same reasoning as log_workspace_task_created (0006):
-- atomic with the mutation itself, impossible to forget at a call site.
create or replace function public.log_invitation_sent()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  insert into public.task_events (task_id, workspace_id, actor_id, event_type, metadata)
    values (null, new.workspace_id, new.invited_by, 'member_invited',
      jsonb_build_object('invited_email', new.invited_email));
  return new;
end;
$$;

create trigger trg_workspace_invitations_log_sent
  after insert on public.workspace_invitations
  for each row execute function public.log_invitation_sent();

create or replace function public.log_invitation_cancelled()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  if new.status = 'cancelled' and old.status is distinct from 'cancelled' then
    insert into public.task_events (task_id, workspace_id, actor_id, event_type, metadata)
      values (null, new.workspace_id, auth.uid(), 'invitation_cancelled',
        jsonb_build_object('invited_email', new.invited_email));
  end if;
  return new;
end;
$$;

create trigger trg_workspace_invitations_log_cancelled
  after update of status on public.workspace_invitations
  for each row execute function public.log_invitation_cancelled();

-- Accept/reject already go through SECURITY DEFINER RPCs (0005) — logging
-- lives inside those, same pattern as the workspace-task timer RPCs (0008).
create or replace function public.accept_workspace_invitation(p_invitation_id uuid)
returns public.workspace_invitations
language plpgsql security definer set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
  v_invitation public.workspace_invitations%rowtype;
  v_display_name text;
begin
  if v_user_id is null then
    raise exception 'not authenticated';
  end if;

  select * into v_invitation from public.workspace_invitations
    where id = p_invitation_id
    for update;

  if not found then
    raise exception 'invitation not found';
  end if;

  if v_invitation.invited_user_id is distinct from v_user_id
     and lower(v_invitation.invited_email) is distinct from v_email then
    raise exception 'this invitation is not addressed to you';
  end if;

  if v_invitation.status <> 'pending' then
    raise exception 'this invitation is no longer pending';
  end if;

  if v_invitation.expires_at < now() then
    update public.workspace_invitations
      set status = 'expired'
      where id = p_invitation_id;
    raise exception 'this invitation has expired';
  end if;

  insert into public.workspace_members (workspace_id, user_id, role)
    values (v_invitation.workspace_id, v_user_id, 'member')
    on conflict (workspace_id, user_id) do nothing;

  update public.workspace_invitations
    set status = 'accepted', responded_at = now(), invited_user_id = v_user_id
    where id = p_invitation_id
    returning * into v_invitation;

  select coalesce(full_name, email, 'Member') into v_display_name
    from public.profiles where id = v_user_id;

  insert into public.task_events (task_id, workspace_id, actor_id, event_type, metadata)
    values (null, v_invitation.workspace_id, v_user_id, 'invitation_accepted',
      jsonb_build_object('invited_email', v_invitation.invited_email));
  insert into public.task_events (task_id, workspace_id, actor_id, event_type, metadata)
    values (null, v_invitation.workspace_id, v_user_id, 'member_joined',
      jsonb_build_object('display_name', coalesce(v_display_name, 'Member')));

  return v_invitation;
end;
$$;

create or replace function public.reject_workspace_invitation(
  p_invitation_id uuid, p_reason text default null
)
returns public.workspace_invitations
language plpgsql security definer set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
  v_invitation public.workspace_invitations%rowtype;
begin
  if v_user_id is null then
    raise exception 'not authenticated';
  end if;

  select * into v_invitation from public.workspace_invitations
    where id = p_invitation_id
    for update;

  if not found then
    raise exception 'invitation not found';
  end if;

  if v_invitation.invited_user_id is distinct from v_user_id
     and lower(v_invitation.invited_email) is distinct from v_email then
    raise exception 'this invitation is not addressed to you';
  end if;

  if v_invitation.status <> 'pending' then
    raise exception 'this invitation is no longer pending';
  end if;

  update public.workspace_invitations
    set status = 'rejected',
        responded_at = now(),
        rejection_reason = nullif(p_reason, ''),
        invited_user_id = v_user_id
    where id = p_invitation_id
    returning * into v_invitation;

  insert into public.task_events (task_id, workspace_id, actor_id, event_type, metadata)
    values (null, v_invitation.workspace_id, v_user_id, 'invitation_rejected',
      jsonb_build_object('invited_email', v_invitation.invited_email));

  return v_invitation;
end;
$$;

-- ── log member removal ──────────────────────────────────────────────────────
-- workspace_members has no "removed_at" — the row is just deleted (owner
-- removing someone, or a member leaving via useWorkspace.ts's removeMember)
-- — so the event log is the ONLY place this fact survives at all.
create or replace function public.log_member_removed()
returns trigger language plpgsql security definer set search_path = public
as $$
declare
  v_display_name text;
begin
  if auth.uid() is not null then
    select coalesce(full_name, email, 'Member') into v_display_name
      from public.profiles where id = old.user_id;
    insert into public.task_events (task_id, workspace_id, actor_id, event_type, metadata)
      values (null, old.workspace_id, auth.uid(), 'member_removed',
        jsonb_build_object(
          'removed_user_id', old.user_id,
          'removed_display_name', coalesce(v_display_name, 'Member'),
          'self_removed', auth.uid() = old.user_id
        ));
  end if;
  return old;
end;
$$;

create trigger trg_workspace_members_log_removed
  after delete on public.workspace_members
  for each row execute function public.log_member_removed();

-- ── started vs resumed ──────────────────────────────────────────────────────
-- start_workspace_task (0006/0008) always logged 'started', even when a
-- paused task (actual_seconds > 0 already) was being picked back up.
-- 'resumed' was declared in the CHECK constraint from day one but never
-- actually emitted — wire it up now that the AI summary can use it.
create or replace function public.start_workspace_task(p_task_id uuid)
returns public.workspace_tasks
language plpgsql security invoker set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_workspace_id uuid;
  v_open_entry public.task_time_entries%rowtype;
  v_duration int;
  v_result public.workspace_tasks%rowtype;
  v_parent_title text;
  v_was_worked_before boolean;
begin
  if v_user_id is null then
    raise exception 'not authenticated';
  end if;

  select workspace_id into v_workspace_id
    from public.workspace_tasks where id = p_task_id;
  if v_workspace_id is null then
    raise exception 'task not found';
  end if;
  if not exists (
    select 1 from public.workspace_members
    where workspace_id = v_workspace_id and user_id = v_user_id
  ) then
    raise exception 'not a member of this workspace';
  end if;

  select (actual_seconds > 0) into v_was_worked_before
    from public.workspace_tasks where id = p_task_id;

  select * into v_open_entry from public.task_time_entries
    where user_id = v_user_id and ended_at is null for update;

  if found then
    v_duration := greatest(0, extract(epoch from (now() - v_open_entry.started_at))::int);
    update public.task_time_entries
      set ended_at = now(), duration_seconds = v_duration
      where id = v_open_entry.id;

    if v_open_entry.task_kind = 'personal' then
      update public.personal_tasks
        set actual_seconds = actual_seconds + v_duration,
            status = case when id = p_task_id then status else 'paused' end,
            started_at = case when id = p_task_id then started_at else null end
        where id = v_open_entry.task_id;
    else
      update public.workspace_tasks
        set actual_seconds = actual_seconds + v_duration,
            status = case when id = p_task_id then status else 'paused' end,
            started_at = case when id = p_task_id then started_at else null end
        where id = v_open_entry.task_id;
    end if;
  end if;

  insert into public.task_time_entries (task_id, task_kind, workspace_id, user_id, started_at)
    values (p_task_id, 'workspace', v_workspace_id, v_user_id, now());

  update public.workspace_tasks
    set status = 'working', started_at = now()
    where id = p_task_id
    returning * into v_result;

  if v_result.parent_task_id is not null then
    select title into v_parent_title from public.workspace_tasks
      where id = v_result.parent_task_id;
  end if;

  insert into public.task_events (task_id, workspace_id, actor_id, event_type, metadata)
    values (p_task_id, v_workspace_id, v_user_id,
      case when v_was_worked_before then 'resumed' else 'started' end,
      jsonb_build_object('title', v_result.title, 'parent_title', v_parent_title));

  return v_result;
end;
$$;

-- ── generate_workspace_daily_snapshot (replaced) ────────────────────────────
-- Same signature/security model as 0014 (SECURITY DEFINER, re-checks
-- membership itself since it must read every member's rows). The shape it
-- returns is now much richer — see project_document/update-ai.md's
-- "Structured Snapshot" section, adapted to this schema:
--
--   members[].events[]         — chronological, per-member raw activity for
--                                 the day (created/assigned/started/...),
--                                 sourced from task_events. Attribution is
--                                 always task_events.actor_id, never
--                                 workspace_tasks.assigned_to, so a later
--                                 reassignment can never rewrite who
--                                 actually did the work that day.
--   members[].task_activity[]  — per-task time + progress rollup (today's
--                                 `tasks[]`, enriched with parent_title and
--                                 progress_start/progress_end reconstructed
--                                 from that day's progress_changed events
--                                 only — never inferred, omitted if no
--                                 progress_changed event happened that day).
--   workspace_changes          — invitations sent/answered, members joined/
--                                 removed, and same-day task create/complete/
--                                 skip/delete counts. Invitation
--                                 rejection_reason is deliberately never
--                                 included here: the existing privacy rule
--                                 (WorkspaceMembersSection.tsx) restricts it
--                                 to the owner's view, but this summary is
--                                 visible to every member — so it's left out
--                                 entirely rather than leaked.
--
-- Invitation activity is read directly from workspace_invitations (not
-- replayed from its task_events log entries) — simpler and just as
-- accurate, since status/created_at/responded_at already are the historical
-- record. Each invitation active that day is also surfaced as one
-- synthesized "invitation_sent" event under the INVITER's own events[], so
-- their day reads as one coherent narrative ("invited X; still pending")
-- rather than being split across a separate section.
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

  v_day_start := (p_summary_date::text || ' 00:00:00')::timestamp at time zone v_timezone;
  v_day_end := v_day_start + interval '1 day';

  with entries as (
    select
      te.user_id,
      te.task_id,
      greatest(te.started_at, v_day_start) as clamped_start,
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

  -- Progress history for the day — first/last progress_changed event per
  -- (user, task). Tasks with no such event that day contribute no
  -- progress_start/progress_end at all (never inferred from current state).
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
      and te.created_at >= v_day_start and te.created_at < v_day_end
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
  -- LEFT (not inner) join to workspace_tasks: a task worked on that day but
  -- deleted since must still show up — workspace_tasks has no FK from
  -- task_events precisely so a "deleted" event and any time/progress
  -- recorded against that task_id survive the task itself (see 0006's
  -- comment on task_events). Falls back to the 'deleted' event's own
  -- captured title/parent_title when the task no longer exists, rather
  -- than silently dropping the row — an inner join here would have quietly
  -- erased that day's real work the moment the task was deleted.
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

  -- Raw per-member event log for the day (workspace-level types excluded —
  -- those are handled via workspace_changes/invitation_events below instead,
  -- so they aren't shown twice).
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
      and te.created_at >= v_day_start and te.created_at < v_day_end
      and te.event_type not in (
        'member_invited', 'invitation_accepted', 'invitation_rejected',
        'invitation_cancelled', 'member_joined', 'member_removed'
      )
  ),

  -- Invitations sent and/or answered that day, synthesized as one event
  -- each under the inviter's timeline (never the invitee's — the invitee
  -- may not even be a workspace member yet).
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
        (wi.created_at >= v_day_start and wi.created_at < v_day_end)
        or (wi.responded_at is not null and wi.responded_at >= v_day_start and wi.responded_at < v_day_end)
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

  -- ── workspace-level changes ────────────────────────────────────────────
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
        (wi.created_at >= v_day_start and wi.created_at < v_day_end)
        or (wi.responded_at is not null and wi.responded_at >= v_day_start and wi.responded_at < v_day_end)
      )
  ),
  members_joined_that_day as (
    select wm.user_id, coalesce(p.full_name, p.email, 'Member') as display_name
    from public.workspace_members wm
    join public.profiles p on p.id = wm.user_id
    where wm.workspace_id = p_workspace_id
      and wm.joined_at >= v_day_start and wm.joined_at < v_day_end
  ),
  members_removed_that_day as (
    select
      (te.metadata ->> 'removed_user_id')::uuid as user_id,
      coalesce(te.metadata ->> 'removed_display_name', 'Member') as display_name
    from public.task_events te
    where te.workspace_id = p_workspace_id
      and te.event_type = 'member_removed'
      and te.created_at >= v_day_start and te.created_at < v_day_end
  ),
  task_event_counts as (
    select
      count(*) filter (where event_type = 'created') as tasks_created,
      count(*) filter (where event_type = 'completed') as tasks_completed,
      count(*) filter (where event_type = 'skipped') as tasks_skipped,
      count(*) filter (where event_type = 'deleted') as tasks_deleted
    from public.task_events
    where workspace_id = p_workspace_id
      and created_at >= v_day_start and created_at < v_day_end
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

grant execute on function public.generate_workspace_daily_snapshot(uuid, date) to authenticated;
