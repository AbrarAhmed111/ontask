-- Events: every event alerts the people it is for when it STARTS, on top of
-- the reminders chosen for it. Follows 20260927130000_featured_workspace_event.sql.
--
-- Until now an event only notified at its reminder_offsets (default: 15
-- minutes before), so nothing happened at the start unless someone had also
-- picked "At event time". The start alert is offset 0 added to whatever was
-- chosen -- never stored in reminder_offsets, so the form still shows exactly
-- what was picked, and picking "At event time" too never sends it twice
-- (workspace_event_reminder_deliveries is keyed by offset).
--
-- The notification is the existing 'event_reminder' / 'personal_event_reminder'
-- ("<title> is starting now."), so the user's Event reminders preference and
-- the workspace's event notifications switch still decide whether it is sent.
-- The app rings and raises a desktop popup for it (src/lib/eventAlerts.ts).

create or replace function public.workspace_event_alert_offsets(
  p_event public.workspace_events
)
returns integer[]
language sql immutable
as $$
  select array(
    select distinct o
    from unnest(coalesce(p_event.reminder_offsets, '{}') || 0) as o
    order by o desc
  );
$$;

create or replace function public.workspace_event_next_reminder(
  p_event public.workspace_events, p_after timestamptz
)
returns timestamptz
language sql stable
as $$
  select min(
    public.workspace_event_next_occurrence(
      p_event.starts_on, p_event.start_time, p_event.timezone,
      p_event.recurrence, p_after + make_interval(mins => o)
    ) - make_interval(mins => o)
  )
  from unnest(public.workspace_event_alert_offsets(p_event)) as o
  where p_event.status = 'scheduled';
$$;

create or replace function public.process_workspace_event_reminders(
  p_now timestamptz default now()
)
returns integer
language plpgsql security definer set search_path = public
as $$
declare
  v_event public.workspace_events%rowtype;
  v_offset integer;
  v_from timestamptz;
  v_occurrence timestamptz;
  v_sent integer := 0;
  v_guard integer;
begin
  for v_event in
    select * from public.workspace_events
    where status = 'scheduled'
      and next_reminder_at is not null
      and next_reminder_at <= p_now
    order by next_reminder_at
    limit 500
    for update skip locked
  loop
    -- Reminders that fell due since the last check, but none older than ten
    -- minutes (the job was down, or the event was just edited).
    v_from := greatest(v_event.reminders_checked_through, p_now - interval '10 minutes');
    foreach v_offset in array public.workspace_event_alert_offsets(v_event) loop
      v_occurrence := public.workspace_event_next_occurrence(
        v_event.starts_on, v_event.start_time, v_event.timezone,
        v_event.recurrence, v_from + make_interval(mins => v_offset));
      v_guard := 0;
      while v_occurrence is not null
        and v_occurrence - make_interval(mins => v_offset) <= p_now
        and v_guard < 20
      loop
        v_sent := v_sent + public.deliver_workspace_event_reminder(v_event, v_occurrence, v_offset);
        v_occurrence := public.workspace_event_next_occurrence(
          v_event.starts_on, v_event.start_time, v_event.timezone,
          v_event.recurrence, v_occurrence);
        v_guard := v_guard + 1;
      end loop;
    end loop;

    update public.workspace_events
    set reminders_checked_through = p_now,
        next_reminder_at = public.workspace_event_next_reminder(v_event, p_now)
    where id = v_event.id;
  end loop;
  return v_sent;
end;
$$;

revoke all on function public.process_workspace_event_reminders(timestamptz)
  from public, anon, authenticated;
grant execute on function public.process_workspace_event_reminders(timestamptz) to service_role;

-- Existing events: schedule their next start alert too (an event with no
-- reminders had next_reminder_at null and would otherwise never be picked up).
update public.workspace_events e
  set next_reminder_at = public.workspace_event_next_reminder(e, now())
  where e.status = 'scheduled';
