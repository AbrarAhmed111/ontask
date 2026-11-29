-- Phase 12 (cont.) — In-App Notifications
-- Run this once in Supabase Dashboard → SQL Editor, after 0021-0024.
--
-- In-app only (no email/push). Rows are created exclusively by SECURITY
-- DEFINER triggers reacting to task_events/workspace_daily_summaries --
-- never by a direct client insert -- because the recipient is normally not
-- the actor, so a plain RLS-gated insert (user_id = auth.uid()) could never
-- satisfy both "I can only insert my own notification" and "someone else's
-- action is what creates it". Centralizing on task_events also means
-- coverage doesn't depend on remembering to notify at every call site that
-- might log a relevant event.

create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  event_id uuid references public.task_events(id) on delete set null,
  goal_id uuid references public.goals(id) on delete set null,
  notification_type text not null check (notification_type in (
    'assigned', 'reassigned', 'completed', 'reopened', 'task_unblocked',
    'goal_completed', 'invitation_accepted', 'invitation_rejected',
    'member_joined', 'member_removed', 'note_added', 'daily_report_ready'
  )),
  entity_type text not null check (entity_type in ('task', 'goal', 'resource', 'note', 'workspace')),
  entity_id uuid,
  title text not null,
  body text,
  actor_id uuid references public.profiles(id) on delete set null,
  read_at timestamptz,
  created_at timestamptz not null default now()
);

create index notifications_user_created_idx on public.notifications (user_id, created_at desc);
create index notifications_user_unread_idx on public.notifications (user_id, created_at desc) where read_at is null;

alter table public.notifications enable row level security;
create policy "notifications_select_own" on public.notifications
  for select using (user_id = auth.uid());
-- Mark read/unread is a plain client update under this same policy -- no
-- RPC needed, since a user is always allowed to change their OWN read_at.
create policy "notifications_update_own" on public.notifications
  for update using (user_id = auth.uid()) with check (user_id = auth.uid());
grant select, update on public.notifications to authenticated;
-- Deliberately no insert/delete grant at all -- see header comment.
alter publication supabase_realtime add table public.notifications;

-- A task created with an assignee already set (not just reassigned later)
-- should still notify that assignee -- log_workspace_task_created (0021)
-- only logged created/goal_task_created/goal_subtask_created, never a
-- separate assignment fact for this case.
create or replace function public.log_workspace_task_created()
returns trigger language plpgsql security definer set search_path = public
as $$
declare
  v_event_type text;
  v_goal_name text;
begin
  if new.goal_id is not null then
    select name into v_goal_name from public.goals where id = new.goal_id;
    v_event_type := case when new.parent_task_id is not null
      then 'goal_subtask_created' else 'goal_task_created' end;
  else
    v_event_type := 'created';
  end if;

  insert into public.task_events (task_id, workspace_id, goal_id, actor_id, event_type, metadata)
    values (new.id, new.workspace_id, new.goal_id, new.created_by, v_event_type,
      jsonb_build_object('title', new.title, 'goal_name', v_goal_name));

  if new.assigned_to is not null then
    insert into public.task_events (task_id, workspace_id, goal_id, actor_id, event_type, metadata)
      values (new.id, new.workspace_id, new.goal_id, new.created_by, 'assigned',
        jsonb_build_object('title', new.title, 'to_user_id', new.assigned_to));
  end if;

  return new;
end;
$$;

-- Fans notifications out from task_events -- one central dispatch instead
-- of scattering inserts across every call site that might produce a
-- relevant event. v1 coverage matches the doc's own section 2 examples;
-- dependency add/remove and resource events intentionally do NOT notify
-- (activity feed + Daily Report only) to avoid spam.
create or replace function public.notify_from_task_event()
returns trigger language plpgsql security definer set search_path = public
as $$
declare
  v_recipient uuid;
  v_task_title text;
