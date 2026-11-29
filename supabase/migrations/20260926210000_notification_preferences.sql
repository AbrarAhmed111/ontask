-- Personal notification preferences (project_document/events-functionality.md
-- sections 19-22, 36-37).
--
-- "Admins control what the workspace can send. Users control what they
-- personally receive." The workspace half already exists per feature (Daily
-- Reports switch, Development module, and -- in the Events migration after
-- this one -- events_notifications_enabled). This is the user half.
--
-- Shape: one row per preference a user has CHANGED. No row = the default,
-- which is on. So a new user, and a new preference key added later, start
-- enabled without a backfill.
--
-- Where it is enforced: ONE place, a BEFORE INSERT trigger on notifications.
-- Every notification OnTask writes -- from task_events triggers, blocker and
-- Daily Update RPCs, the GitHub event function, event reminders -- goes
-- through that insert, so a switched-off category is dropped there without
-- editing each of those call sites (and a new call site is covered for free).
-- No caller reads its notification insert back (no RETURNING/FOUND), so a
-- skipped row changes nothing else.
--
-- Required notifications: a type that maps to no preference key can never be
-- suppressed. Today that is member_removed (access changed). Workspace
-- invitations are not notifications rows at all (they have their own inbox).
--
-- 'browser' is a delivery channel, not a category: whether OnTask may raise a
-- desktop notification in an open tab when an in-app one arrives. It never
-- affects what is written here.

create table if not exists public.user_notification_preferences (
  user_id uuid not null references public.profiles(id) on delete cascade,
  preference_key text not null,
  enabled boolean not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, preference_key)
);

alter table public.user_notification_preferences
  drop constraint if exists user_notification_preferences_key_check;
alter table public.user_notification_preferences
  add constraint user_notification_preferences_key_check check (
    preference_key in (
      -- Events
      'event_personal_reminders', 'event_workspace_reminders',
      'event_changes', 'event_cancellations',
      -- Tasks
      'task_assigned', 'task_status', 'task_notes',
      -- Development
      'development_branch', 'development_pr_opened', 'development_pr_merged',
      'development_attention',
      -- Collaboration
      'mentions', 'blockers_resolved', 'goals', 'members', 'daily_reports',
      -- Delivery
      'browser'
    )
  );

alter table public.user_notification_preferences enable row level security;

drop policy if exists "user_notification_preferences_select_own"
  on public.user_notification_preferences;
create policy "user_notification_preferences_select_own"
  on public.user_notification_preferences
  for select using (user_id = auth.uid());

drop policy if exists "user_notification_preferences_insert_own"
  on public.user_notification_preferences;
create policy "user_notification_preferences_insert_own"
  on public.user_notification_preferences
  for insert with check (user_id = auth.uid());

drop policy if exists "user_notification_preferences_update_own"
  on public.user_notification_preferences;
create policy "user_notification_preferences_update_own"
  on public.user_notification_preferences
  for update using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "user_notification_preferences_delete_own"
  on public.user_notification_preferences;
create policy "user_notification_preferences_delete_own"
  on public.user_notification_preferences
  for delete using (user_id = auth.uid());

revoke all on public.user_notification_preferences from anon;
grant select, insert, update, delete on public.user_notification_preferences
  to authenticated;

create or replace function public.touch_user_notification_preference()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists user_notification_preferences_touch
  on public.user_notification_preferences;
create trigger user_notification_preferences_touch
  before update on public.user_notification_preferences
  for each row execute function public.touch_user_notification_preference();

-- The one mapping from notifications.notification_type to the preference that
-- governs it. Mirrored for the settings UI in src/lib/notificationPreferences.ts.
-- null = required: never suppressible (and any type added later without a
-- mapping stays deliverable rather than silently disappearing).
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

-- Whether a notification of this type may be delivered to this user.
-- SECURITY DEFINER: it is asked on behalf of the recipient by whoever writes
-- the notification, and preferences are otherwise readable only by their
-- owner.
create or replace function public.notification_allowed(
  p_user_id uuid, p_type text
)
returns boolean
language sql stable security definer set search_path = public
as $$
  select case
    when public.notification_preference_key(p_type) is null then true
    else coalesce((
      select p.enabled
      from public.user_notification_preferences p
      where p.user_id = p_user_id
        and p.preference_key = public.notification_preference_key(p_type)
    ), true)
  end;
$$;

revoke all on function public.notification_allowed(uuid, text)
  from public, anon, authenticated;

create or replace function public.apply_notification_preferences()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if not public.notification_allowed(new.user_id, new.notification_type) then
    return null;
  end if;
  return new;
end;
$$;

drop trigger if exists notifications_apply_preferences on public.notifications;
create trigger notifications_apply_preferences
  before insert on public.notifications
  for each row execute function public.apply_notification_preferences();
