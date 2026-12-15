# Style guide: Family Table

Chosen look: Kitchen Table (the look file was not kept; the wireframes in `docs/design/wireframes/` give each screen's layout and content)
Status: chosen 2026-12-10

## Palette (CSS variables)
--color-bg: #fbf7f1; --color-surface: #ffffff; --color-text: #2a2420; --color-muted: #7d7268;
--color-primary: #b5532f; --color-primary-text: #ffffff; --color-ok: #3f7d4e; --color-off: #9a3b3b; --color-border: #e6ddd2.

## Type
Font stack: system-ui, -apple-system, "Segoe UI", sans-serif. Body 16px / 1.5. Page title (h1) 28px, weight 600. Card titles 18px weight 600. Small/secondary text 13-14px in --color-muted.

## Spacing and shape
Page max-width 640px, centred, padding 24px 16px. Cards: --color-surface, 1px --color-border, radius 12px, padding 16px, 12px apart. Buttons and inputs radius 8px.

## Components
- Buttons: filled --color-primary with --color-primary-text for the main action on a screen; outlined (1px --color-primary) for the rest.
- Status pill on a dinner: "On" (--color-ok), "Not happening" (--color-off), "No host yet" (muted outline). 12px text, radius 999px.
- Headcount: large number ("7 of 24 coming") at the top of the dinner card.
- Answer chips (coming / maybe / not coming): three outlined chips, the chosen one filled.
- Menu rows: dish name left, "Ana's household" or an "I'll bring this" button right; unclaimed items in muted italic.
- Comments: author in 14px weight 600, text below, time muted.
- Invite box: the link in a read-only input with a Copy button and a "Turn off" text link.

## Screens
Signed out, My tables, Table home, Dinner, Join a table: laid out as in the matching wireframes.
