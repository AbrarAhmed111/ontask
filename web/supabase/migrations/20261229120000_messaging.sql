-- Messages between the people of a workspace: one to one, or in a group.
--
-- Only those in a conversation read it: not the Owner, not an Admin.
-- See docs/superpowers/specs/2026-12-26-messaging-design.md.

create table if not exists public.conversations (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  kind text not null,
  -- A group's; a direct one is named after the other person.
  name text,
  -- The two people of a direct one, so that there is one per pair.
  direct_key text,
  -- Who may take people out of a group.
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  last_message_at timestamptz,
  constraint conversations_kind_check check (
    (kind = 'direct' and direct_key is not null and name is null)
    or (kind = 'group' and direct_key is null
      and char_length(btrim(coalesce(name, ''))) between 1 and 80)
  ),
  unique (workspace_id, direct_key)
);
create index if not exists conversations_created_by_idx on public.conversations (created_by);

create table if not exists public.conversation_members (
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  -- What was written before this is not theirs to read.
  joined_at timestamptz not null default clock_timestamp(),
  last_read_at timestamptz not null default clock_timestamp(),
  muted boolean not null default false,
  primary key (conversation_id, user_id)
);
create index if not exists conversation_members_user_idx
  on public.conversation_members (user_id, workspace_id);
create index if not exists conversation_members_workspace_idx
  on public.conversation_members (workspace_id);

create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  author_id uuid references public.profiles(id) on delete set null,
  -- Kept for when they are gone from the workspace.
  author_name text not null,
  -- 'info': somebody came, went or renamed the group. Nobody is alerted.
  kind text not null default 'text',
  body text not null,
  created_at timestamptz not null default clock_timestamp(),
  edited_at timestamptz,
  deleted_at timestamptz,
  constraint messages_kind_check check (kind in ('text', 'info')),
  constraint messages_body_check check (
    char_length(body) <= 4000
    and (case when deleted_at is null then btrim(body) <> '' else body = '' end)
  )
);
create index if not exists messages_conversation_idx
  on public.messages (conversation_id, created_at desc, id desc);
create index if not exists messages_author_idx on public.messages (author_id);
create index if not exists messages_workspace_idx on public.messages (workspace_id);

-- ── who reads what ──────────────────────────────────────────────────────────
create or replace function public.is_in_conversation(p_conversation_id uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.conversation_members cm
    where cm.conversation_id = p_conversation_id
      and cm.user_id = (select auth.uid())
      and public.is_workspace_member(cm.workspace_id)
  );
$$;
create or replace function public.can_read_message(p_conversation_id uuid, p_created_at timestamptz)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.conversation_members cm
    where cm.conversation_id = p_conversation_id
      and cm.user_id = (select auth.uid())
      and cm.joined_at <= p_created_at
      and public.is_workspace_member(cm.workspace_id)
  );
