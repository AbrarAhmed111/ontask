-- Notify a member when the workspace owner emergency-stops their timer.
-- Run this once in Supabase Dashboard → SQL Editor, after 0035.
--
-- 0035's emergency_stop_workspace_task logs a task_events row
-- (event_type 'paused', metadata.reason 'emergency_stop', metadata.
-- stopped_user_id = whoever's timer it was). Until now that only showed up in
-- the activity feed, so the person whose timer was stopped could be left
-- wondering why it went idle. This turns that event into an in-app
-- notification for them, through the same central dispatch as every other
-- notification (0025): a SECURITY DEFINER trigger on task_events, never a
-- client insert.
--
-- Deliberately NOT notified: the timer stop that happens automatically when a
-- running task is reassigned (reason 'reassigned'). The previous assignee
-- already gets the reassignment itself in the activity feed, and that stop is
-- a consequence of an ordinary edit rather than an owner overriding them.

-- ── new notification type ───────────────────────────────────────────────────
alter table public.notifications drop constraint if exists notifications_notification_type_check;
alter table public.notifications add constraint notifications_notification_type_check check (
  notification_type in (
    'assigned', 'reassigned', 'completed', 'reopened', 'task_unblocked',
    'goal_completed', 'invitation_accepted', 'invitation_rejected',
    'member_joined', 'member_removed', 'note_added', 'daily_report_ready',
    'timer_stopped'
  )
);

-- ── dispatch ────────────────────────────────────────────────────────────────
-- Same as 0025's function, plus the final 'timer_stopped' elsif branch, plus
-- one fix to code carried over from 0025: the task_unblocked and note_added
-- titles were written with double quotes ("A task you're assigned to is now
-- ready"). Postgres reads double quotes as an identifier, not a string, so as
-- written those two branches would fail with "column ... does not exist"
-- instead of creating their notification -- and, being inside an AFTER INSERT
-- trigger, take the insert that fired them down with it. They are single-quoted
-- strings here; the text is unchanged.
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
        'A task you''re assigned to is now ready', coalesce(v_task_title, 'A task'), new.actor_id);
    end if;

  elsif new.event_type = 'note_added' then
    select assigned_to, title into v_recipient, v_task_title from public.workspace_tasks where id = new.task_id;
    if v_recipient is not null and v_recipient <> new.actor_id then
      insert into public.notifications (user_id, workspace_id, event_id, goal_id, notification_type, entity_type, entity_id, title, body, actor_id)
      values (v_recipient, new.workspace_id, new.id, new.goal_id, 'note_added', 'task', new.task_id,
        'New note on a task you''re assigned to', coalesce(v_task_title, 'A task'), new.actor_id);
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

  -- The owner stopped someone else's running timer (emergency_stop_workspace_task,
  -- 0035). The recipient is the person whose timer it was, never the owner who
  -- did it.
  elsif new.event_type = 'paused' and new.metadata->>'reason' = 'emergency_stop' then
    v_recipient := nullif(new.metadata->>'stopped_user_id', '')::uuid;
    if v_recipient is not null and v_recipient <> new.actor_id then
      insert into public.notifications (user_id, workspace_id, event_id, goal_id, notification_type, entity_type, entity_id, title, body, actor_id)
      values (v_recipient, new.workspace_id, new.id, new.goal_id, 'timer_stopped', 'task', new.task_id,
        'The workspace owner stopped your timer', coalesce(new.metadata->>'title', 'A task'), new.actor_id);
    end if;
  end if;

  return new;
end;
$$;
