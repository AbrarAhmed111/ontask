// The app's database, rebuilt from its migrations inside Node: real Postgres
// (PGlite), no Docker and no hosted project. What Supabase adds is stubbed with
// just enough to run the migrations and the tests in ../tests.
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PGlite } from '@electric-sql/pglite'
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm'

const here = dirname(fileURLToPath(import.meta.url))
export const MIGRATIONS = join(here, '../migrations')
export const TESTS = join(here, '../tests')

const SUPABASE_STUBS = `
create role anon; create role authenticated; create role service_role bypassrls;
create schema auth; create schema storage; create schema cron; create schema net; create schema realtime;
create schema extensions; create extension pg_trgm with schema extensions;
grant usage on schema auth, storage, realtime to anon, authenticated, service_role;
create table auth.users (id uuid primary key default gen_random_uuid(), email text, raw_user_meta_data jsonb default '{}', raw_app_meta_data jsonb default '{}', email_confirmed_at timestamptz, created_at timestamptz default now());
create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims', true),''),'{}')::jsonb $$;
create function auth.uid() returns uuid language sql stable as $$ select nullif(auth.jwt()->>'sub','')::uuid $$;
create function auth.role() returns text language sql stable as $$ select auth.jwt()->>'role' $$;
create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid, owner_id text, metadata jsonb, created_at timestamptz default now());
alter table storage.objects enable row level security;
create function storage.foldername(name text) returns text[] language sql immutable as $$ select (string_to_array(name,'/'))[1:array_length(string_to_array(name,'/'),1)-1] $$;
create table cron.job (jobid bigserial, jobname text, schedule text, command text);
create function cron.schedule(a text, b text, c text) returns bigint language sql as $$ select 1::bigint $$;
create function cron.unschedule(a text) returns boolean language sql as $$ select true $$;
create function cron.unschedule(a bigint) returns boolean language sql as $$ select true $$;
-- Records what would have been sent, for the Slack tests.
create table net.http_capture (id bigserial, url text, body jsonb, headers jsonb);
create function net.http_post(url text, body jsonb default '{}', params jsonb default '{}', headers jsonb default '{}', timeout_milliseconds int default 5000)
returns bigint language sql security definer as $$ insert into net.http_capture (url, body, headers) values (url, body, headers) returning id $$;
grant usage on schema net to anon, authenticated, service_role;
grant all on net.http_capture to anon, authenticated, service_role;
create table realtime.messages (id uuid default gen_random_uuid(), topic text not null, extension text not null, payload jsonb, inserted_at timestamptz default now());
alter table realtime.messages enable row level security;
grant select, insert on realtime.messages to anon, authenticated, service_role;
create function realtime.topic() returns text language sql stable as $$ select nullif(current_setting('realtime.topic', true),'') $$;
create publication supabase_realtime;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
grant usage on schema public to anon, authenticated, service_role;
`

const sqlIn = folder =>
  readdirSync(folder)
    .filter(file => file.endsWith('.sql'))
    .sort()
export const testFiles = () => sqlIn(TESTS)

// Every migration, in order, as a snapshot each test can start from.
export async function buildSnapshot() {
  const db = new PGlite({ extensions: { pg_trgm } })
  await db.exec(SUPABASE_STUBS)
  for (const file of sqlIn(MIGRATIONS)) {
    const sql = readFileSync(join(MIGRATIONS, file), 'utf8').replace(
      /^create extension.*$/gim,
      '',
    )
    try {
      await db.exec(sql)
    } catch (error) {
      throw new Error(`migration ${file}: ${error.message}`)
    }
  }
  const snapshot = await db.dumpDataDir('none')
  await db.close()
  return snapshot
}

export const openSnapshot = snapshot =>
  PGlite.create({ loadDataDir: snapshot, extensions: { pg_trgm } })
