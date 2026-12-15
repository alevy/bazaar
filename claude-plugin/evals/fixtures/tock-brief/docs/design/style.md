# Style guide: PR Labeling Experiment

Chosen look: Plain Desk
Status: chosen 2026-12-09

## Palette (CSS variables)
--color-bg: #f6f7f9; --color-surface: #ffffff; --color-text: #1d2330; --color-muted: #6b7385;
--color-primary: #2f5bd3; --color-primary-text: #ffffff; --color-danger: #b42318; --color-border: #dde1e8.

## Type
Font stack: system-ui, -apple-system, "Segoe UI", sans-serif. Body 16px / 1.5. h1 24px semibold, h2 18px semibold. Small text 13px in --color-muted. PR titles 18px.

## Spacing and shape
Base unit 8px. Page max-width 720px, centred, padding 24px 16px. Cards: --color-surface, 1px --color-border, radius 8px, padding 16px, no shadow.

## Components
- Buttons: filled --color-primary with --color-primary-text, radius 6px, padding 8px 16px. Secondary buttons: outlined --color-border, text --color-text.
- Label choices: a row of large buttons (one per label option); the chosen one is filled, the others outlined.
- Experiment rows: card with name, instructions in muted text, and "7 of 20 labeled" progress on the right.
- PR card: title (links to the PR, opens in a new tab), description below in muted text, Previous / Next at the bottom.
- Empty states: one muted sentence ("No experiments yet").
- Errors: --color-danger text above the content, in plain words.

## Screens
| Screen | Notes |
|---|---|
| Signed out | App name, one line on what it is, filled Log in button |
| Experiments | Experiment cards with progress |
| Label PRs | One PR card at a time with the label buttons |
