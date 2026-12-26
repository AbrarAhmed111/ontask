-- The chat system: General, clients in conversations, group administrators,
-- replies, threads, mentions, reactions, files, pins, saved messages, presence.
--
-- Extends 20261229120000_messaging.sql. Everything that happens to a message
-- (reactions, files, pins, replies) is kept on its row, so that one realtime
-- subscription per workspace delivers all of it and one policy guards all of it.
-- See docs/superpowers/specs/2026-12-26-chat-design.md.

-- ── columns ─────────────────────────────────────────────────────────────────
alter table public.conversations
  -- The one everybody in the workspace is in, and no client ever is.
  add column if not exists is_general boolean not null default false,
  add column if not exists description text,
  add column if not exists avatar_path text,
  -- Who may write, bring people in, and change the name and picture.
  add column if not exists posting text not null default 'everyone',
  add column if not exists adding text not null default 'everyone',
  add column if not exists editing text not null default 'everyone';
alter table public.conversations drop constraint if exists conversations_settings_check;
alter table public.conversations add constraint conversations_settings_check check (
  posting in ('everyone', 'admins') and adding in ('everyone', 'admins')
  and editing in ('everyone', 'admins')
  and char_length(coalesce(description, '')) <= 500
  and (kind = 'group' or not is_general)
);
create unique index if not exists conversations_general_idx
  on public.conversations (workspace_id) where is_general;

alter table public.conversation_members
  add column if not exists role text not null default 'member',
  -- `muted` stays, and is the same as 'none'.
  add column if not exists notify text not null default 'all',
  add column if not exists pinned boolean not null default false,
  -- Out of the way until the next message.
  add column if not exists archived_at timestamptz;
alter table public.conversation_members drop constraint if exists conversation_members_settings_check;
update public.conversation_members set notify = 'none' where muted and notify <> 'none';
alter table public.conversation_members add constraint conversation_members_settings_check check (
  role in ('admin', 'member') and notify in ('all', 'mentions', 'none')
  and muted = (notify = 'none')
);
update public.conversation_members cm set role = 'admin'
  from public.conversations c
  where c.id = cm.conversation_id and c.kind = 'group' and c.created_by = cm.user_id
    and not exists (
      select 1 from public.conversation_members a
      where a.conversation_id = c.id and a.role = 'admin'
    );

alter table public.messages
  -- Quoted above the message.
  add column if not exists reply_to_id uuid references public.messages(id) on delete set null,
  -- In a thread below this message, and not in the conversation itself.
  add column if not exists thread_root_id uuid references public.messages(id) on delete cascade,
  add column if not exists reply_count integer not null default 0,
  add column if not exists last_reply_at timestamptz,
  add column if not exists mentions uuid[] not null default '{}',
  add column if not exists mentions_all boolean not null default false,
  -- {"👍": ["user id", ...]}
  add column if not exists reactions jsonb not null default '{}',
  -- [{"path", "name", "type", "size", "duration"}]
  add column if not exists attachments jsonb not null default '[]',
  add column if not exists forwarded boolean not null default false,
  add column if not exists pinned_at timestamptz,
  add column if not exists pinned_by uuid references public.profiles(id) on delete set null;
alter table public.messages drop constraint if exists messages_body_check;
alter table public.messages add constraint messages_body_check check (
  char_length(body) <= 4000
  and (case when deleted_at is null
    then btrim(body) <> '' or jsonb_array_length(attachments) > 0
    else body = '' and attachments = '[]' end)
);
create index if not exists messages_thread_idx
  on public.messages (thread_root_id, created_at) where thread_root_id is not null;
create index if not exists messages_reply_to_idx
  on public.messages (reply_to_id) where reply_to_id is not null;
create index if not exists messages_pinned_idx
  on public.messages (conversation_id, pinned_at desc) where pinned_at is not null;
create index if not exists messages_pinned_by_idx
  on public.messages (pinned_by) where pinned_by is not null;
create index if not exists messages_files_idx
  on public.messages (conversation_id, created_at desc) where attachments <> '[]';

create table if not exists public.saved_messages (
  user_id uuid not null references public.profiles(id) on delete cascade,
  message_id uuid not null references public.messages(id) on delete cascade,
  saved_at timestamptz not null default now(),
  primary key (user_id, message_id)
);
create index if not exists saved_messages_message_idx on public.saved_messages (message_id);

-- Between two people, for their direct conversation. The one who is blocked is
-- not told.
create table if not exists public.chat_blocks (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  blocker_id uuid not null references public.profiles(id) on delete cascade,
  blocked_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (workspace_id, blocker_id, blocked_id),
  check (blocker_id <> blocked_id)
);
create index if not exists chat_blocks_blocker_idx on public.chat_blocks (blocker_id);
create index if not exists chat_blocks_blocked_idx on public.chat_blocks (blocked_id);

create table if not exists public.chat_presence (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  -- What their browser says.
  state text not null default 'offline' check (state in ('online', 'away', 'offline')),
  -- What they chose themselves.
  choice text not null default 'auto' check (choice in ('auto', 'away', 'dnd')),
  dnd_until timestamptz,
  seen_at timestamptz not null default now()
);

-- ── who may talk to whom ────────────────────────────────────────────────────
-- A client is somebody on a project of the workspace who is not in the workspace.
create or replace function public.chat_role(p_workspace_id uuid, p_user_id uuid)
returns text
language sql stable security definer set search_path = public
as $$
  select case
    when exists (
      select 1 from public.workspace_members
      where workspace_id = p_workspace_id and user_id = p_user_id
    ) then 'member'
    when exists (
      select 1 from public.project_clients
      where workspace_id = p_workspace_id and user_id = p_user_id
    ) then 'client'
  end;
$$;

