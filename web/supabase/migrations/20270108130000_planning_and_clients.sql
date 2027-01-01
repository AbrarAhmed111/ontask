-- Start dates for tasks, people mentioned in a task's notes, one conversation
-- per project, and approvals a client can give.

-- ── start dates ─────────────────────────────────────────────────────────────
-- A day on the workspace's clock, like due_on.
alter table public.workspace_tasks add column if not exists start_on date;

-- Moving the due date before the start takes the start with it, so a card
-- dragged on the calendar is never refused.
create or replace function public.keep_start_before_due()
returns trigger
language plpgsql set search_path = public
as $$
begin
  if new.start_on > new.due_on then
    new.start_on := new.due_on;
  end if;
  return new;
end;
$$;
revoke all on function public.keep_start_before_due() from public, anon, authenticated;
drop trigger if exists trg_keep_start_before_due on public.workspace_tasks;
create trigger trg_keep_start_before_due
  before insert or update of start_on, due_on on public.workspace_tasks
  for each row execute function public.keep_start_before_due();

-- As in 20261224180000, and the next one starts as long before its due date.
CREATE OR REPLACE FUNCTION public.create_next_recurring_task()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
    recurrence, recurrence_anchor_on, start_on
  )
  values (
    v_next_id, new.workspace_id, new.parent_task_id, new.goal_id, new.idea_id,
    new.created_by,
    case when public.is_workspace_member(new.workspace_id, new.assigned_to)
      then new.assigned_to end,
    new.title, new.description, new.planned_seconds, new.progress_label,
    case when new.progress_label is not null then 0 end,
    new.priority, new.label_ids, v_due_on, new.due_time, new.reminder_offsets,
    new.recurrence, new.recurrence_anchor_on,
    v_due_on - (new.due_on - new.start_on)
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
$function$;

-- ── mentions in notes ───────────────────────────────────────────────────────
alter table public.task_notes
  add column if not exists mentions uuid[] not null default '{}';

-- Only people of the workspace, and not the author.
create or replace function public.check_note_mentions()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if new.mentions is null or new.mentions = '{}' then
    new.mentions := '{}';
    return new;
  end if;
  select coalesce(array_agg(distinct wm.user_id), '{}') into new.mentions
  from public.workspace_tasks t
  join public.workspace_members wm on wm.workspace_id = t.workspace_id
  where t.id = new.task_id and wm.user_id = any (new.mentions) and wm.user_id <> new.author_id;
  return new;
end;
$$;
revoke all on function public.check_note_mentions() from public, anon, authenticated;
drop trigger if exists trg_task_notes_mentions on public.task_notes;
create trigger trg_task_notes_mentions
  before insert or update of mentions on public.task_notes
  for each row execute function public.check_note_mentions();

-- ── approvals ───────────────────────────────────────────────────────────────
-- Something the team asks the clients of a project to agree to. The first
-- answer counts.
create table if not exists public.project_approvals (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 1 and 200),
  details text check (char_length(details) <= 4000),
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'changes_requested', 'withdrawn')),
  requested_by uuid references public.profiles(id) on delete set null,
  -- Written down, because team and clients cannot read each other's profiles.
  requested_by_name text not null default '',
  requested_at timestamptz not null default now(),
  answered_by uuid references public.profiles(id) on delete set null,
  answered_by_name text,
  answer_note text check (char_length(answer_note) <= 2000),
  answered_at timestamptz,
  check ((status in ('approved', 'changes_requested')) = (answered_at is not null))
);
create index if not exists project_approvals_project_idx
  on public.project_approvals (project_id, requested_at desc);
create index if not exists project_approvals_workspace_idx on public.project_approvals (workspace_id);
create index if not exists project_approvals_requested_by_idx on public.project_approvals (requested_by);
create index if not exists project_approvals_answered_by_idx on public.project_approvals (answered_by);

alter table public.project_approvals enable row level security;
-- A filtered subscription hears of a deleted row only with all of its columns.
alter table public.project_approvals replica identity full;
revoke all on public.project_approvals from anon, authenticated;
grant select on public.project_approvals to authenticated;
drop policy if exists "project_approvals_select" on public.project_approvals;
create policy "project_approvals_select" on public.project_approvals
  for select using (
    public.can_see_project(project_id) or public.is_project_client(project_id)
  );
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'project_approvals'
  ) then
    alter publication supabase_realtime add table public.project_approvals;
  end if;
