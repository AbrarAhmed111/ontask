# Ideas page redesign

Approved from a mockup on 2026-12-27.

**Why:** the Ideas page predates the shared UI parts and no longer matched the
newer pages: a bigger heading with an icon, black tabs, nine badge colours,
always-visible card buttons, native dropdowns, and cards stretched by long text.

**Approach:** follow the Projects page, whose card grid is the closest match,
and use the shared parts (`SegmentedControl`, `EmptyState`, `ErrorBanner`,
`SelectMenu`, `ActionSheet`, `Modal`). Changing colours only would have kept the
layout problems. A list instead of a grid would have been new, not consistent.

**What it does**

- The heading is "Ideas" with one line, the Active / Archived switch (kept in
  the address as `?show=archived`) and "New idea".
- A card shows type, title, up to three lines of text, who gets the credit,
  linked work (or the date it was added) and the status.
- Clicking a card opens the idea in full, with Edit, Archive and Delete.
- "…" on the card has the same actions. On a phone, so does holding the card.
- The form picks the type with `SelectMenu`. So does the "Reference idea" field
  of the task and goal forms, which also keeps showing an archived idea when it
  is given one.

**Unchanged:** who may delete, how the status is worked out, `?idea=<id>` links
(they ring the card), and the database.

**Not part of this:** Events, Daily Updates and Reports keep their older heading.
