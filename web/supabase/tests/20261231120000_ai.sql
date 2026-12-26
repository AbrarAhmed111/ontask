-- Manual verification for migration 20261231120000_ai.sql.
--
--   S  settings: who changes them, and what a personal workspace starts with
--   B  the facts of a summary: what happened, how things stand, nothing private
--   C  one writer at a time, and what is written once stays
--   W  the weekly report: when, for whom, once
--   U  how often somebody may ask
--   Q  the facts of an answer: what this person may see, the best first
--   D  the facts of a project update
--
-- net.http_post is replaced for the length of this transaction.
-- Every check raises on failure (`is not true`, so a NULL fails too).

begin;
create temp table t_ids (name text primary key, id uuid);
grant select, insert, update on t_ids to public;

create or replace function pg_temp.tid(p_name text)
returns uuid language sql as $$ select id from t_ids where name = p_name $$;

create or replace function pg_temp.check(p_ok boolean, p_label text)
returns void language plpgsql as $$
begin
  if p_ok is not true then raise exception 'CHECK FAILED: %', p_label; end if;
end;
$$;

create or replace function pg_temp.act(p_name text)
returns void language plpgsql as $$
begin
  perform set_config('ontask.timer_write', '', true);
  perform set_config('ontask.skip_assignee_collaborator_sync', '', true);
  perform set_config('request.jwt.claims', json_build_object(
    'sub', pg_temp.tid(p_name), 'role', 'authenticated',
    'email', 'ai.' || p_name || '@example.com')::text, true);
  set local role authenticated;
end;
$$;

-- Back to nobody in particular: triggers check nothing, as for a webhook.
create or replace function pg_temp.system()
returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '', true);
end;
$$;

-- Fills in {name} with an id.
create or replace function pg_temp.fill(p_sql text)
returns text language plpgsql as $$
declare r record;
begin
  for r in select * from t_ids loop
    p_sql := replace(p_sql, '{' || r.name || '}', quote_literal(r.id) || '::uuid');
  end loop;
  return p_sql;
end;
$$;

-- Would this do something, for whoever is acting? Undone either way. Only a
-- refusal counts as no; for somebody outside the workspace any error does,
-- because a task they cannot see is "not found".
create or replace function pg_temp.may(p_sql text, p_outside boolean default false)
returns boolean language plpgsql as $$
declare v_count integer;
begin
  begin
    execute pg_temp.fill(p_sql);
    get diagnostics v_count = row_count;
    raise exception using errcode = 'P0999', message = v_count::text;
  exception
    when sqlstate 'P0999' then return sqlerrm::integer > 0;
    when insufficient_privilege then return false;
    when raise_exception or no_data_found or invalid_parameter_value then
      if p_outside then return false; end if;
      raise;
  end;
end;
$$;

-- Does it, and has to.
create or replace function pg_temp.does(p_sql text, p_label text)
returns void language plpgsql as $$
declare v_count integer;
begin
  execute pg_temp.fill(p_sql);
  get diagnostics v_count = row_count;
  perform pg_temp.check(v_count > 0, p_label);
end;
$$;

create table public.t_calls (url text, headers jsonb);
create or replace function net.http_post(
  url text, body jsonb default '{}', params jsonb default '{}', headers jsonb default '{}',
  timeout_milliseconds int default 5000
) returns bigint language sql as $$ insert into public.t_calls values (url, headers) returning 1::bigint $$;

-- As the site does it.
create or replace function pg_temp.site()
returns void language plpgsql as $$
begin
  perform pg_temp.system();
  set local role service_role;
end;
$$;
-- The titles in a list of facts.
create or replace function pg_temp.names(p_list jsonb)
returns text language sql as $$
  select coalesce(string_agg(coalesce(x ->> 'title', x ->> 'name'), '|' order by n), '')
  from jsonb_array_elements(p_list) with ordinality as e(x, n)
$$;
create temp table t_facts (what text primary key, f jsonb);
grant all on t_facts to public;
create or replace function pg_temp.f(p_what text)
returns jsonb language sql as $$ select f from t_facts where what = p_what $$;

do $$
declare
  v_name text;
  v_ws uuid;
  v_today date := (now() at time zone 'UTC')::date;
