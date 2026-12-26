-- Manual verification for migration 20261230120000_alerts.sql.
--
--   P  devices: whose they are, and who can read them (nobody)
--   Q  what is queued, for whom, and when; what was turned off is not
--   C  calling the site: once per statement, and never in the way
--   S  taking for sending: once, three tries, nothing read or out of reach
--   E  emails: one per person, not too often, with links the person can open
--
-- net.http_post is replaced for the length of this transaction, so that nothing
-- is sent and the calls can be counted.
-- Every check raises on failure (`is not true`, so a NULL fails too).

begin;
create temp table t_ids (name text primary key, id uuid);
grant select, insert, update on t_ids to public;
-- Supabase grants this on a real project.
grant select, delete on storage.objects to authenticated;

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
    'email', 'al.' || p_name || '@example.com')::text, true);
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
create or replace function pg_temp.tell(p_id text, p_to text, p_type text, p_entity text default 'task', p_entity_id uuid default null)
returns void language sql as $$
  insert into public.notifications (id, user_id, workspace_id, notification_type, entity_type, entity_id, title)
    values (pg_temp.tid(p_id), pg_temp.tid(p_to), pg_temp.tid('ws'), p_type, p_entity, p_entity_id, 'About ' || p_id)
$$;
create or replace function pg_temp.waits(p_id text)
returns text language sql as $$
  select coalesce(string_agg(channel, '+' order by channel), '') from public.alert_queue where notification_id = pg_temp.tid(p_id)
$$;
create or replace function pg_temp.later()
returns void language sql as $$ update public.alert_queue set due_at = now() - interval '1 second' $$;
create temp table t_taken (what text, who text, email text, ids text, devices integer, slug text);
grant all on t_taken to public;
create or replace function pg_temp.titles(p_list jsonb)
returns text language sql as $$
  select string_agg(n ->> 'title', '|') from jsonb_array_elements(p_list) n
$$;

do $$
declare
  v_name text;
  v_ws uuid;
begin
  foreach v_name in array array['owner', 'sam', 'zed', 'cleo', 'out'] loop
    insert into t_ids values (v_name, gen_random_uuid());
    insert into auth.users (id, email) values (pg_temp.tid(v_name), 'al.' || v_name || '@example.com');
  end loop;
  insert into public.workspaces (name, owner_id) values ('Acme', pg_temp.tid('owner')) returning id into v_ws;
  insert into t_ids values ('ws', v_ws);
  insert into public.workspace_members (workspace_id, user_id, role)
    select pg_temp.tid('ws'), pg_temp.tid(n), 'member' from unnest(array['sam', 'zed']) n;
  insert into t_ids values ('pr', gen_random_uuid());
  insert into public.projects (id, workspace_id, name, created_by) values (pg_temp.tid('pr'), v_ws, 'Site', pg_temp.tid('owner'));
  insert into public.project_clients (project_id, workspace_id, user_id) values (pg_temp.tid('pr'), v_ws, pg_temp.tid('cleo'));
  insert into t_ids select 'n' || n, gen_random_uuid() from generate_series(1, 30) n;
  update public.app_cron_config set target_url = 'https://app.example.com/api/cron/daily-reports', cron_secret = 'shh';
  delete from public.notifications;
  delete from public.t_calls;
end;
$$;

-- P. Devices ----------------------------------------------------------------------
select pg_temp.act('sam');
select public.save_push_subscription('https://push.example.com/sam', 'key', 'auth');
select public.save_push_subscription('https://push.example.com/sam', 'key2', 'auth2');
select pg_temp.check(not pg_temp.may('select 1 from public.push_subscriptions')
  and not pg_temp.may('insert into public.push_subscriptions (endpoint, user_id, p256dh, auth) values (''https://x'', {zed}, ''k'', ''a'')')
  and not pg_temp.may('delete from public.push_subscriptions')
  and not pg_temp.may('select 1 from public.alert_queue') and not pg_temp.may('select 1 from public.alert_emails')
  and not pg_temp.may('select * from public.claim_push_alerts()') and not pg_temp.may('select * from public.claim_email_alerts()')
  and not pg_temp.may('select public.finish_alerts(''push'', array[{n1}])')
  and not pg_temp.may('select public.call_alerts_route()') and not pg_temp.may('select public.drop_useless_alerts()'), 'P1 nobody reads devices or the queue, or sends');
do $$
begin
  perform public.save_push_subscription('http://push.example.com/x', 'key', 'auth');
  raise exception 'CHECK FAILED: P2 an address is https';