-- Everybody in the workspace with each other; a client with the people on the
-- projects they follow; two clients never.
create or replace function public.are_connected(p_workspace_id uuid, p_one uuid, p_other uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select p_one <> p_other and case
    when public.chat_role(p_workspace_id, p_one) = 'member'
      and public.chat_role(p_workspace_id, p_other) = 'member' then true
    else exists (
      select 1 from public.project_clients pc
      join public.project_members pm on pm.project_id = pc.project_id
      where pc.workspace_id = p_workspace_id
        and ((pc.user_id = p_one and pm.user_id = p_other)
          or (pc.user_id = p_other and pm.user_id = p_one))
    )
  end;
$$;

-- Being listed is not enough: whoever is out of the workspace, or no client of
-- it any more, is out of its conversations. General is for members only.
create or replace function public.person_in_conversation(p_conversation_id uuid, p_user_id uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.conversation_members cm
    join public.conversations c on c.id = cm.conversation_id
    where cm.conversation_id = p_conversation_id and cm.user_id = p_user_id
      and case public.chat_role(cm.workspace_id, cm.user_id)
        when 'member' then true
        when 'client' then not c.is_general
        else false
      end
  );
$$;
create or replace function public.is_in_conversation(p_conversation_id uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select public.person_in_conversation(p_conversation_id, (select auth.uid()));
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
  ) and public.is_in_conversation(p_conversation_id);
$$;

-- General is looked after by the workspace's Owner and Admins.
create or replace function public.is_conversation_admin(p_conversation_id uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select public.is_in_conversation(p_conversation_id) and exists (
    select 1 from public.conversations c
    join public.conversation_members cm on cm.conversation_id = c.id and cm.user_id = auth.uid()
    where c.id = p_conversation_id and c.kind = 'group'
      and case when c.is_general then public.is_workspace_admin(c.workspace_id)
        else cm.role = 'admin' and public.chat_role(c.workspace_id, cm.user_id) = 'member' end
  );
$$;
-- A setting of the group, for whoever asks. Clients take part; they run nothing.
create or replace function public.may_in_group(p_conversation_id uuid, p_what text)
returns boolean
language sql stable security definer set search_path = public
as $$
  select public.is_in_conversation(p_conversation_id) and exists (
    select 1 from public.conversations c
    where c.id = p_conversation_id and c.kind = 'group'
      and public.chat_role(c.workspace_id, auth.uid()) = 'member'
      and (
        case p_what when 'add' then c.adding when 'edit' then c.editing end = 'everyone'
        or public.is_conversation_admin(c.id)
      )
      and not (c.is_general and p_what = 'add')
      and (not c.is_general or public.is_conversation_admin(c.id))
  );
$$;

-- In a direct one, not once the two are no longer connected or one has blocked
-- the other. In a group, not once nobody of the workspace is left in it.
create or replace function public.can_write_in_conversation(p_conversation_id uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select public.is_in_conversation(p_conversation_id) and exists (
    select 1 from public.conversations c
    where c.id = p_conversation_id and case
      when c.kind = 'group' then
        (c.posting = 'everyone' or public.is_conversation_admin(c.id))
        and exists (
          select 1 from public.conversation_members cm
          join public.workspace_members wm
            on wm.workspace_id = cm.workspace_id and wm.user_id = cm.user_id
          where cm.conversation_id = c.id
        )
      else exists (
        select 1 from public.conversation_members cm
        where cm.conversation_id = c.id and cm.user_id <> (select auth.uid())
          and public.are_connected(c.workspace_id, (select auth.uid()), cm.user_id)
          and not exists (
            select 1 from public.chat_blocks b
            where b.workspace_id = c.workspace_id
              and ((b.blocker_id = cm.user_id and b.blocked_id = (select auth.uid()))
                or (b.blocked_id = cm.user_id and b.blocker_id = (select auth.uid())))
          )
      )
    end
  );
$$;

-- Whose presence one sees: people one is connected with, or shares a group with.
create or replace function public.can_see_person(p_user_id uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select p_user_id = auth.uid()
    or exists (
      select 1 from public.workspace_members me
      join public.workspace_members they on they.workspace_id = me.workspace_id
      where me.user_id = auth.uid() and they.user_id = p_user_id
    )
    or exists (
      select 1 from public.project_clients pc
      join public.project_members pm on pm.project_id = pc.project_id
      where (pc.user_id = auth.uid() and pm.user_id = p_user_id)
        or (pc.user_id = p_user_id and pm.user_id = auth.uid())
    )
    or exists (
      select 1 from public.conversation_members me
      join public.conversations c on c.id = me.conversation_id and c.kind = 'group'
      join public.conversation_members they on they.conversation_id = me.conversation_id
      where me.user_id = auth.uid() and they.user_id = p_user_id
        and public.person_in_conversation(c.id, auth.uid())
        and public.person_in_conversation(c.id, p_user_id)
    );
$$;

revoke all on function public.chat_role(uuid, uuid) from public, anon, authenticated;
revoke all on function public.are_connected(uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function public.person_in_conversation(uuid, uuid) from public, anon, authenticated;
revoke all on function public.is_conversation_admin(uuid) from public, anon;
revoke all on function public.may_in_group(uuid, text) from public, anon;
revoke all on function public.can_see_person(uuid) from public, anon;
grant execute on function public.is_conversation_admin(uuid) to authenticated;
grant execute on function public.may_in_group(uuid, text) to authenticated;
grant execute on function public.can_see_person(uuid) to authenticated;

alter table public.saved_messages enable row level security;
alter table public.chat_blocks enable row level security;
alter table public.chat_presence enable row level security;
revoke all on public.saved_messages, public.chat_blocks, public.chat_presence
  from public, anon, authenticated;
grant select on public.saved_messages, public.chat_blocks, public.chat_presence to authenticated;
grant select, insert, update, delete
  on public.saved_messages, public.chat_blocks, public.chat_presence to service_role;
drop policy if exists "saved_messages_select" on public.saved_messages;
create policy "saved_messages_select" on public.saved_messages
  for select using (user_id = (select auth.uid()));
drop policy if exists "chat_blocks_select" on public.chat_blocks;
create policy "chat_blocks_select" on public.chat_blocks
  for select using (blocker_id = (select auth.uid()));
drop policy if exists "chat_presence_select" on public.chat_presence;
create policy "chat_presence_select" on public.chat_presence
  for select using (public.can_see_person(user_id));

-- ── General ─────────────────────────────────────────────────────────────────
-- The last word on who is in a conversation, whoever asks.
create or replace function public.guard_conversation_member()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_role text := public.chat_role(new.workspace_id, new.user_id);
begin
  if v_role is null or (v_role = 'client' and (new.role = 'admin' or exists (
    select 1 from public.conversations where id = new.conversation_id and is_general
  ))) then
    raise exception 'not allowed to be in this conversation' using errcode = '42501';
  end if;
  return new;
end;
$$;
drop trigger if exists trg_conversation_members_guard on public.conversation_members;
create trigger trg_conversation_members_guard
  before insert or update of role, user_id, conversation_id on public.conversation_members
  for each row execute function public.guard_conversation_member();

create or replace function public.join_general()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if not exists (
    select 1 from public.workspaces where id = new.workspace_id and type = 'shared'
  ) then
    return null;
  end if;
  insert into public.conversations (workspace_id, kind, name, is_general, description)
    values (new.workspace_id, 'group', 'General', true, 'Everybody in the workspace.')
    on conflict (workspace_id) where is_general do nothing;
  insert into public.conversation_members (conversation_id, user_id, workspace_id)
    select c.id, new.user_id, c.workspace_id from public.conversations c
    where c.workspace_id = new.workspace_id and c.is_general
    on conflict do nothing;
  return null;
end;
$$;
drop trigger if exists trg_workspace_members_join_general on public.workspace_members;
create trigger trg_workspace_members_join_general
  after insert on public.workspace_members
  for each row execute function public.join_general();

insert into public.conversations (workspace_id, kind, name, is_general, description)
  select w.id, 'group', 'General', true, 'Everybody in the workspace.'
  from public.workspaces w where w.type = 'shared'
  on conflict (workspace_id) where is_general do nothing;
insert into public.conversation_members (conversation_id, user_id, workspace_id)
  select c.id, wm.user_id, c.workspace_id
  from public.conversations c join public.workspace_members wm on wm.workspace_id = c.workspace_id
  where c.is_general
  on conflict do nothing;

-- ── when a client is no longer connected ────────────────────────────────────
-- Out of the groups where nobody is left they are connected with. Their direct
-- conversations close by themselves (person_in_conversation).
create or replace function public.leave_unconnected_groups(p_workspace_id uuid, p_user_id uuid)
returns void
language sql security definer set search_path = public
as $$
  delete from public.conversation_members cm
    using public.conversations c
    where c.id = cm.conversation_id and c.kind = 'group'
      and cm.workspace_id = p_workspace_id and cm.user_id = p_user_id
      and public.chat_role(p_workspace_id, p_user_id) is distinct from 'member'
      and not exists (
        select 1 from public.conversation_members other
        where other.conversation_id = cm.conversation_id
          and public.are_connected(p_workspace_id, p_user_id, other.user_id)
      );
$$;
revoke all on function public.leave_unconnected_groups(uuid, uuid) from public, anon, authenticated;

create or replace function public.after_client_connection_ended()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if tg_table_name = 'project_clients' then
    perform public.leave_unconnected_groups(old.workspace_id, old.user_id);
  else
    perform public.leave_unconnected_groups(pc.workspace_id, pc.user_id)
      from public.project_clients pc where pc.project_id = old.project_id;
  end if;
  return null;
end;
$$;
drop trigger if exists trg_project_clients_leave_groups on public.project_clients;
create trigger trg_project_clients_leave_groups
  after delete on public.project_clients
  for each row execute function public.after_client_connection_ended();
drop trigger if exists trg_project_members_leave_groups on public.project_members;
create trigger trg_project_members_leave_groups
  after delete on public.project_members
  for each row execute function public.after_client_connection_ended();

-- ── sending ─────────────────────────────────────────────────────────────────
-- A client never learns an address, so nobody is named after theirs.
create or replace function public.chat_name(p_user_id uuid)
returns text
language sql stable security definer set search_path = public
as $$
  select coalesce(nullif(btrim(p.full_name), ''), 'Someone')
  from public.profiles p where p.id = p_user_id;
$$;
revoke all on function public.chat_name(uuid) from public, anon, authenticated;

create or replace function public.complete_message()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  new.author_id := auth.uid();
  select c.workspace_id into new.workspace_id
    from public.conversations c where c.id = new.conversation_id;
  new.author_name := public.chat_name(auth.uid());
  new.created_at := clock_timestamp();
  new.edited_at := null;
  new.deleted_at := null;
  if new.workspace_id is null or new.author_name is null then
    raise exception 'not allowed to write here' using errcode = '42501';
  end if;
  return new;
end;
$$;

-- What a message says in one line, without the marks of its formatting.
create or replace function public.message_preview(p_body text, p_attachments jsonb)
returns text
language sql immutable
as $$
  select left(case
    when btrim(p_body) <> '' then
      regexp_replace(regexp_replace(p_body, '```[a-z]*|\*\*|__|~~|`', '', 'g'), '\s+', ' ', 'g')
    when jsonb_array_length(p_attachments) > 1 then 'Sent ' || jsonb_array_length(p_attachments) || ' files'
    when p_attachments -> 0 ? 'duration' then 'Sent a voice message'
    when p_attachments -> 0 ->> 'type' like 'image/%' then 'Sent an image'
    when jsonb_array_length(p_attachments) = 1 then 'Sent ' || (p_attachments -> 0 ->> 'name')
    else '' end, 200);
$$;

-- Sends a message with everything that goes with it. Sent again after a lost
-- answer, it is there once.
create or replace function public.send_message(
  p_id uuid,
  p_conversation_id uuid,
  p_body text,
  p_reply_to_id uuid default null,
  p_thread_root_id uuid default null,
  p_mentions uuid[] default '{}',
  p_mentions_all boolean default false,
  p_attachments jsonb default '[]',
  p_forwarded boolean default false
)
returns public.messages
language plpgsql security definer set search_path = public
as $$
declare
  v_message public.messages%rowtype;
  v_kind text;
  v_workspace_id uuid;
  v_files jsonb;
begin
  if p_id is null or not public.can_write_in_conversation(p_conversation_id) then
    raise exception 'not allowed to write here' using errcode = '42501';
  end if;
  select * into v_message from public.messages where id = p_id;
  if found then
    if v_message.author_id = auth.uid() and v_message.conversation_id = p_conversation_id then
      return v_message;
    end if;
    raise exception 'not allowed to write here' using errcode = '42501';
  end if;
  select kind, workspace_id into v_kind, v_workspace_id
    from public.conversations where id = p_conversation_id;

  if p_reply_to_id is not null and not exists (
    select 1 from public.messages m
    where m.id = p_reply_to_id and m.conversation_id = p_conversation_id
      and m.kind = 'text' and m.deleted_at is null
      and public.can_read_message(m.conversation_id, m.created_at)
  ) then
    p_reply_to_id := null;
  end if;
  if p_thread_root_id is not null and not exists (
    select 1 from public.messages m
    where m.id = p_thread_root_id and m.conversation_id = p_conversation_id
      and m.kind = 'text' and m.thread_root_id is null
      and public.can_read_message(m.conversation_id, m.created_at)
  ) then
    raise exception 'That message is gone.' using errcode = '22023';
  end if;

  if jsonb_typeof(coalesce(p_attachments, '[]')) <> 'array'
     or jsonb_array_length(coalesce(p_attachments, '[]')) > 10 then
    raise exception 'Send up to 10 files at a time.' using errcode = '22023';
  end if;
  -- Only files the sender put there for this very message.
  select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
      'path', o.name,
      'name', left(coalesce(nullif(btrim(f.file ->> 'name'), ''), 'File'), 255),
      'type', left(coalesce(f.file ->> 'type', ''), 255),
      'size', coalesce((o.metadata ->> 'size')::bigint,
        case when jsonb_typeof(f.file -> 'size') = 'number' then (f.file ->> 'size')::numeric::bigint end, 0),
      'duration', case when jsonb_typeof(f.file -> 'duration') = 'number'
        then f.file -> 'duration' end
    )) order by f.position), '[]') into v_files
    from jsonb_array_elements(coalesce(p_attachments, '[]')) with ordinality f(file, position)
    join storage.objects o on o.bucket_id = 'chat-files' and o.name = f.file ->> 'path'
    where f.file ->> 'path' like
      p_conversation_id::text || '/' || p_id::text || '/' || auth.uid()::text || '/%';
  if jsonb_array_length(v_files) <> jsonb_array_length(coalesce(p_attachments, '[]')) then
    raise exception 'A file did not arrive. Attach it again.' using errcode = '22023';
  end if;
  if btrim(coalesce(p_body, '')) = '' and v_files = '[]' then
    raise exception 'Write something.' using errcode = '22023';
  end if;

  insert into public.messages (
    id, conversation_id, body, reply_to_id, thread_root_id, mentions, mentions_all,
    attachments, forwarded
  ) values (
    p_id, p_conversation_id, btrim(coalesce(p_body, '')), p_reply_to_id, p_thread_root_id,
    coalesce((
      select array_agg(distinct cm.user_id) from public.conversation_members cm
      where cm.conversation_id = p_conversation_id and cm.user_id = any (p_mentions)
        and cm.user_id <> auth.uid()
    ), '{}'),
    coalesce(p_mentions_all, false) and v_kind = 'group'
      and public.chat_role(v_workspace_id, auth.uid()) = 'member',
    v_files, coalesce(p_forwarded, false)
  ) returning * into v_message;
  return v_message;
end;
$$;

-- The bell. A new message takes the place of the last one that was not read; a
-- mention or a reply to somebody stays until it is read.
create or replace function public.announce_message()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_conversation public.conversations%rowtype;
  v_place text;
begin
  if new.kind <> 'text' then return null; end if;
  if new.thread_root_id is null then
    update public.conversations set last_message_at = new.created_at
      where id = new.conversation_id returning * into v_conversation;
    update public.conversation_members set last_read_at = new.created_at
      where conversation_id = new.conversation_id and user_id = new.author_id;
    delete from public.notifications n
      using public.conversation_members cm
      where cm.conversation_id = new.conversation_id and cm.user_id <> new.author_id
        and n.user_id = cm.user_id and n.entity_type = 'conversation'
        and n.entity_id = new.conversation_id and n.read_at is null
        and n.notification_type = 'message_received';
  else
    select * into v_conversation from public.conversations where id = new.conversation_id;
    update public.messages set reply_count = reply_count + 1, last_reply_at = new.created_at
      where id = new.thread_root_id;
  end if;
  v_place := coalesce(' in ' || v_conversation.name, '');

  insert into public.notifications
    (user_id, workspace_id, notification_type, entity_type, entity_id, title, body, actor_id, metadata, created_at)
  select told.user_id, new.workspace_id, told.type, 'conversation', new.conversation_id,
    new.author_name || case told.type
      when 'message_mention' then ' mentioned you'
      when 'message_reply' then ' replied to you'
      else '' end || v_place,
    public.message_preview(new.body, new.attachments), new.author_id,
    jsonb_strip_nulls(jsonb_build_object(
      'messageId', new.id, 'threadId', new.thread_root_id, 'projectId', told.project_id
    )),
    new.created_at
  from (
    select cm.user_id,
      case
        when (cm.user_id = any (new.mentions) or new.mentions_all) and not exists (
          select 1 from public.user_notification_preferences p
          where p.user_id = cm.user_id and p.preference_key = 'mentions' and not p.enabled
        ) then 'message_mention'
        when exists (
          select 1 from public.messages m
          where m.id = new.reply_to_id and m.author_id = cm.user_id
        ) or (new.thread_root_id is not null and exists (
          select 1 from public.messages m
          where (m.id = new.thread_root_id or m.thread_root_id = new.thread_root_id)
            and m.author_id = cm.user_id
        )) then 'message_reply'
        when new.thread_root_id is null and cm.notify = 'all' then 'message_received'
      end as type,
      -- Where a client opens it.
      case when public.chat_role(cm.workspace_id, cm.user_id) = 'client' then (
        select pc.project_id from public.project_clients pc
        where pc.workspace_id = cm.workspace_id and pc.user_id = cm.user_id
        order by pc.added_at, pc.project_id limit 1
      ) end as project_id
    from public.conversation_members cm
    where cm.conversation_id = new.conversation_id
      and cm.user_id <> new.author_id and cm.notify <> 'none'
      and cm.joined_at <= new.created_at
      and public.person_in_conversation(cm.conversation_id, cm.user_id)
  ) told
  where told.type is not null;
  return null;
end;
$$;

create or replace function public.edit_message(p_message_id uuid, p_body text)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_body text := btrim(coalesce(p_body, ''));
  v_message public.messages%rowtype;
begin
  if v_body = '' then raise exception 'Write something.' using errcode = '22023'; end if;
  update public.messages m
    set body = v_body, edited_at = now()
    where m.id = p_message_id and m.author_id = auth.uid() and m.kind = 'text'
      and m.deleted_at is null and public.is_in_conversation(m.conversation_id)
    returning * into v_message;
  if not found then
    raise exception 'not allowed to change this message' using errcode = '42501';
  end if;
  update public.notifications set body = public.message_preview(v_body, '[]')
    where entity_type = 'conversation' and metadata ->> 'messageId' = p_message_id::text
      and entity_id = v_message.conversation_id;
end;
$$;

-- One's own; in a group, its administrators may take down anybody's.
create or replace function public.delete_message(p_message_id uuid)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_message public.messages%rowtype;
begin
  update public.messages m
    set body = '', deleted_at = now(), attachments = '[]', reactions = '{}', mentions = '{}',
      mentions_all = false, pinned_at = null, pinned_by = null
    where m.id = p_message_id and m.kind = 'text' and m.deleted_at is null
      and public.can_read_message(m.conversation_id, m.created_at)
      and (m.author_id = auth.uid() or public.is_conversation_admin(m.conversation_id))
    returning * into v_message;
  if not found then
    raise exception 'not allowed to delete this message' using errcode = '42501';
  end if;
  if v_message.thread_root_id is not null then
    update public.messages set reply_count = greatest(0, reply_count - 1)
      where id = v_message.thread_root_id;
  end if;
  delete from public.saved_messages where message_id = p_message_id;
  delete from public.notifications
    where entity_type = 'conversation' and metadata ->> 'messageId' = p_message_id::text
      and entity_id = v_message.conversation_id;
end;
$$;

-- ── what people do with a message ───────────────────────────────────────────
create or replace function public.react_to_message(p_message_id uuid, p_emoji text, p_on boolean)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_message public.messages%rowtype;
  v_me text := auth.uid()::text;
  v_people jsonb;
begin
  if p_emoji is null or char_length(p_emoji) not between 1 and 16 or p_emoji ~ '[[:alnum:][:space:]<>]' then
    raise exception 'Choose an emoji.' using errcode = '22023';
  end if;
  -- Held, so that two at once are both counted.
  select * into v_message from public.messages where id = p_message_id for update;
  if not found or v_message.kind <> 'text' or v_message.deleted_at is not null
     or not public.can_read_message(v_message.conversation_id, v_message.created_at)
     or not (public.can_write_in_conversation(v_message.conversation_id) or exists (
       select 1 from public.conversations where id = v_message.conversation_id and kind = 'group'
     )) then
    raise exception 'not allowed to react to this message' using errcode = '42501';
  end if;
  v_people := coalesce(v_message.reactions -> p_emoji, '[]') - v_me;
  if p_on then
    if not v_message.reactions ? p_emoji
       and (select count(*) from jsonb_object_keys(v_message.reactions)) >= 20 then
      raise exception 'This message has enough reactions.' using errcode = '22023';
    end if;
    v_people := v_people || to_jsonb(v_me);
  end if;
  update public.messages set reactions = case
      when v_people = '[]' then reactions - p_emoji
      else jsonb_set(reactions, array[p_emoji], v_people) end
    where id = p_message_id;
end;
$$;

create or replace function public.pin_message(p_message_id uuid, p_on boolean)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  update public.messages m
    set pinned_at = case when p_on then now() end, pinned_by = case when p_on then auth.uid() end
    where m.id = p_message_id and m.kind = 'text' and m.deleted_at is null
      and public.can_read_message(m.conversation_id, m.created_at)
      and (public.may_in_group(m.conversation_id, 'edit') or (
        public.can_write_in_conversation(m.conversation_id) and exists (
          select 1 from public.conversations c where c.id = m.conversation_id and c.kind = 'direct'
        )
      ));
  if not found then
    raise exception 'not allowed to pin this message' using errcode = '42501';
  end if;
end;
$$;

create or replace function public.save_message(p_message_id uuid, p_on boolean)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  if not p_on then
    delete from public.saved_messages where user_id = auth.uid() and message_id = p_message_id;
    return;
  end if;
  insert into public.saved_messages (user_id, message_id)
    select auth.uid(), m.id from public.messages m
    where m.id = p_message_id and m.kind = 'text' and m.deleted_at is null
      and public.can_read_message(m.conversation_id, m.created_at)
    on conflict do nothing;
end;
$$;

-- ── conversations ───────────────────────────────────────────────────────────
create or replace function public.start_direct_conversation(p_workspace_id uuid, p_user_id uuid)
returns uuid
language plpgsql security definer set search_path = public
as $$
declare
  v_me uuid := auth.uid();
  v_key text := least(v_me, p_user_id)::text || ':' || greatest(v_me, p_user_id)::text;
  v_id uuid;
begin
  if p_user_id is null or public.are_connected(p_workspace_id, v_me, p_user_id) is not true then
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

-- Puts people into a group: anybody in the workspace, and clients whoever does
-- it is connected with. Tells them. Returns the names of the new ones.
create or replace function public.put_in_group(p_conversation_id uuid, p_user_ids uuid[])
returns text
language plpgsql security definer set search_path = public
as $$
declare
  v_conversation public.conversations%rowtype;
  v_added uuid[];
begin
  select * into v_conversation from public.conversations where id = p_conversation_id;
  if exists (
    select 1 from unnest(coalesce(p_user_ids, '{}')) person
    where person is distinct from auth.uid()
      and public.are_connected(v_conversation.workspace_id, auth.uid(), person) is not true
      -- Somebody who is in it already changes nothing.
      and not exists (
        select 1 from public.conversation_members cm
        where cm.conversation_id = p_conversation_id and cm.user_id = person
      )
  ) then
    raise exception 'Somebody chosen cannot be added to this group.' using errcode = '22023';
  end if;
  with added as (
    insert into public.conversation_members (conversation_id, user_id, workspace_id)
      select distinct p_conversation_id, person, v_conversation.workspace_id
      from unnest(coalesce(p_user_ids, '{}')) person
      on conflict do nothing
      returning user_id
  )
  select array_agg(user_id) into v_added from added;
  insert into public.notifications
    (user_id, workspace_id, notification_type, entity_type, entity_id, title, body, actor_id, metadata)
  select person, v_conversation.workspace_id, 'conversation_added', 'conversation', p_conversation_id,
    public.chat_name(auth.uid()) || ' added you to ' || v_conversation.name, '', auth.uid(),
    jsonb_strip_nulls(jsonb_build_object('projectId',
      case when public.chat_role(v_conversation.workspace_id, person) = 'client' then (
        select pc.project_id from public.project_clients pc
        where pc.workspace_id = v_conversation.workspace_id and pc.user_id = person
        order by pc.added_at, pc.project_id limit 1
      ) end))
  from unnest(v_added) person where person <> auth.uid();
  return (
    select string_agg(public.chat_name(p.id), ', ' order by p.full_name, p.id)
    from public.profiles p where p.id = any (v_added)
  );
end;
$$;

drop function if exists public.start_group_conversation(uuid, text, uuid[]);
create or replace function public.start_group_conversation(
  p_workspace_id uuid, p_name text, p_user_ids uuid[], p_description text default null
)
returns uuid
language plpgsql security definer set search_path = public
as $$
declare
  v_id uuid;
begin
  if not public.is_workspace_member(p_workspace_id) then
    raise exception 'not allowed to start a group here' using errcode = '42501';
  end if;
  if char_length(btrim(coalesce(p_name, ''))) not between 1 and 80 then
    raise exception 'Give the group a name.' using errcode = '22023';
  end if;
  if char_length(coalesce(p_description, '')) > 500 then
    raise exception 'Keep the description under 500 characters.' using errcode = '22023';
  end if;
  insert into public.conversations (workspace_id, kind, name, description, created_by)
    values (p_workspace_id, 'group', btrim(p_name), nullif(btrim(p_description), ''), auth.uid())
    returning id into v_id;
  insert into public.conversation_members (conversation_id, user_id, workspace_id, role)
    values (v_id, auth.uid(), p_workspace_id, 'admin');
  perform public.put_in_group(v_id, p_user_ids);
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
  if not public.may_in_group(p_conversation_id, 'add') then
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
  if not public.may_in_group(p_conversation_id, 'edit') then
    raise exception 'not allowed to change this group' using errcode = '42501';
  end if;
  update public.conversations set name = v_name
    where id = p_conversation_id and name <> v_name;
  if found then
    perform public.add_conversation_info(p_conversation_id, 'named the group ' || v_name);
  end if;
end;
$$;

-- What is named in p_changes, and nothing else: name, description, avatar_path;
-- and for administrators posting, adding, editing.
create or replace function public.update_conversation(p_conversation_id uuid, p_changes jsonb)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  if not public.may_in_group(p_conversation_id, 'edit')
     or (p_changes ?| array['posting', 'adding', 'editing']
       and not public.is_conversation_admin(p_conversation_id)) then
    raise exception 'not allowed to change this group' using errcode = '42501';
  end if;
  if char_length(coalesce(p_changes ->> 'description', '')) > 500 then
    raise exception 'Keep the description under 500 characters.' using errcode = '22023';
  end if;
  if p_changes ->> 'avatar_path' is not null
     and p_changes ->> 'avatar_path' not like p_conversation_id::text || '/avatar/%' then
    raise exception 'not allowed to use this picture' using errcode = '42501';
  end if;
  if p_changes ? 'name' then
    perform public.rename_conversation(p_conversation_id, p_changes ->> 'name');
  end if;
  update public.conversations set
    description = case when p_changes ? 'description'
      then nullif(btrim(p_changes ->> 'description'), '') else description end,
    avatar_path = case when p_changes ? 'avatar_path'
      then p_changes ->> 'avatar_path' else avatar_path end,
    posting = coalesce(p_changes ->> 'posting', posting),
    adding = coalesce(p_changes ->> 'adding', adding),
    editing = coalesce(p_changes ->> 'editing', editing)
    where id = p_conversation_id;
end;
$$;

create or replace function public.set_conversation_admin(
  p_conversation_id uuid, p_user_id uuid, p_on boolean
)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  if not public.is_conversation_admin(p_conversation_id) or not exists (
    select 1 from public.conversations c
    where c.id = p_conversation_id and not c.is_general
      and public.chat_role(c.workspace_id, p_user_id) = 'member'
  ) then
    raise exception 'not allowed to change this group' using errcode = '42501';
  end if;
  -- One at a time, so that the last two cannot both step down.
  perform 1 from public.conversations where id = p_conversation_id for update;
  if not p_on and not exists (
    select 1 from public.conversation_members
    where conversation_id = p_conversation_id and role = 'admin' and user_id <> p_user_id
  ) then
    raise exception 'A group needs an administrator.' using errcode = '22023';
  end if;
  update public.conversation_members set role = case when p_on then 'admin' else 'member' end
    where conversation_id = p_conversation_id and user_id = p_user_id;
end;
$$;

create or replace function public.remove_from_conversation(p_conversation_id uuid, p_user_id uuid)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  if not public.is_in_conversation(p_conversation_id)
     or not (p_user_id = auth.uid() or public.is_conversation_admin(p_conversation_id))
     or not exists (
       select 1 from public.conversations
       where id = p_conversation_id and kind = 'group' and not is_general
     ) then
    raise exception 'not allowed to change this group' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.conversation_members
    where conversation_id = p_conversation_id and user_id = p_user_id
  ) then return; end if;
  perform public.add_conversation_info(p_conversation_id,
    case when p_user_id = auth.uid() then 'left' else 'took out ' || public.chat_name(p_user_id) end);
  delete from public.conversation_members
    where conversation_id = p_conversation_id and user_id = p_user_id;
