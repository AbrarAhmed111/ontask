-- Checks for migration 20270112120000_profile_photos.sql: a photo is added,
-- listed and removed by the person it is of, and by nobody else.
begin;
grant select, insert, delete on storage.objects to authenticated;

create or replace function pg_temp.check(p_ok boolean, p_label text)
returns void language plpgsql as $$
begin
  if p_ok is not true then raise exception 'CHECK FAILED: %', p_label; end if;
end;
$$;
create or replace function pg_temp.act(p_id text)
returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_id, 'role', 'authenticated')::text, true);
end;
$$;
create or replace function pg_temp.may_add(p_name text)
returns boolean language plpgsql as $$
begin
  insert into storage.objects (bucket_id, name) values ('avatars', p_name);
  return true;
exception when insufficient_privilege then
  return false;
end;
$$;

select pg_temp.check(
  (select public and file_size_limit = 1048576 and allowed_mime_types = array['image/jpeg']
   from storage.buckets where id = 'avatars'),
  'the bucket is public, and takes small JPEGs only');

set local role authenticated;
select pg_temp.act('00000000-0000-4000-8000-00000000000a');
select pg_temp.check(pg_temp.may_add(
  '00000000-0000-4000-8000-00000000000a/11111111-1111-4111-8111-111111111111.jpg'), 'my own photo');
select pg_temp.check(not pg_temp.may_add(
  '00000000-0000-4000-8000-00000000000b/11111111-1111-4111-8111-111111111111.jpg'), 'not for somebody else');
select pg_temp.check(not pg_temp.may_add(
  '00000000-0000-4000-8000-00000000000a/page.html'), 'nothing but a photo');

select pg_temp.act('00000000-0000-4000-8000-00000000000b');
select pg_temp.check((select count(*) = 0 from storage.objects where bucket_id = 'avatars'),
  'others cannot list it');
delete from storage.objects where bucket_id = 'avatars';
select pg_temp.act('00000000-0000-4000-8000-00000000000a');
select pg_temp.check((select count(*) = 1 from storage.objects where bucket_id = 'avatars'),
  'nor remove it');
delete from storage.objects where bucket_id = 'avatars';
select pg_temp.check((select count(*) = 0 from storage.objects where bucket_id = 'avatars'),
  'I can');

select set_config('request.jwt.claims', '', true);
set local role anon;
select pg_temp.check(not pg_temp.may_add(
  '00000000-0000-4000-8000-00000000000a/22222222-2222-4222-8222-222222222222.jpg'), 'nobody without an account');
rollback;
