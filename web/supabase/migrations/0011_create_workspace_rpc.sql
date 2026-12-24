-- Workaround for an unresolved RLS mystery on the plain INSERT path:
-- workspaces_insert_self's WITH CHECK (auth.uid() = owner_id) has been
-- verified correct byte-for-byte (text, permissive/roles, column types,
-- triggers, auth.uid()'s own definition) and rebuilt from scratch in 0010,
-- yet a real PostgREST insert with owner_id proven (via a fresh
-- supabase.auth.getUser() call immediately beforehand) to equal auth.uid()
-- still fails with "new row violates row-level security policy for table
-- workspaces". Moving creation into a SECURITY DEFINER function sidesteps
-- that check entirely (definer functions run with the owning role's
-- privileges, which bypasses RLS) while still using the caller's real
-- auth.uid() — same trusted pattern as accept_workspace_invitation (0005).
create or replace function public.create_workspace(
  p_name text, p_description text default null, p_timezone text default 'UTC'
)
returns public.workspaces
language plpgsql security definer set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_result public.workspaces%rowtype;
begin
  if v_user_id is null then
    raise exception 'not authenticated';
  end if;

  insert into public.workspaces (name, description, owner_id, timezone)
  values (p_name, p_description, v_user_id, coalesce(p_timezone, 'UTC'))
  returning * into v_result;

  return v_result;
end;
$$;

grant execute on function public.create_workspace(text, text, text) to authenticated;