$$;
-- In a direct one, not once the other person has left the workspace.
create or replace function public.can_write_in_conversation(p_conversation_id uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select public.is_in_conversation(p_conversation_id) and (
    exists (
      select 1 from public.conversations c
      where c.id = p_conversation_id and c.kind = 'group'
    )
    or exists (
      select 1 from public.conversation_members cm
      join public.workspace_members wm
        on wm.workspace_id = cm.workspace_id and wm.user_id = cm.user_id
      where cm.conversation_id = p_conversation_id
        and cm.user_id <> (select auth.uid())
    )
  );
$$;
revoke all on function public.is_in_conversation(uuid) from public, anon;
revoke all on function public.can_read_message(uuid, timestamptz) from public, anon;
revoke all on function public.can_write_in_conversation(uuid) from public, anon;
grant execute on function public.is_in_conversation(uuid) to authenticated;
grant execute on function public.can_read_message(uuid, timestamptz) to authenticated;
grant execute on function public.can_write_in_conversation(uuid) to authenticated;

alter table public.conversations enable row level security;
alter table public.conversation_members enable row level security;
alter table public.messages enable row level security;
revoke all on public.conversations, public.conversation_members, public.messages
  from public, anon, authenticated;
grant select on public.conversations, public.conversation_members, public.messages
  to authenticated;
-- Everything else about a message is filled in below.
grant insert (id, conversation_id, body) on public.messages to authenticated;
grant select, insert, update, delete
  on public.conversations, public.conversation_members, public.messages to service_role;

drop policy if exists "conversations_select" on public.conversations;
create policy "conversations_select" on public.conversations
  for select using (public.is_in_conversation(id));
drop policy if exists "conversation_members_select" on public.conversation_members;
create policy "conversation_members_select" on public.conversation_members
  for select using (public.is_in_conversation(conversation_id));
drop policy if exists "messages_select" on public.messages;
create policy "messages_select" on public.messages
  for select using (public.can_read_message(conversation_id, created_at));
drop policy if exists "messages_insert" on public.messages;
create policy "messages_insert" on public.messages
  for insert with check (
    author_id = (select auth.uid())
    and kind = 'text'
    and public.can_write_in_conversation(conversation_id)
  );

-- ── sending ─────────────────────────────────────────────────────────────────
create or replace function public.complete_message()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  new.author_id := auth.uid();
  select c.workspace_id into new.workspace_id
    from public.conversations c where c.id = new.conversation_id;
  select coalesce(nullif(btrim(p.full_name), ''), p.email, 'Someone') into new.author_name
    from public.profiles p where p.id = auth.uid();
  new.created_at := clock_timestamp();
  new.edited_at := null;
  new.deleted_at := null;
  if new.workspace_id is null or new.author_name is null then
    raise exception 'not allowed to write here' using errcode = '42501';
  end if;
  return new;
end;
$$;
drop trigger if exists trg_messages_complete on public.messages;
create trigger trg_messages_complete
  before insert on public.messages
  for each row execute function public.complete_message();

-- One entry in the bell per conversation: a new message replaces the one that
-- was not read yet. Muted conversations and people who left get none.
create or replace function public.announce_message()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_conversation public.conversations%rowtype;
begin
  if new.kind <> 'text' then return null; end if;
  update public.conversations set last_message_at = new.created_at
    where id = new.conversation_id returning * into v_conversation;
  update public.conversation_members set last_read_at = new.created_at
    where conversation_id = new.conversation_id and user_id = new.author_id;

  delete from public.notifications n
    using public.conversation_members cm
    where cm.conversation_id = new.conversation_id and cm.user_id <> new.author_id
      and n.user_id = cm.user_id and n.entity_type = 'conversation'
      and n.entity_id = new.conversation_id and n.read_at is null;
  insert into public.notifications
    (user_id, workspace_id, notification_type, entity_type, entity_id, title, body, actor_id, metadata, created_at)
  select cm.user_id, new.workspace_id, 'message_received', 'conversation', new.conversation_id,
    new.author_name || coalesce(' in ' || v_conversation.name, ''),
    left(new.body, 200), new.author_id, jsonb_build_object('messageId', new.id),
    new.created_at
  from public.conversation_members cm
  join public.workspace_members wm
    on wm.workspace_id = cm.workspace_id and wm.user_id = cm.user_id
  where cm.conversation_id = new.conversation_id
    and cm.user_id <> new.author_id and not cm.muted;
  return null;
end;
$$;
drop trigger if exists trg_messages_announce on public.messages;
create trigger trg_messages_announce
  after insert on public.messages
  for each row execute function public.announce_message();
create index if not exists notifications_conversation_idx
  on public.notifications (entity_id) where entity_type = 'conversation';

-- One's own, while still in the conversation.
create or replace function public.edit_message(p_message_id uuid, p_body text)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_body text := btrim(coalesce(p_body, ''));
begin
  if v_body = '' then raise exception 'Write something.' using errcode = '22023'; end if;
  update public.messages m
    set body = v_body, edited_at = now()
    where m.id = p_message_id and m.author_id = auth.uid() and m.kind = 'text'
      and m.deleted_at is null and public.is_in_conversation(m.conversation_id);
  if not found then
    raise exception 'not allowed to change this message' using errcode = '42501';
  end if;
  update public.notifications set body = left(v_body, 200)
    where entity_type = 'conversation' and metadata ->> 'messageId' = p_message_id::text
      and entity_id = (select conversation_id from public.messages where id = p_message_id);
end;
$$;

create or replace function public.delete_message(p_message_id uuid)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  update public.messages m
    set body = '', deleted_at = now()
    where m.id = p_message_id and m.author_id = auth.uid() and m.kind = 'text'
      and m.deleted_at is null and public.is_in_conversation(m.conversation_id);
  if not found then
    raise exception 'not allowed to delete this message' using errcode = '42501';
  end if;
  delete from public.notifications
    where entity_type = 'conversation' and metadata ->> 'messageId' = p_message_id::text
      and entity_id = (select conversation_id from public.messages where id = p_message_id);
end;
$$;

-- ── conversations ───────────────────────────────────────────────────────────
create or replace function public.add_conversation_info(p_conversation_id uuid, p_body text)
returns void
language sql security definer set search_path = public
as $$
  insert into public.messages (conversation_id, kind, body) values (p_conversation_id, 'info', p_body);
$$;
revoke all on function public.add_conversation_info(uuid, text) from public, anon, authenticated;

-- The one with this person, made when there is none.
create or replace function public.start_direct_conversation(p_workspace_id uuid, p_user_id uuid)
returns uuid
language plpgsql security definer set search_path = public
as $$
declare
  v_me uuid := auth.uid();
  v_key text := least(v_me, p_user_id)::text || ':' || greatest(v_me, p_user_id)::text;
  v_id uuid;
begin
  if p_user_id is null or p_user_id = v_me
     or not public.is_workspace_member(p_workspace_id)
     or not exists (
       select 1 from public.workspace_members
       where workspace_id = p_workspace_id and user_id = p_user_id
     ) then
    raise exception 'not allowed to write to this person' using errcode = '42501';
  end if;
  insert into public.conversations (workspace_id, kind, direct_key, created_by)
    values (p_workspace_id, 'direct', v_key, v_me)
    on conflict (workspace_id, direct_key) do nothing;
  select id into v_id from public.conversations
    where workspace_id = p_workspace_id and direct_key = v_key;
  insert into public.conversation_members (conversation_id, user_id, workspace_id)
    values (v_id, v_me, p_workspace_id), (v_id, p_user_id, p_workspace_id)
    on conflict do nothing;
  return v_id;
end;
$$;

-- Puts people of the workspace into a group. Returns the names of the new ones.
create or replace function public.put_in_group(p_conversation_id uuid, p_user_ids uuid[])
returns text
language plpgsql security definer set search_path = public
as $$
declare
  v_workspace_id uuid;
  v_names text;
begin
  select workspace_id into v_workspace_id from public.conversations where id = p_conversation_id;
  if exists (
    select 1 from unnest(coalesce(p_user_ids, '{}')) person
    where not exists (
      select 1 from public.workspace_members wm
      where wm.workspace_id = v_workspace_id and wm.user_id = person
    )
  ) then
    raise exception 'Somebody chosen is not in this workspace any more.' using errcode = '22023';
  end if;
  with added as (
    insert into public.conversation_members (conversation_id, user_id, workspace_id)
      select distinct p_conversation_id, person, v_workspace_id
      from unnest(coalesce(p_user_ids, '{}')) person
      on conflict do nothing
      returning user_id
  )
  select string_agg(coalesce(nullif(btrim(p.full_name), ''), p.email, 'Someone'), ', '
      order by p.full_name, p.id)
    into v_names from added join public.profiles p on p.id = added.user_id;
  return v_names;
end;
$$;
revoke all on function public.put_in_group(uuid, uuid[]) from public, anon, authenticated;

create or replace function public.start_group_conversation(
  p_workspace_id uuid, p_name text, p_user_ids uuid[]
)
returns uuid
language plpgsql security definer set search_path = public
as $$
declare
  v_id uuid;
begin
  if not public.is_workspace_member(p_workspace_id) then
    raise exception 'not allowed to write here' using errcode = '42501';
  end if;
  if char_length(btrim(coalesce(p_name, ''))) not between 1 and 80 then
    raise exception 'Give the group a name.' using errcode = '22023';
  end if;
  insert into public.conversations (workspace_id, kind, name, created_by)
    values (p_workspace_id, 'group', btrim(p_name), auth.uid()) returning id into v_id;
  perform public.put_in_group(v_id, array_append(p_user_ids, auth.uid()));
  perform public.add_conversation_info(v_id, 'started the group');
  return v_id;
end;
$$;

create or replace function public.add_to_conversation(p_conversation_id uuid, p_user_ids uuid[])
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_names text;
begin
  if not public.is_in_conversation(p_conversation_id) or not exists (
    select 1 from public.conversations where id = p_conversation_id and kind = 'group'
  ) then
    raise exception 'not allowed to change this group' using errcode = '42501';
  end if;
  v_names := public.put_in_group(p_conversation_id, p_user_ids);
  if v_names is not null then
    perform public.add_conversation_info(p_conversation_id, left('added ' || v_names, 4000));
  end if;
end;
$$;

create or replace function public.rename_conversation(p_conversation_id uuid, p_name text)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_name text := btrim(coalesce(p_name, ''));
begin
  if char_length(v_name) not between 1 and 80 then
    raise exception 'Give the group a name.' using errcode = '22023';
  end if;
  if not public.is_in_conversation(p_conversation_id) or not exists (
    select 1 from public.conversations where id = p_conversation_id and kind = 'group'
  ) then
    raise exception 'not allowed to change this group' using errcode = '42501';
  end if;
  update public.conversations set name = v_name
    where id = p_conversation_id and name <> v_name;
  if found then
    perform public.add_conversation_info(p_conversation_id, 'named the group ' || v_name);
  end if;
end;
$$;

-- Leaving a group oneself, or being taken out by whoever started it.
create or replace function public.remove_from_conversation(p_conversation_id uuid, p_user_id uuid)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_name text;
begin
  if not public.is_in_conversation(p_conversation_id) or not exists (
    select 1 from public.conversations
    where id = p_conversation_id and kind = 'group'
      and (p_user_id = auth.uid() or created_by = auth.uid())
  ) then
    raise exception 'not allowed to change this group' using errcode = '42501';
  end if;
  select coalesce(nullif(btrim(p.full_name), ''), p.email, 'Someone') into v_name
    from public.conversation_members cm join public.profiles p on p.id = cm.user_id
    where cm.conversation_id = p_conversation_id and cm.user_id = p_user_id;
  if v_name is null then return; end if;
  perform public.add_conversation_info(p_conversation_id,
    case when p_user_id = auth.uid() then 'left' else 'took out ' || v_name end);
  delete from public.conversation_members
    where conversation_id = p_conversation_id and user_id = p_user_id;
end;
$$;

-- After somebody is out of a group: nothing waits for them in the bell, the
-- next in line looks after it, and an empty one is gone.
create or replace function public.after_conversation_member_left()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  delete from public.notifications
    where user_id = old.user_id and entity_type = 'conversation'
      and entity_id = old.conversation_id;
  update public.conversations c
    set created_by = (
      select cm.user_id from public.conversation_members cm
      where cm.conversation_id = c.id order by cm.joined_at, cm.user_id limit 1
    )
    where c.id = old.conversation_id and c.kind = 'group'
      and (c.created_by = old.user_id or c.created_by is null);
  delete from public.conversations c
    where c.id = old.conversation_id
      and not exists (
        select 1 from public.conversation_members cm where cm.conversation_id = c.id
      );
  return null;
end;
$$;
drop trigger if exists trg_conversation_members_left on public.conversation_members;
create trigger trg_conversation_members_left
  after delete on public.conversation_members
  for each row execute function public.after_conversation_member_left();

create or replace function public.leave_group_conversations()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  delete from public.conversation_members cm
    using public.conversations c
    where c.id = cm.conversation_id and c.kind = 'group'
      and cm.workspace_id = old.workspace_id and cm.user_id = old.user_id;
  return null;
end;
$$;
drop trigger if exists trg_workspace_members_leave_groups on public.workspace_members;
create trigger trg_workspace_members_leave_groups
  after delete on public.workspace_members
  for each row execute function public.leave_group_conversations();

-- Read up to this message. Never back.
create or replace function public.mark_conversation_read(p_conversation_id uuid, p_until timestamptz)
returns void
language sql security definer set search_path = public
as $$
  update public.conversation_members
    set last_read_at = least(p_until, clock_timestamp())
    where conversation_id = p_conversation_id and user_id = auth.uid()
      and last_read_at < p_until;
  update public.notifications n
    set read_at = now()
    where n.user_id = auth.uid() and n.entity_type = 'conversation'
      and n.entity_id = p_conversation_id and n.read_at is null
      and n.created_at <= p_until;
$$;

create or replace function public.mute_conversation(p_conversation_id uuid, p_muted boolean)
returns void
language sql security definer set search_path = public
as $$
  update public.conversation_members set muted = coalesce(p_muted, false)
    where conversation_id = p_conversation_id and user_id = auth.uid();
$$;

-- The caller's conversations in a workspace, the latest first. A direct one
-- shows to the other person once something is written in it.
create or replace function public.list_conversations(p_workspace_id uuid)
returns table (
  id uuid,
  kind text,
  name text,
  created_by uuid,
  created_at timestamptz,
  last_message_at timestamptz,
  last_message jsonb,
  unread integer,
  last_read_at timestamptz,
  muted boolean,
  people jsonb
)
language sql stable security definer set search_path = public
as $$
  select c.id, c.kind, c.name, c.created_by, c.created_at, c.last_message_at,
    (
      select jsonb_build_object('author_id', m.author_id, 'author_name', m.author_name,
        'body', left(m.body, 200), 'deleted', m.deleted_at is not null)
      from public.messages m
      where m.conversation_id = c.id and m.kind = 'text' and m.created_at >= me.joined_at
      order by m.created_at desc, m.id desc limit 1
    ),
    (
      select count(*)::integer from (
        select 1 from public.messages m
        where m.conversation_id = c.id and m.kind = 'text' and m.deleted_at is null
          and m.author_id is distinct from me.user_id
          and m.created_at > me.last_read_at and m.created_at >= me.joined_at
        limit 100
      ) unread
    ),
    me.last_read_at, me.muted,
    (
      select jsonb_agg(jsonb_build_object(
          'user_id', p.id, 'full_name', p.full_name, 'email', p.email, 'avatar_url', p.avatar_url,
          'last_read_at', cm.last_read_at, 'in_workspace', wm.user_id is not null
        ) order by cm.joined_at, p.id)
      from public.conversation_members cm
      join public.profiles p on p.id = cm.user_id
      left join public.workspace_members wm
        on wm.workspace_id = cm.workspace_id and wm.user_id = cm.user_id
      where cm.conversation_id = c.id
    )
  from public.conversation_members me
  join public.conversations c on c.id = me.conversation_id
  where me.user_id = auth.uid()
    and me.workspace_id = p_workspace_id
    and public.is_workspace_member(p_workspace_id)
    and (c.kind = 'group' or c.last_message_at is not null or c.created_by = auth.uid())
  order by coalesce(c.last_message_at, c.created_at) desc, c.id;
$$;

do $$
declare
  v_function text;
begin
  foreach v_function in array array[
    'edit_message(uuid, text)', 'delete_message(uuid)',
    'start_direct_conversation(uuid, uuid)', 'start_group_conversation(uuid, text, uuid[])',
    'add_to_conversation(uuid, uuid[])', 'rename_conversation(uuid, text)',
    'remove_from_conversation(uuid, uuid)', 'mark_conversation_read(uuid, timestamptz)',
    'mute_conversation(uuid, boolean)', 'list_conversations(uuid)'
  ] loop
    execute format('revoke all on function public.%s from public, anon', v_function);
    execute format('grant execute on function public.%s to authenticated', v_function);
  end loop;
end;
$$;

-- ── notifications ───────────────────────────────────────────────────────────
-- Every type there is so far, and the new one.
alter table public.notifications drop constraint if exists notifications_notification_type_check;
alter table public.notifications add constraint notifications_notification_type_check check (
  notification_type in (
    'assigned', 'reassigned', 'completed', 'reopened', 'task_unblocked',
    'goal_completed', 'invitation_accepted', 'invitation_rejected',
    'member_joined', 'member_removed', 'note_added', 'daily_report_ready',
    'role_changed', 'access_changed', 'ownership_received',
    'message_received',
    'project_added', 'project_update', 'project_comment', 'project_client_joined',
    'timer_stopped', 'blocker_mention', 'blocker_resolved',
    'daily_update_mention',
    'development_branch_detected', 'development_pr_opened',
    'development_pr_merged', 'development_needs_attention',
    'event_reminder', 'personal_event_reminder',
    'event_updated', 'event_cancelled',
    'task_due_reminder', 'task_overdue'
  )
);
alter table public.notifications drop constraint if exists notifications_entity_type_check;
alter table public.notifications add constraint notifications_entity_type_check check (
  entity_type in (
    'task', 'goal', 'resource', 'note', 'workspace', 'daily_update', 'event', 'project', 'conversation'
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
      'mentions', 'blockers_resolved', 'goals', 'messages', 'projects', 'members', 'daily_reports',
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
    when 'message_received' then 'messages'
    when 'project_added' then 'projects'
    when 'project_update' then 'projects'
    when 'project_comment' then 'projects'
    when 'project_client_joined' then 'projects'
    when 'member_joined' then 'members'
    when 'role_changed' then 'members'
    when 'access_changed' then 'members'
    when 'ownership_received' then 'members'
    when 'invitation_accepted' then 'members'
    when 'invitation_rejected' then 'members'
    when 'daily_report_ready' then 'daily_reports'
    else null
  end;
$$;

-- ── realtime ────────────────────────────────────────────────────────────────
alter table public.conversations replica identity full;
alter table public.conversation_members replica identity full;
alter table public.messages replica identity full;
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'conversations'
  ) then
    alter publication supabase_realtime add table public.conversations;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'conversation_members'
  ) then
    alter publication supabase_realtime add table public.conversation_members;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'messages'
  ) then
    alter publication supabase_realtime add table public.messages;
  end if;
end;
$$;