end;
$$;

-- After somebody is out of a group: nothing waits for them in the bell, the
-- next of the workspace in line looks after it, and an empty one is gone.
create or replace function public.after_conversation_member_left()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_next uuid;
begin
  delete from public.notifications
    where user_id = old.user_id and entity_type = 'conversation'
      and entity_id = old.conversation_id;
  delete from public.saved_messages s
    using public.messages m
    where s.user_id = old.user_id and m.id = s.message_id
      and m.conversation_id = old.conversation_id;
  select cm.user_id into v_next
    from public.conversation_members cm
    join public.workspace_members wm
      on wm.workspace_id = cm.workspace_id and wm.user_id = cm.user_id
    where cm.conversation_id = old.conversation_id
    order by cm.role = 'admin' desc, cm.joined_at, cm.user_id limit 1;
  update public.conversations c set created_by = v_next
    where c.id = old.conversation_id and c.kind = 'group' and not c.is_general
      and (c.created_by = old.user_id or c.created_by is null);
  update public.conversation_members cm set role = 'admin'
    from public.conversations c
    where c.id = cm.conversation_id and c.id = old.conversation_id and c.kind = 'group'
      and not c.is_general and cm.user_id = v_next and cm.role <> 'admin'
      and not exists (
        select 1 from public.conversation_members a
        where a.conversation_id = c.id and a.role = 'admin'
      );
  delete from public.conversations c
    where c.id = old.conversation_id and not c.is_general
      and not exists (
        select 1 from public.conversation_members cm where cm.conversation_id = c.id
      );
  return null;
