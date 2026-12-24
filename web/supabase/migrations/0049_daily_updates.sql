-- Daily Updates
-- Run this once in Supabase Dashboard → SQL Editor, after 0001-0048.
--
-- A Daily Update is what a member EXPLICITLY reports before standup:
--   What is done? / Any blocker? / What's next?
-- It is a reporting layer, and it is kept apart from the two things it sits
-- beside:
--   * Activity (task_events)  -- what actually happened inside OnTask. Nothing
--     here writes to it: a Daily Update is not work, and one more line per
--     submission would bury the events that are.
--   * Daily Reports           -- the AI summary of that activity. It reads the
--     Daily Updates as member-authored CONTEXT (see the snapshot wrapper at the
--     end), never as a fact about task state.
--
-- Rules the schema and the RPCs enforce:
--   * One update per (workspace, member, report_date). report_date is the
--     workspace-local calendar day; history is one row per day and is never
--     overwritten by a later day.
--   * A row exists only once the member SUBMITS. Half-typed content is a local
--     draft in the browser and never reaches these tables.
--   * Each section is a list of separate items (daily_update_items), never one
--     text blob. An item may reference a workspace task by id -- flat task, Goal
--     task or Goal subtask alike, since all three are workspace_tasks rows -- and
--     may @mention workspace members by user id (never by display name).
--   * Shared workspaces only. A personal workspace has nobody to report to.
--   * A task reference must belong to the SAME workspace, checked here and not
--     in the client. The reference is deliberately NOT a foreign key: when the
--     task is deleted the item keeps its text, and the page shows "Referenced
--     task no longer available" instead of the update vanishing.
--   * Writing an update never changes a task. In particular a blocker item is
--     only a report: it does not block the task (task_blockers/status are
--     untouched). Blocking stays the explicit action block_workspace_task (0041).
--   * Client writes go through submit_daily_update only (no insert/update/delete
--     grant). Only the author can write their own update, and only for today in
--     the workspace's timezone; every member can read every member's.
--
-- Notifications reuse public.notifications (no second table): tagging a member
-- notifies them ONCE per update. Editing later notifies only members newly
-- tagged, so fixing a typo notifies nobody, and removing then re-adding a tag
-- does not ping them again.

-- ── daily_updates ───────────────────────────────────────────────────────────
create table public.daily_updates (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  report_date date not null,
  -- The first submission. Never moves, so "Submitted at 9:42 AM" stays true.
  submitted_at timestamptz not null default now(),
  -- Set when the update is changed after it was submitted; null = as submitted.
  edited_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint daily_updates_one_per_member_per_day
    unique (workspace_id, user_id, report_date)
);

-- "Who reported on this day?" (the page) and "which updates were submitted in
-- this window?" (the Daily Report).
create index daily_updates_workspace_date_idx
  on public.daily_updates (workspace_id, report_date);
create index daily_updates_workspace_submitted_idx
  on public.daily_updates (workspace_id, submitted_at);

create trigger trg_daily_updates_updated_at
  before update on public.daily_updates
  for each row execute function public.set_updated_at();

