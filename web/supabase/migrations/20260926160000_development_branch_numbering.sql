-- Development Tasks: number a repeated branch name -02, -03, ... (it was -2,
-- -3). Follows 20260926150000_development_task_types.sql.
--
-- The name is still generated in the app from the type, title and assignee,
-- so two tasks with the same title for the same person would ask for the same
-- branch. The first keeps the plain name; each later one gets the next free
-- number. The app previews the same numbering (src/lib/development/
-- branchName.ts, numberedBranchName) -- this function stays the authority, and
-- branch names are still unique per workspace (task_development_branch_uniq).
-- Existing names are not renamed.

create or replace function public.claim_development_branch_name(
  p_workspace_id uuid, p_branch_name text, p_task_id uuid
)
returns text
language plpgsql stable set search_path = public
as $$
declare
  v_base text := lower(btrim(coalesce(p_branch_name, '')));
  v_name text;
  v_n integer := 1;
begin
  if char_length(v_base) < 3 or char_length(v_base) > 90
     or v_base !~ '^[a-z0-9]+([-/][a-z0-9]+)*$' then
    raise exception 'invalid branch name: use lowercase letters, numbers, "-" and "/"'
      using errcode = '22023';
  end if;

  v_name := v_base;
  while exists (
    select 1 from public.task_development
    where workspace_id = p_workspace_id
      and branch_name = v_name
      and task_id is distinct from p_task_id
  ) loop
    v_n := v_n + 1;
    v_name := v_base || '-' || lpad(v_n::text, 2, '0');
  end loop;
  return v_name;
end;
$$;

revoke all on function public.claim_development_branch_name(uuid, text, uuid)
  from public, anon, authenticated;