begin
  foreach v_name in array array['owner', 'sam', 'zed', 'out'] loop
    insert into t_ids values (v_name, gen_random_uuid());
    insert into auth.users (id, email) values (pg_temp.tid(v_name), 'ai.' || v_name || '@example.com');
    update public.profiles set full_name = initcap(v_name) || ' Doe' where id = pg_temp.tid(v_name);
  end loop;
  insert into public.workspaces (name, owner_id, timezone) values ('Acme', pg_temp.tid('owner'), 'UTC') returning id into v_ws;
  insert into t_ids values ('ws', v_ws);
  insert into t_ids select 'home', id from public.workspaces where owner_id = pg_temp.tid('sam') and type = 'personal';
  if pg_temp.tid('home') is null then
    insert into t_ids values ('home', gen_random_uuid());
    insert into public.workspaces (id, name, owner_id, type, timezone)
      values (pg_temp.tid('home'), 'Personal', pg_temp.tid('sam'), 'personal', 'UTC');
  end if;
  insert into public.workspace_members (workspace_id, user_id, role)
    select v_ws, pg_temp.tid(n), 'member' from unnest(array['sam', 'zed']) n;
  insert into t_ids select n, gen_random_uuid() from unnest(array[
    'site', 'secret', 'secret2', 'done_pr', 'g_site', 'g_secret', 'g_old', 'g_done',
    'late', 'late_time', 'soon', 'free', 'far', 'fin', 'fin_old', 'block', 'gone', 'hidden', 'mine', 'bl']) n;
  insert into public.projects (id, workspace_id, name, status, health, due_on, is_private, completed_at, created_at) values
    (pg_temp.tid('site'), v_ws, 'Website', 'active', 'at_risk', v_today + 20, false, null, now() - interval '60 days'),
    (pg_temp.tid('secret'), v_ws, 'Merger', 'active', 'off_track', v_today - 5, true, null, now()),
    (pg_temp.tid('secret2'), v_ws, 'Buyout', 'completed', null, null, true, now(), now()),
    (pg_temp.tid('done_pr'), v_ws, 'Rebrand', 'completed', null, null, false, now(), now());
  update public.projects set health = 'at_risk' where id = pg_temp.tid('site');
  update public.projects set health = 'off_track' where id = pg_temp.tid('secret');
  update public.projects set completed_at = now() - interval '1 hour' where id in (pg_temp.tid('done_pr'), pg_temp.tid('secret2'));
  insert into public.project_members (project_id, workspace_id, user_id, is_lead)
    values (pg_temp.tid('secret'), v_ws, pg_temp.tid('zed'), true);
  insert into public.goals (id, workspace_id, created_by, name, status, target_date, project_id, completed_at) values
    (pg_temp.tid('g_site'), v_ws, pg_temp.tid('owner'), 'Launch', 'active', v_today - 1, pg_temp.tid('site'), null),
    (pg_temp.tid('g_secret'), v_ws, pg_temp.tid('owner'), 'Papers', 'active', null, pg_temp.tid('secret'), null),
    (pg_temp.tid('g_old'), v_ws, pg_temp.tid('owner'), 'Old', 'archived', v_today - 9, null, null),
    (pg_temp.tid('g_done'), v_ws, pg_temp.tid('owner'), 'Hire', 'completed', null, null, now());
  update public.goals set completed_at = now() - interval '1 hour' where id = pg_temp.tid('g_done');
  insert into public.workspace_tasks (id, workspace_id, goal_id, created_by, assigned_to, title, description, status, priority, due_on, due_time, completed_at) values
    (pg_temp.tid('late'), v_ws, pg_temp.tid('g_site'), pg_temp.tid('owner'), pg_temp.tid('sam'), 'Fix the header', null, 'queued', 'low', v_today - 2, null, null),
    (pg_temp.tid('late_time'), v_ws, null, pg_temp.tid('owner'), pg_temp.tid('zed'), 'Call the bank', null, 'queued', 'urgent', v_today - 1, '08:00', null),
    (pg_temp.tid('soon'), v_ws, pg_temp.tid('g_site'), pg_temp.tid('owner'), pg_temp.tid('sam'), 'Write the copy', 'About the bakery', 'queued', null, v_today + 7, null, null),
    (pg_temp.tid('free'), v_ws, null, pg_temp.tid('owner'), null, 'Order chairs', null, 'queued', null, v_today + 1, null, null),
    (pg_temp.tid('far'), v_ws, null, pg_temp.tid('owner'), null, 'Plan the party', null, 'queued', null, v_today + 8, null, null),
    (pg_temp.tid('block'), v_ws, null, pg_temp.tid('owner'), pg_temp.tid('sam'), 'Connect payments', null, 'queued', 'high', null, null, null),
    (pg_temp.tid('gone'), v_ws, pg_temp.tid('g_old'), pg_temp.tid('owner'), pg_temp.tid('sam'), 'Forgotten', null, 'queued', null, v_today - 30, null, null),
    (pg_temp.tid('hidden'), v_ws, pg_temp.tid('g_secret'), pg_temp.tid('owner'), pg_temp.tid('zed'), 'Read the contract', null, 'queued', null, null, null, null),
    (pg_temp.tid('fin'), v_ws, pg_temp.tid('g_site'), pg_temp.tid('owner'), pg_temp.tid('sam'), 'Logo', null, 'queued', null, null, null, null),
    (pg_temp.tid('fin_old'), v_ws, null, pg_temp.tid('owner'), pg_temp.tid('sam'), 'Lease of the bakery', null, 'queued', null, null, null, null),
    (pg_temp.tid('mine'), pg_temp.tid('home'), null, pg_temp.tid('sam'), null, 'Dentist', null, 'queued', null, v_today + 1, null, null);
  update public.workspace_tasks set status = 'completed', completed_at = now() - interval '40 days' where id = pg_temp.tid('fin_old');
  update public.workspace_tasks set status = 'completed', completed_at = now() - interval '1 hour' where id = pg_temp.tid('fin');
  insert into public.task_blockers (id, task_id, workspace_id, created_by, reason)
    values (pg_temp.tid('bl'), pg_temp.tid('block'), v_ws, pg_temp.tid('sam'), 'No keys from the bank');
  insert into public.task_blocker_mentions (blocker_id, workspace_id, mentioned_user_id, added_by)
    values (pg_temp.tid('bl'), v_ws, pg_temp.tid('zed'), pg_temp.tid('sam'));
  update public.workspace_tasks set status = 'blocked' where id = pg_temp.tid('block');
  insert into public.task_events (workspace_id, task_id, actor_id, event_type)
    values (v_ws, pg_temp.tid('fin'), pg_temp.tid('sam'), 'completed');
  update public.app_cron_config set target_url = 'https://app.example.com/api/cron/daily-reports', cron_secret = 'shh';
  delete from public.notifications;
  delete from public.t_calls;