end;
$$;

-- What of a thread was read is separate: it is not in the conversation itself.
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
      and n.created_at <= p_until and not n.metadata ? 'threadId';
$$;
create or replace function public.mark_thread_read(p_conversation_id uuid, p_thread_root_id uuid)
returns void
language sql security definer set search_path = public
as $$
  update public.notifications n
    set read_at = now()
    where n.user_id = auth.uid() and n.entity_type = 'conversation'
      and n.entity_id = p_conversation_id and n.read_at is null
      and n.metadata ->> 'threadId' = p_thread_root_id::text;
$$;

create or replace function public.mute_conversation(p_conversation_id uuid, p_muted boolean)
returns void
language sql security definer set search_path = public
as $$
  update public.conversation_members
    set muted = coalesce(p_muted, false),
      notify = case when coalesce(p_muted, false) then 'none' else 'all' end
    where conversation_id = p_conversation_id and user_id = auth.uid();
$$;
-- One's own settings of a conversation. What is null stays as it is.
create or replace function public.set_conversation_preferences(
  p_conversation_id uuid, p_notify text default null, p_pinned boolean default null,
  p_archived boolean default null
)
returns void
language sql security definer set search_path = public
as $$
  update public.conversation_members
    set notify = coalesce(p_notify, notify),
      muted = coalesce(p_notify, notify) = 'none',
      pinned = coalesce(p_pinned, pinned),
      archived_at = case p_archived when true then clock_timestamp() when false then null
        else archived_at end
    where conversation_id = p_conversation_id and user_id = auth.uid();
