-- Task planning: due dates with reminders, priority at creation, labels,
-- recurring tasks and saved views
-- (docs/superpowers/specs/2026-12-24-task-planning-basics-design.md).
--
-- Everything that describes a task's plan is a column on workspace_tasks, so it
-- travels with the task's existing realtime row, cache and RLS. Two things are
-- kept off it on purpose:
--   * task_due_alerts -- when the scheduler next has to look at a task. On the
--     task itself, every tick would send a realtime update to the workspace.
--   * workspace_labels -- a label's name and colour; a task only holds ids.
--
-- Time. due_on/due_time are wall-clock values in the WORKSPACE's timezone, like
-- the Daily Report time: "Friday 3 PM" is the same moment for the whole team.
-- An event keeps its own timezone; a task does not, so changing the workspace
-- timezone reschedules its alerts (trigger below).

-- ── labels ──────────────────────────────────────────────────────────────────
create table if not exists public.workspace_labels (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  name text not null check (name = btrim(name) and char_length(name) between 1 and 30),
  -- A palette key, not a hex value: the app decides how each one is drawn.
  color text not null default 'gray' check (color in (
    'gray', 'red', 'orange', 'amber', 'green', 'teal', 'blue', 'violet', 'pink'
  )),
  created_by uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now()
);

create unique index if not exists workspace_labels_name_idx
  on public.workspace_labels (workspace_id, lower(name));

alter table public.workspace_labels enable row level security;

drop policy if exists "workspace_labels_select_member" on public.workspace_labels;
create policy "workspace_labels_select_member" on public.workspace_labels
  for select using (public.is_workspace_member(workspace_id));

drop policy if exists "workspace_labels_insert_member" on public.workspace_labels;
create policy "workspace_labels_insert_member" on public.workspace_labels
  for insert with check (
    created_by = auth.uid() and public.is_workspace_member(workspace_id)
  );

drop policy if exists "workspace_labels_update_owner" on public.workspace_labels;
create policy "workspace_labels_update_owner" on public.workspace_labels
  for update using (exists (
    select 1 from public.workspaces w
    where w.id = workspace_id and w.owner_id = auth.uid()
  ));

drop policy if exists "workspace_labels_delete_owner" on public.workspace_labels;
create policy "workspace_labels_delete_owner" on public.workspace_labels
  for delete using (exists (
    select 1 from public.workspaces w
    where w.id = workspace_id and w.owner_id = auth.uid()
  ));

revoke all on public.workspace_labels from anon, authenticated;
grant select, insert, delete on public.workspace_labels to authenticated;
-- A label never moves to another workspace or changes author.
grant update (name, color) on public.workspace_labels to authenticated;

-- ── the plan, on the task ───────────────────────────────────────────────────
alter table public.workspace_tasks
  add column if not exists due_on date,
  add column if not exists due_time time,
  add column if not exists reminder_offsets integer[] not null default '{}',
  add column if not exists label_ids uuid[] not null default '{}',
  add column if not exists recurrence text not null default 'none',
  -- The day the series counts from, so "monthly on the 31st" survives February.
  add column if not exists recurrence_anchor_on date,
  -- Set once, when finishing this task created the next one.
  add column if not exists recurrence_next_created_at timestamptz;

alter table public.workspace_tasks drop constraint if exists workspace_tasks_recurrence_check;
alter table public.workspace_tasks add constraint workspace_tasks_recurrence_check
  check (recurrence in ('none', 'daily', 'weekdays', 'weekly', 'monthly'));

-- Minutes before the due moment; mirrored in src/lib/tasks/planning.ts.
alter table public.workspace_tasks drop constraint if exists workspace_tasks_reminder_offsets_check;
alter table public.workspace_tasks add constraint workspace_tasks_reminder_offsets_check
  check (reminder_offsets <@ array[0, 15, 60, 1440, 2880, 10080]);

create index if not exists workspace_tasks_label_ids_idx
  on public.workspace_tasks using gin (label_ids);