end;
$$;

-- S. Settings -----------------------------------------------------------------------
select pg_temp.check((select ai_enabled and weekly_report_enabled from public.workspaces where id = pg_temp.tid('ws')), 'S1 on for a team');
select pg_temp.check((select ai_enabled and not weekly_report_enabled from public.workspaces where id = pg_temp.tid('home')), 'S2 a person starts without the weekly report');
select pg_temp.act('sam');
select pg_temp.check(not pg_temp.may('update public.workspaces set ai_enabled = false where id = {ws}')
  and not pg_temp.may('update public.workspaces set weekly_report_enabled = false where id = {ws}'), 'S3 not for a Member');
select pg_temp.check(not pg_temp.may('update public.workspaces set weekly_report_enabled_since = now() where id = {home}'), 'S4 the date is not theirs to set');
select pg_temp.check(pg_temp.may('update public.workspaces set weekly_report_enabled = true, ai_enabled = false where id = {home}'), 'S5 their own they may');
reset role;
select pg_temp.system();
update public.workspaces set weekly_report_enabled_since = now() - interval '1 year' where id in (pg_temp.tid('ws'), pg_temp.tid('home'));
update public.workspaces set weekly_report_enabled = true where id in (pg_temp.tid('ws'), pg_temp.tid('home'));
select pg_temp.check((select weekly_report_enabled_since = now() from public.workspaces where id = pg_temp.tid('home')), 'S6 turned on: from now');
select pg_temp.check((select weekly_report_enabled_since < now() from public.workspaces where id = pg_temp.tid('ws')), 'S7 it was on already');
update public.workspaces set weekly_report_enabled = false where id = pg_temp.tid('home');

