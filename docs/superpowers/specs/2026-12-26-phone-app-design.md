# OnTask on a phone

Approved 2026-12-26 from the mockups at https://claude.ai/artifact/AdsdWqdwkx7QYnxTef3Qcf.

## Why

OnTask can already be installed on a phone, but it opens as a website made narrow: a header of three rows, dialogs in the middle of the screen, desktop menus. Installed on an iPhone it should feel like an app.

## Goals

- Below 640 px, in the browser and installed, every signed-in screen behaves like a phone app.
- iPhone rules are respected: notch and home bar, no zoom when a field is tapped, finger-size controls, the keyboard never covers what is being typed.

## Not changing

- Desktop and tablet, at 640 px and up. This includes a phone held sideways.
- Data, rules, permissions, the database.
- The landing page, apart from its dialogs, which become sheets.

## Approaches

1. **Restyle the existing screens below 640 px (chosen).** One set of pages, so every later change reaches both.
2. Separate phone pages. More freedom, but every change has to be made twice.
3. An App Store app. Needs a paid Apple account and a second codebase.

## Design

**Navigation.** One slim bar: workspace button, search, notifications, account. Tabs at the bottom: Home, Tasks, new task, Inbox (with its unread count), More. In the Personal Workspace: Today, Tasks, new task, My Work, More. The workspace button opens a sheet to switch workspace. Pages under More have a Back button in place of the workspace button.

**More** is a page of its own (`/more`): every page that has no tab, inviting, and the work session. A wide screen that opens it goes to the Overview.

**Sheets.** Dialogs and dropdown menus come up from the bottom. Dialogs close by dragging their top down, the close button, or a tap outside. Search stays at the top of the screen.

**Home.** The running timer of the person, their open tasks (what is due first), who else is working, what is blocked, then Goals and the remaining sections. The full task cards, the numbers and the completed list are left to Tasks.

**Tasks.** One column at a time, chosen with buttons. A card opens the task sheet, which holds everything else. No dragging between columns: the sheet has "Move to".

**Chat.** The Inbox tab replaces the floating button. An open conversation fills the screen, without tabs.

**Type.** The small sizes of the interface grow by about 2 px on a phone, from one place (`globals.css`, `tailwind.config.ts`). Fields are 16 px, below which iPhone zooms in.

## How it is built

- Bars and spacing switch in CSS (`max-sm:`). Content that differs in structure asks `useIsPhone()`.
- `--keyboard` is the height the on-screen keyboard covers (`KeyboardInset`).
- `DropdownPanel` and `Modal` are the only places that know about sheets; what opens them does not change.

## Decided while building

- `+` opens the form on the Tasks page.
- Clients, who are in no workspace, have no tabs; they keep the round chat button.