$$;

create or replace function public.block_person(p_workspace_id uuid, p_user_id uuid, p_on boolean)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  if not p_on then
    delete from public.chat_blocks
      where workspace_id = p_workspace_id and blocker_id = auth.uid() and blocked_id = p_user_id;
    return;
  end if;
  if public.are_connected(p_workspace_id, auth.uid(), p_user_id) is not true then
    raise exception 'not allowed to block this person' using errcode = '42501';
  end if;
  insert into public.chat_blocks (workspace_id, blocker_id, blocked_id)
    values (p_workspace_id, auth.uid(), p_user_id) on conflict do nothing;
end;
$$;

-- ── lists ───────────────────────────────────────────────────────────────────
-- The people of a conversation, for whoever is in it. No address for a client.
create or replace function public.conversation_people(p_conversation_id uuid, p_limit integer default null)
returns jsonb
language sql stable security definer set search_path = public
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'user_id', q.user_id, 'full_name', q.full_name,
      'email', case when public.chat_role(q.workspace_id, auth.uid()) = 'member'
        and (q.kind = 'member' or public.are_connected(q.workspace_id, auth.uid(), q.user_id))
        then q.email end,
      'avatar_url', q.avatar_url, 'last_read_at', q.last_read_at,
      'in_workspace', q.kind is not null, 'kind', q.kind, 'role', q.role
    ) order by q.joined_at, q.user_id), '[]')
  from (
    select cm.*, p.full_name, p.email, p.avatar_url,
      public.chat_role(cm.workspace_id, cm.user_id) as kind
    from public.conversation_members cm
    join public.profiles p on p.id = cm.user_id
    where cm.conversation_id = p_conversation_id
      and public.is_in_conversation(p_conversation_id)
    -- Whoever asks is always among them.
    order by (cm.user_id = auth.uid()) desc, cm.joined_at, cm.user_id
    limit p_limit
  ) q;