begin
  if new.event_type in ('assigned', 'reassigned') then
    v_recipient := nullif(new.metadata->>'to_user_id', '')::uuid;
    if v_recipient is not null and v_recipient <> new.actor_id then
      insert into public.notifications (user_id, workspace_id, event_id, goal_id, notification_type, entity_type, entity_id, title, body, actor_id)
      values (v_recipient, new.workspace_id, new.id, new.goal_id, new.event_type, 'task', new.task_id,
        'You were assigned a task', coalesce(new.metadata->>'title', 'A task'), new.actor_id);
    end if;

  elsif new.event_type = 'task_unblocked' then
    select assigned_to, title into v_recipient, v_task_title from public.workspace_tasks where id = new.task_id;
    if v_recipient is not null and v_recipient <> new.actor_id then
      insert into public.notifications (user_id, workspace_id, event_id, goal_id, notification_type, entity_type, entity_id, title, body, actor_id)
      values (v_recipient, new.workspace_id, new.id, new.goal_id, 'task_unblocked', 'task', new.task_id,
        "A task you're assigned to is now ready", coalesce(v_task_title, 'A task'), new.actor_id);
    end if;

  elsif new.event_type = 'note_added' then
    select assigned_to, title into v_recipient, v_task_title from public.workspace_tasks where id = new.task_id;
    if v_recipient is not null and v_recipient <> new.actor_id then
      insert into public.notifications (user_id, workspace_id, event_id, goal_id, notification_type, entity_type, entity_id, title, body, actor_id)
      values (v_recipient, new.workspace_id, new.id, new.goal_id, 'note_added', 'task', new.task_id,
        "New note on a task you're assigned to", coalesce(v_task_title, 'A task'), new.actor_id);
    end if;

  elsif new.event_type = 'completed' then
    select created_by, title into v_recipient, v_task_title from public.workspace_tasks where id = new.task_id;
    if v_recipient is not null and v_recipient <> new.actor_id then
      insert into public.notifications (user_id, workspace_id, event_id, goal_id, notification_type, entity_type, entity_id, title, body, actor_id)
      values (v_recipient, new.workspace_id, new.id, new.goal_id, 'completed', 'task', new.task_id,
        'A task you created was completed', coalesce(v_task_title, 'A task'), new.actor_id);
    end if;

  elsif new.event_type = 'reopened' then
    select created_by, title into v_recipient, v_task_title from public.workspace_tasks where id = new.task_id;
    if v_recipient is not null and v_recipient <> new.actor_id then
      insert into public.notifications (user_id, workspace_id, event_id, goal_id, notification_type, entity_type, entity_id, title, body, actor_id)
      values (v_recipient, new.workspace_id, new.id, new.goal_id, 'reopened', 'task', new.task_id,
        'A task you created was reopened', coalesce(v_task_title, 'A task'), new.actor_id);
    end if;

  elsif new.event_type = 'goal_completed' then
    insert into public.notifications (user_id, workspace_id, event_id, goal_id, notification_type, entity_type, entity_id, title, body, actor_id)
    select wm.user_id, new.workspace_id, new.id, new.goal_id, 'goal_completed', 'goal', new.goal_id,
      'A goal was completed', coalesce(new.metadata->>'name', 'A goal'), new.actor_id
    from public.workspace_members wm
    where wm.workspace_id = new.workspace_id and wm.user_id <> new.actor_id;

  elsif new.event_type = 'invitation_accepted' then
    select invited_by into v_recipient from public.workspace_invitations
      where workspace_id = new.workspace_id
        and lower(invited_email) = lower(new.metadata->>'invited_email')
      order by created_at desc limit 1;
    if v_recipient is not null and v_recipient <> new.actor_id then
      insert into public.notifications (user_id, workspace_id, event_id, goal_id, notification_type, entity_type, entity_id, title, body, actor_id)
      values (v_recipient, new.workspace_id, new.id, null, 'invitation_accepted', 'workspace', null,
        'Your invitation was accepted', new.metadata->>'invited_email', new.actor_id);
    end if;

  elsif new.event_type = 'invitation_rejected' then
    select invited_by into v_recipient from public.workspace_invitations
      where workspace_id = new.workspace_id
        and lower(invited_email) = lower(new.metadata->>'invited_email')
      order by created_at desc limit 1;
    if v_recipient is not null and v_recipient <> new.actor_id then
      insert into public.notifications (user_id, workspace_id, event_id, goal_id, notification_type, entity_type, entity_id, title, body, actor_id)
      values (v_recipient, new.workspace_id, new.id, null, 'invitation_rejected', 'workspace', null,
        'Your invitation was declined', new.metadata->>'invited_email', new.actor_id);
    end if;

  elsif new.event_type = 'member_joined' then
    insert into public.notifications (user_id, workspace_id, event_id, goal_id, notification_type, entity_type, entity_id, title, body, actor_id)
    select wm.user_id, new.workspace_id, new.id, null, 'member_joined', 'workspace', null,
      'Someone joined the workspace', new.metadata->>'display_name', new.actor_id
    from public.workspace_members wm
    where wm.workspace_id = new.workspace_id and wm.user_id <> new.actor_id;

  elsif new.event_type = 'member_removed' then
    insert into public.notifications (user_id, workspace_id, event_id, goal_id, notification_type, entity_type, entity_id, title, body, actor_id)
    select wm.user_id, new.workspace_id, new.id, null, 'member_removed', 'workspace', null,
      'A member left the workspace', new.metadata->>'removed_display_name', new.actor_id
    from public.workspace_members wm
    where wm.workspace_id = new.workspace_id and wm.user_id <> new.actor_id;
  end if;

  return new;
end;
$$;

create trigger trg_task_events_notify
  after insert on public.task_events
  for each row execute function public.notify_from_task_event();

-- Daily Report ready -- the one notification not sourced from task_events,
-- since report generation writes to workspace_daily_summaries directly
-- (src/app/api/cron/daily-reports/route.ts), not through the event log.
create or replace function public.notify_daily_report_ready()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  if new.generation_status = 'completed'
     and (TG_OP = 'INSERT' or old.generation_status is distinct from 'completed') then
    insert into public.notifications (user_id, workspace_id, event_id, goal_id, notification_type, entity_type, entity_id, title, body, actor_id)
    select wm.user_id, new.workspace_id, null, null, 'daily_report_ready', 'workspace', null,
      'Your workspace Daily Report is ready', null, null
    from public.workspace_members wm
    where wm.workspace_id = new.workspace_id;
  end if;
  return new;
end;
$$;

create trigger trg_daily_summaries_notify
  after insert or update on public.workspace_daily_summaries
  for each row execute function public.notify_daily_report_ready();