exception when check_violation then null; end;
$$;
reset role;
select pg_temp.check((select count(*) = 1 and min(p256dh) = 'key2' from public.push_subscriptions), 'P3 saved again, it is one device with the new keys');
select pg_temp.act('zed');
select public.remove_push_subscription('https://push.example.com/sam');
reset role;
select pg_temp.check((select count(*) = 1 from public.push_subscriptions), 'P4 nobody removes the device of somebody else');
select pg_temp.act('zed');
select public.save_push_subscription('https://push.example.com/shared', 'key', 'auth');
reset role;
select pg_temp.act('sam');
select public.save_push_subscription('https://push.example.com/shared', 'key', 'auth');
reset role;
select pg_temp.check((select user_id = pg_temp.tid('sam') from public.push_subscriptions where endpoint like '%shared'), 'P5 a shared device belongs to who signed in last');
select pg_temp.act('sam');
select public.remove_push_subscription('https://push.example.com/shared');
select public.save_push_subscription('https://push.example.com/old' || n, 'key', 'auth') from generate_series(1, 25) n;
reset role;
select pg_temp.check((select count(*) = 20 from public.push_subscriptions where user_id = pg_temp.tid('sam')), 'P6 up to twenty devices');
delete from public.push_subscriptions where endpoint <> 'https://push.example.com/sam';
insert into public.push_subscriptions (endpoint, user_id, p256dh, auth)
  values ('https://push.example.com/sam', pg_temp.tid('sam'), 'key2', 'auth2') on conflict do nothing;
set local role anon;
select pg_temp.check(not pg_temp.may('select public.save_push_subscription(''https://x'', ''k'', ''a'')')
  and not pg_temp.may('select public.remove_push_subscription(''https://x'')')
  and not pg_temp.may('select * from public.claim_push_alerts()') and not pg_temp.may('select * from public.claim_email_alerts()'), 'P7 a visitor is refused');
reset role;

-- Q. What is queued -----------------------------------------------------------------
select pg_temp.system();
select pg_temp.tell('n1', 'sam', 'assigned');
select pg_temp.check(pg_temp.waits('n1') = 'email+push', 'Q1 work for somebody: both');
select pg_temp.check((select due_at <= now() from public.alert_queue where notification_id = pg_temp.tid('n1') and channel = 'push')
  and (select due_at = now() + interval '15 minutes' from public.alert_queue where notification_id = pg_temp.tid('n1') and channel = 'email'), 'Q2 the push now, the email later');
select pg_temp.tell('n2', 'sam', 'completed');
select pg_temp.check(pg_temp.waits('n2') = 'push', 'Q3 what others finished is no email');
select pg_temp.tell('n3', 'zed', 'assigned');
select pg_temp.check(pg_temp.waits('n3') = 'email', 'Q4 no push without a device');
insert into public.notifications (id, user_id, workspace_id, notification_type, entity_type, title, read_at)
  values (pg_temp.tid('n4'), pg_temp.tid('sam'), pg_temp.tid('ws'), 'assigned', 'task', 'Read', now());
select pg_temp.check(pg_temp.waits('n4') = '', 'Q5 already read: nothing');
select pg_temp.act('zed');
select pg_temp.does('insert into public.user_notification_preferences (user_id, preference_key, enabled) values ({zed}, ''email'', false)', 'Q6 emails can be turned off');
reset role;
select pg_temp.check(pg_temp.waits('n3') = '', 'Q7 with what was waiting');
select pg_temp.system();
select pg_temp.tell('n5', 'zed', 'assigned');
select pg_temp.check(pg_temp.waits('n5') = '' and exists (select 1 from public.notifications where id = pg_temp.tid('n5')), 'Q8 and later only the bell has it');
update public.user_notification_preferences set enabled = true where user_id = pg_temp.tid('zed') and preference_key = 'email';
select pg_temp.tell('n6', 'zed', 'assigned');
select pg_temp.check(pg_temp.waits('n6') = 'email', 'Q9 until they are on again');
insert into public.user_notification_preferences (user_id, preference_key, enabled) values (pg_temp.tid('sam'), 'task_assigned', false);
select pg_temp.tell('n7', 'sam', 'assigned');
select pg_temp.check(pg_temp.waits('n7') = '', 'Q10 a kind that is off is sent nowhere');
delete from public.user_notification_preferences where user_id = pg_temp.tid('sam');
insert into public.user_notification_preferences (user_id, preference_key, enabled) values (pg_temp.tid('sam'), 'browser', false);
select pg_temp.tell('n25', 'sam', 'assigned');
select pg_temp.check(pg_temp.waits('n25') = 'email+push', 'Q12 popups off is not emails off');
insert into public.user_notification_preferences (user_id, preference_key, enabled) values (pg_temp.tid('sam'), 'email', true);
select pg_temp.check(pg_temp.waits('n25') = 'email+push', 'Q13 turning emails on loses nothing');
update public.user_notification_preferences set enabled = false where user_id = pg_temp.tid('sam') and preference_key = 'email';
select pg_temp.check(pg_temp.waits('n25') = 'push', 'Q14 turning them off leaves the push');
delete from public.user_notification_preferences where user_id = pg_temp.tid('sam');
delete from public.notifications where id = pg_temp.tid('n6');
select pg_temp.check(pg_temp.waits('n6') = '', 'Q11 taken back from the bell: not sent');

