# Dark mode

Part 2 of the professional roadmap. Approved on 2026-12-24, with one change to
the proposal: everyone starts in Light until they choose otherwise.

## Why

OnTask is open on people's screens all day. Dark mode is an expected part of a
professional tool, and it is easier on the eyes in a dim room.

## What people get

- A choice of **Light**, **Dark** or **System**. System follows the computer
  and changes with it while the page is open.
- **Light is the default.** Nobody's screen changes until they choose.
- The choice is in a workspace's Settings, under Preferences, and in the guest
  page's Settings dialog. It takes effect at once, on every page and in every
  open tab.
- It is saved on the device, like the completion sound. Teammates are not
  affected, and it needs no database change.
- A dark page loads dark, without a white flash first.

## What stays the same

- Light mode keeps its current look exactly.
- The workspace owner still picks one accent for everyone. Each accent has a
  lighter version for dark mode, with dark text on its buttons.
- Printed reports, emails and Slack messages stay light.

## Approaches

1. **Switch the central colours (chosen).** Every colour is a CSS variable with
   a light and a dark value, and components keep the class names they have.
   One place to change, and new screens work in both modes without extra work.
2. **A `dark:` class next to every colour.** The usual Tailwind way, but about
   1,400 places to change and to keep right afterwards.
3. **Invert the page with a filter.** Quick, but it spoils photos, logos and
   the workspace accents.

## How it is built

- `web/src/lib/appearance/palette.ts` holds every colour's light and dark
  value. `tailwind.config.ts` turns them into CSS variables, so `bg-panel`,
  `text-muted/60` or `bg-emerald-50` follow the mode by themselves.
- `surface` replaces `white` for fields and raised cards. `on-accent` replaces
  white text on an accent, coral or ink fill: white in light, dark ink in dark.
- Dark values apply only under `@media screen`, which is what keeps print light.
- Workspace accents are set inline from data, so `themed(light, dark)` in
  `lib/appearance/themed.ts` writes both values into one CSS expression.
- A small script in `<head>` sets the `dark` class before the first paint.
- Report charts have their own dark series colours, checked for colour-blind
  separation on the dark card.

## Checks

- Contrast is tested for every text and background pair in both the neutral
  colours and the accents: at least 4.5:1 in dark.
- A test scans the source for colours that cannot follow the mode.
- The main screens are looked at in both modes with made-up data.