-- Keeps the columns consistent whoever writes them, and decides (in the same
-- write that finishes a task) whether a next one is due.
create or replace function public.prepare_workspace_task_plan()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if new.due_on is null then
    new.due_time := null;
    new.reminder_offsets := '{}';
    new.recurrence := 'none';
  end if;

  -- Less than a day before a whole day means nothing.
  select coalesce(array_agg(distinct o order by o), '{}') into new.reminder_offsets
  from unnest(new.reminder_offsets) as o
  where new.due_time is not null or o not in (15, 60);

  -- Only labels of this workspace, each once. A label deleted while someone had
  -- the form open is dropped rather than failing the save.
  if cardinality(new.label_ids) > 0
     and (tg_op = 'INSERT' or new.label_ids is distinct from old.label_ids) then
    select coalesce(array_agg(l.id order by lower(l.name)), '{}') into new.label_ids
    from public.workspace_labels l
    where l.workspace_id = new.workspace_id and l.id = any (new.label_ids);
  end if;

  if new.recurrence = 'none' then
    new.recurrence_anchor_on := null;
    new.recurrence_next_created_at := null;
    return new;
  end if;

  if tg_op = 'INSERT' then
    new.recurrence_anchor_on := least(coalesce(new.recurrence_anchor_on, new.due_on), new.due_on);
    new.recurrence_next_created_at := null;
    return new;
  end if;

  if new.due_on is distinct from old.due_on or new.recurrence is distinct from old.recurrence then
    new.recurrence_anchor_on := new.due_on;
  else
    new.recurrence_anchor_on := old.recurrence_anchor_on;
  end if;

  new.recurrence_next_created_at := old.recurrence_next_created_at;
  if new.status in ('completed', 'skipped')
     and old.status not in ('completed', 'skipped')
     and old.recurrence_next_created_at is null
     -- A Development Task is one branch and one Pull Request.
     and not exists (select 1 from public.task_development d where d.task_id = new.id)
     and not exists (select 1 from public.workspace_tasks c where c.parent_task_id = new.id)
     and (new.goal_id is null or exists (
       select 1 from public.goals g where g.id = new.goal_id and g.status = 'active'
     )) then
    new.recurrence_next_created_at := now();
  end if;
  return new;
end;
$$;

-- "zz": BEFORE triggers run by name, and this one has to see the status the
-- others settled on.
drop trigger if exists trg_workspace_tasks_zz_plan on public.workspace_tasks;
create trigger trg_workspace_tasks_zz_plan
  before insert or update on public.workspace_tasks
  for each row execute function public.prepare_workspace_task_plan();

create or replace function public.remove_deleted_label_from_tasks()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  update public.workspace_tasks
  set label_ids = array_remove(label_ids, old.id)
  where workspace_id = old.workspace_id and label_ids @> array[old.id];
  return null;
end;
$$;

drop trigger if exists trg_workspace_labels_remove_from_tasks on public.workspace_labels;
create trigger trg_workspace_labels_remove_from_tasks
  after delete on public.workspace_labels
  for each row execute function public.remove_deleted_label_from_tasks();

-- ── recurring tasks ─────────────────────────────────────────────────────────
-- The first day of the series after p_after. Same calendar rules as events
-- (workspace_event_occurs_on, 20260926220000).
create or replace function public.next_task_due_on(
  p_anchor date, p_recurrence text, p_after date
)
returns date
language sql immutable
as $$
  select min(d) from (
    select p_after + n as d from generate_series(1, 62) as n
  ) days
  where public.workspace_event_occurs_on(p_anchor, p_recurrence, d);
$$;

create or replace function public.create_next_recurring_task()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_timezone text;
  v_due_on date;
  v_next_id uuid := gen_random_uuid();
  v_defer text := coalesce(current_setting('ontask.defer_task_created_event', true), '');
