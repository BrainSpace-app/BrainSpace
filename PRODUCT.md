# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

Desktop app for macOS, Windows and Linux: Electrobun with the system webview (WKWebView on macOS, WebView2 on Windows, WebKitGTK on Linux). The UI is a web renderer inside a native window, so it is designed and built as web.

## Users

Mainly university students studying several subjects at once for exams: each course brings lecture slides (PDFs), notes and cards, organised by semester. The product must still work well for anyone learning anything: language learners doing daily review for years, Anki users moving over, professionals and hobbyists.

The core situation is a desk session on a laptop: open the app, see what is due, study, and go back to the material behind a card when it does not stick.

## Product Purpose

BrainSpace is a local-first study app that combines spaced-repetition flashcards with the material they come from: Spaces per subject, Markdown notes and PDFs. Success means a learner keeps a daily habit, sees what they know and what is fading, and studies where their material lives instead of switching between tools.

## Positioning

The whole subject in one place. A Space holds a course's decks, notes, lecture PDFs, plans and statistics, and studying starts from there. Anki has the scheduler but not the material; Notion has the material but not the scheduler; BrainSpace keeps both together and local.

## Operating Context

- Daily review sessions, usually keyboard-driven (Space to reveal, 1–4 to rate, Z to undo, ⌘K to search).
- Building a Space at the start of a semester: importing lecture PDFs, writing notes, creating or importing decks (Anki `.apkg`, CSV, `.bsdeck`, `.bsspace`).
- Exam periods: more cards and daily limits per Space, printable study sheets.
- Optional sync across the learner's devices and shared decks with classmates.

## Capabilities and Constraints

- Scheduler: Anki's v3 scheduler with FSRS-6 (fitted to the user's own answers) or SM-2; daily limits, learning steps, statistics.
- Seven card types on one schedule: front/back, multiple choice, true/false, matching, cloze, ordering, typed answer (plus reversed). Rich editor with MathJax, code, tables and images.
- Organisation: nested decks, folders, Spaces (a folder made into a subject page with groups of widgets), tags, bookmarks, starred Spaces, search.
- Markdown notes with `[[wikilinks]]` and backlinks; built-in PDF viewer with highlights, crops and page-linked cards.
- Card graph: topic map and memory-strength view.
- Local-first SQLite storage; optional end-to-end encrypted sync (cloud folder, WebDAV, self-hosted server); shared decks.
- Plug-ins extend almost every surface (actions in headers and menus, card types, study modes); the UI must leave room for plug-in contributions.
- Light and dark themes, comfortable and compact density, user-chosen accents and Space backgrounds.
- Code constraints (AGENTS.md): React + CSS modules, shadcn components on Radix in `components/shadcn/`, colours only from `theme.css` variables, icons from `lucide-react`. The sync server's sign-in pages reuse `theme.css`.
- Not yet supported: filtered decks, preview mode, load balancer.

## Brand Commitments

- Name: BrainSpace. Logo: "cards in orbit", a fan of three flashcards with an orbit and an amber moon (`resources/icon.svg`, `docs/style-guide.md`).
- The brand guide's palette (space-black, peach, coral, cream, amber moon; no purple, no brain imagery) is the brand's own; the user left its use in the app UI to design judgement.
- Free and open source (AGPL-3.0-or-later); the user's data stays on their machine.
- Standing preference (2026-12-16): the app UI is the category standard done at full craft, not an invented visual world. Quality bar: Notion (clear, neutral, familiar pages) and Duolingo (studying is fun: satisfying feedback, celebrated progress). Learners should have fun while studying.

## Evidence on Hand

- Marketing and help screenshots: `site/screenshots/`, `docs/help/screenshots/` (active screenshots refreshed 2026-12-20).
- In-app help: `docs/help/*.md`. Usage guide: `docs/usage.md`.
- Redesign explorations (not approved): `stitch_design_enhancement_redesign/`.
- No user testimonials, usage numbers or research on hand; do not invent them.

## Product Principles

1. Studying comes first: what is due and one way to start are always one step away.
2. Material and memory belong together: a card leads back to its source, a Space leads to its review.
3. Show memory, not just counts: progress and fading should be visible and encouraging, never punishing.
4. Fast for experts, clear for first-timers: every action has a keyboard path and a visible, labelled one.
5. Local and trustworthy: destructive actions are hard to trigger by accident and easy to undo; sync state is never a secret.

## Accessibility & Inclusion

WCAG 2.2 AA as the floor: text contrast at least 4.5:1 in both themes, full keyboard operation, visible focus, screen-reader names and announcements for study state and errors, and no meaning carried by colour alone (ratings and queue counts carry labels).
