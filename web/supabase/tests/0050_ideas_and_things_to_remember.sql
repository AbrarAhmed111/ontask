-- Verification test script for migration 0050 (Ideas & Things to Remember).

create or replace function public._ideas_test_expect_error(p_sql text, p_needle text)
returns void language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    if position(p_needle in sqlerrm) = 0 then
      raise exception 'expected an error containing "%", got: %', p_needle, sqlerrm;
    end if;
    return;
  end;
  raise exception 'expected an error containing "%", but it succeeded: %', p_needle, p_sql;
end;
$$;

do $$
declare
  v_abrar uuid := gen_random_uuid();
  v_iqra uuid := gen_random_uuid();
  v_outsider uuid := gen_random_uuid();
  v_ws uuid := gen_random_uuid();
  v_ws_other uuid := gen_random_uuid();
  v_idea_id uuid;
  v_task1_id uuid := gen_random_uuid();
  v_task2_id uuid := gen_random_uuid();
  v_goal_id uuid := gen_random_uuid();
  v_idea_row public.ideas%rowtype;
  v_count int;
begin
  -- Setup test workspace
  insert into auth.users (id, email) values
    (v_abrar, 'ideas.abrar@example.com'), (v_iqra, 'ideas.iqra@example.com'),
    (v_outsider, 'ideas.outsider@example.com');
  insert into public.workspaces (id, name, owner_id)
  values (v_ws, 'Test Workspace', v_abrar);

  insert into public.workspaces (id, name, owner_id)
  values (v_ws_other, 'Other Workspace', v_outsider);

  -- 1. Create an Idea
  insert into public.ideas (id, workspace_id, title, description, type, created_by)
  values (gen_random_uuid(), v_ws, 'Calendar Booking System', 'Add booking link', 'important', v_abrar)
  returning id into v_idea_id;

  perform set_config('request.jwt.claims', json_build_object('sub', v_abrar, 'role', 'authenticated')::text, true);

  select * into v_idea_row from public.ideas where id = v_idea_id;
  if v_idea_row.status <> 'open' then
    raise exception 'expected initial status to be "open", got %', v_idea_row.status;
  end if;

  -- 2. Add Idea Credits
  insert into public.idea_credits (idea_id, user_id)
  values (v_idea_id, v_iqra);

  select count(*) into v_count from public.idea_credits where idea_id = v_idea_id;
  if v_count <> 1 then
    raise exception 'expected 1 credit row, got %', v_count;
  end if;

  -- 3. Duplicate credit constraint check
  perform public._ideas_test_expect_error(
    format('insert into public.idea_credits (idea_id, user_id) values (%L, %L)', v_idea_id, v_iqra),
    'idea_credits_unique_user'
  );

  -- 4. Reference Idea in Task & check Status Recalculation
  insert into public.workspace_tasks (id, workspace_id, created_by, title, idea_id, status)
  values (v_task1_id, v_ws, v_abrar, 'Task 1 for Idea', v_idea_id, 'working');

  select status into v_idea_row.status from public.ideas where id = v_idea_id;
  if v_idea_row.status <> 'in_progress' then
    raise exception 'expected status "in_progress" after linking active task, got %', v_idea_row.status;
  end if;

  -- 5. Complete linked task (the timer functions' own flag stands in for them)
  perform set_config('ontask.timer_write', 'on', true);
  update public.workspace_tasks set status = 'completed' where id = v_task1_id;

  select status into v_idea_row.status from public.ideas where id = v_idea_id;
  if v_idea_row.status <> 'completed' then
    raise exception 'expected status "completed" after completing all linked tasks, got %', v_idea_row.status;
  end if;

  -- 6. Add Goal linked to Idea
  insert into public.goals (id, workspace_id, created_by, name, idea_id, status)
  values (v_goal_id, v_ws, v_abrar, 'Goal for Idea', v_idea_id, 'active');

  select status into v_idea_row.status from public.ideas where id = v_idea_id;
  if v_idea_row.status <> 'in_progress' then
    raise exception 'expected status "in_progress" when goal is active, got %', v_idea_row.status;
  end if;

  -- 7. Complete Goal
  update public.goals set status = 'completed' where id = v_goal_id;

  select status into v_idea_row.status from public.ideas where id = v_idea_id;
  if v_idea_row.status <> 'completed' then
    raise exception 'expected status "completed" when all tasks and goals are completed, got %', v_idea_row.status;
  end if;

  -- 8. Archive Idea
  update public.ideas set archived_at = now() where id = v_idea_id;

  select status into v_idea_row.status from public.ideas where id = v_idea_id;
  if v_idea_row.status <> 'archived' then
    raise exception 'expected status "archived" when archived_at is set, got %', v_idea_row.status;
  end if;

  -- 9. Delete Idea and verify task idea_id is SET NULL
  delete from public.ideas where id = v_idea_id;

  select idea_id into v_idea_id from public.workspace_tasks where id = v_task1_id;
  if v_idea_id is not null then
    raise exception 'expected task idea_id to be NULL after idea deletion, got %', v_idea_id;
  end if;

  raise notice 'Migration 0050 verification succeeded clean!';
end;
$$;