$$;

drop function if exists public.list_conversations(uuid);
create function public.list_conversations(p_workspace_id uuid)
returns table (
  id uuid,
  kind text,
  name text,
  description text,
  avatar_path text,
  is_general boolean,
  created_by uuid,
  created_at timestamptz,
  last_message_at timestamptz,
  last_message jsonb,
  unread integer,
  unread_mentions integer,
  last_read_at timestamptz,
  muted boolean,
  notify text,
  pinned boolean,
  archived boolean,
  posting text,
  adding text,
  editing text,
  is_admin boolean,
  can_write boolean,
  can_add boolean,
  can_edit boolean,
  blocked boolean,
  people_count integer,
  people jsonb
)
language sql stable security definer set search_path = public
as $$
  select c.id, c.kind, c.name, c.description, c.avatar_path, c.is_general, c.created_by,
    c.created_at, c.last_message_at,
    (
      select jsonb_build_object('author_id', m.author_id, 'author_name', m.author_name,
        'body', public.message_preview(m.body, m.attachments), 'deleted', m.deleted_at is not null)
      from public.messages m
      where m.conversation_id = c.id and m.kind = 'text' and m.thread_root_id is null
        and m.created_at >= me.joined_at
      order by m.created_at desc, m.id desc limit 1
    ),
    waiting.unread, waiting.mentions,
    me.last_read_at, me.muted, me.notify, me.pinned,
    me.archived_at is not null and me.archived_at >= coalesce(c.last_message_at, c.created_at),
    c.posting, c.adding, c.editing,
    public.is_conversation_admin(c.id), public.can_write_in_conversation(c.id),
    public.may_in_group(c.id, 'add'), public.may_in_group(c.id, 'edit'),
    c.kind = 'direct' and exists (
      select 1 from public.chat_blocks b
      join public.conversation_members other
        on other.conversation_id = c.id and other.user_id = b.blocked_id
      where b.workspace_id = c.workspace_id and b.blocker_id = me.user_id
    ),
    (select count(*)::integer from public.conversation_members cm where cm.conversation_id = c.id),
    public.conversation_people(c.id, 30)
  from public.conversation_members me
  join public.conversations c on c.id = me.conversation_id
  cross join lateral (
    select count(*)::integer as unread,
      (count(*) filter (where u.mentions_all or me.user_id = any (u.mentions)))::integer as mentions
    from (
      select m.mentions, m.mentions_all from public.messages m
      where m.conversation_id = c.id and m.kind = 'text' and m.deleted_at is null
        and m.thread_root_id is null
        and m.author_id is distinct from me.user_id
        and m.created_at > me.last_read_at and m.created_at >= me.joined_at
      order by m.created_at desc
      limit 100
    ) u
  ) waiting
  where me.user_id = auth.uid()
    and me.workspace_id = p_workspace_id
    and public.is_in_conversation(c.id)
    and (c.kind = 'group' or c.last_message_at is not null or c.created_by = auth.uid())
  order by coalesce(c.last_message_at, c.created_at) desc, c.id;
