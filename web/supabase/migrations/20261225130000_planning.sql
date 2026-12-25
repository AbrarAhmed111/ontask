-- Planning: the board's "back to To do", My Work, time blocks, private notes,
-- templates and search (docs/superpowers/specs/2026-12-25-planning-design.md).
--
-- Time blocks and private notes belong to one person. No policy, function or
-- event here lets anyone else read one, the workspace owner included. (Realtime
-- cannot check a policy for a row that is already gone, so a deletion is
-- announced to every subscriber of the table by its random id, and nothing else.)

-- ── time blocks ─────────────────────────────────────────────────────────────
-- A stretch of one person's day, for a task or for anything else. It plans work;
-- it never starts a timer and never changes the task.
create table if not exists public.time_blocks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  task_id uuid references public.workspace_tasks(id) on delete cascade,
  title text check (title = btrim(title) and char_length(title) between 1 and 200),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint time_blocks_about_something check (task_id is not null or title is not null),
  constraint time_blocks_length check (
    ends_at - starts_at between interval '15 minutes' and interval '24 hours'
  )
);

create index if not exists time_blocks_user_day_idx on public.time_blocks (user_id, starts_at);
create index if not exists time_blocks_task_idx on public.time_blocks (task_id)
  where task_id is not null;

drop trigger if exists trg_time_blocks_updated_at on public.time_blocks;
create trigger trg_time_blocks_updated_at
  before update on public.time_blocks
  for each row execute function public.set_updated_at();

alter table public.time_blocks enable row level security;

drop policy if exists "time_blocks_select_own" on public.time_blocks;
create policy "time_blocks_select_own" on public.time_blocks
  for select using (user_id = (select auth.uid()));

-- The subquery reads workspace_tasks through its own policy: a task the caller
-- cannot see cannot be planned.
drop policy if exists "time_blocks_insert_own" on public.time_blocks;
create policy "time_blocks_insert_own" on public.time_blocks
  for insert with check (
    user_id = (select auth.uid())
    and (task_id is null or exists (
      select 1 from public.workspace_tasks t where t.id = task_id
    ))
  );

drop policy if exists "time_blocks_update_own" on public.time_blocks;
create policy "time_blocks_update_own" on public.time_blocks
  for update using (user_id = (select auth.uid()));

drop policy if exists "time_blocks_delete_own" on public.time_blocks;
create policy "time_blocks_delete_own" on public.time_blocks
  for delete using (user_id = (select auth.uid()));

revoke all on public.time_blocks from anon, authenticated;
grant select, delete on public.time_blocks to authenticated;
grant insert (id, task_id, title, starts_at, ends_at) on public.time_blocks to authenticated;
grant update (title, starts_at, ends_at) on public.time_blocks to authenticated;

-- ── private notes ───────────────────────────────────────────────────────────
-- Kept apart from task_notes on purpose: a "private" flag there would be one
-- forgotten filter away from showing them to the team.
create table if not exists public.private_notes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  -- Null for a note of its own, shown on Today.
  task_id uuid references public.workspace_tasks(id) on delete cascade,
  content text not null check (
    char_length(btrim(content)) > 0 and char_length(content) <= 10000
  ),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists private_notes_user_task_idx on public.private_notes (user_id, task_id);
create index if not exists private_notes_task_idx on public.private_notes (task_id)
  where task_id is not null;

drop trigger if exists trg_private_notes_updated_at on public.private_notes;
create trigger trg_private_notes_updated_at
  before update on public.private_notes
  for each row execute function public.set_updated_at();

alter table public.private_notes enable row level security;

drop policy if exists "private_notes_select_own" on public.private_notes;
create policy "private_notes_select_own" on public.private_notes
  for select using (user_id = (select auth.uid()));

drop policy if exists "private_notes_insert_own" on public.private_notes;
create policy "private_notes_insert_own" on public.private_notes
  for insert with check (
    user_id = (select auth.uid())
    and (task_id is null or exists (
      select 1 from public.workspace_tasks t where t.id = task_id
    ))
  );