-- C. Calling the site -----------------------------------------------------------------
delete from public.t_calls;
insert into public.notifications (user_id, workspace_id, notification_type, entity_type, title)
  select pg_temp.tid('sam'), pg_temp.tid('ws'), 'assigned', 'task', 'Many' from generate_series(1, 5);
select pg_temp.check((select count(*) = 1 and min(url) = 'https://app.example.com/api/cron/alerts' and min(headers ->> 'x-cron-secret') = 'shh' from public.t_calls), 'C1 one call for all of them, to the right address');
select pg_temp.tell('n8', 'zed', 'assigned');
select pg_temp.check((select count(*) = 1 from public.t_calls), 'C2 none for an email, which waits');
update public.app_cron_config set target_url = null;
select pg_temp.tell('n9', 'sam', 'assigned');
select pg_temp.check((select count(*) = 1 from public.t_calls) and pg_temp.waits('n9') = 'email+push', 'C3 no address, no call');
update public.app_cron_config set target_url = 'https://app.example.com/api/cron/daily-reports';
create or replace function net.http_post(
  url text, body jsonb default '{}', params jsonb default '{}', headers jsonb default '{}',
  timeout_milliseconds int default 5000
) returns bigint language plpgsql as $$ begin raise exception 'down'; end $$;
select pg_temp.tell('n10', 'sam', 'assigned');
select pg_temp.check(exists (select 1 from public.notifications where id = pg_temp.tid('n10')), 'C4 a failing call keeps nobody from being told');
delete from public.notifications;

-- S. Taking for sending: push ------------------------------------------------------------
select pg_temp.tell('n11', 'sam', 'assigned');
select pg_temp.tell('n12', 'sam', 'completed');
-- Somebody else's email is due as well, and somebody else has a device.
select pg_temp.tell('n26', 'zed', 'assigned');
update public.alert_queue set due_at = now() - interval '1 second' where notification_id = pg_temp.tid('n26');
insert into public.push_subscriptions (endpoint, user_id, p256dh, auth) values ('https://push.example.com/zed', pg_temp.tid('zed'), 'k', 'a');
select pg_temp.site();
insert into t_taken select 'push1', c.notification ->> 'user_id', null, c.notification ->> 'title', jsonb_array_length(c.devices), c.notification #>> '{workspaces,slug}' from public.claim_push_alerts() c;
insert into t_taken select 'push2', null, null, c.notification ->> 'title', null, null from public.claim_push_alerts() c;
reset role;
select pg_temp.check((select string_agg(ids, '|' order by ids) = 'About n11|About n12' and bool_and(devices = 1 and who = pg_temp.tid('sam')::text) from t_taken where what = 'push1'), 'S1 what waits, with the devices of the person');
select pg_temp.check((select bool_and(t.slug = w.slug) from t_taken t, public.workspaces w where t.what = 'push1' and w.id = pg_temp.tid('ws')), 'S2 and where it leads');
select pg_temp.check(not exists (select 1 from t_taken where what = 'push2'), 'S3 taken once');
select pg_temp.site();
select public.finish_alerts('push', array[pg_temp.tid('n11')]);
reset role;
select pg_temp.check(pg_temp.waits('n11') = 'email' and pg_temp.waits('n12') = 'push', 'S4 finished: that one, and only the push');
do $$
declare v_try integer; v_count integer;
begin
  for v_try in 2..4 loop
    update public.alert_queue set due_at = now() - interval '1 second' where channel = 'push';
    select count(*) into v_count from public.claim_push_alerts();
    perform pg_temp.check(v_count = case when v_try <= 3 then 1 else 0 end, 'S5 try ' || v_try);
  end loop;
end;
$$;
select pg_temp.check(pg_temp.waits('n12') = '', 'S6 three tries, then never again');
select pg_temp.tell('n13', 'sam', 'assigned');
update public.notifications set read_at = now() where id = pg_temp.tid('n13');
select pg_temp.tell('n14', 'sam', 'assigned');
update public.notifications set created_at = now() - interval '2 hours' where id = pg_temp.tid('n14');
delete from public.push_subscriptions where user_id = pg_temp.tid('zed');
select pg_temp.check((select count(*) = 0 from public.claim_push_alerts()), 'S7 neither what was read meanwhile nor what is long past');
select pg_temp.check(pg_temp.waits('n14') = 'email', 'S8 which is still worth an email');

