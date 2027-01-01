-- Manual verification for migrations 0028-0032 (Personal Workspaces).
--
-- Same approach as 0018_daily_reports.sql: this repo has no pgTAP harness, so
-- this is a plain SQL script for the Supabase Dashboard SQL Editor. Run it
-- against a SCRATCH/STAGING project only, after applying migrations
-- 0001-0032. Every block prints a "✓" notice on success and raises on failure.
--
-- Callers are simulated by setting the `request.jwt.claims` GUC (what
-- auth.uid()/auth.jwt() read). Blocks that check RLS additionally
-- `set local role authenticated` so row-level security actually applies —
-- the SQL Editor's own role bypasses it.
--
-- If a block fails partway through, clean up manually before retrying:
--   delete from auth.users where email like '%@personalws.test';
-- (cascades through profiles -> workspaces/members/tasks/goals/invitations).

drop table if exists pg_temp._fx;
create temporary table _fx (key text primary key, value text);
grant all on _fx to public;

-- ── fixtures ────────────────────────────────────────────────────────────────
do $$
declare
  v_alice uuid := gen_random_uuid();
  v_bob uuid := gen_random_uuid();
begin
  -- handle_new_user() (0001) creates the profile; the profile trigger (0028)
  -- must then create the personal workspace on its own.
  insert into auth.users (id, email) values
    (v_alice, 'alice@personalws.test'),
    (v_bob, 'bob@personalws.test');
  insert into _fx values ('alice', v_alice::text), ('bob', v_bob::text);
  raise notice '✓ fixtures created';
end $$;

-- ── 1. a personal workspace exists automatically, with the right shape ─────
do $$
declare
  v_alice uuid := (select value::uuid from _fx where key = 'alice');
  v_ws public.workspaces;
  v_count int;
  v_members int;
begin
  select count(*) into v_count from public.workspaces
    where owner_id = v_alice and type = 'personal';
  if v_count <> 1 then
    raise exception 'expected exactly 1 personal workspace for a new user, got %', v_count;
  end if;

  select * into v_ws from public.workspaces where owner_id = v_alice and type = 'personal';
  if v_ws.slug <> 'personal-' || replace(v_alice::text, '-', '') then
    raise exception 'unexpected personal workspace slug %', v_ws.slug;
  end if;

  select count(*) into v_members from public.workspace_members where workspace_id = v_ws.id;
  if v_members <> 1 then
    raise exception 'a personal workspace should have exactly 1 member (its owner), got %', v_members;
  end if;
  if not exists (
    select 1 from public.workspace_members
    where workspace_id = v_ws.id and user_id = v_alice and role = 'owner'
  ) then
    raise exception 'the owner is not the personal workspace''s owner-member';
  end if;

  insert into _fx values ('alice_ws', v_ws.id::text);
  raise notice '✓ signup auto-provisioned a personal workspace (% member)', v_members;
end $$;

-- ── 2. exactly one per user — enforced by the database ─────────────────────
do $$
declare
  v_alice uuid := (select value::uuid from _fx where key = 'alice');
  v_raised boolean := false;
  v_again public.workspaces;
  v_first uuid := (select value::uuid from _fx where key = 'alice_ws');
begin
  begin
    insert into public.workspaces (name, owner_id, type, slug)
      values ('Second one', v_alice, 'personal', 'second-personal-attempt');
  exception when unique_violation then
    v_raised := true;
  end;
  if not v_raised then
    raise exception 'a second personal workspace for the same owner was allowed';
  end if;

  -- ensure_personal_workspace is idempotent: it returns the existing one.
  perform set_config('request.jwt.claims', json_build_object('sub', v_alice, 'role', 'authenticated')::text, true);
  select * into v_again from public.ensure_personal_workspace('Asia/Karachi');
  if v_again.id <> v_first then
    raise exception 'ensure_personal_workspace created a duplicate instead of returning the existing one';
  end if;
  raise notice '✓ one personal workspace per owner (unique index + idempotent ensure)';
end $$;

-- ── 3. no invitations, no other members, no type change ────────────────────
do $$
declare
  v_alice uuid := (select value::uuid from _fx where key = 'alice');
  v_bob uuid := (select value::uuid from _fx where key = 'bob');
  v_ws uuid := (select value::uuid from _fx where key = 'alice_ws');
  v_raised boolean;