-- ── daily_update_items ──────────────────────────────────────────────────────
-- workspace_id is denormalised only so RLS and the realtime filter can use it (a
-- realtime filter can only name a column of the table itself); the RPC is the
-- sole writer and always copies it from the update.
create table public.daily_update_items (
  id uuid primary key default gen_random_uuid(),
  daily_update_id uuid not null references public.daily_updates(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  item_type text not null check (item_type in ('done', 'blocker', 'next')),
  content text not null check (char_length(btrim(content)) between 1 and 500),
  -- The canonical task reference: workspace_tasks.id. See the header for why
  -- this is not a foreign key.
  task_id uuid,
  position integer not null check (position >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint daily_update_items_position_unique
    unique (daily_update_id, item_type, position)
);

create index daily_update_items_update_idx
  on public.daily_update_items (daily_update_id, item_type, position);
create index daily_update_items_workspace_idx
  on public.daily_update_items (workspace_id);
create index daily_update_items_task_idx
  on public.daily_update_items (task_id) where task_id is not null;

create trigger trg_daily_update_items_updated_at
  before update on public.daily_update_items
  for each row execute function public.set_updated_at();

-- ── daily_update_item_mentions ──────────────────────────────────────────────
create table public.daily_update_item_mentions (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references public.daily_update_items(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  mentioned_user_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  constraint daily_update_item_mentions_unique unique (item_id, mentioned_user_id)
);

create index daily_update_item_mentions_workspace_idx
  on public.daily_update_item_mentions (workspace_id);
create index daily_update_item_mentions_user_idx
  on public.daily_update_item_mentions (mentioned_user_id);

-- ── RLS ─────────────────────────────────────────────────────────────────────
-- Every member of the workspace can READ every member's update (that is the
-- point of a standup page); nobody writes directly.
alter table public.daily_updates enable row level security;
alter table public.daily_update_items enable row level security;
alter table public.daily_update_item_mentions enable row level security;

create policy "daily_updates_select_member" on public.daily_updates
  for select using (public.is_workspace_member(workspace_id));
create policy "daily_update_items_select_member" on public.daily_update_items
  for select using (public.is_workspace_member(workspace_id));
create policy "daily_update_item_mentions_select_member" on public.daily_update_item_mentions
  for select using (public.is_workspace_member(workspace_id));

revoke all on public.daily_updates from public, anon, authenticated;
revoke all on public.daily_update_items from public, anon, authenticated;
revoke all on public.daily_update_item_mentions from public, anon, authenticated;
grant select on public.daily_updates to authenticated;
grant select on public.daily_update_items to authenticated;
grant select on public.daily_update_item_mentions to authenticated;

-- The page shows "Not Reported" turn into "Reported" without a refresh. Items
-- are published too: an edit rewrites them, and the page refetches on either.
alter publication supabase_realtime add table public.daily_updates;
alter publication supabase_realtime add table public.daily_update_items;

-- ── notifications ───────────────────────────────────────────────────────────
-- One new type and one new entity kind on the EXISTING table.
alter table public.notifications drop constraint if exists notifications_notification_type_check;
alter table public.notifications add constraint notifications_notification_type_check check (
  notification_type in (
    'assigned', 'reassigned', 'completed', 'reopened', 'task_unblocked',
    'goal_completed', 'invitation_accepted', 'invitation_rejected',
    'member_joined', 'member_removed', 'note_added', 'daily_report_ready',
    'timer_stopped', 'blocker_mention', 'blocker_resolved',
    'daily_update_mention'
  )
);

alter table public.notifications drop constraint if exists notifications_entity_type_check;
alter table public.notifications add constraint notifications_entity_type_check check (
  entity_type in ('task', 'goal', 'resource', 'note', 'workspace', 'daily_update')
);

-- The "only ever once per update" rule, enforced by the database rather than by
-- remembering to check: a member gets one mention notification per Daily Update
-- however many items tag them and however many times it is edited.
create unique index notifications_daily_update_mention_uniq
  on public.notifications (user_id, entity_id)
  where notification_type = 'daily_update_mention';

-- ── today, in the workspace's own time ──────────────────────────────────────
-- What "today's update" means: the calendar day in the workspace's timezone (the
-- same clock the Daily Report window is cut on), not the browser's or the
-- server's.
create or replace function public.workspace_local_date(p_workspace_id uuid)
returns date
language sql stable set search_path = public
as $$
  select (now() at time zone coalesce(nullif(w.timezone, ''), 'UTC'))::date
  from public.workspaces w
  where w.id = p_workspace_id;
$$;

grant execute on function public.workspace_local_date(uuid) to authenticated;

-- ── submit / edit ───────────────────────────────────────────────────────────
-- p_items is an array of
--   { "type": "done" | "blocker" | "next",
--     "content": "...",
--     "task_id": "<workspace_tasks.id>" | null,
--     "mentioned_user_ids": ["<user id>", ...] }
-- in display order. Submitting a day that already has an update EDITS it: the
-- items are replaced, submitted_at stays, edited_at moves. Submitting the same
-- content again changes nothing (no edit stamp, no realtime event).
create or replace function public.submit_daily_update(
  p_workspace_id uuid,
  p_report_date date,
  p_items jsonb
)
returns public.daily_updates
language plpgsql security definer set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_workspace public.workspaces%rowtype;
  v_update public.daily_updates%rowtype;
  v_existing boolean;
  v_element jsonb;
  v_type text;
  v_content text;
  v_task_text text;
  v_task_id uuid;
  v_mentions uuid[];
  v_mention uuid;
  v_mention_text text;
  v_clean jsonb := '[]'::jsonb;
  v_new_canon jsonb;
  v_old_canon jsonb;
  v_position int;
  v_item_id uuid;
  v_actor_name text;
  v_notified uuid;
  v_counts jsonb := '{"done":0,"blocker":0,"next":0}'::jsonb;
begin
  if v_user_id is null then
    raise exception 'not authenticated';
  end if;

  select * into v_workspace from public.workspaces where id = p_workspace_id;
  -- A non-member gets the same answer as a workspace that doesn't exist.
  if v_workspace.id is null or not public.is_workspace_member(p_workspace_id, v_user_id) then
    raise exception 'workspace not found';
  end if;
  if v_workspace.type = 'personal' then
    raise exception 'Daily Updates are only available in shared workspaces';
  end if;
  if p_report_date is null
     or p_report_date is distinct from public.workspace_local_date(p_workspace_id) then
    raise exception 'you can only report for today in the workspace''s timezone'
      using errcode = '22023';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' then
    raise exception 'items must be a list';
  end if;

  select * into v_update from public.daily_updates
    where workspace_id = p_workspace_id and user_id = v_user_id and report_date = p_report_date
    for update;
  v_existing := found;

  -- Validate every item before anything is written.
  for v_element in select * from jsonb_array_elements(p_items) loop
    if jsonb_typeof(v_element) <> 'object' then
      raise exception 'each item must be an object';
    end if;
    v_type := v_element ->> 'type';
    if v_type is null or v_type not in ('done', 'blocker', 'next') then
      raise exception 'item type must be done, blocker or next';
    end if;
    -- One line per item: a pasted line break becomes a space.
    v_content := btrim(regexp_replace(coalesce(v_element ->> 'content', ''), '\s*[\r\n]+\s*', ' ', 'g'));
    if v_content = '' then
      raise exception 'an item cannot be empty';
    end if;
    if char_length(v_content) > 500 then
      raise exception 'an item is too long (500 characters at most)';
    end if;
    v_counts := jsonb_set(v_counts, array[v_type], to_jsonb((v_counts ->> v_type)::int + 1));
    if (v_counts ->> v_type)::int > 20 then
      raise exception 'at most 20 items per section';
    end if;

    -- The task must be in THIS workspace. A reference this update already holds
    -- is kept even if the task has since been deleted, so editing an update
    -- never fails because of a task that is gone.
    v_task_id := null;
    v_task_text := nullif(v_element ->> 'task_id', '');
    if v_task_text is not null then
      begin
        v_task_id := v_task_text::uuid;
      exception when invalid_text_representation then
        raise exception 'invalid task reference';
      end;
      if not exists (
           select 1 from public.workspace_tasks
           where id = v_task_id and workspace_id = p_workspace_id
         )
         and not (
           v_existing and exists (
             select 1 from public.daily_update_items
             where daily_update_id = v_update.id and task_id = v_task_id
           )
         ) then
        raise exception 'a referenced task does not belong to this workspace';
      end if;
    end if;

    -- Mentions: distinct, not the author, current members only.
    v_mentions := '{}'::uuid[];
    if jsonb_typeof(coalesce(v_element -> 'mentioned_user_ids', '[]'::jsonb)) <> 'array' then
      raise exception 'mentioned_user_ids must be a list';
    end if;
    for v_mention_text in
      select jsonb_array_elements_text(coalesce(v_element -> 'mentioned_user_ids', '[]'::jsonb))
    loop
      begin
        v_mention := v_mention_text::uuid;
      exception when invalid_text_representation then
        raise exception 'invalid mention';
      end;
      if v_mention = v_user_id or v_mention = any (v_mentions) then
        continue;
      end if;
      if not public.is_workspace_member(p_workspace_id, v_mention)
         and not (
           v_existing and exists (
             select 1
             from public.daily_update_item_mentions m
             join public.daily_update_items i on i.id = m.item_id
             where i.daily_update_id = v_update.id and m.mentioned_user_id = v_mention
           )
         ) then
        raise exception 'only current workspace members can be mentioned';
      end if;
      v_mentions := v_mentions || v_mention;
    end loop;
    if coalesce(array_length(v_mentions, 1), 0) > 10 then
      raise exception 'mention at most 10 members per item';
    end if;

    v_clean := v_clean || jsonb_build_object(
      'type', v_type,
      'content', v_content,
      'task_id', v_task_id,
      'mentions', (select coalesce(jsonb_agg(u order by u), '[]'::jsonb) from unnest(v_mentions) as u)
    );
  end loop;

  if jsonb_array_length(v_clean) = 0 then
    raise exception 'add at least one item before submitting';
  end if;

  -- Canonical form: by section, then order within it -- what a re-submission is
  -- compared against.
  select jsonb_agg(e.value order by
      case e.value ->> 'type' when 'done' then 0 when 'blocker' then 1 else 2 end,
      e.ordinality)
    into v_new_canon
    from jsonb_array_elements(v_clean) with ordinality as e(value, ordinality);

  if v_existing then
    select coalesce(jsonb_agg(
             jsonb_build_object(
               'type', i.item_type,
               'content', i.content,
               'task_id', i.task_id,
               'mentions', (
                 select coalesce(jsonb_agg(m.mentioned_user_id order by m.mentioned_user_id), '[]'::jsonb)
                 from public.daily_update_item_mentions m where m.item_id = i.id
               )
             )
             order by case i.item_type when 'done' then 0 when 'blocker' then 1 else 2 end, i.position
           ), '[]'::jsonb)
      into v_old_canon
      from public.daily_update_items i
      where i.daily_update_id = v_update.id;

    if v_old_canon = v_new_canon then
      return v_update;
    end if;

    update public.daily_updates set edited_at = now()
      where id = v_update.id
      returning * into v_update;
    delete from public.daily_update_items where daily_update_id = v_update.id;
  else
    insert into public.daily_updates (workspace_id, user_id, report_date)
      values (p_workspace_id, v_user_id, p_report_date)
      returning * into v_update;
  end if;

  -- Rewrite the items in the order they were given, numbering each section.
  v_counts := '{"done":0,"blocker":0,"next":0}'::jsonb;
  for v_element in select * from jsonb_array_elements(v_clean) loop
    v_type := v_element ->> 'type';
    v_position := (v_counts ->> v_type)::int;
    v_counts := jsonb_set(v_counts, array[v_type], to_jsonb(v_position + 1));

    insert into public.daily_update_items
      (daily_update_id, workspace_id, item_type, content, task_id, position)
      values (v_update.id, p_workspace_id, v_type, v_element ->> 'content',
              nullif(v_element ->> 'task_id', '')::uuid, v_position)
      returning id into v_item_id;

    insert into public.daily_update_item_mentions (item_id, workspace_id, mentioned_user_id)
      select v_item_id, p_workspace_id, m::uuid
      from jsonb_array_elements_text(v_element -> 'mentions') as m;
  end loop;

  -- Tell each tagged member once per update. The unique index is what makes
  -- "once" true: a member already notified for this update (an earlier
  -- submission, or an earlier item in this one) is skipped.
  select coalesce(nullif(btrim(full_name), ''), email, 'Someone') into v_actor_name
    from public.profiles where id = v_user_id;
  for v_notified in
    select distinct m.mentioned_user_id
    from public.daily_update_item_mentions m
    join public.daily_update_items i on i.id = m.item_id
    where i.daily_update_id = v_update.id
      and m.mentioned_user_id <> v_user_id
      and public.is_workspace_member(p_workspace_id, m.mentioned_user_id)
  loop
    insert into public.notifications
      (user_id, workspace_id, event_id, goal_id, notification_type, entity_type, entity_id, title, body, actor_id)
    select v_notified, p_workspace_id, null, null, 'daily_update_mention', 'daily_update', v_update.id,
           coalesce(v_actor_name, 'Someone') || ' mentioned you in a Daily Update',
           (select left(i.content, 140)
              from public.daily_update_items i
              join public.daily_update_item_mentions m on m.item_id = i.id
              where i.daily_update_id = v_update.id and m.mentioned_user_id = v_notified
              order by case i.item_type when 'done' then 0 when 'blocker' then 1 else 2 end, i.position
              limit 1),
           v_user_id
    on conflict do nothing;
  end loop;

  return v_update;
end;
$$;

revoke all on function public.submit_daily_update(uuid, date, jsonb) from public, anon;
grant execute on function public.submit_daily_update(uuid, date, jsonb) to authenticated;

-- ── read one day ────────────────────────────────────────────────────────────
-- Every member's update for a day, with each item's task resolved (title,
-- state, Goal, parent) in the same trip. SECURITY INVOKER: the RLS on all the
-- tables involved is what decides what the caller sees. `task` is null when the
-- item has no reference or the task no longer exists -- `task_id` set with `task`
-- null is the "Referenced task no longer available" case.
create or replace function public.get_daily_updates(p_workspace_id uuid, p_report_date date)
returns jsonb
language plpgsql security invoker stable set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'not authenticated';
  end if;
  if not public.is_workspace_member(p_workspace_id) then
    raise exception 'workspace not found';
  end if;

  return coalesce((
    select jsonb_agg(
      jsonb_build_object(
        'id', u.id,
        'user_id', u.user_id,
        'report_date', u.report_date,
        'submitted_at', u.submitted_at,
        'edited_at', u.edited_at,
        'items', coalesce((
          select jsonb_agg(
            jsonb_build_object(
              'id', i.id,
              'type', i.item_type,
              'content', i.content,
              'position', i.position,
              'task_id', i.task_id,
              'task', case when t.id is null then null else jsonb_build_object(
                'id', t.id,
                'title', t.title,
                'status', t.status,
                'kind', case
                  when t.goal_id is null then 'task'
                  when t.parent_task_id is null then 'goal_task'
                  else 'goal_subtask' end,
                'goal_id', t.goal_id,
                'goal_name', g.name,
                'parent_task_id', t.parent_task_id,
                'parent_title', pt.title
              ) end,
              'mentioned_user_ids', coalesce((
                select jsonb_agg(m.mentioned_user_id order by m.created_at, m.mentioned_user_id)
                from public.daily_update_item_mentions m
                where m.item_id = i.id
              ), '[]'::jsonb)
            )
            order by case i.item_type when 'done' then 0 when 'blocker' then 1 else 2 end, i.position
          )
          from public.daily_update_items i
          left join public.workspace_tasks t
            on t.id = i.task_id and t.workspace_id = u.workspace_id
          left join public.goals g on g.id = t.goal_id
          left join public.workspace_tasks pt on pt.id = t.parent_task_id
          where i.daily_update_id = u.id
        ), '[]'::jsonb)
      )
      order by u.submitted_at, u.id
    )
    from public.daily_updates u
    where u.workspace_id = p_workspace_id and u.report_date = p_report_date
  ), '[]'::jsonb);
end;
$$;

revoke all on function public.get_daily_updates(uuid, date) from public, anon;
grant execute on function public.get_daily_updates(uuid, date) to authenticated;

-- ── the task picker ─────────────────────────────────────────────────────────
-- The tasks worth offering for one section, for the CALLER, from this workspace
-- only -- never the whole task table. With no search text it is what the
-- member has to do with the tasks:
--   done     completed/skipped tasks they worked on, then tasks they worked on
--            lately (time entries or their own recent activity in 14 days)
--   blocker  tasks that are blocked and theirs, then in progress and theirs,
--            then ones they worked on, then queued and theirs
--   next     queued tasks assigned to them, then in-progress ones, then the
--            rest of what they worked on lately (Goal tasks and subtasks are
--            ordinary workspace_tasks rows and so are included)
-- With search text the title match decides, any status, so a member can still
-- reach a task that is not "theirs". SECURITY INVOKER: RLS scopes it to the
-- caller's workspaces; the explicit check just gives a clean error.
create or replace function public.daily_update_task_candidates(
  p_workspace_id uuid,
  p_item_type text,
  p_query text default '',
  p_limit int default 12
)
returns table (
  task_id uuid,
  title text,
  status text,
  kind text,
  goal_id uuid,
  goal_name text,
  parent_task_id uuid,
  parent_title text,
  assigned_to uuid,
  reason text
)
language plpgsql security invoker stable set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_query text := btrim(coalesce(p_query, ''));
  v_pattern text;
  v_limit int := least(greatest(coalesce(p_limit, 12), 1), 30);
begin
  if v_user_id is null then
    raise exception 'not authenticated';
  end if;
  if not public.is_workspace_member(p_workspace_id, v_user_id) then
    raise exception 'workspace not found';
  end if;
  if p_item_type is null or p_item_type not in ('done', 'blocker', 'next') then
    raise exception 'item type must be done, blocker or next';
  end if;
  v_pattern := '%' || replace(replace(replace(v_query, '\', '\\'), '%', '\%'), '_', '\_') || '%';

  return query
  with worked as (
    select w.task_id, max(w.seen_at) as last_at
    from (
      select te.task_id, coalesce(te.ended_at, te.started_at) as seen_at
      from public.task_time_entries te
      where te.user_id = v_user_id
        and te.workspace_id = p_workspace_id
        and te.task_kind = 'workspace'
        and te.started_at > now() - interval '14 days'
      union all
      select ev.task_id, ev.created_at
      from public.task_events ev
      where ev.workspace_id = p_workspace_id
        and ev.actor_id = v_user_id
        and ev.task_id is not null
        and ev.created_at > now() - interval '14 days'
        and ev.event_type in (
          'started', 'resumed', 'paused', 'completed', 'skipped', 'reopened',
          'progress_changed', 'task_blocker_added', 'task_blocker_resolved',
          'note_added', 'edited'
        )
    ) w
    group by w.task_id
  ),
  candidates as (
    select
      t.id, t.title, t.status, t.goal_id, t.parent_task_id, t.assigned_to,
      g.name as goal_name, pt.title as parent_title,
      (t.assigned_to = v_user_id) as mine,
      (wk.task_id is not null) as worked_lately,
      wk.last_at,
      t.updated_at
    from public.workspace_tasks t
    left join public.goals g on g.id = t.goal_id
    left join public.workspace_tasks pt on pt.id = t.parent_task_id
    left join worked wk on wk.task_id = t.id
    where t.workspace_id = p_workspace_id
  ),
  ranked as (
    select
      c.*,
      case
        when v_query <> '' then
          case
            when lower(c.title) = lower(v_query) then 0
            when c.title ilike (replace(replace(replace(v_query, '\', '\\'), '%', '\%'), '_', '\_') || '%') then 1
            else 2
          end
        when p_item_type = 'done' then
          case
            when c.status in ('completed', 'skipped') and (c.mine or c.worked_lately) then 0
            when c.worked_lately then 1
            else null
          end
        when p_item_type = 'blocker' then
          case
            when c.mine and c.status = 'blocked' then 0
            when c.mine and c.status in ('working', 'paused') then 1
            when c.worked_lately and c.status not in ('completed', 'skipped') then 2
            when c.mine and c.status = 'queued' then 3
            else null
          end
        else
          case
            when c.mine and c.status = 'queued' then 0
            when c.mine and c.status in ('working', 'paused', 'blocked') then 1
            when c.worked_lately and c.status not in ('completed', 'skipped') then 2
            else null
          end
      end as rnk,
      case
        when v_query <> '' then 'match'
        when p_item_type = 'done' and c.status in ('completed', 'skipped') then 'completed'
        when c.status = 'blocked' then 'blocked'
        when c.status in ('working', 'paused') then 'in_progress'
        when c.mine then 'assigned'
        else 'worked_on'
      end as why
    from candidates c
    where (v_query = '' or c.title ilike v_pattern)
  )
  select r.id, r.title, r.status,
         case
           when r.goal_id is null then 'task'
           when r.parent_task_id is null then 'goal_task'
           else 'goal_subtask' end,
         r.goal_id, r.goal_name, r.parent_task_id, r.parent_title, r.assigned_to, r.why
  from ranked r
  where r.rnk is not null
  order by r.rnk, r.last_at desc nulls last, r.updated_at desc, r.title
  limit v_limit;
end;
$$;

revoke all on function public.daily_update_task_candidates(uuid, text, text, int) from public, anon;
grant execute on function public.daily_update_task_candidates(uuid, text, text, int) to authenticated;

-- ── the Daily Report reads Daily Updates as context ─────────────────────────
-- generate_workspace_daily_snapshot (0042) stays exactly as it was, renamed to
-- ..._base: it is the deterministic snapshot of what the system recorded and
-- nothing in it changes. The function callers already use (the cron route, the
-- manual regenerate route) becomes a thin wrapper that adds ONE more key,
-- `daily_updates`, so the existing single AI call receives it with everything
-- else and neither route needs to change.
--
-- Which updates: those first SUBMITTED inside the report window
-- [report_start, report_end) -- the same rolling window as everything else in
-- the report, so an update belongs to exactly one report. Members who are no
-- longer in the workspace are left out, and so are mentions of them.
--
-- Everything the model is later told is resolved here: the author's and
-- mentioned members' names, and each referenced task's title, parent, Goal and
-- current state. A reference to a task that no longer exists carries no task
-- fields (the member's own words are still there); the model never sees an id
-- it would have to interpret. The key is omitted when there are no updates, so
-- a snapshot without any is byte-for-byte what 0042 produced.
alter function public.generate_workspace_daily_snapshot(uuid, timestamptz, timestamptz, text)
  rename to generate_workspace_daily_snapshot_base;

revoke all on function public.generate_workspace_daily_snapshot_base(uuid, timestamptz, timestamptz, text)
  from public, anon, authenticated, service_role;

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
  v_snapshot jsonb;
  v_updates jsonb;
begin
  -- The base function performs the caller checks (service role, or a member).
  v_snapshot := public.generate_workspace_daily_snapshot_base(
    p_workspace_id, p_report_start, p_report_end, p_timezone
  );

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'user_id', u.user_id,
      'display_name', coalesce(nullif(btrim(p.full_name), ''), p.email, 'Member'),
      'report_date', u.report_date,
      'submitted_at', u.submitted_at,
      'edited_at', u.edited_at,
      'items', coalesce((
        select jsonb_agg(
          jsonb_build_object(
            'type', i.item_type,
            'content', i.content,
            'task_id', t.id,
            'task_title', t.title,
            'parent_title', pt.title,
            'goal_name', g.name,
            'task_status', t.status,
            'mentioned', coalesce((
              select jsonb_agg(
                jsonb_build_object(
                  'user_id', m.mentioned_user_id,
                  'display_name', coalesce(nullif(btrim(mp.full_name), ''), mp.email, 'Member')
                )
                order by m.created_at, m.mentioned_user_id
              )
              from public.daily_update_item_mentions m
              join public.profiles mp on mp.id = m.mentioned_user_id
              where m.item_id = i.id
                and exists (
                  select 1 from public.workspace_members wm
                  where wm.workspace_id = u.workspace_id and wm.user_id = m.mentioned_user_id
                )
            ), '[]'::jsonb)
          )
          order by case i.item_type when 'done' then 0 when 'blocker' then 1 else 2 end, i.position
        )
        from public.daily_update_items i
        left join public.workspace_tasks t
          on t.id = i.task_id and t.workspace_id = u.workspace_id
        left join public.goals g on g.id = t.goal_id
        left join public.workspace_tasks pt on pt.id = t.parent_task_id
        where i.daily_update_id = u.id
      ), '[]'::jsonb)
    )
    order by u.submitted_at, u.user_id
  ), '[]'::jsonb)
  into v_updates
  from public.daily_updates u
  join public.profiles p on p.id = u.user_id
  where u.workspace_id = p_workspace_id
    and u.submitted_at >= p_report_start
    and u.submitted_at < p_report_end
    and exists (
      select 1 from public.workspace_members wm
      where wm.workspace_id = u.workspace_id and wm.user_id = u.user_id
    );

  if jsonb_array_length(v_updates) = 0 then
    return v_snapshot;
  end if;
  return v_snapshot || jsonb_build_object('daily_updates', v_updates);
end;
$$;

grant execute on function public.generate_workspace_daily_snapshot(uuid, timestamptz, timestamptz, text)
  to authenticated, service_role;
