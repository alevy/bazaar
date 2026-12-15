# Style guide: Family Grocery Lists

Chosen look: Quiet Paper (`docs/design/mockups/look-b-quiet-paper.html`)
Status: chosen 2026-12-09

## Palette (CSS variables)
--color-bg: #faf6ee; --color-surface: #faf6ee; --color-text: #2b2622; --color-muted: #8a7f72;
--color-primary: #8c3b2a; --color-primary-text: #ffffff; --color-danger: #a02020; --color-border: #d9cfbf;
Overlay behind dialogs: rgba(43,38,34,.45).

## Type
Font stack: Georgia, "Times New Roman", serif. Body 18px / 1.5. Page title (h1) 34px, italic, normal weight. Dialog title 26px italic. Small/secondary text 13-15px in --color-muted. Section labels 14px uppercase, letter-spacing .08em, muted. No bold; emphasis is italic.

## Spacing and shape
Page max-width 560px, centred, padding 28px 20px. Row padding 10-12px. Radius 0 everywhere (square, flat). No shadows. Separation by 1px dotted --color-border lines; page header has a 2px solid --color-text underline.

## Components
- Header bar: small (15px) text, left link back, right links, 2px bottom rule.
- Buttons: outlined, transparent background, 1.5px --color-primary border and text, padding 6px 16px, square. The main call-to-action on the signed-out screen is the filled version (primary background, white text).
- List rows: dotted bottom border; item text left, small muted "edit · remove" links right.
- Tick boxes: 18px square, 1.5px --color-text border; ticked shows × and the text is struck through and muted.
- Inputs: no box, only a 1.5px --color-text bottom line, transparent background.
- Share dialog: --color-bg panel with 2px --color-text border over a dimmed page; sections "Share with a person", "Share with my household", "Who has access today"; access in plain words ("Sam can edit Groceries") with a red underlined Remove.
- Badges ("can edit" / "can view"): 12px text, 1px muted border, no radius.
- Danger actions (Remove): text-only, --color-danger, underlined.
- Empty states: a single italic muted sentence plus the main button.

## Screens and mockup files
| Screen | File |
|---|---|
| Signed out | `docs/design/mockups/01-signed-out.html` |
| My lists | `docs/design/mockups/02-my-lists.html` |
| List | `docs/design/mockups/03-list.html` |
| Share (dialog) | `docs/design/mockups/04-share-dialog.html` |
| Household | `docs/design/mockups/05-household.html` |
| Shared with me | `docs/design/mockups/06-shared-with-me.html` |

Not chosen: two other looks (files not kept).