drop policy if exists "private_notes_update_own" on public.private_notes;
create policy "private_notes_update_own" on public.private_notes
  for update using (user_id = (select auth.uid()));

drop policy if exists "private_notes_delete_own" on public.private_notes;
create policy "private_notes_delete_own" on public.private_notes
  for delete using (user_id = (select auth.uid()));

revoke all on public.private_notes from anon, authenticated;
grant select, delete on public.private_notes to authenticated;
grant insert (id, task_id, content) on public.private_notes to authenticated;
grant update (content) on public.private_notes to authenticated;

-- ── what finishing and leaving do to them ───────────────────────────────────
-- Finishing your part of a task frees the time you had set aside for it. What
-- has already started stays, as a record of the day.
create or replace function public.free_time_blocks_of_finished_part()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  delete from public.time_blocks
  where task_id = new.task_id and user_id = new.user_id and starts_at > now();
  return null;
end;
$$;

drop trigger if exists trg_task_collaborators_free_time_blocks on public.task_collaborators;
create trigger trg_task_collaborators_free_time_blocks
  after insert or update of participation_status on public.task_collaborators
  for each row when (new.participation_status in ('completed', 'skipped'))
  execute function public.free_time_blocks_of_finished_part();

-- The whole task: also for someone who planned it without being on it.
create or replace function public.free_time_blocks_of_finished_task()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  delete from public.time_blocks where task_id = new.id and starts_at > now();
  return null;
end;
$$;

drop trigger if exists trg_workspace_tasks_free_time_blocks on public.workspace_tasks;
create trigger trg_workspace_tasks_free_time_blocks
  after update of status on public.workspace_tasks
  for each row when (
    new.status in ('completed', 'skipped') and old.status not in ('completed', 'skipped')
  )
  execute function public.free_time_blocks_of_finished_task();

-- Someone who leaves (or is removed) can no longer see the tasks, so what they
-- kept about them goes too.
create or replace function public.remove_planning_of_former_member()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  delete from public.time_blocks b using public.workspace_tasks t
  where b.user_id = old.user_id and t.id = b.task_id and t.workspace_id = old.workspace_id;
  delete from public.private_notes n using public.workspace_tasks t
  where n.user_id = old.user_id and t.id = n.task_id and t.workspace_id = old.workspace_id;
  return null;
end;
$$;

drop trigger if exists trg_workspace_members_remove_planning on public.workspace_members;
create trigger trg_workspace_members_remove_planning
  after delete on public.workspace_members
  for each row execute function public.remove_planning_of_former_member();

revoke all on function public.free_time_blocks_of_finished_part() from public, anon, authenticated;
revoke all on function public.free_time_blocks_of_finished_task() from public, anon, authenticated;
revoke all on function public.remove_planning_of_former_member() from public, anon, authenticated;

-- ── back to To do ───────────────────────────────────────────────────────────
-- The board's one new move: the caller's part of a started task goes back to the
-- queue. Their timer stops and the time worked is kept. Same people as
-- pause_workspace_task, which this follows.
create or replace function public.return_workspace_task_to_queue(p_task_id uuid)
returns public.workspace_tasks
language plpgsql security definer set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_task public.workspace_tasks%rowtype;
  v_part text;
  v_open_entry public.task_time_entries%rowtype;
  v_was_running boolean;
  v_result public.workspace_tasks%rowtype;