end;
$$;

create or replace function public.request_approval(
  p_id uuid, p_project_id uuid, p_title text, p_details text default null
)
returns public.project_approvals
language plpgsql security definer set search_path = public
as $$
declare
  v_project public.projects%rowtype;
  v_name text;
  v_result public.project_approvals%rowtype;
begin
  select * into v_project from public.projects where id = p_project_id for update;
  if v_project.id is null or not public.is_workspace_member(v_project.workspace_id)
     or not (public.can_manage_project(p_project_id) or public.is_on_project(p_project_id)) then
    raise exception 'not allowed to ask for an approval here' using errcode = '42501';
  end if;
  if not exists (select 1 from public.project_clients where project_id = p_project_id) then
    raise exception 'This project has no clients to ask yet.' using errcode = '22023';
  end if;
  if (select count(*) from public.project_approvals
      where project_id = p_project_id and status = 'pending') >= 50 then
    raise exception 'Too many approvals are still waiting for an answer.' using errcode = '22023';
  end if;
  select coalesce(nullif(btrim(full_name), ''), 'Someone') into v_name
    from public.profiles where id = auth.uid();
  insert into public.project_approvals
      (id, project_id, workspace_id, title, details, requested_by, requested_by_name)
    values (coalesce(p_id, gen_random_uuid()), p_project_id, v_project.workspace_id,
      btrim(p_title), nullif(btrim(p_details), ''), auth.uid(), v_name)
    returning * into v_result;
  insert into public.notifications
      (user_id, workspace_id, notification_type, entity_type, entity_id, title, body, actor_id)
    select c.user_id, v_project.workspace_id, 'approval_requested', 'project', p_project_id,
      v_name || ' asks for your approval on ' || v_project.name, v_result.title, auth.uid()
    from public.project_clients c where c.project_id = p_project_id;
  return v_result;
end;
$$;

create or replace function public.answer_approval(
  p_id uuid, p_approve boolean, p_note text default null
)
returns public.project_approvals
language plpgsql security definer set search_path = public
as $$
declare
  v_approval public.project_approvals%rowtype;
  v_name text;
begin
  select * into v_approval from public.project_approvals where id = p_id for update;
  if v_approval.id is null or not public.is_project_client(v_approval.project_id) then
    raise exception 'not allowed to answer this' using errcode = '42501';
  end if;
  if v_approval.status <> 'pending' then
    raise exception 'This was already answered or taken back.' using errcode = '55000';
  end if;
  if not p_approve and btrim(coalesce(p_note, '')) = '' then
    raise exception 'Say what has to change.' using errcode = '22023';
  end if;
  select coalesce(nullif(btrim(full_name), ''), email, 'Someone') into v_name
    from public.profiles where id = auth.uid();
  update public.project_approvals
    set status = case when p_approve then 'approved' else 'changes_requested' end,
      answered_by = auth.uid(), answered_by_name = v_name,
      answer_note = nullif(btrim(p_note), ''), answered_at = now()
    where id = p_id
    returning * into v_approval;
  insert into public.notifications
      (user_id, workspace_id, notification_type, entity_type, entity_id, title, body, actor_id)
    select person.id, v_approval.workspace_id, 'approval_answered', 'project', v_approval.project_id,
      v_name || case when p_approve then ' approved: ' else ' asked for changes: ' end || v_approval.title,
      left(coalesce(v_approval.answer_note, ''), 200), auth.uid()
    from (
      select v_approval.requested_by as id
      union
      select user_id from public.project_members
        where project_id = v_approval.project_id and is_lead
    ) person
    where person.id is not null and public.is_workspace_member(v_approval.workspace_id, person.id);
  return v_approval;
end;
$$;

create or replace function public.withdraw_approval(p_id uuid)
returns public.project_approvals
language plpgsql security definer set search_path = public
as $$
declare
  v_approval public.project_approvals%rowtype;
