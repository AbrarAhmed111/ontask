# Touch controls on a phone

Approved 2026-12-27.

## Why

The installed app looks like an app but is used like a website: to do something with a row, it has to be opened and a small button found. A finger should be able to act on what it is on.

## Goals

Below 640 px, installed or in the browser:

| Where             | Touch                                      | Result                                    |
| ----------------- | ------------------------------------------ | ----------------------------------------- |
| Task              | Swipe right                                | Finish, with Undo                         |
| Task              | Swipe left                                 | Start or Pause, and Edit                  |
| Task              | Hold                                       | Menu: Open, Start or Pause, Move to, Edit |
| Tasks page        | Swipe on empty space or the column buttons | Next or previous column                   |
| Chat in the Inbox | Swipe right                                | Read                                      |
| Chat in the Inbox | Swipe left                                 | Pin, Mute, Archive                        |
| Chat in the Inbox | Hold                                       | Its menu, on iPhone too                   |
| Notification      | Swipe right                                | Read                                      |
| Main pages        | Pull down at the top                       | Refresh                                   |
| Any open sheet    | Android Back                               | Closes the sheet                          |

## Rules

- The row follows the finger, shows what will happen, and springs back when let go early.
- Nothing is deleted by a swipe.
- A swipe may do what the button may do, and says why when it may not.
- No gesture is the only way to do something.
- Swipes do not start at the sides of the screen, which phones use for Back.
- 640 px and up does not change.

## Approaches

1. **Extend our own touch code (chosen).** Messages and sheets already have it.
2. A gesture library. More to download, for little.
3. A native app. A second codebase.

## Decided while building

- Android Back uses `CloseWatcher` (Chrome 126 and later), not entries in the history: going back in the history while a link opens cancels the link. Older browsers keep what they do today.
- Undo reopens the task, so it returns to To do with its time kept, also when it was running.
- On Today, holding a row opens the menu, which has "Set time aside". It is no longer dragged onto the timeline on a phone.
- Pulling down asks for the same reading again as coming back to the app (`onResync`).