begin
  if v_user_id is null then
    raise exception 'not authenticated';
  end if;

  select * into v_task from public.workspace_tasks where id = p_task_id for update;
  if v_task.id is null then
    raise exception 'task not found';
  end if;
  perform public.assert_workspace_task_collaborator(p_task_id, v_user_id);
  if v_task.status = 'blocked' then
    raise exception 'this task is blocked -- resolve its blocker first'
      using errcode = '55000';
  end if;

  select participation_status into v_part from public.task_collaborators
    where task_id = p_task_id and user_id = v_user_id and removed_at is null;
  if coalesce(v_part, v_task.status) in ('completed', 'skipped') then
    raise exception 'this task is finished -- continue it instead'
      using errcode = '55000';
  end if;

  select * into v_open_entry from public.task_time_entries
    where user_id = v_user_id and task_id = p_task_id and task_kind = 'workspace'
      and ended_at is null for update;
  v_was_running := found;

  perform set_config('ontask.timer_write', 'on', true);
  if v_was_running then
    update public.task_time_entries
      set ended_at = now(),
          duration_seconds = greatest(0, extract(epoch from (now() - v_open_entry.started_at))::int)
      where id = v_open_entry.id;
    update public.workspace_tasks
      set actual_seconds = actual_seconds
        + greatest(0, extract(epoch from (now() - v_open_entry.started_at))::int)
      where id = p_task_id;
  end if;

  insert into public.task_collaborators (task_id, workspace_id, user_id, participation_status)
  values (p_task_id, v_task.workspace_id, v_user_id, 'queued')
  on conflict (task_id, user_id) where removed_at is null
  do update set participation_status = 'queued', started_at = null;

  v_result := public.apply_workspace_task_status_resolution(p_task_id);

  -- Stopping a timer is what a teammate sees as "paused"; putting a task that was
  -- already paused back in the queue is not news.
  if v_was_running then
    insert into public.task_events (task_id, workspace_id, goal_id, actor_id, event_type, metadata)
      values (p_task_id, v_task.workspace_id, v_task.goal_id, v_user_id, 'paused',
        jsonb_build_object('title', v_result.title));
  end if;
  return v_result;
end;
$$;

revoke all on function public.return_workspace_task_to_queue(uuid) from public, anon;
grant execute on function public.return_workspace_task_to_queue(uuid) to authenticated;

-- ── My Work ─────────────────────────────────────────────────────────────────
create index if not exists task_collaborators_user_active_idx
  on public.task_collaborators (user_id) where removed_at is null;

-- Every open task that still waits for the caller, in every workspace they
-- belong to: their part of it is not done, or it is an unassigned task in their
-- own Personal Workspace. SECURITY INVOKER, so row-level security still decides
-- what can come back. `task` is the plain row the app already knows how to read.
create or replace function public.list_my_work()
returns table (
  task public.workspace_tasks,
  workspace_name text,
  workspace_slug text,
  workspace_type text,
  workspace_accent text,
  workspace_timezone text,
  workspace_owner_id uuid,
  goal_name text,
  parent_title text,
  subtasks integer,
  open_subtasks integer,
  waiting_on jsonb,
  people jsonb,
  labels jsonb
)
language sql stable security invoker set search_path = public
as $$
  with mine as (
    select tc.task_id
    from public.task_collaborators tc
    where tc.user_id = (select auth.uid())
      and tc.removed_at is null
      and tc.participation_status not in ('completed', 'skipped')
    union
    select t.id
    from public.workspaces w
    join public.workspace_tasks t on t.workspace_id = w.id
    where w.type = 'personal' and w.owner_id = (select auth.uid())
      and not exists (
        select 1 from public.task_collaborators tc
        where tc.task_id = t.id and tc.removed_at is null
      )
  )
  select
    t, w.name, w.slug, w.type, w.accent, w.timezone, w.owner_id,
    g.name, parent.title,
    child.total, child.open,
    coalesce((
      select jsonb_agg(jsonb_build_object('id', b.id, 'title', b.title) order by b.title)
      from public.task_dependencies d
      join public.workspace_tasks b on b.id = d.blocking_task_id
      where d.blocked_task_id = t.id and b.status not in ('completed', 'skipped')
    ), '[]'::jsonb),
    coalesce((
      select jsonb_agg(
        to_jsonb(tc) || jsonb_build_object(
          'full_name', p.full_name, 'email', p.email, 'avatar_url', p.avatar_url
        ) order by tc.created_at, tc.user_id)
      from public.task_collaborators tc
      left join public.profiles p on p.id = tc.user_id
      where tc.task_id = t.id and tc.removed_at is null
    ), '[]'::jsonb),
    coalesce((
      select jsonb_agg(to_jsonb(l) order by lower(l.name))
      from public.workspace_labels l
      where l.workspace_id = t.workspace_id and l.id = any (t.label_ids)
    ), '[]'::jsonb)
  from mine
  join public.workspace_tasks t on t.id = mine.task_id
  join public.workspaces w on w.id = t.workspace_id
  left join public.goals g on g.id = t.goal_id
  left join public.workspace_tasks parent on parent.id = t.parent_task_id
  cross join lateral (
    select count(*)::integer as total,
      (count(*) filter (where c.status not in ('completed', 'skipped')))::integer as open
    from public.workspace_tasks c
    where c.parent_task_id = t.id
  ) child
  where t.status not in ('completed', 'skipped')
    and (g.id is null or g.status = 'active')
  order by t.due_on nulls last, t.due_time nulls last, t.created_at;