-- B. Facts of a summary --------------------------------------------------------------
select pg_temp.act('sam');
select pg_temp.check(not pg_temp.may('select public.workspace_brief_facts({ws}, current_date, current_date)')
  and not pg_temp.may('select public.claim_workspace_brief({ws}, current_date, current_date, interval ''1 hour'')')
  and not pg_temp.may('select * from public.weekly_reports_due()')
  and not pg_temp.may('select public.announce_weekly_report({ws}, current_date)')
  and not pg_temp.may('select public.call_weekly_reports_route()')
  and not pg_temp.may('insert into public.workspace_briefs (workspace_id, start_on, end_on) values ({ws}, current_date, current_date)'), 'B1 only the site gathers and writes');
select pg_temp.check((select count(*) from public.task_facts(pg_temp.tid('ws'))) = 10, 'B2 a member sees the tasks');
reset role;
select pg_temp.act('out');
select pg_temp.check((select count(*) from public.task_facts(pg_temp.tid('ws'))) = 0, 'B3 somebody else none');
reset role;
select pg_temp.site();
insert into t_facts select 'now', public.workspace_brief_facts(pg_temp.tid('ws'), (now() at time zone 'UTC')::date - 1, (now() at time zone 'UTC')::date);
insert into t_facts select 'old', public.workspace_brief_facts(pg_temp.tid('ws'), (now() at time zone 'UTC')::date - 60, (now() at time zone 'UTC')::date - 20);
insert into t_facts select 'recent', public.workspace_brief_facts(pg_temp.tid('ws'), (now() at time zone 'UTC')::date - 9, (now() at time zone 'UTC')::date - 3);
insert into t_facts select 'next', public.workspace_brief_facts(pg_temp.tid('ws'), (now() at time zone 'UTC')::date + 1, (now() at time zone 'UTC')::date + 7);
insert into t_facts select 'home', public.workspace_brief_facts(pg_temp.tid('home'), (now() at time zone 'UTC')::date, (now() at time zone 'UTC')::date);
reset role;
select pg_temp.check(pg_temp.f('now')::text !~ 'Merger|Buyout', 'B4 a private project is in no shared text');
select pg_temp.check(pg_temp.names(pg_temp.f('now') -> 'finished_tasks') = 'Logo' and (pg_temp.f('now') -> 'finished_count')::int = 1
  and pg_temp.names(pg_temp.f('now') -> 'finished_goals') = 'Hire' and pg_temp.names(pg_temp.f('now') -> 'finished_projects') = 'Rebrand', 'B5 what was finished');
