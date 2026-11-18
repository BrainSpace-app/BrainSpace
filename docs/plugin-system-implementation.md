# Plug-in system: what was done and why

Branch: `feat/plugin-system` (it matched `main` when work started). **Nothing is committed yet.** All changes are in the working tree: about 92 changed tracked files (1153 insertions, 7477 deletions, because the assistant and dialog code moved out) plus new files.

State at the end of the work: `pnpm typecheck` passes (node, web and plug-ins projects), `pnpm lint` has 0 errors (8 pre-existing hook-dependency warnings), `pnpm test` passes (1248 tests, 6 skipped). Not done: nobody ran the app itself with the plug-ins loaded (`pnpm dev`), nothing was checked visually in the light and dark themes, and the macOS speech helper was never run (this machine is Linux).

## 1. The task

The issue asked for a plug-in system and, as its main purpose, removal of the Claude login for legal reasons, with the removed features re-implemented as a plug-in.

Requirements from the issue:

1. Users install, update and remove plug-ins in the app; a plug-in's code is kept apart from the app's code.
2. Every time a plug-in loads it is checked: it must not crash the app (main process or window) and must not break core features (studying, adding and editing cards, the deck list, import/export, the database). A plug-in that fails is turned off, the app starts without it, and the user is told which plug-in failed and why. One faulty plug-in must never stop the app from starting.
3. A separate plug-in manager page lists name, version, author, description, what the plug-in hooks into, an on/off switch, uninstall, and the result of the last check with any error.
4. Plug-ins can extend the whole app: pages and navigation, dashboard blocks and deck menus, the card editor (toolbar tools, formatting, card rendering), study (before/after an answer, the scheduler's outcome), settings, import/export formats, the MCP server.
5. The AI dialog mode becomes the first plug-in; the core keeps no OpenAI, text-to-speech or speech-recognition code.

### How I read "the login page of Claude"

The app never had a Claude login page of its own. What it had was the **study assistant**, which runs the user's installed Claude Code through the Claude Agent SDK using the user's Claude subscription sign-in, plus two features that use the same login: suggesting card types for a card and judging typed answers. I took "remove the login of Claude" to mean all of this. It left the core and now lives in the plug-in `plugins/claude`. The issue itself only named the dialog mode, so this is my interpretation. If something narrower was meant, this is the part to revisit.

## 2. Architecture

### 2.1 What a plug-in is

A folder, or a `.bsplugin` file (a zip with `plugin.json` at its top), installed into `<data dir>/plugins/<id>/`. Its settings and files are kept apart from its code in `<data dir>/plugin-data/<id>/`, so an update replaces code only, and uninstalling can optionally delete the data too. `<data dir>/plugins.json` stores the user's on/off switch, the latest check result and a crash marker.

`plugin.json` (parsed and validated by `parseManifest` in `src/shared/plugins.ts`) has: `id`, `name`, `version`, `author`, `description`, `api` (interface version), `main` (script), `ui` and `styles` (window module), `extends` (what it hooks into), `permissions`, `mcpTools`, `importFormats`, `exportFormats`, `methods` (the existing card-graph embeddings) and `keepAlive`. Paths must stay inside the plug-in's folder. The manager page shows `extends` and `permissions` with readable labels.

A plug-in has up to two parts:

- **A script (`main`)** runs in **its own process** (the app's own Bun). It talks to the app in JSON lines over stdin/stdout (`src/main/plugins.ts`, plug-in side `src/shared/pluginBackend.ts` with `serve(handlers)`). A crash, a hang or a memory problem only ends that process. The plug-in's functions are called by name: the extension points (`study.beforeAnswer`, `study.afterAnswer`, `study.outcome`, `study.judgeTypedAnswer`, `cards.suggestVariants`, `import.format`, `export.format`, `mcp.tool`) and any other name its window module calls.
- **A window module (`ui`)** is one script (an IIFE that sets the global `BrainSpacePlugin`, with React taken from the app through `window.__brainspaceHost`, so there is one React). The app loads the scripts one after the other and calls `activate(api)` with a `PluginUiApi` (`src/shared/pluginUi.ts`). The API lets it register pages, navigation entries, panels, dashboard blocks, deck actions, deck menu items, card menu items, editor toolbar tools, card renderers and settings sections, call its script, listen to its script's events, and use the app's API.

What a script may ask of the app (`backend.host(...)`, `src/main/pluginHostApi.ts`): the app's own card, deck, study, stats and notes API (an allowlist of channels, never files, windows or other plug-ins), its own settings, its folders (`paths`), a "data changed" notice, and the address and token of an internal MCP server. Settings keys starting with `_` (for example an API key) never reach the window.

The contract is written down in `specs/plugins.md`.

### 2.2 The extension points

| Point | Where it lives | What it does |
| --- | --- | --- |
| `page`, `nav` | window | a page of its own (e.g. a new study mode) and a sidebar entry |
| `panel` | window | a panel beside the page with a top-bar toggle |
| `dashboard.block`, `deck.action`, `deck.menu`, `card.menu` | window | blocks, buttons and menu items on decks and cards |
| `editor.toolbar` | window | a tool in the card editor (selected text, replace selection, insert HTML) |
| `card.render` | window | changes how a card side is shown (output is sanitized afterwards) |
| `settings` | window | a plug-in's own settings section |
| `study.beforeAnswer`, `study.afterAnswer` | script | told before and after an answer is recorded |
| `study.outcome` | script | may adjust the scheduler's due date; the core only accepts a sensible number |
| `study.judgeTypedAnswer`, `cards.suggestVariants` | script | AI help for typed answers and card types |
| `import.format`, `export.format` | script | file formats, offered in menus and Settings › Your data |
| `mcp.tool` | script | extra tools on the external MCP server and the internal one |
| `graph.method` | script | the existing embeddings plug-in for the card graph |

A window module may only register for points it declared in `extends`; anything else makes the load fail.

### 2.3 Checks on every load

Done in `src/main/pluginChecks.ts`, driven by `src/main/pluginManager.ts`. Each step has a deadline and catches everything.

1. **Manifest and files**: the manifest is valid, the id equals the folder name, the named files exist inside the folder.
2. **Process**: the script starts without crashing and answers `$hello`, with a handler for every script-side point the plug-in declared. (The old embeddings plug-in is checked with its `status` request instead.)
3. **Core features**: the candidate plug-in is run against a **scratch** database, service and media folder (its host calls are served from there, so a plug-in under test cannot touch real data). A battery runs with the plug-in's hooks active and strict: database integrity, create and list decks, add three cards (one with a typed variant), edit one, search, set variants, the study queue, answers through the same `answerCard` the app uses (so the study hooks and the scheduler adjustment are exercised), undo, CSV export and import round trip, deck file pack and read round trip, the plug-in's own export formats, backup and integrity again, and its MCP tool definitions. A hook that throws, hangs or returns nonsense fails the check, with a message that names the broken part ("Studying broke: …").
4. **Window**: the window loads the module and `activate` runs without throwing; it reports with `plugin:uiReport`. This step shows as pending until reported.

A plug-in that fails is **turned off**, the app carries on, and a notice names the plug-in and the reason. Further safeguards:

- **Crash marker**: a plug-in is marked "loading" in `plugins.json` until its checks and the window report are done. If the app dies meanwhile, the next start turns that plug-in off with "The app crashed while this plug-in was loading". A normal quit does not count as a crash.
- **Startup**: `start()` runs after the window exists, is never awaited and never throws, and checks plug-ins one after the other.
- **At runtime**: hook failures, timeouts and process crashes add a "strike"; successes remove one; five strikes turn the plug-in off. In the app the hooks are forgiving: a failing or slow plug-in is skipped and never changes what the core does. A plug-in's answer to a filter hook is validated (for example a due date must be a finite number within a sane range).
- **Window**: every contributed part sits in an error boundary, so a throwing part shows a small error box and the rest of the window carries on. A throw within the first seconds is reported and turns the plug-in off. Card renderers run in try/catch and fall back to the original HTML.
- **Install and update**: a new plug-in is staged in its own folder, unpacked with zip-slip protection and size limits, checked, and only then moved in. An update moves the old version aside first; if the new version fails its checks the old one is put back and the user is told. A failed new install stays installed but off, with the failed check shown.

### 2.4 The plug-in manager

`src/renderer/src/views/Plugins.tsx`, reached from the sidebar. It lists each plug-in with name, version, author, description, "Hooks into" (labels from `EXTENSION_POINTS`), permissions, status, an on/off switch, **Reload**, **Uninstall…** (with a "delete its data too" choice) and the last check: each step with a tick or cross, its duration and the error text, plus errors recorded while running. Header buttons install from a file or from a folder and show the result, including that a failed update was rolled back. Notices for turned-off plug-ins appear under the update notice and are dismissible; the page updates live.

### 2.5 Reload and change detection (added after the first version)

So that a changed plug-in does not have to be uninstalled and installed again:

- `PluginManager.reload(id)` reads the plug-in's files again, stops the old process, runs the checks and starts it anew. The window reloads the module because a rebuilt plug-in's module address carries a hash of its files (`?v=<version>-<hash>`). The old "Check again" button became **Reload**, and the channel was renamed `plugin:reload`.
- `PluginManager.watch()` looks every 1.5 seconds at size and modification time of each plug-in's `plugin.json`, script, module and styles. A change that holds still for **two looks** (so a build that is still writing is not loaded half done) reloads that plug-in; a removed folder drops the plug-in; a folder copied in is taken in. A plug-in the user switched off is not touched. `pollChanges()` is public for tests.
- During development, `node plugins/<id>/build.mjs data/plugins/<id>` is enough.

### 2.6 Plug-in MCP tools and the internal MCP server

`mcp.ts` registers tools declared in manifests (string, number and boolean arguments, converted to zod shapes) on the external MCP server. A second, internal MCP server (127.0.0.1, free port, random token, no `add_image`) starts when a plug-in asks for it, and is stopped at quit. The Claude plug-in uses it to give Claude Code BrainSpace's tools over HTTP, instead of the former in-process server.

## 3. The two plug-ins

### 3.1 `plugins/dialog` (the dialog mode)

The voice quiz moved out unchanged in behaviour: an OpenAI model words each card as a spoken question and grades the spoken answer, per-deck language, sending card images to OpenAI as an option, the three voice engines (OpenAI voice, macOS system voice through `say`, macOS voices), and the macOS speech recognition helper (the Swift program moved to `plugins/dialog/native/speech` and is compiled by the plug-in's build on macOS). The OpenAI key is stored as the private setting `_openaiKey`, so it never reaches the window. The audio comes back from the script as base64 MP3.

It registers the page `dialog`, the deck action "Talk" and a deck menu item (macOS only, disabled when nothing is due), and a settings section "Dialog mode". Without the plug-in none of it appears: the `talk` menu command, the ⇧⌘D shortcut, the Talk buttons and the settings are gone from the core. Core code removed: `src/main/dialog.ts`, `src/shared/dialog.ts`, `views/Dialog.tsx`, `DialogSettings.tsx`, `speech.ts`, `dialog.css`, `native/speech`, and the microphone/speech usage texts from `scripts/info-plist.ts`.

### 3.2 `plugins/claude` (the study assistant)

Moved out: the chat controller (`chat.ts`), attachment handling (`chatFiles.ts`), the assistant view, composer, AI-element components and their CSS, and their tests. Changes needed to work as a plug-in:

- Conversations are stored in the plug-in's own SQLite file (`<plugin data>/assistant.db`) through `src/main/sqlite.ts`.
- Access to cards and decks goes through the host (`invoke('decks:list')`, `'cards:get'`, …), so previews and undo became asynchronous.
- Tools go over HTTP from the internal MCP server (server name `brainspace`, so the tool names and the allow and approval lists are unchanged). The allowlist, the denial of Claude Code's built-in tools, `canUseTool` approvals and the stripping of `ANTHROPIC_*` variables are all kept. `add_image` is additionally disallowed.
- Attachments are uploaded to `/plugin/claude/upload` and kept in the plug-in's `files` folder.
- It also provides `cards.suggestVariants` and `study.judgeTypedAnswer`. The prompts, schemas and the model default moved out of `shared/cardTypes.ts`; the core keeps only the validators (`parseSuggestions`, `parseJudgement`).
- The Agent SDK is loaded lazily, so the script starts at once even where Claude Code is missing or not signed in (the plug-in is checked on every load and must start). The SDK dependency left the root `package.json`; `plugins/claude` is a pnpm workspace package.
- `keepAlive` is on, so a running answer is not cut off by the idle stop.

It registers the panel `assistant`, "Ask AI" on decks and cards, and a settings section. The app's `CompanionPanel` stays in core as the generic panel container.

**Sign-in and copy (added after the first version).** The install command shown when Claude Code is missing has a **Copy** button and selectable text. The settings have an **Account** row (`plugins/claude/src/auth.ts`): it shows who is signed in and the plan, with **Sign in with Claude** and **Sign out**. Signing in runs Claude Code's own `claude auth login --claudeai`; the plug-in only passes on the link that command prints and the code the sign-in page shows (a field appears for it), and can cancel. It reads the account through `claude auth status --json` and keeps only `loggedIn`, method, email and plan. The plug-in never sees or stores a token. The chat's "not signed in" messages now point to Settings. I ran `claude auth login` once with the browser disabled to confirm the output format the parser relies on, but I did not complete a real sign-in.

**A stale install was the reason sign-in was "missing".** The copy in `data/plugins/claude` was built before the sign-in work, so it had neither the Account row nor the new text. I rebuilt it into that folder. I also fixed the doubled "Study assistant" title: the app already wraps a plug-in's settings section in a titled panel.

### 3.3 Shared build tooling

`plugins/lib/build.mjs` (Vite programmatic API) builds a script into a single `main.mjs` (Node and Bun built-ins external, `pluginBackend.ts` bundled) and a window module into `ui.js` plus `ui.css` (IIFE `BrainSpacePlugin`; React mapped to the app's; CSS modules and the `@/` alias to `src/renderer/src` supported). `plugins/build.mjs` builds all plug-ins (`pnpm plugins:build`) into `build/plugins/<id>/` and `<id>.bsplugin`. `tsconfig.plugins.json` typechecks `plugins/*/src` and is part of `pnpm typecheck`; `vitest.config.ts` and eslint also cover `plugins/`. `vitest.config.ts` got an `@/` alias so tests can import app components.

## 4. Core changes by area

**Main process** (`src/main`):

- New: `pluginManager.ts` (`PluginManager`, also the app's `Hooks`), `pluginChecks.ts`, `pluginHooks.ts` (one hook-over-processes class used strict by checks and forgiving by the manager), `pluginHostApi.ts`, `pluginInstall.ts` (stage, unpack, pack), `pluginStore.ts` (state file and per-plug-in settings), `pluginTools.ts`, `hooks.ts`, `coreOps.ts` (the operations plug-ins take part in: `answerCard`, `suggestVariants`, `judgeTypedAnswer`, import and export with plug-ins), `serviceHandlers.ts` (the handlers that need only the service, shared by the app and by the scratch checks).
- Changed: `plugins.ts` (process protocol: generic calls, host requests, events, `keepAlive`), `handlers.ts` (built on `serviceHandlers`; new `plugin:*`, `data:importPlugin`, `data:exportPlugin`), `index.ts`, `mediaServer.ts` (routes for a plug-in's module, uploads and files; chat routes removed), `mcp.ts`, `graphMethods.ts` (only offers methods of usable plug-ins), `db.ts` (chat store methods removed, plus `adjustDue` and `integrity`), `service.ts` (`adjustDue`, `cardsForExport`, `importRows`), `menu.ts`.
- Removed: `chat.ts`, `chatFiles.ts`, `dialog.ts` and their tests (moved into the plug-ins).

**Window** (`src/renderer`): the registry, loader, slots, error boundaries and notices in `src/renderer/src/plugins/`; the manager page; wiring in `App.tsx` (routes, panel container, top-bar toggles, notices), `Sidebar.tsx`, `Dashboard.tsx` (deck actions, deck menu items, dashboard blocks, auto-listed import and export items), `Cards.tsx` (card menu items), the editor toolbar and `CardContent` (renderers), `Settings.tsx` (plug-in sections), `Study.tsx`, `AddCardsDialog.tsx`, `VariantsEditor.tsx` and `CardTypeSettings.tsx` (AI features appear only when an enabled plug-in provides them), `bridge.ts` and `shared/api.ts` (plug-in channels; dialog and chat methods removed). The CSP in `index.html` now allows scripts and styles from `http://127.0.0.1:*`, because the app serves plug-in files on this computer. `shadcnBase.module.css` keeps the layer order and resets that the shadcn components need, which used to sit in `chat.module.css`.

**Build and docs**: `package.json` (`plugins:build`, typecheck covers plug-ins, SDK dependency removed), `pnpm-workspace.yaml` (lists `plugins/claude`), `native/build.mjs` and `electrobun.config.ts` (speech helper no longer part of the app), `scripts/*` (speech expectations removed), `tsconfig.web.json` (excludes the Node-side `pluginBackend.ts`). Docs: `README.md` (Plug-ins section), `docs/development.md` (plug-in internals), `docs/help/plugins.md` (new help page), `docs/help/ai.md`, `docs/usage.md`, `docs/help/data.md` and others reworded, `specs/plugins.md` (new), `specs/subscription-ai-chat.md` (pointer line).

## 5. How the work was done

1. I read the app, found where the Claude assistant and the dialog mode connect to it (handlers, bridge, App, Dashboard, Settings, menu, MCP, database), and designed the system.
2. I wrote the contract and core pieces myself: shared plug-in types and manifest parsing, the plug-in UI contract, the script-side `serve` helper, the generic process protocol, hooks and core operations, the host API, the state and install modules, and the new service and store methods.
3. At that point you asked to use branch `feat/plugin-system` (it matched `main`, so I switched with my working changes carried over) and to use workers for the main load. Four background workers then built, on disjoint files: the main-process host, the window host, the dialog plug-in with the build tooling, and the Claude plug-in.
4. I integrated their results: fixed a lint problem and a web-config problem in the shared files, removed a leftover CSS file and a dead rule, added the `@/` alias for tests, updated the README and the help pages, and ran the full typecheck, lint and tests. As an end-to-end check, I installed the two built `.bsplugin` files through the real `PluginManager`; both passed the script and core checks.
5. Follow-up requests: a Copy button for the install command; the sign-in; the reload and change detection; and the fix for the stale installed copy and the doubled title.

## 6. Tests

The manager lifecycle is covered with fixture plug-ins (a working one, and broken ones that crash at start, never answer, throw or hang in studying, answer the scheduler with nonsense, break an export, or fail only once live): checks, crash marker, strikes, window report and timeout, install from folder and zip (including zip-slip), update rollback, uninstall, disabled plug-ins not hooking, `answerCard` unaffected by failing plug-ins, plug-in MCP tools, the media server routes, and change detection (changed file, a manifest change, debouncing of half-written builds, a broken change, removed and copied-in folders, a plug-in the user switched off). Window tests cover the registry, the loader with a fake module, error-boundary isolation, the manager page, and that no AI or voice UI shows without plug-ins. The plug-ins have their own tests (controller with a fake SDK stream and fake host, attachments, prompts, the manifest, the sign-in with a fake login process, the dialog controller with a mocked `fetch`, and a build test that runs the built script through the real protocol). The live Claude test stays skipped.

## 7. Things to know and open points

- **Nothing is committed.** `AGENTS.md` says to commit often in Conventional Commits, with no attribution lines. The changes are large and would split naturally into: shared plug-in types and manager; checks; window host; dialog plug-in; Claude plug-in; docs.
- **Existing assistant conversations** stay in the core database tables (`chat_conversations`, `chat_messages`) and are not migrated to the plug-in's own database. The core migration still creates those tables on purpose, so old data is kept.
- The stored card-types setting `claudeChecks` kept its name, because renaming it would break saved settings; only its labels say "AI".
- `pnpm dev` does not build plug-ins. Build one into `data/plugins/<id>` once; after that the watcher keeps it current.
- The window module of each plug-in is large (about 2.7 to 2.9 MB for the dialog and Claude plug-ins) because they bundle app components such as the card renderer with MathJax and the highlighter. It loads when the window starts.
- Not verified: running the whole app with the plug-ins, the look in both themes, the macOS helper, and a complete sign-in against Anthropic.
- If a plug-in is installed through the manager and the app was started before the reload feature, restart it or click Reload once.
- `.claude/workflows/CLAUDE.md` is an untracked file that was already there; I did not create it.

## 8. How to create a plug-in

This section is for someone who wants to write a plug-in. It uses what exists in the repository: the contract in `specs/plugins.md`, the types in `src/shared/plugins.ts`, `src/shared/pluginUi.ts` and `src/shared/pluginBackend.ts`, the build helper in `plugins/lib/`, and `plugins/dialog` as a complete example.

### 8.1 Decide what the plug-in is made of

| It needs… | It has… | Example |
| --- | --- | --- |
| to react to studying, answer AI questions, read or write files, talk to a service, add MCP tools, import or export formats | a **script** (`main`) | `study.afterAnswer`, `import.format` |
| to show something in the window: a page, button, menu item, panel, block, editor tool, card rendering, settings | a **window module** (`ui`) | `deck.action`, `settings` |
| both | both; the window module calls the script with `api.call(name, ...)` | the dialog plug-in |

At least one of `main` and `ui` is required. A plug-in that only has a `ui` has no process and cannot hook into the script-side points. A script never touches the window directly: it answers calls and sends events.

### 8.2 The manifest (`plugin.json`)

It sits at the top of the plug-in folder and is validated by `parseManifest` (`src/shared/plugins.ts`) each time the plug-in loads.

| Field | Required | Meaning |
| --- | --- | --- |
| `id` | yes | `a-z`, `0-9` and `-`, at most 40 characters, and **equal to the folder name** |
| `name`, `version` | yes | shown in the manager; give every release a new `version` |
| `author`, `description` | no | shown in the manager |
| `api` | no | the plug-in interface it is written for (now `1`); a higher number than the app's is refused |
| `main` | one of the two | the script, relative to the folder (built: `main.mjs`) |
| `ui`, `styles` | one of the two | the window module and its CSS (built: `ui.js`, `ui.css`); name `styles` only when the build produces a CSS file |
| `extends` | no | the extension points it uses (table below); the manager shows them |
| `permissions` | no | `cards`, `network`, `files`, `programs`; informational, shown to the user before they switch the plug-in on |
| `mcpTools` | no | tools for the MCP server: `{ name, description, arguments: { <name>: { type: "string" \| "number" \| "boolean", description, optional? } } }` |
| `importFormats`, `exportFormats` | no | `{ id, label, extensions }` and `{ id, label, extension }`; the app lists them in menus and Settings › Your data |
| `keepAlive` | no | keep the script running when idle (default: it is stopped after a minute without requests and started again by the next one) |

Paths must stay inside the folder; the files named must exist. Declaring `mcpTools`, `importFormats` or `exportFormats` also adds `mcp.tool`, `import.format` or `export.format` to `extends`.

### 8.3 The extension points and what each one needs

**Window module** (register in `activate`, only for points listed in `extends`; anything else makes the load fail):

| Point | Register with | What you give |
| --- | --- | --- |
| `page` | `register.page` | `{ id, title, icon?, render({ host, params }) }`; open it with `host.openPage(id, params)` |
| `nav` | `register.nav` | `{ id, label, icon?, pageId, params? }`: a sidebar entry that opens one of your pages |
| `panel` | `register.panel` | `{ id, title, icon, render({ host, request, requestId, close }) }`; the top bar gets a toggle button; `host.openPanel(id, request)` opens it with a request |
| `dashboard.block` | `register.dashboardBlock` | `{ id, title, render({ host, deck }) }` |
| `deck.action` | `register.deckAction` | `{ id, label, icon?, title?, visible?(deck), disabled?(deck), onClick(deck, host) }` (`deck` is null on "All decks") |
| `deck.menu` | `register.deckMenu` | `{ id, label, visible?(deck), onClick(deck, host) }` |
| `card.menu` | `register.cardMenu` | `{ id, label, onClick(card, host) }` |
| `editor.toolbar` | `register.editorTool` | `{ id, label, icon, run(editor, host) }` with `editor.selectedText()`, `replaceSelection(text)`, `insertHtml(html)` |
| `card.render` | `register.cardRenderer` | `(html, { side, cardId }) => html`; synchronous and fast; the result is sanitized afterwards |
| `settings` | `register.settings` | `{ id, title, render({ host }) }`; the app draws the titled panel around it, so render only the content |

**Script** (a handler with the point's name in `serve`; the checks refuse a declared point without a handler):

| Point | Called with | Should return |
| --- | --- | --- |
| `study.beforeAnswer` | `{ cardId, deckId, rating, takenMs }` | nothing |
| `study.afterAnswer` | the same plus `leech`, `suspended`, `due` | nothing |
| `study.outcome` | `{ cardId, due, intervalDays }` | `{ ...outcome, due }` with a new due date (epoch ms, within a sane range), or null for no change; anything else is ignored |
| `study.judgeTypedAnswer` | `(question, expected, given)` | `{ verdict: "right" \| "partly" \| "wrong", feedback }` |
| `cards.suggestVariants` | `(front, back, types)` | `{ variants: [...] }` of the card types in `src/shared/cardTypes.ts`; invalid ones are dropped |
| `import.format` | `(formatId, fileName, base64)` | `{ deck?: "Path::Of::Deck", cards: [{ front, back, tags? }] }` |
| `export.format` | `(formatId, cards)` | `{ content, base64? }` (UTF-8 text, or base64 for binary) |
| `mcp.tool` | `(toolName, args)` | text or any JSON value; an error becomes a tool error |

Any other handler name is yours: the window module calls it with `api.call('name', ...args)`.

### 8.4 A complete small example

A plug-in "Answer counter": the script counts answers, the window shows the number on every deck dashboard and has a button to reset it. Put it in `plugins/answer-counter/` (id equals folder name).

`plugins/answer-counter/plugin.json`

```json
{
  "id": "answer-counter",
  "name": "Answer counter",
  "version": "1.0.0",
  "author": "You",
  "description": "Counts the answers you give and shows the number on the deck dashboard.",
  "api": 1,
  "main": "main.mjs",
  "ui": "ui.js",
  "extends": ["study.afterAnswer", "dashboard.block", "deck.action"],
  "permissions": ["cards"]
}
```

`plugins/answer-counter/src/main.ts` (the script)

```ts
import { serve } from '../../../src/shared/pluginBackend'

const handlers: Parameters<typeof serve>[0] = {}
const backend = serve(handlers)

async function count(): Promise<number> {
  const settings = await backend.host<Record<string, unknown>>('settings.all')
  return typeof settings.answers === 'number' ? settings.answers : 0
}

Object.assign(handlers, {
  'study.afterAnswer': async () => {
    const next = (await count()) + 1
    await backend.host('settings.set', 'answers', next)
    backend.emit('answers', { count: next })
  },
  count,
  reset: async () => {
    await backend.host('settings.set', 'answers', null)
    backend.emit('answers', { count: 0 })
  }
})
```

`plugins/answer-counter/src/ui.tsx` (the window module; React comes from the app, so import hooks from `react` as usual)

```tsx
import { useEffect, useState } from 'react'
import type { PluginUiApi } from '../../../src/shared/pluginUi'

export function activate(api: PluginUiApi): void {
  function Count() {
    const [count, setCount] = useState<number | null>(null)
    useEffect(() => {
      void api.call<number>('count').then(setCount)
      return api.on('answers', (payload) => setCount((payload as { count: number }).count))
    }, [])
    return <p>{count === null ? '…' : `${count} answers given`}</p>
  }

  api.register.dashboardBlock({ id: 'count', title: 'Answers', render: () => <Count /> })
  api.register.deckAction({
    id: 'reset',
    label: 'Reset count',
    onClick: (_deck, host) => void api.call('reset').then(() => host.notify('Counter reset'))
  })
}
```

`plugins/answer-counter/build.mjs`

```js
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildPlugin, cliOptions } from '../lib/build.mjs'

await buildPlugin({
  id: 'answer-counter',
  dir: dirname(fileURLToPath(import.meta.url)),
  backend: { entry: 'src/main.ts' },
  ui: { entry: 'src/ui.tsx' },
  ...cliOptions()
})
```

Build it into the data folder of `pnpm dev` and it is picked up by the running app (see 8.7):

```sh
node plugins/answer-counter/build.mjs data/plugins/answer-counter
```

### 8.5 What the script can do

- **Protocol:** `serve(handlers)` reads one JSON object per line on stdin and writes one per line on stdout. **Never write to stdout yourself** (no `console.log`): lines that are not protocol are ignored, so output is lost and a stray write can confuse the app. Use `console.error` (stderr) for logs; the last stderr lines appear in the error if the script ends unexpectedly.
- **Asking the app** with `backend.host(name, ...args)`:
  - `invoke(channel, ...args)`: the app's own API, for an allowlist of channels: `decks:*` (list, recent, create, rename, move, setLook, setDashboard, getOptions, setOptions, delete, forget), `cards:*` (add, update, delete, suspend, reset, move, search, get, intervals, setVariants, addVariants), `study:session`, `study:answer`, `study:undo`, `stats:get`, `stats:heatmap`, `undo:change`, `settings:get` and `notes:read`, `notes:tree`, `notes:search`, `notes:backlinks`. Anything else (files, windows, other plug-ins) is refused.
  - `settings.all()` and `settings.set(key, value)`: the plug-in's own settings (null removes a key). **Keys starting with `_` are never given to the window**: keep API keys and tokens there.
  - `paths()`: `{ data, media }`, the plug-in's own data folder and the folder of the card images.
  - `mcp()`: address and token of the internal MCP server (loopback, random token) for a plug-in that lets an AI use BrainSpace's tools; null if unavailable.
  - `changed()`: tells the window that cards or decks changed, so it reloads them.
- **Telling the window** with `backend.emit(name, payload)`; the window module listens with `api.on(name, handler)`. Both sides pass JSON only: send binary data as base64.
- **Environment:** `BRAINSPACE_PLUGIN_ID`, `BRAINSPACE_PLUGIN_DATA` (your data folder, the same as `paths().data`) and `BRAINSPACE_MEDIA_DIR`. Keep state on disk, not only in memory: a script without `keepAlive` is stopped after a minute without requests.
- **Time:** study hooks have about 2 seconds (`notify`, `study.outcome`); `study.judgeTypedAnswer`, `cards.suggestVariants` and window requests have up to 120 seconds. A hook that fails or is too slow is skipped, adds a "strike", and five strikes turn the plug-in off.
- **Runtime:** the app's own Bun. Native modules and SQLite work through `bun:sqlite` (see `src/main/sqlite.ts`, which also runs under Node for tests). Uploads from the window arrive in your `upload(base64)` handler, and files you keep in `<data>/files/` are served at `{mediaBase}/plugin/<id>/files/<name>` (`api.fileUrl(name)`); declare the handlers `upload` and `removeUpload` if you take uploads.
- **Many dependencies:** bundle them with the build (the Claude plug-in bundles its SDK) so that nothing needs installing on the user's computer. A plug-in with its own npm packages needs a `package.json` in its folder and an entry in `pnpm-workspace.yaml` so that `pnpm install` and the lockfile include them.
- **Not allowed:** importing anything from `electrobun`, reaching into the app's files, or relying on being the only plug-in (ids of registered parts are scoped per plug-in; MCP tool names that are already taken are left out).

### 8.6 What the window module can do

- `activate(api)` is called once after the script passed its checks. `api` has: `call`, `on`, `app` (the app's API, `window.api`), `settings.all()` and `settings.set()` (the visible settings), `fileUrl`, `uploadUrl`, `register`, `id` and `version`.
- Built as one script (IIFE `BrainSpacePlugin`). `react`, `react/jsx-runtime` and `react-dom` come from the app, so there is one React; do not bundle your own.
- You may import the app's own components and helpers at build time through the `@/` alias (`@/components/shadcn/button`, `@/util`, …). They are bundled into your `ui.js`, which makes it larger: importing the card renderer pulls in MathJax and the highlighter and adds about 2.7 MB. Import only what you need.
- Follow `AGENTS.md` for UI: CSS modules, the shadcn components, `lucide-react` icons, colors from the CSS variables, and check both themes.
- Every part you register is wrapped in an error boundary. If a part throws, a small error box replaces it and the rest of the window carries on; a throw in the first seconds after loading turns the plug-in off. `card.render` runs in a try/catch and falls back to the original HTML.
- A window module that throws in `activate`, loads slowly (10 seconds) or registers a point it did not declare fails the window check and the plug-in is turned off with that message.

### 8.7 Build, install, reload, pack

| Goal | Command |
| --- | --- |
| build into `build/plugins/<id>/` and `<id>.bsplugin` | `node plugins/<id>/build.mjs --pack` (`pnpm plugins:build` does it for every plug-in that has a `build.mjs`) |
| build straight into the running app's data folder | `node plugins/<id>/build.mjs data/plugins/<id>` |
| install | plug-in manager › **Install from file…** (a `.bsplugin`) or **Install from folder…** |
| update | install a newer build of the same id; if it fails its checks, the old version is put back |
| reload after changing files | automatic for folders in the data folder (the app looks every 1.5 s and reloads a change that has held still for two looks), or **Reload** in the manager |

A `.bsplugin` is a zip with `plugin.json` at its top (or inside one single top-level folder). `zip -r ../my-plugin.bsplugin .` inside the folder works too. Archives with paths that lead out of the folder are refused, and the unpacked size is limited (600 MB). Without the build helper, hand-written plain JavaScript works as well: the script needs `serve`, which you can copy as a plain `.mjs` file from `src/shared/pluginBackend.ts` (as `src/main/__tests__/pluginFixtures.ts` does for its fixtures).

### 8.8 What the checks run, and how to pass them

On every load (start, install, update, switching on, reload) the plug-in goes through the four steps in 2.3. To pass:

- **manifest:** valid JSON, the id equals the folder name, every file you name exists. The message says what is wrong (for example "the main script must stay inside the plug-in's folder").
- **process:** the script starts within 15 seconds and answers `$hello` (done for you by `serve`). It must not exit, and must have a handler for every script-side point in `extends`. Do heavy start-up work lazily (load big libraries on first use, as the Claude plug-in does with its SDK), so a missing service or key never stops it from starting.
- **core:** your hooks run for real against a scratch database: studying, import/export and the rest. So `study.beforeAnswer`, `study.afterAnswer` and `study.outcome` must answer within 5 seconds, not throw, and `study.outcome` must return a sane due date or null. Your `export.format` is called with the scratch cards and must return `{ content }`. Host calls in the check go to the scratch data, so nothing real is touched.
- **window:** `activate` returns without throwing and only registers declared points.

If a check fails the user sees which plug-in, which step and why, and the manager keeps the result. A failed new install stays installed but off; a failed update is rolled back.

To test your own plug-in:

- Run the script directly: `echo '{"id":1,"op":"call","name":"$hello","args":[]}' | node build/plugins/<id>/main.mjs` should print the list of your handlers.
- Put unit tests next to the sources as `plugins/<id>/src/*.test.ts`: `pnpm test` runs them. Keep logic in classes that take `host` and `emit` as parameters, like `DialogController` does, so a test can fake them (see `plugins/dialog/src/controller.test.ts`).
- `plugins/dialog/build.test.mjs` builds a plug-in into a temporary folder and runs the built script through the real protocol; copy it for your own.
- To exercise the whole load, install the built `.bsplugin` through a `PluginManager` in a test, as `src/main/__tests__/pluginManager.test.ts` does with its fixtures in `src/main/__tests__/fixtures/plugins/` (a working one and broken ones to learn from).
- Run `pnpm typecheck` (`tsconfig.plugins.json` covers `plugins/*/src`) and `pnpm lint`.

### 8.9 Checklist and common mistakes

- The folder name, `id` and the `id` you pass to `buildPlugin` are the same.
- Every point you register or handle is in `extends`; every script-side point in `extends` has a handler.
- Nothing writes to stdout in the script.
- Secrets are stored under keys starting with `_`; the window never sees them, and the plug-in's settings UI shows only what it needs (for example "key ends in …1234").
- Permissions in the manifest say what the plug-in really does (network, programs, files, cards).
- The version is raised for every release, so that the manager shows an update and the window loads the new module instead of a cached one (the app also adds a hash of the files to the module's address on every reload).
- Long work reports progress or runs in the background; a window request that takes more than 120 seconds fails.
- The settings section renders only its content (the app draws the panel and the title).
- Do not import large app components just for a small piece of UI; the window loads your `ui.js` when it starts.

### 8.10 Where to look

- `plugins/dialog`: a plug-in with both parts, a page, buttons and a settings section, private settings, process spawning, a native helper and a build with one extra step.
- `plugins/embeddings`: the older protocol for card-graph methods (`status`, `prepare`, `embed` instead of `$hello`), built with npm; plug-ins that declare `methods` are checked through `status`.
- `src/main/__tests__/fixtures/plugins/fake-hooks`: the smallest plug-in that uses most script-side points, with import and export formats and an MCP tool.
- `src/shared/pluginUi.ts`: the exact types of everything `api.register` accepts.