$$;

revoke all on function public.list_my_work() from public, anon;
grant execute on function public.list_my_work() to authenticated;

-- The scheduled events meant for the caller, in every workspace they belong to:
-- their own personal ones, and the workspace events they are invited to. The
-- same columns as list_workspace_events, which it reads them with.
create or replace function public.list_my_events()
returns table (
  id uuid,
  workspace_id uuid,
  workspace_name text,
  workspace_slug text,
  workspace_type text,
  scope text,
  created_by uuid,
  title text,
  description text,
  starts_on date,
  start_time time,
  timezone text,
  duration_minutes integer,
  recurrence text,
  reminder_offsets integer[],
  audience text,
  audience_user_ids uuid[],
  daily_update_prompt boolean,
  status text,
  cancelled_at timestamptz,
  upcoming_occurrences timestamptz[],
  last_occurrence_at timestamptz,
  created_at timestamptz,
  updated_at timestamptz
)
language sql stable security invoker set search_path = public
as $$
  -- A personal event made in a shared workspace is in that workspace's list and
  -- in the Personal Workspace's.
  select distinct on (e.id) e.*
  from public.workspace_members m
  join public.workspaces w on w.id = m.workspace_id
  cross join lateral public.list_workspace_events(w.id) e
  where m.user_id = (select auth.uid())
    and (w.type = 'personal' or w.events_enabled)
    and e.status = 'scheduled'
    and (
      e.scope = 'personal' or e.audience = 'everyone'
      or (select auth.uid()) = any (e.audience_user_ids)
    )
  order by e.id;
$$;
revoke all on function public.list_my_events() from public, anon;
grant execute on function public.list_my_events() to authenticated;