begin
  select timezone into v_timezone from public.workspaces where id = new.workspace_id;
  -- After today as well as after the old date: finishing Monday's task on
  -- Wednesday must not create one that is already late.
  v_due_on := public.next_task_due_on(
    new.recurrence_anchor_on, new.recurrence,
    greatest(new.due_on, (now() at time zone v_timezone)::date)
  );
  if v_due_on is null then
    return null;
  end if;

  -- An automatic copy is not something a person did, so it writes no 'created'
  -- event: Activity, Slack and the Daily Report stay about people's work.
  perform set_config('ontask.defer_task_created_event', 'on', true);
  insert into public.workspace_tasks (
    id, workspace_id, parent_task_id, goal_id, idea_id, created_by, assigned_to,
    title, description, planned_seconds, progress_label, progress_percentage,
    priority, label_ids, due_on, due_time, reminder_offsets,
    recurrence, recurrence_anchor_on
  )
  values (
    v_next_id, new.workspace_id, new.parent_task_id, new.goal_id, new.idea_id,
    new.created_by,
    case when public.is_workspace_member(new.workspace_id, new.assigned_to)
      then new.assigned_to end,
    new.title, new.description, new.planned_seconds, new.progress_label,
    case when new.progress_label is not null then 0 end,
    new.priority, new.label_ids, v_due_on, new.due_time, new.reminder_offsets,
    new.recurrence, new.recurrence_anchor_on
  );
  perform set_config('ontask.defer_task_created_event', v_defer, true);

  -- The insert above already added the primary assignee.
  insert into public.task_collaborators (task_id, workspace_id, user_id, participation_status)
  select v_next_id, new.workspace_id, tc.user_id, 'queued'
  from public.task_collaborators tc
  where tc.task_id = new.id
    and tc.removed_at is null
    and public.is_workspace_member(new.workspace_id, tc.user_id)
  on conflict (task_id, user_id) where removed_at is null do nothing;

  return null;
end;
$$;

drop trigger if exists trg_workspace_tasks_create_next on public.workspace_tasks;
create trigger trg_workspace_tasks_create_next
  after update on public.workspace_tasks
  for each row
  when (old.recurrence_next_created_at is null and new.recurrence_next_created_at is not null)
  execute function public.create_next_recurring_task();

-- ── creating a task with its plan ───────────────────────────────────────────
-- The new arguments have defaults, so an app version that sends the old eleven,
-- and create_development_task()'s positional call, both keep working. The old
-- function has to go: two overloads that accept the same call are ambiguous.
drop function if exists public.create_workspace_task_with_collaborators(
  uuid, uuid, uuid, uuid, uuid, text, text, integer, text, integer, uuid[]
);

create or replace function public.create_workspace_task_with_collaborators(
  p_id uuid,
  p_workspace_id uuid,
  p_parent_task_id uuid,
  p_goal_id uuid,
  p_idea_id uuid,
  p_title text,
  p_description text,
  p_planned_seconds integer,
  p_progress_label text,
  p_progress_percentage integer,
  p_user_ids uuid[],
  p_priority text default null,
  p_label_ids uuid[] default '{}',
  p_due_on date default null,
  p_due_time time default null,
  p_reminder_offsets integer[] default '{}',
  p_recurrence text default 'none'
)
returns public.workspace_tasks
language plpgsql security definer set search_path = public
as $$
declare
  v_actor_id uuid := auth.uid();
  v_task public.workspace_tasks%rowtype;
  v_user_ids uuid[];
  v_primary_user_id uuid;
  v_invalid_user_id uuid;
  v_event_type text;
  v_goal_name text;
