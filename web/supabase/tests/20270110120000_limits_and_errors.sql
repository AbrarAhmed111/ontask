begin;
do $$
declare n int;
begin
  for i in 1..3 loop
    assert public.take_request('k', 3, 60), 'under the limit';
  end loop;
  assert not public.take_request('k', 3, 60), 'over the limit';
  assert public.take_request('other', 3, 60), 'somebody else is not affected';
  update public.request_uses set used_at = now() - interval '2 minutes' where key = 'k';
  assert public.take_request('k', 3, 60), 'free again later';

  perform public.record_app_error('server', 'boom', '/a');
  perform public.record_app_error('server', 'boom', '/a');
  perform public.record_app_error('browser', 'bang', null);
  select count(*) into n from public.claim_app_errors();
  assert n = 2, 'two kinds of error, got ' || n;
  assert (select happened from public.app_errors where message = 'boom') = 2;
  perform public.record_app_error('server', 'new one', '/a');
  assert not exists (select 1 from public.claim_app_errors()), 'one email an hour';
  update public.app_errors set told_at = now() - interval '2 hours' where told_at is not null;
  select count(*) into n from public.claim_app_errors();
  assert n = 1, 'only the new one, got ' || n;

  assert not has_function_privilege('authenticated', 'public.take_request(text, integer, integer)', 'execute');
  assert not has_function_privilege('anon', 'public.record_app_error(text, text, text)', 'execute');
  assert not has_table_privilege('authenticated', 'public.app_errors', 'select');
end;
$$;
rollback;