$$;

-- Whom one may write to: for a member everybody in the workspace and the
-- clients of their projects; for a client the people of theirs.
create or replace function public.list_chat_people(p_workspace_id uuid)
returns table (user_id uuid, full_name text, email text, avatar_url text, kind text, projects text[])
language sql stable security definer set search_path = public
as $$
  select p.id, p.full_name,
    case when public.chat_role(p_workspace_id, auth.uid()) = 'member' then p.email end,
    p.avatar_url, public.chat_role(p_workspace_id, p.id),
    coalesce((
      select array_agg(distinct pr.name order by pr.name)
      from public.project_clients pc
      join public.project_members pm on pm.project_id = pc.project_id
      join public.projects pr on pr.id = pc.project_id
      where pc.workspace_id = p_workspace_id
        and ((pc.user_id = auth.uid() and pm.user_id = p.id)
          or (pc.user_id = p.id and pm.user_id = auth.uid()))
    ), '{}')
  from (
    select wm.user_id from public.workspace_members wm where wm.workspace_id = p_workspace_id
    union
    select pc.user_id from public.project_clients pc where pc.workspace_id = p_workspace_id
  ) others
  join public.profiles p on p.id = others.user_id
  where public.chat_role(p_workspace_id, auth.uid()) is not null
    and public.are_connected(p_workspace_id, auth.uid(), p.id)
  order by p.full_name, p.id;
$$;

-- Messages the caller may read, the newest first: by their words, or a kind of
-- them ('mentions', 'saved', 'pinned', 'files', 'media', 'links').
create or replace function public.find_messages(
  p_workspace_id uuid,
  p_conversation_id uuid default null,
  p_query text default null,
  p_kind text default null,
  p_author_id uuid default null,
  p_before timestamptz default null,
  p_limit integer default 30
)
returns setof public.messages
language sql stable security definer set search_path = public
as $$
  select m.*
  from public.conversation_members me
  join public.messages m on m.conversation_id = me.conversation_id
  where me.user_id = auth.uid() and me.workspace_id = p_workspace_id
    and (p_conversation_id is null or me.conversation_id = p_conversation_id)
    and public.is_in_conversation(me.conversation_id)
    and m.created_at >= me.joined_at
    and m.kind = 'text' and m.deleted_at is null
    and (p_before is null or m.created_at < p_before)
    and (p_author_id is null or m.author_id = p_author_id)
    and (nullif(btrim(p_query), '') is null
      or strpos(lower(m.body), lower(btrim(p_query))) > 0
      or exists (
        select 1 from jsonb_array_elements(m.attachments) f
        where strpos(lower(f ->> 'name'), lower(btrim(p_query))) > 0
      ))
    and case p_kind
      when 'mentions' then m.author_id is distinct from me.user_id
        and (m.mentions_all or me.user_id = any (m.mentions))
      when 'saved' then exists (
        select 1 from public.saved_messages s where s.user_id = me.user_id and s.message_id = m.id
      )
      when 'pinned' then m.pinned_at is not null
      when 'files' then m.attachments <> '[]'
      when 'media' then exists (
        select 1 from jsonb_array_elements(m.attachments) f where f ->> 'type' ~ '^(image|video)/'
      )
      when 'links' then m.body ~* 'https?://'
      else p_kind is null
    end
  order by m.created_at desc, m.id desc
  limit least(greatest(coalesce(p_limit, 30), 1), 100);
$$;

-- Where a client chats: the workspace behind a project they follow.
create or replace function public.client_chat_workspace(p_project_id uuid)
returns table (workspace_id uuid, workspace_name text, accent text, project_name text)
language sql stable security definer set search_path = public
as $$
  select w.id, w.name, w.accent, p.name
  from public.projects p join public.workspaces w on w.id = p.workspace_id
  where p.id = p_project_id and public.is_project_client(p_project_id);
$$;

-- ── presence ────────────────────────────────────────────────────────────────
create or replace function public.set_presence(p_state text)
returns void
language sql security definer set search_path = public
as $$
  insert into public.chat_presence (user_id, state, seen_at)
    select auth.uid(), p_state, now() where auth.uid() is not null
    on conflict (user_id) do update set state = excluded.state, seen_at = excluded.seen_at;
$$;
create or replace function public.set_presence_choice(p_choice text, p_until timestamptz default null)
returns void
language sql security definer set search_path = public
as $$
  insert into public.chat_presence (user_id, state, choice, dnd_until)
    select auth.uid(), 'online', p_choice, case when p_choice = 'dnd' then p_until end
    where auth.uid() is not null
    on conflict (user_id) do update
      set choice = excluded.choice, dnd_until = excluded.dnd_until, seen_at = now();
$$;

-- The typing signal of an open conversation, on the channels of 20261224120000.
create or replace function public.can_join_presence_topic(p_topic text)
returns boolean
language plpgsql security definer stable set search_path = public
as $$
declare
  v_kind text := split_part(p_topic, ':', 2);
  v_id uuid;
begin
  if auth.uid() is null
    or p_topic is null
    or p_topic !~ '^presence:(workspace|task|conversation):[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$'
  then
    return false;
  end if;
  v_id := split_part(p_topic, ':', 3)::uuid;

  if v_kind = 'workspace' then
    return public.is_workspace_member(v_id, auth.uid());
  end if;
  if v_kind = 'conversation' then
    return public.is_in_conversation(v_id);
  end if;
  return exists (
    select 1 from public.workspace_tasks t
    where t.id = v_id and public.is_workspace_member(t.workspace_id, auth.uid())
  );
end;
$$;

-- ── files ───────────────────────────────────────────────────────────────────
-- '{conversation}/{message}/{who sent it}/{file}', and '{conversation}/avatar/...'
-- for a group's picture. A file is read by whoever reads its message.
insert into storage.buckets (id, name, public, file_size_limit)
  values ('chat-files', 'chat-files', false, 52428800)
  on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit;

