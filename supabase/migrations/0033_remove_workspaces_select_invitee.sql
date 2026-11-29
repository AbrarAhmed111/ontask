-- Invitees should not be able to read a workspace until they've accepted.
-- Run this once in Supabase Dashboard → SQL Editor, after 0032.
--
-- 0017 added workspaces_select_invitee so the invitation cards could embed the
-- workspace name (.select('*, workspaces(name)')). 0029 replaced that client
-- join with list_my_pending_invitations(), a security-definer RPC that returns
-- the workspace name itself — so the policy no longer serves the cards.
--
-- It does still do harm: any query against `workspaces` also returns a
-- workspace the caller has only been invited to. That's how a pending
-- invitation showed up as a card under "Shared Workspaces" before it was
-- accepted, and it lets an invitee open /workspaces/<slug> (reading the name,
-- description, timezone, ...) without having joined.
--
-- With this gone, workspaces_select_member (0010) is the only SELECT policy
-- again: a workspace is visible only to its members.
drop policy if exists "workspaces_select_invitee" on public.workspaces;
drop function if exists public.has_pending_invitation_to(uuid);