select pg_temp.check(pg_temp.f('now') #>> '{finished_tasks,0,people,0}' = pg_temp.tid('sam')::text, 'B6 and by whom');
select pg_temp.check(pg_temp.names(pg_temp.f('now') #> '{state,late}') = 'Call the bank|Fix the header', 'B7 late: the important first, nothing from an archived Goal');
select pg_temp.check(pg_temp.names(pg_temp.f('now') #> '{state,soon}') = 'Order chairs|Write the copy' and (pg_temp.f('now') #> '{state,soon_count}')::int = 2, 'B8 due within seven days');
select pg_temp.check(pg_temp.names(pg_temp.f('now') #> '{state,unassigned}') = 'Order chairs', 'B9 nobody on it');
select pg_temp.check(pg_temp.names(pg_temp.f('now') #> '{state,blocked}') = 'Connect payments'
  and pg_temp.f('now') #>> '{state,blocked,0,reason}' = 'No keys from the bank'
  and pg_temp.f('now') #>> '{state,blocked,0,waiting_for,0}' = pg_temp.tid('zed')::text, 'B10 blocked, by what and by whom');
select pg_temp.check(pg_temp.names(pg_temp.f('now') #> '{state,projects}') = 'Website' and pg_temp.names(pg_temp.f('now') #> '{state,goals}') = 'Launch', 'B11 projects at risk and goals past their date');
select pg_temp.check(pg_temp.f('now') #> '{state,busy}' = '[]' and (pg_temp.f('now') -> 'active')::boolean, 'B12 nobody has too much');
select pg_temp.check(pg_temp.f('old') -> 'state' = 'null' and pg_temp.names(pg_temp.f('old') -> 'finished_tasks') = 'Lease of the bakery' and not (pg_temp.f('old') -> 'active')::boolean, 'B13 long over: only what was done');
select pg_temp.check(pg_temp.f('recent') -> 'state' <> 'null' and pg_temp.f('next') -> 'state' = 'null', 'B14 three days ago still counts, the future not');
select pg_temp.check(not (pg_temp.f('home') -> 'shared')::boolean and pg_temp.names(pg_temp.f('home') #> '{state,soon}') = 'Dentist'
  and pg_temp.f('home') #> '{state,unassigned}' = '[]', 'B15 nobody is missing from a personal one');
select pg_temp.system();
insert into public.workspace_tasks (workspace_id, created_by, assigned_to, title, due_on)
  select pg_temp.tid('ws'), pg_temp.tid('owner'), pg_temp.tid('sam'), 'More ' || n, (now() at time zone 'UTC')::date + 2 from generate_series(1, 3) n;
select pg_temp.site();
delete from t_facts where what = 'now';
insert into t_facts select 'now', public.workspace_brief_facts(pg_temp.tid('ws'), (now() at time zone 'UTC')::date - 1, (now() at time zone 'UTC')::date);
reset role;
select pg_temp.check(pg_temp.f('now') #>> '{state,busy,0,id}' = pg_temp.tid('sam')::text and (pg_temp.f('now') #> '{state,busy,0,count}')::int = 5, 'B16 five due is much');
-- Somebody who did their part has nothing left to do.
select pg_temp.system();
update public.task_collaborators set participation_status = 'completed', completed_at = now() where task_id = pg_temp.tid('late') and user_id = pg_temp.tid('sam');
select pg_temp.check((select people = '{}' from public.task_facts(pg_temp.tid('ws')) where id = pg_temp.tid('late')), 'B17 a part that is done');

-- C. One writer --------------------------------------------------------------------------
select pg_temp.site();
create or replace function pg_temp.claim(p_age interval default '2 hours')
returns boolean language sql as $$ select public.claim_workspace_brief(pg_temp.tid('ws'), '2026-03-02', '2026-03-08', p_age) $$;
select pg_temp.check(pg_temp.claim(), 'C1 the first one writes');
select pg_temp.check(not pg_temp.claim(), 'C2 the second waits');
update public.workspace_briefs set claimed_at = now() - interval '3 minutes';
select pg_temp.check(pg_temp.claim(), 'C3 unless the first one was lost');
select pg_temp.check((select attempts = 2 from public.workspace_briefs), 'C3a which is counted');
update public.workspace_briefs set claimed_at = null, generated_at = now() - interval '1 hour', source = 'rules';
select pg_temp.check(not pg_temp.claim() and pg_temp.claim('10 minutes'), 'C4 written again when old enough');
update public.workspace_briefs set claimed_at = null, generated_at = now() - interval '1 day', source = 'ai';
select pg_temp.check(not pg_temp.claim(), 'C5 what a model wrote after the end stays');
update public.workspace_briefs set generated_at = '2026-03-08 23:00Z';
select pg_temp.check(pg_temp.claim(), 'C6 but not what it wrote before the end');
reset role;
select pg_temp.act('sam');
select pg_temp.check((select count(*) = 1 from public.workspace_briefs) and not pg_temp.may('update public.workspace_briefs set brief = ''{}''')
  and not pg_temp.may('delete from public.workspace_briefs'), 'C7 members read it');
reset role;
select pg_temp.act('out');
select pg_temp.check((select count(*) = 0 from public.workspace_briefs), 'C8 others do not');
reset role;
select pg_temp.system();
delete from public.workspace_briefs;

-- W. The weekly report ---------------------------------------------------------------------
-- 2026-03-09 is a Monday. In New York (UTC-4 from March 8), 9:00 is 13:00 UTC.
insert into public.task_events (workspace_id, task_id, actor_id, event_type, created_at)
  values (pg_temp.tid('ws'), pg_temp.tid('fin'), pg_temp.tid('sam'), 'completed', '2026-03-04 12:00Z');
create or replace function pg_temp.due(p_at timestamptz)
returns text language sql as $$
  select string_agg(start_on || ' to ' || end_on, ',') from public.weekly_reports_due(p_at) where workspace_id = pg_temp.tid('ws')
$$;
update public.workspaces set weekly_report_enabled_since = '2026-01-01' where id = pg_temp.tid('ws');
select pg_temp.site();
select pg_temp.check(pg_temp.due('2026-03-09 08:59Z') is null and pg_temp.due('2026-03-09 09:00Z') = '2026-03-02 to 2026-03-08', 'W1 Monday at nine, for the week before');
select pg_temp.check(pg_temp.due('2026-03-11 08:59Z') is not null and pg_temp.due('2026-03-11 09:00Z') is null, 'W2 two days late at most');
select pg_temp.check(pg_temp.due('2026-03-16 09:00Z') is null, 'W3 not for a week without anything');
reset role;
update public.workspaces set timezone = 'America/New_York' where id = pg_temp.tid('ws');
select pg_temp.check(pg_temp.due('2026-03-09 12:59Z') is null and pg_temp.due('2026-03-09 13:00Z') is not null, 'W4 on the clock of the workspace');
update public.workspaces set timezone = 'UTC', weekly_report_enabled_since = '2026-03-09 10:00Z' where id = pg_temp.tid('ws');
select pg_temp.check(pg_temp.due('2026-03-09 11:00Z') is null, 'W5 not for the time before it was turned on');
update public.workspaces set weekly_report_enabled = false, weekly_report_enabled_since = '2026-01-01' where id = pg_temp.tid('ws');
select pg_temp.check(pg_temp.due('2026-03-09 11:00Z') is null, 'W6 nor when it is off');
update public.workspaces set weekly_report_enabled = true where id = pg_temp.tid('ws');
update public.workspaces set weekly_report_enabled_since = '2026-01-01' where id = pg_temp.tid('ws');
insert into public.workspace_briefs (workspace_id, start_on, end_on, attempts, claimed_at)
  values (pg_temp.tid('ws'), '2026-03-02', '2026-03-08', 1, '2026-03-09 09:00Z');
select pg_temp.check(pg_temp.due('2026-03-09 09:01Z') is null and pg_temp.due('2026-03-09 09:15Z') is not null, 'W7 not while it is being written');
update public.workspace_briefs set attempts = 5, claimed_at = null;
select pg_temp.check(pg_temp.due('2026-03-09 09:15Z') is null, 'W8 five tries');
update public.workspace_briefs set attempts = 0;
delete from public.notifications;
insert into public.user_notification_preferences (user_id, preference_key, enabled) values (pg_temp.tid('zed'), 'daily_reports', false);
select pg_temp.site();
select pg_temp.check(not public.announce_weekly_report(pg_temp.tid('ws'), '2026-03-02'), 'W9 nothing is announced that is not there');
update public.workspace_briefs set generated_at = now(), brief = '{"headline": "A good week."}';
select pg_temp.check(public.announce_weekly_report(pg_temp.tid('ws'), '2026-03-02') and not public.announce_weekly_report(pg_temp.tid('ws'), '2026-03-02'), 'W10 once');
select pg_temp.check(pg_temp.due('2026-03-09 09:15Z') is null, 'W11 and then it is done');
reset role;
select pg_temp.check((select count(*) = 2 and bool_and(body = 'A good week.' and metadata ->> 'week' = '2026-03-02' and entity_type = 'workspace')
  from public.notifications where notification_type = 'weekly_report_ready'), 'W12 to the members, except who turned reports off');
select pg_temp.check((select count(*) = 2 from public.alert_queue q join public.notifications n on n.id = q.notification_id
  where n.notification_type = 'weekly_report_ready' and q.channel = 'email'), 'W13 and by email if it stays unread');
delete from public.t_calls;
select public.call_weekly_reports_route();
select pg_temp.check((select url = 'https://app.example.com/api/cron/weekly-reports' and headers ->> 'x-cron-secret' = 'shh' from public.t_calls), 'W14 the site is asked');

-- U. How often ----------------------------------------------------------------------------------
select pg_temp.act('sam');
select pg_temp.check((select bool_and(public.take_ai_use(pg_temp.tid('ws'), 'suggest') = 'ok') from generate_series(1, 20)), 'U1 twenty');
select pg_temp.check(public.take_ai_use(pg_temp.tid('ws'), 'suggest') = 'limit' and public.take_ai_use(pg_temp.tid('home'), 'suggest') = 'limit', 'U2 an hour, in all workspaces together');
select pg_temp.check((select bool_and(public.take_ai_use(pg_temp.tid('ws'), 'ask') = 'ok') from generate_series(1, 40)) and public.take_ai_use(pg_temp.tid('ws'), 'ask') = 'limit', 'U3 forty questions, counted apart');
select pg_temp.check(not pg_temp.may('select 1 from public.ai_uses') and not pg_temp.may('delete from public.ai_uses'), 'U4 the count is not theirs');
reset role;
select pg_temp.act('zed');
select pg_temp.check(public.take_ai_use(pg_temp.tid('ws'), 'ask') = 'ok', 'U5 for each person');
reset role;
select pg_temp.act('out');
select pg_temp.check(not pg_temp.may('select public.take_ai_use({ws}, ''ask'')'), 'U6 members only');
reset role;
update public.ai_uses set used_at = now() - interval '61 minutes';
update public.workspaces set ai_enabled = false where id = pg_temp.tid('home');
select pg_temp.act('sam');
select pg_temp.check(public.take_ai_use(pg_temp.tid('ws'), 'ask') = 'ok', 'U7 after an hour again');
select pg_temp.check(public.take_ai_use(pg_temp.tid('home'), 'ask') = 'off', 'U8 off is off');

-- Q. The facts of an answer -------------------------------------------------------------------------
insert into t_facts select 'sam', public.ask_facts(pg_temp.tid('ws'), array['bakery'], '{}');
insert into t_facts select 'about', public.ask_facts(pg_temp.tid('ws'), '{}', array[pg_temp.tid('zed')]);
insert into t_facts select 'sam_home', public.ask_facts(pg_temp.tid('home'), '{}', '{}');
reset role;
select pg_temp.act('zed');
insert into t_facts select 'zed', public.ask_facts(pg_temp.tid('ws'), '{}', '{}');
reset role;
select pg_temp.act('out');
select pg_temp.check(public.ask_facts(pg_temp.tid('ws'), '{}', '{}') is null, 'Q1 nothing for somebody else');
reset role;
select pg_temp.check(position('Merger' in pg_temp.f('sam')::text) = 0 and position('Merger' in pg_temp.f('zed')::text) > 0, 'Q2 a private project only for those on it');
select pg_temp.check(pg_temp.names(pg_temp.f('sam') -> 'tasks') like 'Write the copy|Lease of the bakery|%', 'Q3 what the question is about comes first, also when it is long done');
select pg_temp.check(position('Lease' in pg_temp.f('zed')::text) = 0 and position('Logo' in pg_temp.f('zed')::text) > 0, 'Q4 otherwise what is open or was finished lately');
select pg_temp.check(pg_temp.names(pg_temp.f('about') -> 'tasks') like 'Call the bank|%', 'Q5 and the tasks of the person it is about');
select pg_temp.check(pg_temp.f('sam') #>> '{tasks,0,note}' = 'About the bakery' and pg_temp.f('sam') #>> '{blockers,0,reason}' = 'No keys from the bank', 'Q6 with notes and blockers');
select pg_temp.check((pg_temp.f('sam') #> '{totals,late}')::int = 2 and (pg_temp.f('sam') #> '{totals,blocked}')::int = 1
  and (pg_temp.f('sam') #> '{totals,finished_last_7_days}')::int = 1 and (pg_temp.f('sam') #> '{totals,open}')::int = 10, 'Q7 counted');
select pg_temp.check((select (p -> 'late')::int = 1 and (p -> 'open')::int = 2 from jsonb_array_elements(pg_temp.f('sam') -> 'people') p where p ->> 'name' = 'Zed Doe'), 'Q8 also for each person');
select pg_temp.check(pg_temp.names(pg_temp.f('sam_home') -> 'tasks') = 'Dentist' and pg_temp.f('sam_home') -> 'events' = '[]', 'Q9 a personal one');
select pg_temp.system();
insert into public.workspace_tasks (workspace_id, created_by, title) select pg_temp.tid('home'), pg_temp.tid('sam'), 'T' || n from generate_series(1, 125) n;
insert into public.workspace_events (workspace_id, scope, created_by, title, starts_on, start_time, timezone, recurrence, reminder_offsets, audience) values
  (pg_temp.tid('ws'), 'workspace', pg_temp.tid('owner'), 'Review', (now() at time zone 'UTC')::date + 3, '10:00', 'UTC', 'none', '{0}', 'everyone'),
  (pg_temp.tid('ws'), 'workspace', pg_temp.tid('owner'), 'Party', (now() at time zone 'UTC')::date + 30, '10:00', 'UTC', 'none', '{0}', 'everyone'),
  (pg_temp.tid('ws'), 'personal', pg_temp.tid('zed'), 'Haircut', (now() at time zone 'UTC')::date + 1, '10:00', 'UTC', 'none', '{0}', 'self');
insert into public.daily_updates (id, workspace_id, user_id, report_date) values
  (pg_temp.tid('far'), pg_temp.tid('ws'), pg_temp.tid('zed'), (now() at time zone 'UTC')::date - 1),
  (pg_temp.tid('soon'), pg_temp.tid('ws'), pg_temp.tid('zed'), (now() at time zone 'UTC')::date - 9);
insert into public.daily_update_items (daily_update_id, workspace_id, item_type, content, position) values
  (pg_temp.tid('far'), pg_temp.tid('ws'), 'done', 'Spoke to the bank', 0),
  (pg_temp.tid('soon'), pg_temp.tid('ws'), 'done', 'Long ago', 0);
delete from t_facts where what in ('sam', 'sam_home');
select pg_temp.act('sam');
insert into t_facts select 'sam', public.ask_facts(pg_temp.tid('ws'), null, null);
insert into t_facts select 'sam_home', public.ask_facts(pg_temp.tid('home'), '{}', '{}');
reset role;
select pg_temp.check(pg_temp.names(pg_temp.f('sam') -> 'events') = 'Review', 'Q10 events of the next two weeks, not somebody else''s own');
select pg_temp.check(jsonb_array_length(pg_temp.f('sam') -> 'updates') = 1 and pg_temp.f('sam') #>> '{updates,0,text}' = 'Spoke to the bank', 'Q11 the latest daily updates');
select pg_temp.check(jsonb_array_length(pg_temp.f('sam_home') -> 'tasks') = 120 and (pg_temp.f('sam_home') -> 'tasks_left_out')::int = 6, 'Q12 what does not fit is counted');
update public.workspaces set events_enabled = false where id = pg_temp.tid('ws');
select pg_temp.act('sam');
select pg_temp.check(public.ask_facts(pg_temp.tid('ws'), '{}', '{}') -> 'events' = '[]', 'Q13 no events where they are turned off');

-- D. The facts of a project update ----------------------------------------------------------------------
select pg_temp.check(public.project_update_facts(pg_temp.tid('secret')) is null, 'D1 not of a project they cannot see');
insert into t_facts select 'site', public.project_update_facts(pg_temp.tid('site'));
reset role;
select pg_temp.check(pg_temp.f('site') -> 'finished' = '["Logo"]' and pg_temp.f('site') -> 'late' = '["Fix the header"]'
  and pg_temp.f('site') -> 'soon' = '["Write the copy"]' and (pg_temp.f('site') -> 'total')::int = 3 and (pg_temp.f('site') -> 'done')::int = 1
  and not (pg_temp.f('site') -> 'has_clients')::boolean, 'D2 its own tasks');
select pg_temp.check((pg_temp.f('site') ->> 'since')::timestamptz = now() - interval '30 days', 'D3 a month at most');
select pg_temp.system();
insert into public.project_posts (project_id, workspace_id, kind, body, author_id, created_at)
  values (pg_temp.tid('site'), pg_temp.tid('ws'), 'update', 'Going well', pg_temp.tid('owner'), now());
insert into public.project_clients (project_id, workspace_id, user_id) values (pg_temp.tid('site'), pg_temp.tid('ws'), pg_temp.tid('out'));
delete from t_facts where what = 'site';
select pg_temp.act('sam');
insert into t_facts select 'site', public.project_update_facts(pg_temp.tid('site'));
reset role;
select pg_temp.check(pg_temp.f('site') -> 'finished' = '[]' and (pg_temp.f('site') -> 'has_clients')::boolean, 'D4 since the last one; and there is a client');
select pg_temp.act('out');
select pg_temp.check(public.project_update_facts(pg_temp.tid('site')) is null, 'D5 who gets no draft');
reset role;

rollback;
