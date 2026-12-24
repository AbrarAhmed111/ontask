# Realtime reliability: design

Status: approved 2026-12-24.

## Why

Almost every screen is already live. This makes what exists dependable; it adds no new realtime feature.

## Problems and fixes

1. **Editing a task with its notes open throws.** The notes panel and the edit form each open the presence channel `presence:task:<id>`. The Supabase client returns the already-joined channel to the second caller, and adding a listener to it throws. Fix: one shared connection per topic (`src/lib/realtime/presenceChannel.ts`), closed when its last user leaves. Flags from all users of the connection are combined, so typing a note does not clear "editing".
2. **Deletes do not reach filtered subscriptions.** A default replica identity logs only the primary key, so a `workspace_id=eq.X` filter has nothing to match. Fix: `replica identity full` on the subscribed tables that lose rows. `idea_credits` was subscribed to but never published; it is published too.
3. **Four screens miss a reload after a dropped connection**: daily report, GitHub connection, AI comments, teammates' current tasks. Reports had its own partial version. Fix: use `onResync` like the other lists.
4. **Presence channels are public.** Fix: join them as private channels, with policies on `realtime.messages` that admit only members of the workspace (or of the task's workspace).

## Approaches considered

- Presence: a shared connection (chosen), or a different channel name per form. Separate names would split people in the notes from people in the edit form.
- Deletes: replica identity (chosen, matches migration 20261202120000), or a broadcast from each delete action. Broadcasts miss cascades and server-side deletes.
- Privacy: private channels with policies (chosen), or unguessable channel names. Names leak and cannot be revoked.

## Constraints

- Private presence needs the migration. Until it is applied, "who's online" and "who's editing" stay empty. Presence is therefore not counted in the "Reconnecting…" health check, so a refused presence channel cannot hold that notice open or block reloads.
- Replica identity full writes the whole old row to the WAL on update and delete. `task_events` is left out because it is append-heavy.

## Not included

Live cursors, chat, co-editing.
