# Alerts outside of an open tab, and OnTask as an app

Part 8 of the professional roadmap. The Owner asked for email and push
notifications ("alerts now need an open tab or Slack") and for an installable
mobile app with offline support.

## What people get

- **Push**, turned on per device in the notification settings: an alert on a
  phone or computer while OnTask is closed.
- **Email** for what is about them and still unread after 15 minutes (for a
  conversation, 15 minutes after its last message). Whatever waits goes into one
  email, and nobody gets more than one in 30 minutes.
- **An app**: installed from the browser on a phone or computer, with its own
  icon and window.
- **Offline**: pages opened before open again with the data last seen, and a
  notice says that changes cannot be saved.

## Decisions

- **Everything starts from the bell.** A notification is written once; its push
  and its email are copies. What somebody turned off never gets that far, and
  what was read meanwhile is not sent.
- **Email is on unless turned off.** It only covers work given to somebody,
  words addressed to them, dates, and changes to their access. Things others
  finished, who joined, and reminders of events stay in the bell and in push.
  Every email links to the setting that turns them off.
- **Push is off until a device asks for it**, since the browser asks for
  permission. Signing out turns it off on that device.
- **While OnTask is in front**, a push shows nothing: the page shows it. A
  reminder of an event is the exception.
- **Sent once, tried three times.** Alerts wait in a table that only the server
  reads. A database job calls the site each minute, as it does for the reports,
  and right away when there is something to push.
- **The server only posts to the push services of browser makers.** The address
  comes from the browser, and any other one would let a person make the server
  call a machine of their choice.
- **Kept on the device** are the pages (without anybody's data in them, besides
  the workspace's name and colour) and the lists that were cached before. Not
  messages. Signing out removes all of it.

## Left out

Writing while offline and sending it later: two people changing one task would
need rules nobody has asked for. Apps in the app stores. A daily digest.