-- ── search ──────────────────────────────────────────────────────────────────
-- Finds tasks, Goals, events and ideas by name in every workspace the caller
-- belongs to; with no query, the ones changed last. A title matches when it
-- holds every word of the query, in any order. Plain text on both sides: "%"
-- finds a percent sign. SECURITY INVOKER: a personal event stays its creator's.
create or replace function public.search_my_workspaces(
  p_query text default '', p_limit integer default 20
)
returns table (
  kind text,
  id uuid,
  title text,
  status text,
  goal_id uuid,
  goal_name text,
  workspace_id uuid,
  workspace_name text,
  workspace_slug text,
  workspace_type text,
  workspace_accent text
)
language sql stable security invoker set search_path = public
as $$
  with asked as (
    select lower(btrim(coalesce(p_query, ''))) as q,
      array_remove(regexp_split_to_array(lower(btrim(coalesce(p_query, ''))), '\s+'), '') as words
  ),
  mine as (
    select w.id, w.name, w.slug, w.type, w.accent, w.events_enabled
    from public.workspace_members m
    join public.workspaces w on w.id = m.workspace_id
    where m.user_id = (select auth.uid())
  ),
  found as (
    select 'task' as kind, t.id, t.title, t.status, t.goal_id, g.name as goal_name,
      t.workspace_id, t.updated_at, t.status in ('completed', 'skipped') as is_over
    from mine join public.workspace_tasks t on t.workspace_id = mine.id
    left join public.goals g on g.id = t.goal_id
    -- One put away with "Clear completed" is on no page a result could open.
    where t.completed_cleared_at is null
    union all
    select 'goal', g.id, g.name, g.status, g.id, null, g.workspace_id, g.updated_at,
      g.status <> 'active'
    from mine join public.goals g on g.workspace_id = mine.id
    union all
    select 'event', e.id, e.title, e.status, null, null, e.workspace_id, e.updated_at, false
    from mine join public.workspace_events e on e.workspace_id = mine.id
    where e.status = 'scheduled' and (mine.events_enabled or mine.type = 'personal')
    union all
    select 'idea', i.id, i.title, i.status, null, null, i.workspace_id, i.updated_at,
      i.status = 'completed'
    from mine join public.ideas i on i.workspace_id = mine.id
    where i.archived_at is null
  )
  select f.kind, f.id, f.title, f.status, f.goal_id, f.goal_name,
    mine.id, mine.name, mine.slug, mine.type, mine.accent
  from found f
  join mine on mine.id = f.workspace_id
  cross join asked
  where not exists (
    select 1 from unnest(asked.words) as word where strpos(lower(f.title), word) = 0
  )
  order by
    case
      when asked.q = '' then 0
      when starts_with(lower(f.title), asked.q) then 0
      when strpos(' ' || lower(f.title), ' ' || asked.q) > 0 then 1
      else 2
    end,
    case when asked.q = '' then false else f.is_over end,
    f.updated_at desc, f.id
  limit least(greatest(coalesce(p_limit, 20), 1), 20);
$$;

revoke all on function public.search_my_workspaces(text, integer) from public, anon;
grant execute on function public.search_my_workspaces(text, integer) to authenticated;