begin
  v_raised := false;
  begin
    insert into public.workspace_invitations (workspace_id, invited_by, invited_email)
      values (v_ws, v_alice, 'bob@personalws.test');
  exception when others then
    v_raised := true;
  end;
  if not v_raised then
    raise exception 'an invitation to a personal workspace was allowed';
  end if;
  raise notice '✓ invitations to a personal workspace are rejected';

  v_raised := false;
  begin
    insert into public.workspace_members (workspace_id, user_id, role)
      values (v_ws, v_bob, 'member');
  exception when others then
    v_raised := true;
  end;
  if not v_raised then
    raise exception 'a second member was added to a personal workspace';
  end if;
  raise notice '✓ other members cannot be added to a personal workspace';

  v_raised := false;
  begin
    update public.workspaces set type = 'shared' where id = v_ws;
  exception when others then
    v_raised := true;
  end;
  if not v_raised then
    raise exception 'a personal workspace was converted to shared';
  end if;
  raise notice '✓ workspace type is immutable';
end $$;

-- ── 4. privacy + no abandoning/deleting via the API (RLS) ──────────────────
do $$
declare
  v_alice uuid := (select value::uuid from _fx where key = 'alice');
  v_bob uuid := (select value::uuid from _fx where key = 'bob');
  v_ws uuid := (select value::uuid from _fx where key = 'alice_ws');
  v_seen int;
  v_deleted int;
begin
  -- Bob cannot see Alice's personal workspace, her membership rows, or find it
  -- by its slug.
  perform set_config('request.jwt.claims', json_build_object('sub', v_bob, 'role', 'authenticated')::text, true);
  set local role authenticated;
  select count(*) into v_seen from public.workspaces where id = v_ws;
  if v_seen <> 0 then
    raise exception 'another user can see a personal workspace';
  end if;
  select count(*) into v_seen from public.workspace_members where workspace_id = v_ws;
  if v_seen <> 0 then
    raise exception 'another user can see a personal workspace''s members';
  end if;
  select count(*) into v_seen from public.workspaces
    where slug = 'personal-' || replace(v_alice::text, '-', '');
  if v_seen <> 0 then
    raise exception 'another user can look a personal workspace up by slug';
  end if;
  select count(*) into v_seen from public.workspaces where type = 'personal';
  if v_seen <> 1 then
    raise exception 'a user should see exactly their own personal workspace, saw %', v_seen;
  end if;
  reset role;
  raise notice '✓ a personal workspace is invisible to other users';

  -- Alice sees hers, but cannot delete it or leave it.
  perform set_config('request.jwt.claims', json_build_object('sub', v_alice, 'role', 'authenticated')::text, true);
  set local role authenticated;
  select count(*) into v_seen from public.workspaces where id = v_ws;
  if v_seen <> 1 then
    raise exception 'the owner cannot see their own personal workspace';
  end if;
  delete from public.workspace_members where workspace_id = v_ws and user_id = v_alice;
  get diagnostics v_deleted = row_count;
  if v_deleted <> 0 then
    raise exception 'the owner was able to leave their own personal workspace';
  end if;
  delete from public.workspaces where id = v_ws;
  get diagnostics v_deleted = row_count;
  if v_deleted <> 0 then
    raise exception 'a personal workspace was deletable through the API';
  end if;
  reset role;
  raise notice '✓ the owner can see, but not delete or leave, their personal workspace';
end $$;

-- ── 5. the reserved URL slug can never belong to a shared workspace ────────
do $$
declare
  v_alice uuid := (select value::uuid from _fx where key = 'alice');
  v_shared public.workspaces;
  v_raised boolean := false;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', v_alice, 'role', 'authenticated')::text, true);
  select * into v_shared from public.create_workspace('Personal Workspace', null, 'UTC');
  if v_shared.slug = 'personal-workspace' or v_shared.slug <> 'personal-workspace-2' then
    raise exception 'a shared workspace named "Personal Workspace" got slug %', v_shared.slug;
  end if;
  if v_shared.type <> 'shared' then
    raise exception 'create_workspace made a % workspace', v_shared.type;
  end if;
  insert into _fx values ('alice_shared', v_shared.id::text);

  begin
    insert into public.workspaces (name, owner_id, type, slug)
      values ('Sneaky', v_alice, 'shared', 'personal-workspace');
  exception when check_violation then
    v_raised := true;
  end;
  if not v_raised then
    raise exception 'a shared workspace was allowed to take the reserved slug';
  end if;
  raise notice '✓ shared workspaces can never take the personal-workspace slug (got %)', v_shared.slug;
