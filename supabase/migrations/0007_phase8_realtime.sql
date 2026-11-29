-- Phase 8 — Shared Timers & Time-Entry Sync (Realtime)
-- Run this once in Supabase Dashboard → SQL Editor, after 0001-0006.
--
-- The actual time-entry writes (task_time_entries with workspace_id/
-- user_id populated) and the server-verified single-active-timer
-- constraint already exist as of 0006 (start/pause/complete_workspace_task
-- share the same unique-open-entry-per-user index personal tasks use).
-- What Phase 8 adds is purely the live sync layer: enabling these tables
-- for Supabase Realtime so `postgres_changes` subscriptions can stream
-- updates to every member's browser without a refresh. Realtime respects
-- each table's existing RLS policies, so a subscriber only ever receives
-- changes for rows they could already SELECT.

alter publication supabase_realtime add table public.workspace_tasks;
alter publication supabase_realtime add table public.workspace_members;
alter publication supabase_realtime add table public.task_events;