begin
  if v_actor_id is null then
    raise exception 'not authenticated';
  end if;

  if nullif(btrim(p_title), '') is null then
    raise exception 'task title is required' using errcode = '23514';
  end if;

  if not public.is_workspace_member(p_workspace_id, v_actor_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  select coalesce(array_agg(user_id order by ordinality), array[]::uuid[])
  into v_user_ids
  from (
    select distinct on (user_id) user_id, ordinality
    from unnest(coalesce(p_user_ids, array[]::uuid[])) with ordinality
      as selected(user_id, ordinality)
    where user_id is not null
    order by user_id, ordinality
  ) deduped;

  select selected.user_id
  into v_invalid_user_id
  from unnest(v_user_ids) as selected(user_id)
  where not exists (
    select 1
    from public.workspace_members wm
    where wm.workspace_id = p_workspace_id
      and wm.user_id = selected.user_id
  )
  limit 1;

  if v_invalid_user_id is not null then
    raise exception 'assignee must be a current workspace member'
      using errcode = '42501';
  end if;

  v_primary_user_id := v_user_ids[1];

  perform set_config('ontask.defer_task_created_event', 'on', true);

  insert into public.workspace_tasks (
    id,
    workspace_id,
    parent_task_id,
    goal_id,
    idea_id,
    created_by,
    assigned_to,
    title,
    description,
    planned_seconds,
    progress_label,
    progress_percentage,
    priority,
    label_ids,
    due_on,
    due_time,
    reminder_offsets,
    recurrence
  )
  values (
    p_id,
    p_workspace_id,
    p_parent_task_id,
    p_goal_id,
    p_idea_id,
    v_actor_id,
    v_primary_user_id,
    btrim(p_title),
    p_description,
    p_planned_seconds,
    p_progress_label,
    p_progress_percentage,
    p_priority,
    coalesce(p_label_ids, '{}'),
    p_due_on,
    p_due_time,
    coalesce(p_reminder_offsets, '{}'),
    coalesce(p_recurrence, 'none')
  )
  returning * into v_task;

  insert into public.task_collaborators (
    task_id,
    workspace_id,
    user_id,
    participation_status
  )
  select v_task.id, v_task.workspace_id, selected.user_id, 'queued'
  from unnest(v_user_ids) as selected(user_id)
  on conflict (task_id, user_id) where removed_at is null do nothing;

  if v_task.goal_id is not null then
    select name into v_goal_name from public.goals where id = v_task.goal_id;
    v_event_type := case when v_task.parent_task_id is not null
      then 'goal_subtask_created' else 'goal_task_created' end;
  else
    v_event_type := 'created';
  end if;

  insert into public.task_events (task_id, workspace_id, goal_id, actor_id, event_type, metadata)
    values (v_task.id, v_task.workspace_id, v_task.goal_id, v_actor_id, v_event_type,
      jsonb_build_object(
        'title', v_task.title,
        'goal_name', v_goal_name,
        'to_user_id', v_primary_user_id,
        'to_user_ids', to_jsonb(v_user_ids)
      ));

  if v_primary_user_id is not null then
    insert into public.task_events (task_id, workspace_id, goal_id, actor_id, event_type, metadata)
      values (v_task.id, v_task.workspace_id, v_task.goal_id, v_actor_id, 'assigned',
        jsonb_build_object(
          'title', v_task.title,
          'to_user_id', v_primary_user_id,
          'to_user_ids', to_jsonb(v_user_ids),
          'at_creation', true
        ));
  end if;

  return v_task;
end;
$$;

revoke all on function public.create_workspace_task_with_collaborators(
  uuid, uuid, uuid, uuid, uuid, text, text, integer, text, integer, uuid[],
  text, uuid[], date, time, integer[], text
) from public, anon;
grant execute on function public.create_workspace_task_with_collaborators(
  uuid, uuid, uuid, uuid, uuid, text, text, integer, text, integer, uuid[],
  text, uuid[], date, time, integer[], text
) to authenticated;

-- ── due alerts: notification types and the preference that governs them ─────
alter table public.notifications drop constraint if exists notifications_notification_type_check;
alter table public.notifications add constraint notifications_notification_type_check check (
  notification_type in (
    'assigned', 'reassigned', 'completed', 'reopened', 'task_unblocked',
    'goal_completed', 'invitation_accepted', 'invitation_rejected',
    'member_joined', 'member_removed', 'note_added', 'daily_report_ready',
    'timer_stopped', 'blocker_mention', 'blocker_resolved',
    'daily_update_mention',
    'development_branch_detected', 'development_pr_opened',
    'development_pr_merged', 'development_needs_attention',
    'event_reminder', 'personal_event_reminder',
    'event_updated', 'event_cancelled',
    'task_due_reminder', 'task_overdue'
  )
);

alter table public.user_notification_preferences
  drop constraint if exists user_notification_preferences_key_check;
alter table public.user_notification_preferences
  add constraint user_notification_preferences_key_check check (
    preference_key in (
      'event_personal_reminders', 'event_workspace_reminders',
      'event_changes', 'event_cancellations',
      'task_assigned', 'task_status', 'task_notes', 'task_due',
      'development_branch', 'development_pr_opened', 'development_pr_merged',
      'development_attention',
      'mentions', 'blockers_resolved', 'goals', 'members', 'daily_reports',
      'browser'
    )
  );

create or replace function public.notification_preference_key(p_type text)
returns text
language sql immutable
as $$
  select case p_type
    when 'personal_event_reminder' then 'event_personal_reminders'
    when 'event_reminder' then 'event_workspace_reminders'
    when 'event_updated' then 'event_changes'
    when 'event_cancelled' then 'event_cancellations'
    when 'assigned' then 'task_assigned'
    when 'reassigned' then 'task_assigned'
    when 'completed' then 'task_status'
    when 'reopened' then 'task_status'
    when 'task_unblocked' then 'task_status'
    when 'timer_stopped' then 'task_status'
    when 'task_due_reminder' then 'task_due'
    when 'task_overdue' then 'task_due'
    when 'note_added' then 'task_notes'
    when 'development_branch_detected' then 'development_branch'
    when 'development_pr_opened' then 'development_pr_opened'
    when 'development_pr_merged' then 'development_pr_merged'
    when 'development_needs_attention' then 'development_attention'
    when 'blocker_mention' then 'mentions'
    when 'daily_update_mention' then 'mentions'
    when 'blocker_resolved' then 'blockers_resolved'
    when 'goal_completed' then 'goals'
    when 'member_joined' then 'members'
    when 'invitation_accepted' then 'members'
    when 'invitation_rejected' then 'members'
    when 'daily_report_ready' then 'daily_reports'
    else null
  end;
$$;

-- ── due alerts: when ────────────────────────────────────────────────────────
-- One row per open task that still has an alert coming.
create table if not exists public.task_due_alerts (
  task_id uuid primary key references public.workspace_tasks(id) on delete cascade,
  next_at timestamptz not null,
  -- Alerts up to here have been sent (or dropped as too late).
  checked_through timestamptz not null
);

create index if not exists task_due_alerts_next_idx on public.task_due_alerts (next_at);
alter table public.task_due_alerts enable row level security;
revoke all on public.task_due_alerts from anon, authenticated;

-- What reminders count back from. A task due "Friday" counts from 9:00 AM.
create or replace function public.task_due_moment(
  p_due_on date, p_due_time time, p_timezone text
)
returns timestamptz
language sql stable
as $$
  select (p_due_on + coalesce(p_due_time, time '09:00')) at time zone p_timezone;
$$;

-- The single overdue alert: an hour after a set time, or the next morning.
create or replace function public.task_overdue_alert_at(
  p_due_on date, p_due_time time, p_timezone text
)
returns timestamptz
language sql stable
as $$
  select case
    when p_due_time is null
      then ((p_due_on + 1) + time '09:00') at time zone p_timezone
    else ((p_due_on + p_due_time) at time zone p_timezone) + interval '1 hour'
  end;
$$;

create or replace function public.task_next_due_alert(
  p_due_on date, p_due_time time, p_offsets integer[], p_timezone text,
  p_after timestamptz
)
returns timestamptz
language sql stable
as $$
  select min(at) from (
    select public.task_due_moment(p_due_on, p_due_time, p_timezone)
      - make_interval(mins => o) as at
    from unnest(p_offsets) as o
    union all
    select public.task_overdue_alert_at(p_due_on, p_due_time, p_timezone)
  ) alerts
  where at > p_after;
$$;

create or replace function public.reschedule_task_due_alerts(p_task_id uuid)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_next timestamptz;
begin
  select public.task_next_due_alert(
    t.due_on, t.due_time, t.reminder_offsets, w.timezone, now())
  into v_next
  from public.workspace_tasks t
  join public.workspaces w on w.id = t.workspace_id
  where t.id = p_task_id
    and t.due_on is not null
    and t.status not in ('completed', 'skipped');

  if v_next is null then
    delete from public.task_due_alerts where task_id = p_task_id;
    return;
  end if;
  insert into public.task_due_alerts (task_id, next_at, checked_through)
  values (p_task_id, v_next, now())
  on conflict (task_id) do update
    set next_at = excluded.next_at, checked_through = excluded.checked_through;
end;
$$;

revoke all on function public.reschedule_task_due_alerts(uuid)
  from public, anon, authenticated;

create or replace function public.trg_reschedule_task_due_alerts()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  perform public.reschedule_task_due_alerts(new.id);
  return null;
end;
$$;

drop trigger if exists trg_workspace_tasks_due_alerts_insert on public.workspace_tasks;
create trigger trg_workspace_tasks_due_alerts_insert
  after insert on public.workspace_tasks
  for each row when (new.due_on is not null)
  execute function public.trg_reschedule_task_due_alerts();

-- Only when the schedule itself changed, or the task was finished or reopened:
-- starting and pausing a timer must not skip an alert that is due right now.
drop trigger if exists trg_workspace_tasks_due_alerts_update on public.workspace_tasks;
create trigger trg_workspace_tasks_due_alerts_update
  after update on public.workspace_tasks
  for each row when (
    (new.due_on, new.due_time, new.reminder_offsets)
      is distinct from (old.due_on, old.due_time, old.reminder_offsets)
    or (new.status in ('completed', 'skipped'))
      is distinct from (old.status in ('completed', 'skipped'))
  )
  execute function public.trg_reschedule_task_due_alerts();

create or replace function public.reschedule_workspace_due_alerts()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  perform public.reschedule_task_due_alerts(t.id)
  from public.workspace_tasks t
  where t.workspace_id = new.id
    and t.due_on is not null
    and t.status not in ('completed', 'skipped');
  return null;
end;
$$;

drop trigger if exists trg_workspaces_reschedule_due_alerts on public.workspaces;
create trigger trg_workspaces_reschedule_due_alerts
  after update of timezone on public.workspaces
  for each row when (new.timezone is distinct from old.timezone)
  execute function public.reschedule_workspace_due_alerts();

-- ── due alerts: who ─────────────────────────────────────────────────────────
-- The people assigned who still have work to do, or the creator when nobody is
-- assigned. Never someone who has left the workspace.
create or replace function public.task_due_recipients(p_task_id uuid)
returns setof uuid
language sql stable security definer set search_path = public
as $$
  with assigned as (
    select tc.user_id, tc.participation_status
    from public.task_collaborators tc
    join public.workspace_members m
      on m.workspace_id = tc.workspace_id and m.user_id = tc.user_id
    where tc.task_id = p_task_id and tc.removed_at is null
  )
  select user_id from assigned
  where participation_status not in ('completed', 'skipped')
  union
  select t.created_by
  from public.workspace_tasks t
  join public.workspace_members m
    on m.workspace_id = t.workspace_id and m.user_id = t.created_by
  where t.id = p_task_id and not exists (select 1 from assigned);
$$;

revoke all on function public.task_due_recipients(uuid)
  from public, anon, authenticated;

-- ── due alerts: the scheduler ───────────────────────────────────────────────
-- p_now exists for tests (now() is frozen inside a transaction). The row lock
-- and the watermark move together, so an overlapping run cannot send twice.
create or replace function public.process_task_due_alerts(
  p_now timestamptz default now()
)
returns integer
language plpgsql security definer set search_path = public
as $$
declare
  v_row record;
  v_overdue_at timestamptz;
  v_type text;
  v_clock text;
  v_days integer;
  v_title text;
  v_next timestamptz;
  v_count integer;
  v_sent integer := 0;
begin
  for v_row in
    select a.task_id, a.checked_through, t.workspace_id, t.goal_id, t.title,
      t.due_on, t.due_time, t.reminder_offsets, w.timezone
    from public.task_due_alerts a
    join public.workspace_tasks t on t.id = a.task_id
    join public.workspaces w on w.id = t.workspace_id
    where a.next_at <= p_now
    order by a.next_at
    limit 500
    for update of a skip locked
  loop
    v_type := null;
    v_overdue_at := public.task_overdue_alert_at(v_row.due_on, v_row.due_time, v_row.timezone);
    -- A late alert is dropped: after a day for "overdue", an hour for the rest.
    if v_overdue_at <= p_now
       and v_overdue_at > greatest(v_row.checked_through, p_now - interval '1 day') then
      v_type := 'task_overdue';
    elsif v_overdue_at > p_now and exists (
      select 1 from unnest(v_row.reminder_offsets) as o
      where public.task_due_moment(v_row.due_on, v_row.due_time, v_row.timezone)
          - make_interval(mins => o) <= p_now
        and public.task_due_moment(v_row.due_on, v_row.due_time, v_row.timezone)
          - make_interval(mins => o)
          > greatest(v_row.checked_through, p_now - interval '1 hour')
    ) then
      v_type := 'task_due_reminder';
    end if;

    if v_type is not null then
      -- Worded from today's date, not from the offset, so it is right even when
      -- the job runs late.
      v_days := v_row.due_on - (p_now at time zone v_row.timezone)::date;
      v_clock := public.workspace_event_clock(v_row.due_time);
      v_title := v_row.title || case
        when v_type = 'task_overdue' then ' is overdue.'
        when v_days = 0 then ' is due today' || coalesce(' at ' || v_clock, '') || '.'
        when v_days = 1 then ' is due tomorrow' || coalesce(' at ' || v_clock, '') || '.'
        else ' is due ' || to_char(v_row.due_on, 'Dy, Mon FMDD')
          || coalesce(' at ' || v_clock, '') || '.'
      end;

      insert into public.notifications (
        user_id, workspace_id, goal_id, notification_type, entity_type, entity_id,
        title, body
      )
      select r, v_row.workspace_id, v_row.goal_id, v_type, 'task', v_row.task_id,
        v_title,
        'Due ' || to_char(v_row.due_on, 'Dy, Mon FMDD') || coalesce(' · ' || v_clock, '')
      from public.task_due_recipients(v_row.task_id) as r;
      get diagnostics v_count = row_count;
      v_sent := v_sent + v_count;
    end if;

    v_next := public.task_next_due_alert(
      v_row.due_on, v_row.due_time, v_row.reminder_offsets, v_row.timezone, p_now);
    if v_next is null then
      delete from public.task_due_alerts where task_id = v_row.task_id;
    else
      update public.task_due_alerts
      set next_at = v_next, checked_through = p_now
      where task_id = v_row.task_id;
    end if;
  end loop;
  return v_sent;
end;
$$;

revoke all on function public.process_task_due_alerts(timestamptz)
  from public, anon, authenticated;
grant execute on function public.process_task_due_alerts(timestamptz) to service_role;

select cron.unschedule(jobid) from cron.job where jobname = 'task-due-alerts';
select cron.schedule(
  'task-due-alerts',
  '* * * * *',
  $cron$ select public.process_task_due_alerts(); $cron$
);

-- ── saved views ─────────────────────────────────────────────────────────────
-- `filters` is the app's own shape (src/lib/tasks/taskFilters.ts), read back
-- defensively there; the database only keeps it an object of a sane size.
create table if not exists public.task_views (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  created_by uuid not null references public.profiles(id) on delete cascade default auth.uid(),
  name text not null check (name = btrim(name) and char_length(name) between 1 and 40),
  filters jsonb not null check (
    jsonb_typeof(filters) = 'object' and char_length(filters::text) <= 4000
  ),
  shared boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists task_views_workspace_idx on public.task_views (workspace_id);
alter table public.task_views enable row level security;

drop policy if exists "task_views_select_own_or_shared" on public.task_views;
create policy "task_views_select_own_or_shared" on public.task_views
  for select using (
    public.is_workspace_member(workspace_id)
    and (shared or created_by = auth.uid())
  );

drop policy if exists "task_views_insert_own" on public.task_views;
create policy "task_views_insert_own" on public.task_views
  for insert with check (
    created_by = auth.uid() and public.is_workspace_member(workspace_id)
  );

drop policy if exists "task_views_update_own" on public.task_views;
create policy "task_views_update_own" on public.task_views
  for update using (
    created_by = auth.uid() and public.is_workspace_member(workspace_id)
  );

drop policy if exists "task_views_delete_own_or_owner" on public.task_views;
create policy "task_views_delete_own_or_owner" on public.task_views
  for delete using (
    created_by = auth.uid()
    or (shared and exists (
      select 1 from public.workspaces w
      where w.id = workspace_id and w.owner_id = auth.uid()
    ))
  );

revoke all on public.task_views from anon, authenticated;
grant select, insert, delete on public.task_views to authenticated;
grant update (name, filters, shared) on public.task_views to authenticated;

-- ── realtime ────────────────────────────────────────────────────────────────
alter table public.workspace_labels replica identity full;
alter table public.task_views replica identity full;

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public'
      and tablename = 'workspace_labels'
  ) then
    alter publication supabase_realtime add table public.workspace_labels;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public'
      and tablename = 'task_views'
  ) then
    alter publication supabase_realtime add table public.task_views;
  end if;
end;
$$;