-- ── templates ───────────────────────────────────────────────────────────────
-- `content` is written only by save_as_template, from the task or Goal itself:
--   task: { description, planned_seconds, priority, label_ids,
--           reminder_offsets, due_in_days, due_time }
--   goal: { description, target_in_days,
--           tasks: [ task + { title, subtasks: [ task + { title } ] } ] }
-- A day is a number of days after creation. People, exact dates and progress are
-- left out: a template is a plan, not a record.
create table if not exists public.task_templates (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  created_by uuid references public.profiles(id) on delete set null,
  kind text not null check (kind in ('task', 'goal')),
  name text not null check (name = btrim(name) and char_length(name) between 1 and 120),
  content jsonb not null check (jsonb_typeof(content) = 'object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists task_templates_workspace_idx on public.task_templates (workspace_id);
create index if not exists task_templates_created_by_idx on public.task_templates (created_by);

drop trigger if exists trg_task_templates_updated_at on public.task_templates;
create trigger trg_task_templates_updated_at
  before update on public.task_templates
  for each row execute function public.set_updated_at();

alter table public.task_templates enable row level security;

drop policy if exists "task_templates_select_member" on public.task_templates;
create policy "task_templates_select_member" on public.task_templates
  for select using (public.is_workspace_member(workspace_id));

create or replace function public.can_manage_task_template(p_workspace_id uuid, p_created_by uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select public.is_workspace_member(p_workspace_id, auth.uid()) and (
    p_created_by = auth.uid()
    or exists (
      select 1 from public.workspaces w
      where w.id = p_workspace_id and w.owner_id = auth.uid()
    )
  );
$$;

revoke all on function public.can_manage_task_template(uuid, uuid) from public, anon;
grant execute on function public.can_manage_task_template(uuid, uuid) to authenticated;

drop policy if exists "task_templates_update_manager" on public.task_templates;
create policy "task_templates_update_manager" on public.task_templates
  for update using (public.can_manage_task_template(workspace_id, created_by));

drop policy if exists "task_templates_delete_manager" on public.task_templates;
create policy "task_templates_delete_manager" on public.task_templates
  for delete using (public.can_manage_task_template(workspace_id, created_by));

revoke all on public.task_templates from anon, authenticated;
grant select, delete on public.task_templates to authenticated;
grant update (name) on public.task_templates to authenticated;

-- What a template keeps of one task. Days count from p_from.
create or replace function public.task_template_content(p_task public.workspace_tasks, p_from date)
returns jsonb
language sql immutable
as $$
  select jsonb_build_object(
    'description', p_task.description,
    'planned_seconds', p_task.planned_seconds,
    'priority', p_task.priority,
    'label_ids', to_jsonb(p_task.label_ids),
    'reminder_offsets', to_jsonb(p_task.reminder_offsets),
    'due_in_days', greatest(p_task.due_on - p_from, 0),
    'due_time', p_task.due_time
  );
$$;

revoke all on function public.task_template_content(public.workspace_tasks, date)
  from public, anon, authenticated;

create or replace function public.save_as_template(
  p_name text, p_task_id uuid default null, p_goal_id uuid default null
)
returns public.task_templates
language plpgsql security definer set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_task public.workspace_tasks%rowtype;
  v_goal public.goals%rowtype;
  v_workspace_id uuid;
  v_timezone text;
  v_from date;
  v_content jsonb;
  v_result public.task_templates%rowtype;
begin
  if v_user_id is null then
    raise exception 'not authenticated';
  end if;
  if (p_task_id is null) = (p_goal_id is null) then
    raise exception 'choose a task or a goal' using errcode = '22023';
  end if;

  select * into v_task from public.workspace_tasks where id = p_task_id;
  select * into v_goal from public.goals where id = p_goal_id;
  v_workspace_id := coalesce(v_task.workspace_id, v_goal.workspace_id);
  -- The same answer whether it does not exist or is not theirs to see.
  if v_workspace_id is null or not public.is_workspace_member(v_workspace_id, v_user_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select timezone into v_timezone from public.workspaces where id = v_workspace_id;

  if p_task_id is not null then
    v_content := public.task_template_content(
      v_task, (v_task.created_at at time zone v_timezone)::date);
  else
    v_from := (v_goal.created_at at time zone v_timezone)::date;
    -- A repeating task that already made its next one is the same line of the
    -- plan twice; the latest stands for it.
    if (select count(*) from public.workspace_tasks t
        where t.goal_id = p_goal_id and t.recurrence_next_created_at is null) > 200 then
      raise exception 'a template can hold at most 200 tasks' using errcode = '22023';
    end if;
    v_content := jsonb_build_object(
      'description', v_goal.description,
      'target_in_days', greatest(v_goal.target_date - v_from, 0),
      'tasks', coalesce((
        select jsonb_agg(
          jsonb_build_object('title', t.title)
            || public.task_template_content(t, v_from)
            || jsonb_build_object('subtasks', coalesce((
              select jsonb_agg(
                jsonb_build_object('title', c.title) || public.task_template_content(c, v_from)
                order by c.position, c.created_at)
              from public.workspace_tasks c
              where c.parent_task_id = t.id and c.recurrence_next_created_at is null
            ), '[]'::jsonb))
          order by t.position, t.created_at)
        from public.workspace_tasks t
        where t.goal_id = p_goal_id and t.parent_task_id is null
          and t.recurrence_next_created_at is null
      ), '[]'::jsonb)
    );
  end if;

  insert into public.task_templates (workspace_id, created_by, kind, name, content)
  values (
    v_workspace_id, v_user_id,
    case when p_task_id is not null then 'task' else 'goal' end,
    btrim(left(btrim(coalesce(nullif(btrim(p_name), ''), v_task.title, v_goal.name)), 120)),
    v_content
  )
  returning * into v_result;
  return v_result;
end;
$$;

revoke all on function public.save_as_template(text, uuid, uuid) from public, anon;
grant execute on function public.save_as_template(text, uuid, uuid) to authenticated;

-- A new Goal with the template's tasks, all unassigned, counted from today on the
-- workspace's clock. (A task template needs no function: it fills in the form.)
create or replace function public.create_goal_from_template(p_template_id uuid, p_name text default null)
returns uuid
language plpgsql security definer set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_template public.task_templates%rowtype;
  v_goal_id uuid := gen_random_uuid();
  v_today date;
  v_task jsonb;
  v_parent_id uuid;
  v_defer text := coalesce(current_setting('ontask.defer_task_created_event', true), '');
begin
  if v_user_id is null then
    raise exception 'not authenticated';
  end if;
  select * into v_template from public.task_templates where id = p_template_id;
  if v_template.id is null or not public.is_workspace_member(v_template.workspace_id, v_user_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if v_template.kind <> 'goal' then
    raise exception 'this template is for a task' using errcode = '22023';
  end if;
  select (now() at time zone w.timezone)::date into v_today
    from public.workspaces w where w.id = v_template.workspace_id;

  insert into public.goals (id, workspace_id, name, description, created_by, target_date)
  values (
    v_goal_id, v_template.workspace_id,
    coalesce(nullif(btrim(p_name), ''), v_template.name),
    v_template.content ->> 'description', v_user_id,
    v_today + (v_template.content ->> 'target_in_days')::integer
  );

  -- One person made one Goal. The log says that once, not once per task, and so
  -- do Slack and the Daily Report.
  perform set_config('ontask.defer_task_created_event', 'on', true);
  for v_task in select value from jsonb_array_elements(v_template.content -> 'tasks') loop
    v_parent_id := public.insert_template_task(
      v_task, v_template.workspace_id, v_goal_id, null, v_user_id, v_today);
    perform public.insert_template_task(
      s.value, v_template.workspace_id, v_goal_id, v_parent_id, v_user_id, v_today)
    from jsonb_array_elements(v_task -> 'subtasks') with ordinality as s(value, n)
    order by s.n;
  end loop;
  perform set_config('ontask.defer_task_created_event', v_defer, true);
  return v_goal_id;
end;
$$;

create or replace function public.insert_template_task(
  p_content jsonb, p_workspace_id uuid, p_goal_id uuid, p_parent_id uuid,
  p_user_id uuid, p_today date
)
returns uuid
language sql security definer set search_path = public
as $$
  insert into public.workspace_tasks (
    workspace_id, goal_id, parent_task_id, created_by, title, description,
    planned_seconds, priority, label_ids, due_on, due_time, reminder_offsets
  )
  values (
    p_workspace_id, p_goal_id, p_parent_id, p_user_id,
    p_content ->> 'title', p_content ->> 'description',
    (p_content ->> 'planned_seconds')::integer, p_content ->> 'priority',
    -- One that was deleted since is dropped by trg_workspace_tasks_zz_plan.
    coalesce((select array_agg(v::uuid) from jsonb_array_elements_text(p_content -> 'label_ids') v), '{}'),
    p_today + (p_content ->> 'due_in_days')::integer,
    (p_content ->> 'due_time')::time,
    coalesce((select array_agg(v::integer) from jsonb_array_elements_text(p_content -> 'reminder_offsets') v), '{}')
  )
  returning id;
$$;

revoke all on function public.insert_template_task(jsonb, uuid, uuid, uuid, uuid, date)
  from public, anon, authenticated;
revoke all on function public.create_goal_from_template(uuid, text) from public, anon;
grant execute on function public.create_goal_from_template(uuid, text) to authenticated;

-- ── realtime ────────────────────────────────────────────────────────────────
alter table public.time_blocks replica identity full;
alter table public.private_notes replica identity full;
alter table public.task_templates replica identity full;

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public'
      and tablename = 'time_blocks'
  ) then
    alter publication supabase_realtime add table public.time_blocks;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public'
      and tablename = 'private_notes'
  ) then
    alter publication supabase_realtime add table public.private_notes;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public'
      and tablename = 'task_templates'
  ) then
    alter publication supabase_realtime add table public.task_templates;
  end if;
end;
$$;