begin
  select * into v_approval from public.project_approvals where id = p_id for update;
  if v_approval.id is null or not public.is_workspace_member(v_approval.workspace_id)
     or not (v_approval.requested_by = auth.uid() or public.can_manage_project(v_approval.project_id)) then
    raise exception 'not allowed to take this back' using errcode = '42501';
  end if;
  if v_approval.status <> 'pending' then
    raise exception 'This was already answered or taken back.' using errcode = '55000';
  end if;
  update public.project_approvals set status = 'withdrawn' where id = p_id
    returning * into v_approval;
  return v_approval;
end;
$$;

-- ── a project's conversation ────────────────────────────────────────────────
-- No foreign key on purpose: a project put back from the trash finds its
-- conversation again.
alter table public.conversations add column if not exists project_id uuid;
create unique index if not exists conversations_project_idx
  on public.conversations (project_id) where project_id is not null;

-- The conversation of a project, made the first time somebody opens it, with the
-- people on the project in it. Clients are not: they have their own.
create or replace function public.open_project_conversation(p_project_id uuid)
returns uuid
language plpgsql security definer set search_path = public
as $$
declare
  v_project public.projects%rowtype;
  v_id uuid;
begin
  select * into v_project from public.projects where id = p_project_id for update;
  if v_project.id is null or not public.is_workspace_member(v_project.workspace_id)
     or not (public.can_manage_project(p_project_id) or public.is_on_project(p_project_id)) then
    raise exception 'only the people on a project can open its conversation' using errcode = '42501';
  end if;
  select id into v_id from public.conversations where project_id = p_project_id;
  if v_id is null then
    insert into public.conversations (workspace_id, kind, name, created_by, project_id)
      values (v_project.workspace_id, 'group', left(btrim(v_project.name), 80), auth.uid(), p_project_id)
      returning id into v_id;
    insert into public.conversation_members (conversation_id, user_id, workspace_id, role)
      values (v_id, auth.uid(), v_project.workspace_id, 'admin');
    perform public.put_in_group(v_id, array(
      select pm.user_id from public.project_members pm
      where pm.project_id = p_project_id and pm.user_id <> auth.uid()
        and public.is_workspace_member(v_project.workspace_id, pm.user_id)));
    perform public.add_conversation_info(v_id, 'started the conversation of this project');
  else
    insert into public.conversation_members (conversation_id, user_id, workspace_id)
      values (v_id, auth.uid(), v_project.workspace_id) on conflict do nothing;
  end if;
  return v_id;
end;
$$;

-- Who joins or leaves the project joins or leaves its conversation.
create or replace function public.follow_project_members()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    insert into public.conversation_members (conversation_id, user_id, workspace_id)
      select c.id, new.user_id, c.workspace_id from public.conversations c
      where c.project_id = new.project_id
        and public.is_workspace_member(c.workspace_id, new.user_id)
      on conflict do nothing;
  -- Not while the project itself is being deleted: what was said stays.
  elsif exists (select 1 from public.projects where id = old.project_id) then
    delete from public.conversation_members cm using public.conversations c
      where c.project_id = old.project_id and cm.conversation_id = c.id
        and cm.user_id = old.user_id;
  end if;
  return null;
end;
$$;
revoke all on function public.follow_project_members() from public, anon, authenticated;
drop trigger if exists trg_follow_project_members on public.project_members;
create trigger trg_follow_project_members
  after insert or delete on public.project_members
  for each row execute function public.follow_project_members();

do $$
declare
  v_function text;
begin
  foreach v_function in array array[
    'request_approval(uuid, uuid, text, text)', 'answer_approval(uuid, boolean, text)',
    'withdraw_approval(uuid)', 'open_project_conversation(uuid)'
  ] loop
    execute format('revoke all on function public.%s from public, anon', v_function);
    execute format('grant execute on function public.%s to authenticated', v_function);
  end loop;
end;
$$;

