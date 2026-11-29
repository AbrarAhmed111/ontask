-- Lets a workspace owner pick an accent theme (see src/lib/workspaceThemes.ts
-- for the preset list this stores an id from) instead of every workspace
-- being locked to the app's default forest/sage palette. Stored on the
-- workspace row itself since it's a property of the workspace, not the
-- viewer — everyone in the workspace sees the same theme.
alter table public.workspaces
  add column accent text not null default 'forest';

-- update already covered by the existing workspaces_update_owner policy
-- (0004) — accent is just another owner-editable column on that same row.
