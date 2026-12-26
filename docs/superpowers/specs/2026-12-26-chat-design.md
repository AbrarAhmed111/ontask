# Chat: General, clients, groups, files and the floating messenger

Extends `2026-12-26-messaging-design.md`. That one covers conversations, unread
messages, the bell and optimistic sending; this one says what changes.

## Goal

People can keep all of a workspace's conversation in OnTask instead of Slack,
including the conversation with their clients, without a client ever seeing
anything they were not asked into.

## Approaches considered

1. **Extend the messaging tables and keep one provider per workspace** (chosen).
   Reactions, files, pins and thread counts live on the message row, so one
   realtime subscription delivers them and one policy guards them.
2. A separate table for each of those. More usual, but each needs its own
   subscription and policy, and Supabase sends deletions without checking who
   may see them.
3. A hosted chat service. A second place for people, permissions and files.

## Who may talk to whom

- *Connected*: two people of the workspace always are. A client and a member are
  when the member is on a project the client follows. Two clients never are.
  Nothing else counts, not even being the Owner.
- Connection is checked in the database when a direct conversation is started,
  when somebody is added to a group, and on every direct message.
- A client is out of every conversation as soon as they follow no project of the
  workspace, and out of a group once nobody they are connected with is in it.
  The other side keeps what was written, read-only.
- Clients take part; they do not start groups, add people, pin in groups or run
  anything. In a group they see who else is in it, never an email address.
- A name falls back to "Someone", never to the address.

## General

One per shared workspace, made by a trigger on `workspace_members`, which also
adds everybody who joins. A guard trigger refuses clients whoever asks, and
reading checks it again. Nobody leaves it or is taken out while in the workspace.
The Owner and Admins look after it and can keep writing to themselves. As in any
group, a newcomer reads what is written from then on.

## Groups

Administrators (`conversation_members.role`) add, remove, delete anybody's
message and change settings: who may write, add people, and edit the group. There
is always at least one; when the last leaves, the next member takes over.

## Messages

- Written with light formatting marks (`**bold**`, `_italic_`, `__underline__`,
  `~~strike~~`, code, lists). They are drawn as React elements, never as HTML.
- `send_message` is the only way to send with replies, mentions or files. It
  checks everything and is safe to repeat.
- A reply quotes a message in the conversation; a thread hangs below one and does
  not count as unread. A thread tells whoever is in it.
- Files are uploaded first to `chat-files`, under
  `{conversation}/{message}/{sender}/`, then sent. A file is read by whoever may
  read its message. Links to files are signed and short-lived. 50 MB each, ten
  at a time. A forwarded file is copied, so it follows its new conversation.

## Notifications

Per conversation: everything, mentions and replies only, or nothing. Do Not
Disturb keeps messages from being pushed, shown or heard; they wait in the bell
and in the email about missed ones.

## Presence

`chat_presence` holds online / away / offline as the browser reports it and what
the person chose. A row older than five minutes counts as offline. It is seen by
people who are connected or share a group. Typing uses a private presence channel
for each conversation that is open on screen, and nothing is stored.

## Interface

`ChatProvider` holds the list, people, presence and loaded messages for one
workspace. The Inbox page, the floating messenger and the client's page under
`/projects/[projectId]/messages` all use it, and the same message components.

## Not built

Calls, message scheduling, per-member permission lists inside a group, and
reading other people's conversations as Owner.
