-- How often an address on the internet may ask for something, and the errors
-- people ran into, so that somebody finds out.

create table if not exists public.request_uses (
  key text not null,
  used_at timestamptz not null default now()
);
create index if not exists request_uses_idx on public.request_uses (key, used_at);
alter table public.request_uses enable row level security;
revoke all on public.request_uses from anon, authenticated;

-- True when `p_key` may go ahead, which also counts it. The server sends a hash,
-- never the address itself.
create or replace function public.take_request(p_key text, p_limit integer, p_seconds integer)
returns boolean
language plpgsql security definer set search_path = public
as $$
declare
  v_since timestamptz := now() - make_interval(secs => p_seconds);
begin
  perform pg_advisory_xact_lock(hashtextextended('request:' || p_key, 0));
  delete from public.request_uses where key = p_key and used_at < v_since;
  if (select count(*) from public.request_uses where key = p_key) >= p_limit then
    return false;
  end if;
  insert into public.request_uses (key) values (p_key);
  return true;
end;
$$;
revoke all on function public.take_request(text, integer, integer) from public, anon, authenticated;
grant execute on function public.take_request(text, integer, integer) to service_role;

-- One row for each kind of error, however often it happens.
create table if not exists public.app_errors (
  fingerprint text primary key,
  source text not null check (source in ('server', 'browser')),
  message text not null,
  place text,
  happened integer not null default 1,
  first_at timestamptz not null default now(),
  last_at timestamptz not null default now(),
  -- When somebody was last emailed about it.
  told_at timestamptz
);
create index if not exists app_errors_last_idx on public.app_errors (last_at desc);
alter table public.app_errors enable row level security;
revoke all on public.app_errors from anon, authenticated;

create or replace function public.record_app_error(p_source text, p_message text, p_place text)
returns void
language sql security definer set search_path = public
as $$
  insert into public.app_errors (fingerprint, source, message, place)
  values (md5(p_source || '|' || left(p_message, 300) || '|' || coalesce(left(p_place, 200), '')),
    p_source, left(p_message, 300), left(p_place, 200))
  on conflict (fingerprint) do update
    set happened = app_errors.happened + 1, last_at = now();
$$;
revoke all on function public.record_app_error(text, text, text) from public, anon, authenticated;
grant execute on function public.record_app_error(text, text, text) to service_role;

-- The errors to email about now: new ones, and ones still happening a day after
-- the last email. At most one email an hour.
create or replace function public.claim_app_errors()
returns setof public.app_errors
language plpgsql security definer set search_path = public
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('app_errors', 0));
  if exists (select 1 from public.app_errors where told_at > now() - interval '1 hour') then
    return;
  end if;
  return query
    update public.app_errors set told_at = now()
    where told_at is null or (told_at < now() - interval '1 day' and last_at > told_at)
    returning *;
end;
$$;
revoke all on function public.claim_app_errors() from public, anon, authenticated;
grant execute on function public.claim_app_errors() to service_role;

select cron.unschedule(jobid) from cron.job where jobname = 'forget-requests-and-errors';
select cron.schedule('forget-requests-and-errors', '41 3 * * *', $cron$
  delete from public.request_uses where used_at < now() - interval '1 day';
  delete from public.app_errors where last_at < now() - interval '30 days';
$cron$);