create or replace function public.can_use_chat_file(p_name text, p_action text)
returns boolean
language plpgsql stable security definer set search_path = public
as $$
declare
  v_uuid constant text := '[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}';
  v_conversation uuid;
  v_folder text := split_part(p_name, '/', 2);
  v_mine boolean := split_part(p_name, '/', 3) = auth.uid()::text;
begin
  if auth.uid() is null
     or p_name !~ ('^' || v_uuid || '/(avatar|' || v_uuid || ')/' || v_uuid || '/[^/]+$') then
    return false;
  end if;
  v_conversation := split_part(p_name, '/', 1)::uuid;
  if not public.is_in_conversation(v_conversation) then return false; end if;

  if p_action = 'write' then
    return v_mine and case when v_folder = 'avatar'
      then public.may_in_group(v_conversation, 'edit')
      else public.can_write_in_conversation(v_conversation)
        and not exists (select 1 from public.messages where id = v_folder::uuid) end;
  end if;
  if p_action = 'remove' then
    return v_mine and not exists (
      select 1 from public.messages m
      where v_folder <> 'avatar' and m.id = nullif(v_folder, 'avatar')::uuid
        and m.attachments @> jsonb_build_array(jsonb_build_object('path', p_name))
    );
  end if;
  return v_mine or v_folder = 'avatar' or exists (
    select 1 from public.messages m
    where m.id = nullif(v_folder, 'avatar')::uuid and m.conversation_id = v_conversation
      and m.attachments @> jsonb_build_array(jsonb_build_object('path', p_name))
      and public.can_read_message(m.conversation_id, m.created_at)
  );
end;
$$;
revoke all on function public.can_use_chat_file(text, text) from public, anon;
grant execute on function public.can_use_chat_file(text, text) to authenticated;

drop policy if exists "chat_files_select" on storage.objects;
create policy "chat_files_select" on storage.objects
  for select to authenticated
  using (bucket_id = 'chat-files' and public.can_use_chat_file(name, 'read'));
drop policy if exists "chat_files_insert" on storage.objects;
create policy "chat_files_insert" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'chat-files' and public.can_use_chat_file(name, 'write'));
drop policy if exists "chat_files_delete" on storage.objects;
create policy "chat_files_delete" on storage.objects
  for delete to authenticated
  using (bucket_id = 'chat-files' and public.can_use_chat_file(name, 'remove'));

do $$
declare
  v_function text;
begin
  foreach v_function in array array[
    'send_message(uuid, uuid, text, uuid, uuid, uuid[], boolean, jsonb, boolean)',
    'react_to_message(uuid, text, boolean)', 'pin_message(uuid, boolean)',
    'save_message(uuid, boolean)', 'start_group_conversation(uuid, text, uuid[], text)',
    'update_conversation(uuid, jsonb)', 'set_conversation_admin(uuid, uuid, boolean)',
    'mark_thread_read(uuid, uuid)',
    'set_conversation_preferences(uuid, text, boolean, boolean)',
    'block_person(uuid, uuid, boolean)', 'conversation_people(uuid, integer)',
    'list_conversations(uuid)', 'list_chat_people(uuid)',
    'find_messages(uuid, uuid, text, text, uuid, timestamptz, integer)',
    'client_chat_workspace(uuid)', 'set_presence(text)', 'set_presence_choice(text, timestamptz)'
  ] loop
    execute format('revoke all on function public.%s from public, anon', v_function);
    execute format('grant execute on function public.%s to authenticated', v_function);
  end loop;
end;
$$;

-- ── notifications ───────────────────────────────────────────────────────────
-- Every type there is so far, and the new ones.
alter table public.notifications drop constraint if exists notifications_notification_type_check;
alter table public.notifications add constraint notifications_notification_type_check check (
  notification_type in (
    'assigned', 'reassigned', 'completed', 'reopened', 'task_unblocked',
    'goal_completed', 'invitation_accepted', 'invitation_rejected',
    'member_joined', 'member_removed', 'note_added', 'daily_report_ready', 'weekly_report_ready',
    'role_changed', 'access_changed', 'ownership_received',
    'message_received', 'message_mention', 'message_reply', 'conversation_added',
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
    when 'message_reply' then 'messages'
    when 'conversation_added' then 'messages'
    when 'message_mention' then 'mentions'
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
    'note_added', 'blocker_mention', 'daily_update_mention', 'message_received',
    'message_mention', 'message_reply', 'conversation_added',
    'project_added', 'project_update', 'project_comment',
    'event_updated', 'event_cancelled', 'development_needs_attention',
    'role_changed', 'access_changed', 'ownership_received', 'weekly_report_ready'
  );
$$;

-- As in 20261227120000, and a client's conversations.
create or replace function public.can_read_notification(
  p_workspace_id uuid, p_entity_type text, p_entity_id uuid
)
returns boolean
language sql stable security definer set search_path = public
as $$
  select public.is_workspace_member(p_workspace_id)
    or (p_entity_type = 'project' and public.is_project_client(p_entity_id))
    or (p_entity_type = 'conversation' and public.is_in_conversation(p_entity_id));
$$;
create or replace function public.may_still_be_alerted(p_notification public.notifications)
returns boolean
language sql stable security definer set search_path = public
as $$
  select p_notification.read_at is null and (
    exists (
      select 1 from public.workspace_members wm
      where wm.workspace_id = p_notification.workspace_id
        and wm.user_id = p_notification.user_id
    )
    or (p_notification.entity_type = 'project' and exists (
      select 1 from public.project_clients pc
      where pc.project_id = p_notification.entity_id
        and pc.user_id = p_notification.user_id
    ))
    or (p_notification.entity_type = 'conversation'
      and public.person_in_conversation(p_notification.entity_id, p_notification.user_id))
  );
$$;

-- As in 20261230120000, but nobody who asked not to be disturbed gets a message
-- pushed to them. It waits in the bell, and in the email about missed ones.
create or replace function public.queue_alerts()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  insert into public.alert_queue (notification_id, channel, user_id, due_at)
    select n.id, 'push', n.user_id, now()
    from added n
    where n.read_at is null
      and exists (select 1 from public.push_subscriptions s where s.user_id = n.user_id)
      and not (n.entity_type = 'conversation' and exists (
        select 1 from public.chat_presence cp
        where cp.user_id = n.user_id and cp.choice = 'dnd'
          and (cp.dnd_until is null or cp.dnd_until > now())
      ))
    on conflict do nothing;
  if found then perform public.call_alerts_route(); end if;

  insert into public.alert_queue (notification_id, channel, user_id, due_at)
    select n.id, 'email', n.user_id, now() + interval '15 minutes'
    from added n
    where n.read_at is null
      and public.notification_emailed(n.notification_type)
      and not exists (
        select 1 from public.user_notification_preferences p
        where p.user_id = n.user_id and p.preference_key = 'email' and not p.enabled
      )
    on conflict do nothing;
  return null;
end;
$$;

-- ── realtime ────────────────────────────────────────────────────────────────
alter table public.chat_presence replica identity full;
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'chat_presence'
  ) then
    alter publication supabase_realtime add table public.chat_presence;
  end if;
end;
$$;
