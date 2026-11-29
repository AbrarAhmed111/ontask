-- Phase 12 — Workspace slugs
-- Run this once in Supabase Dashboard → SQL Editor, after 0001-0018.
--
-- /workspaces/[workspaceId] currently puts the workspace's raw uuid in the
-- URL bar (and therefore in browser history, shared links, referrer
-- headers, etc). This adds a `slug` column -- a short, URL-safe, human
-- readable identifier auto-generated from the workspace's name -- and the
-- app now routes on /workspaces/[slug] instead. The uuid `id` column is
-- unchanged and still the primary key every other table's workspace_id FK
-- points at -- slug is purely a lookup key for the URL, resolved to the
-- real id once, in useWorkspace.ts, before anything else queries by it.
--
-- Slugs are never regenerated on rename, so a workspace's URL stays stable
-- even after the owner changes its display name.

alter table public.workspaces add column if not exists slug text;

-- Lowercases, replaces every run of non alphanumeric characters with a
-- single hyphen, and trims leading/trailing hyphens -- "Ali's Team!!" ->
-- "ali-s-team". Falls back to 'workspace' for a name that yields nothing
-- usable (all-punctuation, empty, etc), since slug can never be empty.
create or replace function public.slugify(input text)
returns text
language sql
immutable
as $$
  select coalesce(
    nullif(trim(both '-' from regexp_replace(lower(coalesce(input, '')), '[^a-z0-9]+', '-', 'g')), ''),
    'workspace'
  );
$$;

-- security definer (and set_search_path) so the uniqueness check sees every
-- workspace's slug, not just the ones the calling user's RLS grants would
-- otherwise let them select -- without that, two different users' workspaces
-- could collide on the same slug.
create or replace function public.generate_unique_workspace_slug(p_name text)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  base text := public.slugify(p_name);
  candidate text := base;
  suffix int := 1;
begin
  while exists (select 1 from public.workspaces where slug = candidate) loop
    suffix := suffix + 1;
    candidate := base || '-' || suffix;
  end loop;
  return candidate;
end;
$$;

-- Backfill existing rows before slug is made required -- oldest first, so
-- pre-existing workspaces keep the bare "name" slug and any true duplicates
-- (created before this migration) get the "-2", "-3", ... suffix instead.
do $$
declare
  r record;
begin
  for r in select id, name from public.workspaces where slug is null order by created_at asc loop
    update public.workspaces set slug = public.generate_unique_workspace_slug(r.name) where id = r.id;
  end loop;
end;
$$;

alter table public.workspaces alter column slug set not null;
alter table public.workspaces drop constraint if exists workspaces_slug_unique;
alter table public.workspaces add constraint workspaces_slug_unique unique (slug);
alter table public.workspaces drop constraint if exists workspaces_slug_format;
alter table public.workspaces add constraint workspaces_slug_format check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$');
create index if not exists workspaces_slug_idx on public.workspaces (slug);

-- Every future insert (via create_workspace or otherwise) gets a slug for
-- free -- no change needed to create_workspace itself.
create or replace function public.set_workspace_slug()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.slug is null or new.slug = '' then
    new.slug := public.generate_unique_workspace_slug(new.name);
  end if;
  return new;
end;
$$;

drop trigger if exists trg_workspaces_set_slug on public.workspaces;
create trigger trg_workspaces_set_slug
  before insert on public.workspaces
  for each row execute function public.set_workspace_slug();