end $$;

-- ── 6. onboarding state + invitations for the sign-in redirect ─────────────
do $$
declare
  v_alice uuid := (select value::uuid from _fx where key = 'alice');
  v_bob uuid := (select value::uuid from _fx where key = 'bob');
  v_shared uuid := (select value::uuid from _fx where key = 'alice_shared');
  v_state record;
  v_inv record;
  v_n int;
begin
  -- A new user has not seen the welcome and has no invitations.
  perform set_config('request.jwt.claims', json_build_object('sub', v_bob, 'role', 'authenticated', 'email', 'bob@personalws.test')::text, true);
  select * into v_state from public.get_post_login_state();
  if v_state.personal_welcome_seen or v_state.pending_invitation_count <> 0 then
    raise exception 'unexpected state for a brand-new user: % / %', v_state.personal_welcome_seen, v_state.pending_invitation_count;
  end if;

  -- Alice (owner of a shared workspace) invites Bob by email.
  insert into public.workspace_invitations (workspace_id, invited_by, invited_email)
    values (v_shared, v_alice, 'bob@personalws.test');

  select * into v_state from public.get_post_login_state();
  if v_state.pending_invitation_count <> 1 then
    raise exception 'expected 1 pending invitation for bob, got %', v_state.pending_invitation_count;
  end if;

  select * into v_inv from public.list_my_pending_invitations();
  if v_inv.workspace_name <> 'Personal Workspace' or v_inv.inviter_name is null then
    raise exception 'invitation is missing workspace/inviter display data: % / %', v_inv.workspace_name, v_inv.inviter_name;
  end if;
  raise notice '✓ pending invitation surfaces with workspace + inviter (%)', v_inv.inviter_name;

  -- Someone else's invitations are not visible.
  perform set_config('request.jwt.claims', json_build_object('sub', v_alice, 'role', 'authenticated', 'email', 'alice@personalws.test')::text, true);
  select count(*) into v_n from public.list_my_pending_invitations();
  if v_n <> 0 then
    raise exception 'a user can see invitations addressed to someone else';
  end if;

  -- The welcome flag is one-shot and idempotent.
  perform set_config('request.jwt.claims', json_build_object('sub', v_bob, 'role', 'authenticated', 'email', 'bob@personalws.test')::text, true);
  perform public.mark_personal_welcome_seen();
  perform public.mark_personal_welcome_seen();
  select * into v_state from public.get_post_login_state();
  if not v_state.personal_welcome_seen then
    raise exception 'personal_welcome_seen was not recorded';
  end if;
  raise notice '✓ welcome-seen flag recorded once';

  -- Accepting adds bob to the SHARED workspace through the existing
  -- membership system, and never touches personal workspaces.
  perform public.accept_workspace_invitation(v_inv.id);
  if not exists (select 1 from public.workspace_members where workspace_id = v_shared and user_id = v_bob) then
    raise exception 'accepting the invitation did not add bob to the shared workspace';
  end if;
  select count(*) into v_n from public.workspace_members m
    join public.workspaces w on w.id = m.workspace_id
    where m.user_id = v_bob and w.type = 'personal';
  if v_n <> 1 then
    raise exception 'bob should still have exactly his own personal workspace, has %', v_n;
  end if;
  raise notice '✓ accepting an invitation adds the shared membership and keeps the personal workspace';
end $$;

