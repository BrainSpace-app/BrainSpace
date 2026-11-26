---
name: update-help
description: Update the in-app help in docs/help/ (and docs/usage.md) after a user-visible change, in the help's own syntax for keys, links and screenshots. Use when a feature, setting, shortcut or behavior that users see was added or changed, or when asked to document something for users.
---

# Update the in-app help

`docs/help/*.md` is bundled into the app and shown in its help window (`src/renderer/src/help.ts`). Users read it, so
it must match what the app does now.

## 1. Find what changed

- Look at the diff (`git diff main...HEAD`, or the change just made) and list what a user can now see or do
  differently: buttons, menus, settings, shortcuts, defaults, limits.
- Find the pages that describe it: `grep -rn "<term>" docs/help docs/usage.md`. Read each page fully before editing.

## 2. Edit

- Describe what the user sees and does, by the labels shown in the app (**bold** for buttons and menu items,
  `Settings › Section` for paths). Not how the code works.
- Keep the style of the page: short sentences, plain words, second person.
- Syntax of the help:
  - keys: `[[⇧⌘N]]` (shown in the form of each system)
  - links to other help pages: `[text](help:studying#deck-options)` (page name without `.md`, heading slug)
  - screenshots: `![Alt text](screenshots/<name>.webp)` from `docs/help/screenshots/`, each also as
    `<name>.dark.webp`; do not reference a screenshot that does not exist in both forms
  - `<!-- menu-shortcuts -->` becomes the table of the menu's shortcuts; do not write that table by hand
- A new topic gets a new page only if no page fits. A new page also needs its id in `ORDER` in `src/renderer/src/help.ts`, or it is not shown.
- If the change is in the feature list, update `README.md` too. Plug-in authors' docs are `docs/plugins.md`, not the help.

## 3. Verify

- Every `help:` link points to an existing page and heading.
- `pnpm test` (the help's own tests are in `src/renderer/src/help.test.ts`).
- Commit as `docs(help): …`.
