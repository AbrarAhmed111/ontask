-- Search in what people wrote: messages, task notes, files and people, besides
-- the titles search_my_workspaces finds. Nothing is found that the reader could
-- not open.
create extension if not exists pg_trgm with schema extensions;

-- An index by three letters each answers "contains" without reading every row.
set search_path = public, extensions;
create index if not exists messages_body_search_idx
  on public.messages using gin (lower(body) gin_trgm_ops)
  where kind = 'text' and deleted_at is null;
create index if not exists task_notes_search_idx
  on public.task_notes using gin (lower(content) gin_trgm_ops);
create index if not exists workspace_resources_search_idx
  on public.workspace_resources using gin (lower(file_name) gin_trgm_ops);
reset search_path;

-- The text around the first word found, short enough for one line.
create or replace function public.search_excerpt(p_text text, p_word text)
returns text
language sql immutable set search_path = public
as $$
  select case when at > 40 then '…' else '' end
    || btrim(substr(clean, greatest(at - 30, 1), 120))
    || case when char_length(clean) > greatest(at - 30, 1) + 119 then '…' else '' end
  from (
    select clean, strpos(lower(clean), p_word) as at
    from (select regexp_replace(p_text, '\s+', ' ', 'g') as clean) x
  ) y;
$$;
revoke all on function public.search_excerpt(text, text) from public, anon;
grant execute on function public.search_excerpt(text, text) to authenticated;

create or replace function public.search_my_content(p_query text, p_limit integer default 12)
returns table (
  kind text, id uuid, title text, detail text, target_id uuid, project_id uuid, found_at timestamptz,
  workspace_id uuid, workspace_name text, workspace_slug text, workspace_type text, workspace_accent text
)
language sql stable security definer set search_path = public
as $$
  with asked as materialized (
    select words, words[1] as first,
      array(
        select '%' || replace(replace(replace(word, '\', '\\'), '%', '\%'), '_', '\_') || '%'
        from unnest(words) word
      ) as patterns
    from (
      select array_remove(regexp_split_to_array(lower(btrim(left(coalesce(p_query, ''), 200))), '\s+'), '') as words
    ) x
    where char_length(btrim(coalesce(p_query, ''))) >= 2
  ),
  mine as materialized (
    select w.id, w.name, w.slug, w.type, w.accent
    from public.workspace_members m join public.workspaces w on w.id = m.workspace_id
    where m.user_id = auth.uid()
  ),
  rows as (
    (select 'message' as kind, m.id, public.search_excerpt(m.body, asked.first) as title,
      m.author_name as detail, m.conversation_id as target_id, null::uuid as project_id,
      m.created_at as found_at, m.workspace_id
    from asked, public.conversation_members me
    join public.messages m on m.conversation_id = me.conversation_id
    where me.user_id = auth.uid() and m.created_at >= me.joined_at
      and m.kind = 'text' and m.deleted_at is null
      and lower(m.body) like all (asked.patterns)
      and public.is_in_conversation(me.conversation_id)
    order by m.created_at desc limit 20)
    union all
    (select 'note', n.id, public.search_excerpt(n.content, asked.first), t.title, t.id, null, n.created_at, t.workspace_id
    from asked, public.task_notes n
    join public.workspace_tasks t on t.id = n.task_id
    where t.workspace_id in (select mine.id from mine) and t.completed_cleared_at is null
      and lower(n.content) like all (asked.patterns)
    order by n.created_at desc limit 20)
    union all
    (select 'file', r.id, r.file_name, coalesce(p.name, t.title, ''), r.task_id, r.project_id, r.created_at, r.workspace_id
    from asked, public.workspace_resources r
    left join public.projects p on p.id = r.project_id
    left join public.workspace_tasks t on t.id = r.task_id
    where r.workspace_id in (select mine.id from mine)
      and (r.project_id is null or public.can_see_project(r.project_id))
      and lower(r.file_name) like all (asked.patterns)
    order by r.created_at desc limit 20)
    union all
    (select 'person', p.id, coalesce(nullif(btrim(p.full_name), ''), p.email), coalesce(wm.job_title, ''),
      p.id, null, wm.joined_at, wm.workspace_id
    from asked, public.workspace_members wm
    join public.profiles p on p.id = wm.user_id
    where wm.workspace_id in (select mine.id from mine where mine.type = 'shared')
      and wm.user_id <> auth.uid()
      and lower(coalesce(p.full_name, '') || ' ' || coalesce(p.email, '')) like all (asked.patterns)
    order by p.full_name limit 20)
  ),
  ranked as (
    select rows.*, row_number() over (partition by rows.kind order by rows.found_at desc, rows.id) as place
    from rows
  )
  select r.kind, r.id, r.title, r.detail, r.target_id, r.project_id, r.found_at,
    mine.id, mine.name, mine.slug, mine.type, mine.accent
  from ranked r join mine on mine.id = r.workspace_id
  -- A few of each kind before many of one.
  order by r.place, array_position(array['person', 'file', 'note', 'message'], r.kind), r.id
  limit least(greatest(coalesce(p_limit, 12), 1), 40);
$$;
revoke all on function public.search_my_content(text, integer) from public, anon;
grant execute on function public.search_my_content(text, integer) to authenticated;
