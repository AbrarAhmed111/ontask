# Messages between team members

Part 7 of the professional roadmap. The Owner asked for a messaging inbox with
realtime between team members.

## What people get

- **Messages** in every shared workspace: a list of conversations beside the one
  that is open. On a phone, one at a time.
- **A direct message** to anybody in the workspace, also from the Members page,
  and **a group** with a name and chosen people.
- Messages appear as they are written. They can be corrected and deleted by who
  wrote them. Links can be pressed.
- **Unread**: a dot on Messages in the navigation, a number on each
  conversation, a line where the new messages begin, and "Seen" under one's own
  last message.
- **Alerts** go through the bell, one entry per conversation however many
  messages it holds. A conversation can be muted, and all of them turned off in
  the notification settings.

## Decisions

- **Only those in a conversation can read it.** Not the Owner, not an Admin, and
  no AI feature. Row rules in the database decide, also for realtime.
- **Clients are not part of it.** They have the comments on their project.
- **Added to a group later, you see what is written from then on.** Nobody who
  wrote earlier agreed to be read by you. The group is told who came and went.
- **Leaving the workspace** ends access to all of its conversations. Groups lose
  the person. The other half of a direct message keeps it to read, and can no
  longer write in it.
- **A deleted message** leaves "Message deleted" and its text is gone from the
  database, also from the alert it caused.
- A message is sent once: the browser gives it its id, so a retry after a lost
  connection cannot send it twice.

## Left out

Reactions, threads, files in messages, "is typing" and search inside messages.
They can be added without changing what is stored here.