-- ── 7. guest import into the personal workspace ────────────────────────────
do $$
declare
  v_alice uuid := (select value::uuid from _fx where key = 'alice');
  v_ws uuid := (select value::uuid from _fx where key = 'alice_ws');
  v_count int;
  v_goal_id uuid;
  v_parent_id uuid;
  v_goals int;
  v_children int;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', v_alice, 'role', 'authenticated')::text, true);

  select public.import_guest_tasks_to_personal_workspace(jsonb_build_array(
    jsonb_build_object('id', 'g-solo', 'parent_task_id', null, 'title', 'Solo task',
      'planned_seconds', 1800, 'actual_seconds', 600, 'status', 'active',
      'progress_label', 'Course', 'progress_percentage', 40),
    jsonb_build_object('id', 'g-parent', 'parent_task_id', null, 'title', 'Big project',
      'planned_seconds', 3600, 'actual_seconds', 0, 'status', 'pending'),
    jsonb_build_object('id', 'g-child', 'parent_task_id', 'g-parent', 'title', 'Sub step',
      'planned_seconds', 900, 'actual_seconds', 900, 'status', 'completed')
  )) into v_count;
  if v_count <> 3 then
    raise exception 'expected 3 imported tasks, got %', v_count;
  end if;

  if (select status from public.workspace_tasks where workspace_id = v_ws and title = 'Solo task') <> 'paused' then
    raise exception 'an active guest task should import as paused';
  end if;
  if (select goal_id from public.workspace_tasks where workspace_id = v_ws and title = 'Solo task') is not null then
    raise exception 'a standalone guest task should stay a flat task';
  end if;

  select id into v_goal_id from public.goals where workspace_id = v_ws and name = 'Big project';
  if v_goal_id is null then
    raise exception 'a guest task with subtasks should become a Goal';
  end if;
  select id into v_parent_id from public.workspace_tasks
    where workspace_id = v_ws and title = 'Big project' and goal_id = v_goal_id;
  select count(*) into v_children from public.workspace_tasks
    where workspace_id = v_ws and title = 'Sub step' and goal_id = v_goal_id and parent_task_id = v_parent_id;
  if v_parent_id is null or v_children <> 1 then
    raise exception 'the subtask was not imported under its parent inside the goal';
  end if;

  if not exists (
    select 1 from public.task_time_entries
    where workspace_id = v_ws and user_id = v_alice and task_kind = 'workspace' and duration_seconds = 600
  ) then
    raise exception 'recorded guest time was not carried over';
  end if;

  -- Importing the SAME payload again (same guest ids) must work: new ids are
  -- generated server-side, so a second account/device import can't collide.
  select public.import_guest_tasks_to_personal_workspace(jsonb_build_array(
    jsonb_build_object('id', 'g-solo', 'title', 'Solo task', 'status', 'pending')
  )) into v_count;
  if v_count <> 1 then
    raise exception 're-importing the same guest ids failed';
  end if;
  raise notice '✓ guest work imports into the personal workspace (tasks, goal + subtask, time, re-import)';
end $$;

-- ── 8. quiet personal workspaces don't generate daily reports ──────────────
do $$
declare
  v_ws uuid := (select value::uuid from _fx where key = 'alice_ws');
  v_shared uuid := (select value::uuid from _fx where key = 'alice_shared');
  v_due int;
  v_shared_due int;
begin
  -- Far enough ahead that the report window ends after both workspaces were
  -- created but contains no activity for either.
  perform set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
  select
    count(*) filter (where d.workspace_id = v_ws),
    count(*) filter (where d.workspace_id = v_shared)
    into v_due, v_shared_due
    from public.list_workspaces_due_for_daily_report(now() + interval '3 days') d;
  if v_shared_due <> 1 then
    raise exception 'a quiet SHARED workspace should still be due for a report (got %)', v_shared_due;
  end if;
  if v_due <> 0 then
    raise exception 'a personal workspace with no activity in the window was listed as due';
  end if;
  raise notice '✓ quiet personal workspaces are skipped by the scheduler; shared ones still get reports';
end $$;

-- ── cleanup ─────────────────────────────────────────────────────────────────
-- An account cannot go while it owns a shared workspace.
delete from public.workspaces where owner_id in (select id from auth.users where email like '%@personalws.test');
delete from auth.users where email like '%@personalws.test';
drop table if exists pg_temp._fx;
do $$ begin raise notice '✓ cleaned up; all personal workspace checks passed'; end $$;
