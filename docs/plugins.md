# Plug-ins: how they work and how to write one

This page explains how BrainSpace's plug-in system is built and how to write a plug-in. For using plug-ins as a user,
see the in-app help ([docs/help/plugins.md](help/plugins.md)). The contract between the parts (channels, files served)
is in [specs/plugins.md](../specs/plugins.md); the main-process internals are listed in
[development.md](development.md#plug-ins).

Plug-ins in this repository: `plugins/dialog` (the dialog mode, a voice quiz with OpenAI) and `plugins/embeddings`
("Meaning", card similarity by embeddings in the card graph, which still uses an older protocol, see
[The older protocol](#the-older-protocol-of-pluginsembeddings)). They are not part of the app: build and install them
as described below.

## 1. How it works

### 1.1 What a plug-in is

A folder, or a `.bsplugin` file (a zip with `plugin.json` at its top), installed into `<data dir>/plugins/<id>/`. Its
settings and files are kept apart from its code in `<data dir>/plugin-data/<id>/`, so an update replaces code only and
uninstalling can optionally delete the data too. `<data dir>/plugins.json` stores the user's on/off switch, the latest
check result and a crash marker.

`plugin.json` is parsed and validated by `parseManifest` in `src/shared/plugins.ts`. A plug-in has up to two parts:

- **A script (`main`)** runs in **its own process** (the app's own Bun). It talks to the app in JSON lines over
  stdin and stdout (`src/main/plugins.ts`; the plug-in's side is `serve(handlers)` in `src/shared/pluginBackend.ts`).
  A crash, a hang or a memory problem ends only that process. The plug-in's functions are called by name: the
  extension points (`study.beforeAnswer`, `study.afterAnswer`, `study.outcome`, `study.judgeTypedAnswer`,
  `cards.suggestVariants`, `import.format`, `export.format`, `mcp.tool`) and any other name its window module calls.
- **A window module (`ui`)** is one script (an IIFE that sets the global `BrainSpacePlugin`, with React taken from the
  app through `window.__brainspaceHost`, so there is one React). The app loads the modules one after the other and
  calls `activate(api)` with a `PluginUiApi` (`src/shared/pluginUi.ts`). The API lets it register pages, navigation
  entries, panels, dashboard blocks, deck actions, deck menu items, card menu items, editor toolbar tools, card
  renderers and settings sections, call its script, listen to its script's events, and use the app's API.

What a script may ask of the app (`backend.host(...)`, `src/main/pluginHostApi.ts`): the app's own card, deck, study,
stats and notes API (an allowlist of channels), its own settings, its folders, a "data changed" notice, and the
address and token of an internal MCP server. Section 5 says what this allowlist is and is not.

### 1.2 The extension points

| Point | Where it lives | What it does |
| --- | --- | --- |
| `page`, `nav` | window | a page of its own (for example a new study mode) and a sidebar entry |
| `panel` | window | a panel beside the page with a top-bar toggle |
| `dashboard.block`, `deck.action`, `deck.menu`, `card.menu` | window | blocks, buttons and menu items on decks and cards |
| `editor.toolbar` | window | a tool in the card editor (selected text, replace selection, insert HTML) |
| `card.render` | window | changes how a card side is shown (the output is sanitized afterwards) |
| `settings` | window | a plug-in's own settings section |
| `study.beforeAnswer`, `study.afterAnswer` | script | told before and after an answer is recorded |
| `study.outcome` | script | may adjust the scheduler's due date; the core only accepts a sensible number |
| `study.judgeTypedAnswer`, `cards.suggestVariants` | script | AI help for typed answers and card types |
| `import.format`, `export.format` | script | file formats, offered in menus and Settings › Your data |
| `mcp.tool` | script | extra tools on the external MCP server and the internal one |
| `graph.method` | script | embeddings for the card graph (the older protocol) |

A window module may only register for points it declared in `extends`; anything else makes the load fail.

### 1.3 Checks on every load

Done in `src/main/pluginChecks.ts`, driven by `src/main/pluginManager.ts`. Each step has a deadline and catches
everything.

1. **Manifest and files**: the manifest is valid, the id equals the folder name, the named files exist inside the
   folder.
2. **Process**: the script starts without crashing and answers `$hello`, with a handler for every script-side point
   the plug-in declared.
3. **Core features**: the plug-in is run against a **scratch** database, service and media folder (its host calls are
   served from there) with its hooks active and strict: database integrity, create and list decks, add cards (one with
   a typed variant), edit one, search, set variants, the study queue, answers through the same `answerCard` the app
   uses (so the study hooks and the scheduler adjustment are exercised), undo, CSV export and import round trip,
   deck file pack and read round trip, the plug-in's own export formats, backup and integrity again, and its MCP tool
   definitions. A hook that throws, hangs or returns nonsense fails the check, with a message that names the broken
   part ("Studying broke: …").
4. **Window**: the window loads the module and `activate` runs without throwing; it reports with `plugin:uiReport`.
   This step shows as pending until reported.

**What the checks are for.** They find plug-ins that crash, hang or break the app's core features. They do not find
plug-ins that are harmful: a plug-in can tell that it runs against a scratch copy (for example from the data it is
given) and behave well only then. Passing the checks says nothing about what a plug-in does with the rest of the
computer. See "Security and trust" below.

A plug-in that fails is **turned off**, the app carries on, and a notice names the plug-in and the reason. More
safeguards:

- **Crash marker**: a plug-in is marked "loading" in `plugins.json` until its checks and the window report are done.
  If the app dies meanwhile, the next start turns that plug-in off with "The app crashed while this plug-in was
  loading". A normal quit does not count as a crash.
- **Startup**: `start()` runs after the window exists, is never awaited and never throws, and checks plug-ins one
  after the other.
- **At runtime**: hook failures, timeouts and process crashes add a "strike"; successes remove one; five strikes turn
  the plug-in off. In the app the hooks are forgiving: a failing or slow plug-in is skipped and never changes what the
  core does. A plug-in's answer to a filter hook is validated (a due date must be a finite number within a sane
  range).
- **Window**: every contributed part sits in an error boundary, so a throwing part shows a small error box and the rest
  of the window carries on. A throw in the first seconds is reported and turns the plug-in off. Card renderers run in
  try/catch and fall back to the original HTML.

### 1.4 Installing, updating and removing

Installing is two steps (`plugin:stage` or `plugin:stageFolder`, then `plugin:install(token)`):

1. After the user picks a `.bsplugin` file or a folder, the app unpacks it into a staging folder (refusing paths that
   lead outside it, and too many or too large files) and the plug-in manager shows a **confirmation**: name, version,
   author, description, a warning that a plug-in is a program that can do anything the user can do and should only be
   installed from someone they trust, what it hooks into, what it **declares** that it does (its manifest's
   permissions, which BrainSpace does not check), and that BrainSpace has not checked it. For an update, the newly
   declared permissions are shown as well. Nothing of the plug-in has run at this point. If the user cancels,
   `plugin:discardStaged(token)` removes the staging folder.
2. Only after the user confirms, the plug-in is moved in, checked (section 1.3) and started.

A new plug-in that fails its checks stays installed but off, with the failed step shown. An update moves the old
version aside first; if the new version fails its checks, the old one is put back and the user is told.

### 1.5 The plug-in manager

`src/renderer/src/views/Plugins.tsx`, shown in the **Plug-ins** section of Settings. It lists each plug-in with name, version, author,
description, "Hooks into", what the plug-in says it does (its declared permissions), status, an on/off switch,
**Reload**, **Uninstall…** (with a "delete its data too" choice) and the last check: each step with a tick or cross,
its duration and the error text, plus errors recorded while running. Notices for turned-off plug-ins appear under the
update notice and can be dismissed; the page updates live.

### 1.6 Reload and change detection

- `PluginManager.reload(id)` reads the plug-in's files again, stops the old process, runs the checks and starts it
  anew. The window reloads the module because a rebuilt plug-in's module address carries a hash of its files
  (`?v=<version>-<hash>`).
- `PluginManager.watch()` looks every 1.5 seconds at the size and modification time of each plug-in's `plugin.json`,
  script, module and styles. A change that holds still for **two looks** (so a build that is still writing is not
  loaded half done) reloads that plug-in; a removed folder drops the plug-in; a folder copied in is taken in. A plug-in
  the user switched off is not touched.
- During development, `node plugins/<id>/build.mjs data/plugins/<id>` is enough.

### 1.7 Plug-in MCP tools and the internal MCP server

`mcp.ts` registers tools declared in manifests (string, number and boolean arguments, converted to zod shapes) on the
external MCP server. A second, internal MCP server (127.0.0.1, free port, random token, no `add_image`) starts when a
plug-in asks for it with `backend.host('mcp')` and is stopped at quit. It exists so that a plug-in can give an AI
program BrainSpace's tools over HTTP.

## 2. Security and trust

**A plug-in is a program, and installing one means trusting its author.** Install plug-ins only from people you
trust. These are the facts behind that sentence.

- **A plug-in's script is an ordinary program** run by the app's Bun with all the user's rights: it can read and write
  the user's files, use the network and start other programs. Running in its own process protects the app from
  crashes, not the computer from the plug-in. The script gets a reduced environment: `PATH`, `HOME`, `USER`,
  `LOGNAME`, `SHELL`, `LANG`, `LC_*`, `TZ`, the temp folders, the Windows system variables, `XDG_*`, proxy and SSL
  certificate variables, `DISPLAY` and the Wayland variables, and everything that starts with `BRAINSPACE_`. Other variables of
  the app's environment, such as API keys and tokens, are not passed on. This keeps secrets out by accident; it does
  not stop a plug-in from reading files or asking other programs.
- **The host API allowlist is not a sandbox.** `backend.host('invoke', channel, …)` only reaches the channels of the
  app's API listed in `src/main/pluginHostApi.ts`; that limits what a plug-in can ask the app, not what the plug-in's
  own process can do. `settings:get` returns only an allow list of settings (`cardTypes`); every other setting, such as the MCP server's token, is hidden, and a new setting stays hidden until it is added to the list on purpose.
- **A plug-in's window module runs inside the app's own window.** It gets the whole app API (`api.app`, the same
  object as `window.api`), which is internal and has no version. It can do whatever the window can do, including
  reading the page.
- **The manifest's `permissions` are declarations, not enforced.** BrainSpace shows them before installing so the
  user knows what the author says the plug-in does; nothing stops a plug-in from doing more.
- **The checks do not find malicious plug-ins**, only plug-ins that crash, hang or break core features (section
  1.3). A plug-in can recognize the scratch copy.
- **A plug-in can change its own files and other plug-ins' files**, since all of them are ordinary files in the data
  folder, and the app reloads a plug-in when its files change.
- **Plug-in settings are stored as plain JSON** in `<data dir>/plugin-data/<id>/settings.json`. On macOS and Linux only
  the user can read the file (mode 0600, folder 0700; an older, more open file is tightened the next time the app reads
  or writes it). On Windows the file relies on the permissions of the user's profile folder. Settings whose name starts
  with `_` are secrets, an API key for example. They are kept in the system's keychain (the Keychain on macOS, the
  Credential Manager on Windows, the Secret Service on Linux), service `BrainSpace plug-ins`, name `<id>/<key>`, and the
  file only lists their names under `$keychain`. **When the keychain cannot keep a secret (locked, no Secret Service,
  no answer within a minute), `settings.set` fails with an error and nothing is stored**: a secret is never written to
  the file instead. A secret an older version left in the file stays there, and is still given to the plug-in, until the
  plug-in reads its settings and the app has moved it to the keychain and read it back; if that fails it is tried
  again at the next read. An older app version does not find a moved secret. The window module never receives `_`
  settings. The keychain protects copies of the data folder and backups, not against a plug-in or any program running
  as the same user: the app gives a plug-in its own secrets when it asks. Uninstalling a plug-in with its data removes
  the folder at once and deletes its secrets from the keychain in the background (before anything the plug-in stores
  after a reinstall); if the keychain does not answer they stay there. When a plug-in clears a secret and the keychain
  cannot delete it, the call fails and the name stays listed.
- **`backend.host('mcp')` hands out the internal MCP server** with its whole tool set: the address and token let a
  plug-in (or a program it starts) read, change and delete cards, as the tools allow.
- **The window's content security policy allows scripts and styles from `http://127.0.0.1:*`**, any local port, so
  that the plug-in files the app serves can load (`src/renderer/index.html`). This is a known loosening: it should be
  narrowed to the media server's port. Until then, a script served by any other program on a local port would also be allowed
  to load in the window.
- **There is no signing and no publisher check.** BrainSpace cannot tell who made a `.bsplugin` file.

The install confirmation (section 1.4) is there so that nothing of a plug-in runs before the user has seen what it
declares and has been told to trust the source.

## 3. What a plug-in cannot do yet

- A script gets no events when cards or decks change (only when answers are recorded and the other script-side points
  fire).
- No new card types: a plug-in can suggest the existing ones (`cards.suggestVariants`) but not define others.
- `card.render` is synchronous only: it gets HTML and returns HTML at once.
- The scheduler: only the due date can be adjusted (`study.outcome`), not the stability, difficulty or state.
- An import carries only front, back and tags.
- Notes are read-only for scripts.
- No menu items or keyboard shortcuts in the application menu (so the dialog mode has no ⇧⌘D).
- No themes, no sync targets.
- Plug-ins cannot depend on each other.
- No events for app start, deck open or end of studying.

## 4. How to write a plug-in

This section uses what exists in the repository: the contract in `specs/plugins.md`, the types in
`src/shared/plugins.ts`, `src/shared/pluginUi.ts` and `src/shared/pluginBackend.ts`, the build helper in
`plugins/lib/`, and `plugins/dialog` as a complete example.

### 4.1 Decide what the plug-in is made of

| It needs… | It has… | Example |
| --- | --- | --- |
| to react to studying, answer AI questions, read or write files, talk to a service, add MCP tools, import or export formats | a **script** (`main`) | `study.afterAnswer`, `import.format` |
| to show something in the window: a page, button, menu item, panel, block, editor tool, card rendering, settings | a **window module** (`ui`) | `deck.action`, `settings` |
| both | both; the window module calls the script with `api.call(name, ...)` | the dialog plug-in |

At least one of `main` and `ui` is required. A plug-in that only has a `ui` has no process and cannot hook into the
script-side points. A script never touches the window directly: it answers calls and sends events.

### 4.2 The manifest (`plugin.json`)

It sits at the top of the plug-in folder and is validated by `parseManifest` each time the plug-in loads.

| Field | Required | Meaning |
| --- | --- | --- |
| `id` | yes | `a-z`, `0-9` and `-`, at most 40 characters, and **equal to the folder name** |
| `name`, `version` | yes | shown in the manager; give every release a new `version` |
| `author`, `description` | no | shown in the manager |
| `api` | no | the plug-in interface it is written for (now `1`); a higher number than the app's is refused |
| `main` | one of the two | the script, relative to the folder (built: `main.mjs`) |
| `ui`, `styles` | one of the two | the window module and its CSS (built: `ui.js`, `ui.css`); name `styles` only when the build produces a CSS file |
| `extends` | no | the extension points it uses (table in 1.2); the manager shows them |
| `permissions` | no | `cards`, `network`, `files`, `programs`; what the plug-in **says** it does, shown to the user before installing. Not enforced |
| `mcpTools` | no | tools for the MCP server: `{ name, description, arguments: { <name>: { type: "string" \| "number" \| "boolean", description, optional? } } }` |
| `importFormats`, `exportFormats` | no | `{ id, label, extensions }` and `{ id, label, extension }`; the app lists them in menus and Settings › Your data |
| `keepAlive` | no | keep the script running when idle (default: it is stopped after a minute without requests and started again by the next one) |

Paths must stay inside the folder; the files named must exist. Declaring `mcpTools`, `importFormats` or `exportFormats`
also adds `mcp.tool`, `import.format` or `export.format` to `extends`.

The interface number `api: 1` covers only the manifest and the extension points (what you register in the window and
the handlers a script offers). It does **not** cover `api.app`: that is the app's own internal interface
(`window.api`), has no version and can change with any release of BrainSpace. A plug-in that uses `api.app` can break
when the app changes; keep such use small and in one place.

### 4.3 The extension points and what each one needs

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

### 4.4 A complete small example

A plug-in "Answer counter": the script counts answers, the window shows the number on every deck dashboard and has a
button to reset it. Put it in `plugins/answer-counter/` (id equals folder name).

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

Build it into the data folder of `pnpm dev` and it is picked up by the running app (see 4.7):

```sh
node plugins/answer-counter/build.mjs data/plugins/answer-counter
```

### 4.5 What the script can do

- **Protocol:** `serve(handlers)` reads one JSON object per line on stdin and writes one per line on stdout. **Never
  write to stdout yourself** (no `console.log`): lines that are not protocol are ignored, so output is lost and a
  stray write can confuse the app. Use `console.error` (stderr) for logs; the last stderr lines appear in the error if
  the script ends unexpectedly.
- **Asking the app** with `backend.host(name, ...args)`:
  - `invoke(channel, ...args)`: the app's own API, for an allowlist of channels: `decks:*` (list, recent, create,
    rename, move, setLook, setDashboard, getOptions, setOptions, delete, forget), `cards:*` (add, update, delete,
    suspend, reset, move, search, get, intervals, setVariants, addVariants), `study:session`, `study:answer`,
    `study:undo`, `stats:get`, `stats:heatmap`, `undo:change`, `settings:get` (only the `cardTypes` setting; every other
    setting is hidden) and `notes:read`, `notes:tree`, `notes:search`, `notes:backlinks`. Other channels (files, windows,
    other plug-ins) are refused. This is a limit on what the plug-in can ask the app, not a sandbox (section 2).
  - `settings.all()` and `settings.set(key, value)`: the plug-in's own settings (null removes a key). **Keys starting
    with `_` are never given to the window.** They are kept in the system's keychain; if it cannot keep one, `settings.set` rejects with an error and nothing is stored (section 2). The plug-in always gets its own secrets back.
  - `paths()`: `{ data, media }`, the plug-in's own data folder and the folder of the card images.
  - `mcp()`: address and token of the internal MCP server (loopback, random token) for a plug-in that lets an AI use
    BrainSpace's tools; null if unavailable. It gives access to the whole tool set.
  - `changed()`: tells the window that cards or decks changed, so it reloads them.
- **Telling the window** with `backend.emit(name, payload)`; the window module listens with `api.on(name, handler)`.
  Both sides pass JSON only: send binary data as base64.
- **Environment:** the script's environment is reduced (section 2). It has `BRAINSPACE_PLUGIN_ID`,
  `BRAINSPACE_PLUGIN_DATA` (your data folder, the same as `paths().data`) and `BRAINSPACE_MEDIA_DIR`. Do not expect
  variables such as API keys to be there; ask the user and keep them in the plug-in's settings. Keep state on disk,
  not only in memory: a script without `keepAlive` is stopped after a minute without requests.
- **Time:** study hooks have about 2 seconds (`notify`, `study.outcome`); `study.judgeTypedAnswer`,
  `cards.suggestVariants` and window requests have up to 120 seconds. A hook that fails or is too slow is skipped, adds
  a "strike", and five strikes turn the plug-in off.
- **Runtime:** the app's own Bun. SQLite works through `bun:sqlite` (see `src/main/sqlite.ts`, which also runs under
  Node for tests). Uploads from the window arrive in your `upload(base64)` handler, and files you keep in
  `<data>/files/` are served at `{mediaBase}/plugin/<id>/files/<name>` (`api.fileUrl(name)`); declare the handlers
  `upload` and `removeUpload` if you take uploads.
- **Many dependencies:** bundle them with the build so that nothing needs installing on the user's computer. A plug-in
  with its own npm packages needs a `package.json` in its folder and an entry in `pnpm-workspace.yaml` so that
  `pnpm install` and the lockfile include them.
- **Not allowed:** importing anything from `electrobun`, reaching into the app's files, or relying on being the only
  plug-in (ids of registered parts are scoped per plug-in; MCP tool names that are already taken are left out).

### 4.6 What the window module can do

- `activate(api)` is called once after the script passed its checks. `api` has: `call`, `on`, `app` (the app's API,
  `window.api`: internal, unversioned, see 4.2), `settings.all()` and `settings.set()` (the visible settings),
  `fileUrl`, `uploadUrl`, `register`, `id` and `version`.
- Built as one script (IIFE `BrainSpacePlugin`). `react`, `react/jsx-runtime` and `react-dom` come from the app, so
  there is one React; do not bundle your own.
- You may import the app's own components and helpers at build time through the `@/` alias
  (`@/components/shadcn/button`, `@/util`, …). They are bundled into your `ui.js`, which makes it larger: importing
  the card renderer pulls in MathJax and the highlighter and adds about 2.7 MB. Import only what you need.
- Follow `AGENTS.md` for UI in this repository: CSS modules, the shadcn components, `lucide-react` icons, colors from
  the CSS variables, and check both themes.
- Every part you register is wrapped in an error boundary. If a part throws, a small error box replaces it and the
  rest of the window carries on; a throw in the first seconds after loading turns the plug-in off. `card.render` runs
  in a try/catch and falls back to the original HTML.
- A window module that throws in `activate`, loads slowly (20 seconds) or registers a point it did not declare fails
  the window check and the plug-in is turned off with that message.

### 4.7 Build, install, reload, pack

| Goal | Command |
| --- | --- |
| build into `build/plugins/<id>/` and `<id>.bsplugin` | `node plugins/<id>/build.mjs --pack` (`pnpm plugins:build` does it for every plug-in that has a `build.mjs`) |
| build straight into the running app's data folder | `node plugins/<id>/build.mjs data/plugins/<id>` |
| install | plug-in manager › **Install from file…** (a `.bsplugin`) or **Install from folder…**, then confirm |
| update | install a newer build of the same id; if it fails its checks, the old version is put back |
| reload after changing files | automatic for folders in the data folder (the app looks every 1.5 s and reloads a change that has held still for two looks), or **Reload** in the manager |

A `.bsplugin` is a zip with `plugin.json` at its top (or inside one single top-level folder). `zip -r ../my-plugin.bsplugin .`
inside the folder works too. Archives with paths that lead out of the folder are refused, and the number of files and
the unpacked size are limited (the size to 600 MB), checked before anything is unpacked. Without the build helper,
hand-written plain JavaScript works as well: the script needs `serve`, which you can copy as a plain `.mjs` file from
`src/shared/pluginBackend.ts` (as `src/main/__tests__/pluginFixtures.ts` does for its fixtures).

### 4.8 What the checks run, and how to pass them

On every load (start, install, update, switching on, reload) the plug-in goes through the four steps in 1.3. To pass:

- **manifest:** valid JSON, the id equals the folder name, every file you name exists. The message says what is wrong.
- **process:** the script starts within 15 seconds and answers `$hello` (done for you by `serve`). It must not exit,
  and must have a handler for every script-side point in `extends`. Do heavy start-up work lazily (load big libraries
  on first use), so a missing service or key never stops it from starting.
- **core:** your hooks run for real against a scratch database: studying, import/export and the rest. So
  `study.beforeAnswer`, `study.afterAnswer` and `study.outcome` must answer within 5 seconds, not throw, and
  `study.outcome` must return a sane due date or null. Your `export.format` is called with the scratch cards and must
  return `{ content }`.
- **window:** `activate` returns without throwing and only registers declared points.

If a check fails the user sees which plug-in, which step and why, and the manager keeps the result.

To test your own plug-in:

- Run the script directly: `echo '{"id":1,"op":"call","name":"$hello","args":[]}' | node build/plugins/<id>/main.mjs`
  should print the list of your handlers.
- Put unit tests next to the sources as `plugins/<id>/src/*.test.ts`: `pnpm test` runs them. Keep logic in classes that
  take `host` and `emit` as parameters, like `DialogController` does, so a test can fake them (see
  `plugins/dialog/src/controller.test.ts`).
- `plugins/dialog/build.test.mjs` builds a plug-in into a temporary folder and runs the built script through the real
  protocol; copy it for your own.
- To exercise the whole load, install the built plug-in through a `PluginManager` in a test, as
  `src/main/__tests__/pluginManager.test.ts` does with its fixtures in `src/main/__tests__/fixtures/plugins/` (a
  working one and broken ones to learn from).
- Run `pnpm typecheck` (`tsconfig.plugins.json` covers `plugins/*/src`) and `pnpm lint`.

### 4.9 Checklist and common mistakes

- The folder name, `id` and the `id` you pass to `buildPlugin` are the same.
- Every point you register or handle is in `extends`; every script-side point in `extends` has a handler.
- Nothing writes to stdout in the script.
- Secrets are stored under keys starting with `_`, so the window never sees them, and the plug-in's settings UI shows
  only what it needs (for example "key ends in …1234"). They are in the system's keychain, which any program running as the user can ask; handle a rejected `settings.set` and tell the user the key was not saved.
- Permissions in the manifest say what the plug-in really does (network, programs, files, cards). Users decide on
  them, but nothing enforces them.
- The version is raised for every release, so that the manager shows an update and the window loads the new module
  instead of a cached one.
- Long work reports progress or runs in the background; a window request that takes more than 120 seconds fails.
- The settings section renders only its content (the app draws the panel and the title).
- Do not import large app components just for a small piece of UI; the window loads your `ui.js` when it starts.
- Keep use of `api.app` small: it is not versioned.

### 4.10 Writing a plug-in outside this repository

For now, plug-ins are built inside this repository, with `plugins/lib/build.mjs`, which bundles
`src/shared/pluginBackend.ts` into the script and maps the window module's React imports to the app's. A plug-in's
sources import `src/shared/pluginBackend.ts` and `src/shared/pluginUi.ts` by relative path, as in the example above.
A published package with the types and the build helper, so that a plug-in can live in its own repository, is future
work. A plug-in built elsewhere by hand needs only the folder described in 4.2 (hand-written JavaScript works, see
4.7).

### 4.11 The older protocol of `plugins/embeddings`

The "Meaning" plug-in predates the extension points. Its script is not built with `serve`: it answers the requests
`status`, `prepare` and `embed` instead of `$hello`, declares `methods` in its manifest, and is checked through `status`.
Treat it as legacy; new plug-ins use `serve`. Its README describes it.

### 4.12 Where to look

- `plugins/dialog`: a plug-in with both parts, a page, buttons and a settings section, private settings, process
  spawning, a native helper and a build with one extra step.
- `plugins/embeddings`: the older protocol described above.
- `src/main/__tests__/fixtures/plugins/fake-hooks`: the smallest plug-in that uses most script-side points, with
  import and export formats and an MCP tool.
- `src/shared/pluginUi.ts`: the exact types of everything `api.register` accepts.