-- ── notifications ───────────────────────────────────────────────────────────
alter table public.notifications drop constraint if exists notifications_notification_type_check;
alter table public.notifications add constraint notifications_notification_type_check check (
  notification_type in (
    'assigned', 'reassigned', 'completed', 'reopened', 'task_unblocked',
    'goal_completed', 'invitation_accepted', 'invitation_rejected',
    'member_joined', 'member_removed', 'note_added', 'note_mention', 'daily_report_ready', 'weekly_report_ready',
    'role_changed', 'access_changed', 'ownership_received',
    'message_received', 'message_mention', 'message_reply', 'conversation_added',
    'project_added', 'project_update', 'project_comment', 'project_client_joined',
    'approval_requested', 'approval_answered',
    'timer_stopped', 'blocker_mention', 'blocker_resolved',
    'daily_update_mention',
    'development_branch_detected', 'development_pr_opened',
    'development_pr_merged', 'development_needs_attention',
    'event_reminder', 'personal_event_reminder',
    'event_updated', 'event_cancelled',
    'task_due_reminder', 'task_overdue'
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
    when 'note_mention' then 'mentions'
    when 'daily_update_mention' then 'mentions'
    when 'blocker_resolved' then 'blockers_resolved'
    when 'goal_completed' then 'goals'
    when 'message_received' then 'messages'
    when 'message_reply' then 'messages'
    when 'conversation_added' then 'messages'
    when 'message_mention' then 'mentions'
    when 'project_added' then 'projects'
    when 'project_update' then 'projects'
    when 'project_comment' then 'projects'
    when 'project_client_joined' then 'projects'
    when 'approval_requested' then 'projects'
    when 'approval_answered' then 'projects'
    when 'member_joined' then 'members'
    when 'role_changed' then 'members'
    when 'access_changed' then 'members'
    when 'ownership_received' then 'members'
    when 'invitation_accepted' then 'members'
    when 'invitation_rejected' then 'members'
    when 'daily_report_ready' then 'daily_reports'
    when 'weekly_report_ready' then 'daily_reports'
    else null
  end;
$$;

create or replace function public.notification_emailed(p_type text)
returns boolean
language sql immutable
as $$
  select p_type in (
    'assigned', 'reassigned', 'reopened', 'task_due_reminder', 'task_overdue', 'timer_stopped',
    'note_added', 'note_mention', 'blocker_mention', 'daily_update_mention', 'message_received',
    'message_mention', 'message_reply', 'conversation_added',
    'project_added', 'project_update', 'project_comment',
    'approval_requested', 'approval_answered',
    'event_updated', 'event_cancelled', 'development_needs_attention',
    'role_changed', 'access_changed', 'ownership_received', 'weekly_report_ready'
  );
$$;

-- As in 0024. The event says who was mentioned, so that they are told that and
-- not also that there is a note; somebody added later to the note is told too.
CREATE OR REPLACE FUNCTION public.log_task_note_change()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_task_id uuid;
  v_actor uuid;
  v_event_type text;
  v_workspace_id uuid;
  v_goal_id uuid;
  v_task_title text;
  v_event_id uuid;
  v_mentions uuid[] := '{}';
begin
  if TG_OP = 'DELETE' then
    v_task_id := old.task_id;
    v_actor := auth.uid();
    v_event_type := 'note_deleted';
  elsif TG_OP = 'INSERT' then
    v_task_id := new.task_id;
    v_actor := new.author_id;
    v_event_type := 'note_added';
    v_mentions := new.mentions;
  else
    v_task_id := new.task_id;
    v_actor := new.author_id;
    v_event_type := 'note_updated';
    v_mentions := array(select unnest(new.mentions) except select unnest(old.mentions));
  end if;

  select workspace_id, goal_id, title into v_workspace_id, v_goal_id, v_task_title
    from public.workspace_tasks where id = v_task_id;
  if v_workspace_id is null or v_actor is null then
    return coalesce(new, old);
  end if;

  insert into public.task_events (task_id, workspace_id, goal_id, actor_id, event_type, metadata)
    values (v_task_id, v_workspace_id, v_goal_id, v_actor, v_event_type,
      jsonb_build_object('title', v_task_title)
        || case when v_mentions = '{}' then '{}' else jsonb_build_object('mentions', v_mentions) end)
    returning id into v_event_id;

  insert into public.notifications
      (user_id, workspace_id, event_id, goal_id, notification_type, entity_type, entity_id, title, body, actor_id)
    select person, v_workspace_id, v_event_id, v_goal_id, 'note_mention', 'task', v_task_id,
      public.chat_name(v_actor) || ' mentioned you in a note',
      v_task_title || E'\n' || left(new.content, 200), v_actor
    from unnest(v_mentions) person where tg_op <> 'DELETE' and person <> v_actor;

  return coalesce(new, old);
end;
$function$;