-- E. Emails ----------------------------------------------------------------------------------
delete from public.notifications;
select pg_temp.tell('n15', 'sam', 'assigned');
select pg_temp.tell('n16', 'sam', 'note_added');
select pg_temp.tell('n17', 'sam', 'completed');
select pg_temp.tell('n18', 'zed', 'assigned');
select pg_temp.tell('n19', 'cleo', 'project_update', 'project', pg_temp.tid('pr'));
select pg_temp.tell('n20', 'out', 'assigned');
select pg_temp.tell('n27', 'out', 'project_update', 'project', pg_temp.tid('pr'));
select pg_temp.tell('n28', 'sam', 'assigned');
update public.notifications set read_at = now() where id = pg_temp.tid('n28');
select pg_temp.check((select count(*) = 0 from public.claim_email_alerts()), 'E1 not before a quarter of an hour');
update public.alert_queue set due_at = now() - interval '1 second' where notification_id not in (pg_temp.tid('n16'), pg_temp.tid('n28'));
select pg_temp.site();
insert into t_taken select 'mail1', c.user_id::text, c.email, pg_temp.titles(c.notifications), null, c.notifications #>> '{0,workspaces,slug}' from public.claim_email_alerts() c;
insert into t_taken select 'mail2', c.user_id::text, c.email, pg_temp.titles(c.notifications), null, null from public.claim_email_alerts() c;
reset role;
select pg_temp.check((select count(*) = 3 from t_taken where what = 'mail1'), 'E2 one for each person who may still see it');
select pg_temp.check((select email = 'al.sam@example.com' and ids like '%About n15%' and ids like '%About n16%' and ids not like '%n17%' and ids not like '%n28%' from t_taken where what = 'mail1' and who = pg_temp.tid('sam')::text), 'E3 with all that waits for them, also the newest');
select pg_temp.check((select slug is null and ids = 'About n19' from t_taken where what = 'mail1' and who = pg_temp.tid('cleo')::text), 'E4 a client gets theirs, without a workspace to go to');
select pg_temp.check(not exists (select 1 from t_taken where what like 'mail%' and who = pg_temp.tid('out')::text) and pg_temp.waits('n20') = '' and pg_temp.waits('n27') = '', 'E5 nobody outside gets any');
select pg_temp.check(not exists (select 1 from t_taken where what = 'mail2'), 'E6 taken once');
-- A new one comes in while the first email is on its way.
select pg_temp.tell('n21', 'sam', 'assigned');
update public.alert_queue set due_at = now() - interval '1 second' where notification_id = pg_temp.tid('n21') and channel = 'email';
select pg_temp.check((select pg_temp.titles(c.notifications) = 'About n21' from public.claim_email_alerts() c where c.user_id = pg_temp.tid('sam')), 'E7 what is on its way is not sent a second time');
select pg_temp.site();
select public.finish_alerts('email', array[pg_temp.tid('n15'), pg_temp.tid('n16'), pg_temp.tid('n21')]);
reset role;
select pg_temp.check(pg_temp.waits('n15') = 'push' and pg_temp.waits('n16') = 'push' and pg_temp.waits('n18') = 'email', 'E8 sent: theirs is done, and only the email');
select pg_temp.tell('n22', 'sam', 'assigned');
select pg_temp.later();
select pg_temp.check((select count(*) = 0 from public.claim_email_alerts() c where c.user_id = pg_temp.tid('sam')), 'E9 not again within half an hour');
update public.alert_emails set last_sent_at = now() - interval '31 minutes' where user_id = pg_temp.tid('sam');
select pg_temp.later();
select pg_temp.check((select pg_temp.titles(c.notifications) = 'About n22' from public.claim_email_alerts() c where c.user_id = pg_temp.tid('sam')), 'E10 but after it');
-- Out of the project before the email went.
select pg_temp.tell('n23', 'cleo', 'project_update', 'project', pg_temp.tid('pr'));
delete from public.project_clients where user_id = pg_temp.tid('cleo');
select pg_temp.later();
select pg_temp.check((select count(*) = 0 from public.claim_email_alerts() c where c.user_id = pg_temp.tid('cleo')), 'E11 no longer theirs to see: not sent');
-- The account.
select pg_temp.tell('n24', 'sam', 'assigned');
select pg_temp.system();
delete from auth.users where id = pg_temp.tid('sam');
select pg_temp.check(not exists (select 1 from public.push_subscriptions) and pg_temp.waits('n24') = '' and not exists (select 1 from public.alert_emails where user_id = pg_temp.tid('sam')), 'E12 an account takes its devices along');

rollback;
