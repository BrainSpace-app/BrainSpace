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

`plugin.json` is parsed and validated by `parseManifest` in `src/shared/plugins.ts`. A plug-in has up to two parts (and may consist of `themes` and `spaceBackgrounds` alone, which are plain data):

- **A script (`main`)** runs in **its own process** (the app's own Bun), from api 2 inside a sandbox unless it declares
  `network`, `files` or `programs` (section 2). It talks to the app in JSON lines over stdin and stdout
  (`src/main/plugins.ts`; the plug-in's side is `serve(handlers)` in `src/shared/pluginBackend.ts`). A crash, a hang or
  a memory problem ends only that process. The plug-in's functions are called by name: the extension points
  (`study.rating`, `study.beforeAnswer`, `study.afterAnswer`, `study.outcome`, `study.judgeTypedAnswer`,
  `cards.suggestVariants`, `import.format`, `export.format`, `mcp.tool`, `sync.target`), the events it is told about
  (`cards.changed`, `decks.changed`, `app.ready`, `deck.opened`, `folder.opened`, `study.ended`, see 1.8), the names it
  `exports` to plug-ins that need it (1.9), and any other name its window module calls.
- **A window module (`ui`)** is one script (an IIFE that sets the global `BrainSpacePlugin`, with React taken from the
  app through `window.__brainspaceHost`, so there is one React). The app loads the modules one after the other, the
  ones a plug-in requires first, and calls `activate(api)` with a `PluginUiApi` (`src/shared/pluginUi.ts`). The API
  lets it register pages, navigation entries, panels, dashboard blocks, deck actions, deck menu items, card menu
  items, editor toolbar tools, notes editor tools, card renderers, card types, graph views, statistics blocks,
  settings sections and the actions of its menu items, call its script, listen to its script's events, get what the window module of a required plug-in returned,
  and use the app's API.

What a script may ask of the app (`backend.host(...)`, `src/main/pluginHostApi.ts`): the app's own card, deck, study,
stats and notes API (an allowlist of channels; notes can be read, written and created, never deleted), its own
settings, its folders, a "data changed" notice, the address and token of an internal MCP server, and calls to the
exported handlers of the plug-ins it requires. Section 2 says what this allowlist is and is not.

### 1.2 The extension points

| Point | Where it lives | What it does |
| --- | --- | --- |
| `page`, `nav` | window | a page of its own (for example a new study mode) and a sidebar entry |
| `panel` | window | a panel beside the page with a top-bar toggle |
| `dashboard.block`, `deck.action`, `deck.menu`, `card.menu` | window | blocks, buttons and menu items on decks and cards |
| `editor.toolbar` | window | a tool in the card editor (selected text, replace selection, insert HTML) |
| `note.toolbar` | window | a tool in the notes editor (the note's text, selected text, replace selection, insert text) |
| `card.render` | window | changes how a card side is shown; may return a promise (the output is sanitized afterwards) |
| `card.type` | window | a card type of its own: how a card is asked and, optionally, edited (1.11) |
| `graph.view` | window | another view of the card graph, next to the built-in one (1.13) |
| `stats.block` | window | a block inside the dashboard's Statistics section, with the statistics as data (1.14); unlike `dashboard.block` |
| `settings` | window | a plug-in's own settings section |
| `theme` | manifest only | color themes, chosen in Settings › Appearance (1.12) |
| `space.background` | manifest only | backgrounds to choose for a space (1.16) |
| `menu.item` | window | an item in the app's **Plug-ins** menu, declared in the manifest, with an optional shortcut (1.10) |
| `study.rating` | script | may change the rating (1 to 4) of an answer before it is recorded |
| `study.beforeAnswer`, `study.afterAnswer` | script | told before and after an answer is recorded |
| `study.outcome` | script | may adjust the scheduler's decision: the due date or the number of days, and may suspend the card; the core only accepts sensible values |
| `study.judgeTypedAnswer`, `cards.suggestVariants` | script | AI help for typed answers and card types |
| `cards.changed`, `decks.changed` | script | told when cards or decks were added, changed, moved or deleted (1.8) |
| `app.ready` | script | told when the plug-in has been loaded and is running (1.8) |
| `deck.opened`, `folder.opened`, `study.ended` | script | told when the user opens a deck, a folder or a space, and when a study session ends (1.8) |
| `import.format`, `export.format` | script | file formats, offered in menus and Settings › Your data; an import may also carry card types, learning progress and images |
| `mcp.tool` | script | extra tools on the external MCP server and the internal one |
| `sync.target` | script | a storage the sync can use besides a folder or WebDAV (1.15) |
| `graph.method` | script | embeddings for the card graph (the older protocol) |

A window module may only register for points it declared in `extends`; anything else makes the load fail. `card.type`,
`graph.view`, `stats.block`, `theme`, `space.background` and `sync.target` are implied by the manifest fields
`cardTypes`, `graphViews`, `statsBlocks`, `themes`, `spaceBackgrounds` and `syncTargets` (4.2).

### 1.3 Checks on every load

Done in `src/main/pluginChecks.ts`, driven by `src/main/pluginManager.ts`. Each step has a deadline and catches
everything.

1. **Manifest and files**: the manifest is valid, the id equals the folder name, the named files exist inside the
   folder.
2. **Process**: the script starts without crashing and answers `$hello`, with a handler for every script-side point
   the plug-in declared (the events too) and for every name in its `exports`.
3. **Core features**: the plug-in is run against a **scratch** database, service and media folder (its host calls are
   served from there) with its hooks active and strict: database integrity, create and list decks, add cards (one with
   a typed variant), edit one, search, set variants, the study queue, answers through the same `answerCard` the app
   uses (so `study.rating`, the other study hooks and the scheduler adjustment are exercised), undo, one sample of
   each event the plug-in declared (`cards.changed`, `decks.changed`, `app.ready`, `deck.opened`, `folder.opened`, `study.ended`), CSV
   export and import round trip, deck file pack and read round trip, the plug-in's own export formats, backup and
   integrity again, and its MCP tool definitions. A declared `sync.target` needs a handler, but the checks never call it:
   there is no storage to try it on. A hook that throws, hangs or returns nonsense fails the check, with
   a message that names the broken part ("Studying broke: …", "Telling it about cards.changed broke: …"). The plug-ins
   it requires are not started in this run: its `plugin.call` is refused with "Calls to other plug-ins are not
   available while the plug-in is being checked", so a handler that calls another plug-in has to cope with that. The
   scratch app has no notes: `notes:tree`, `notes:search` and `notes:backlinks` answer with nothing, `notes:read`
   fails, and writing or creating notes is not available.
4. **Window**: the window loads the module and `activate` runs without throwing; it reports with `plugin:uiReport`.
   This step shows as pending until reported.

A plug-in that requires others is checked only once all of them are running; until then it waits (1.9). Themes and
space backgrounds are data checked with the manifest (1.12, 1.16).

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
  core does. Being told about an event counts like a hook. A plug-in's answer to a filter hook is validated (a rating
  must be a whole number from 1 to 4, a due date a finite number within a sane range).
- **Window**: every contributed part sits in an error boundary, so a throwing part shows a small error box and the rest
  of the window carries on. A throw in the first seconds is reported and turns the plug-in off. Card renderers run in
  try/catch and fall back to the original HTML; a renderer that returns a promise that fails or takes longer than 3
  seconds is skipped.

### 1.4 Installing, updating and removing

Installing is two steps (`plugin:stage` or `plugin:stageFolder`, then `plugin:install(token)`):

1. After the user picks a `.bsplugin` file or a folder, the app unpacks it into a staging folder (refusing paths that
   lead outside it, and too many or too large files) and the plug-in manager shows a **confirmation**: name, version,
   author, description, a warning that a plug-in is a program that can do anything the user can do and should only be
   installed from someone they trust (left out when the plug-in is only a script in the sandbox), what it hooks into,
   what it can do in BrainSpace (its enforced permissions, 4.2), what it **declares** that it does on the computer (not
   checked), and that BrainSpace has not checked it. For an update, the permissions the new version has and the old one
   did not are shown as newly declared. An api 1 version counts as having all the enforced permissions, since it has
   full access to the app's data, so an update from api 1 to api 2 does not list them as new. Nothing of the plug-in has
   run at this point. If the user cancels, `plugin:discardStaged(token)` removes the staging folder.
2. Only after the user confirms, the plug-in is moved in, checked (section 1.3) and started.

A new plug-in that fails its checks stays installed but off, with the failed step shown. An update moves the old
version aside first; if the new version fails its checks, the old one is put back and the user is told.

### 1.5 The plug-in manager

`src/renderer/src/views/Plugins.tsx`, shown in the **Plug-ins** section of Settings. It lists each plug-in with name, version, author,
description, "Hooks into", what the plug-in can do (its permissions, see 4.2), status (Working, Checking…, Off,
Turned off: failed its check, or **Waiting for another plug-in**), an on/off switch, **Reload**, **Uninstall…** (with
a "delete its data too" choice) and the last check: each step with a tick or cross, its duration and the error text,
plus errors recorded while running. A plug-in that requires others shows "Needs: …" (with "(waiting)" behind each one
that is not running, and the reason), and one that others require shows "Needed by: …"; uninstalling it warns that
those will stop. A plug-in with menu items lists them with their shortcuts and a **Run** button (enabled while the
plug-in is working). Notices for turned-off plug-ins appear under the
update notice and can be dismissed; the page updates live.

### 1.6 Reload and change detection

- `PluginManager.reload(id)` reads the plug-in's files again, stops the old process, runs the checks and starts it
  anew. The window reloads the module because a rebuilt plug-in's `revision` (a hash of its files) changes.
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

### 1.8 Events to scripts

A script is told what happens in the app by listing an event among its `extends` and handling it by name; what the
handler returns is ignored. The payloads carry ids only, never card text or deck names; a handler that needs more asks
the app with `backend.host('invoke', 'cards:get', id)` and the like.

| Point | Sent when | Payload |
| --- | --- | --- |
| `cards.changed` | a call of the app's card API succeeded (from the window or from a plug-in) | `{ kind, cardIds, deckId?, source? }`; `kind` is `added`, `updated`, `deleted`, `moved`, `suspended`, `bookmarked`, `reset` or `variants`; `deckId` is there for `added`, `updated` and `moved` |
| `decks.changed` | a call of the app's deck API succeeded | `{ kind, deckId, source? }`; `kind` is `created`, `renamed`, `moved`, `deleted`, `options`, `look` or `forgotten` |
| `app.ready` | the plug-in passed its checks and is running; sent to that plug-in only | `{ reason }`: `start` (the app started), `install` (installed or updated), `enable` (the user switched it on), `reload` (reloaded, or back after a plug-in it requires came back) |
| `deck.opened` | the window opened a deck's page | `{ deckId }`, `null` for All decks |
| `folder.opened` | the window opened the page of a folder or of a space (a space is a folder) | `{ path, space }`: the notes path, and whether the folder is a space |
| `study.ended` | the user left a study session after answering at least one card | `{ deckId, deckIds, answered }`; `deckId` is the deck, or `null` when a list of decks (a folder or a space) was studied; `deckIds` always lists the decks studied |

- **One event per call**, sent after the change succeeded: moving three cards is one `cards.changed` with three ids.
- **`source`:** when a plug-in's own `backend.host('invoke', …)` call made the change, the event goes to the other
  plug-ins with `source` set to that plug-in's id, and the plug-in that made it is not told. This keeps a plug-in from
  reacting to its own work. Two plug-ins that change cards in response to each other's events can still keep each
  other busy.
- **Fire and forget:** the app never waits for an event and never fails because of one. A handler has about 2 seconds
  (the same as the other hooks); one that throws, is too slow or whose script crashed counts as a strike (1.3).
- **`app.ready`** is a call like any other, so it starts the script (without `keepAlive` the script is stopped again
  after a minute without requests). It does not wait for the plug-in's window module. Do the start-up work after
  answering, not before: a handler that takes longer than 2 seconds earns a strike.
- **`deck.opened`, `folder.opened` and `study.ended`** happen in the window, which reports them over the channel
  `app:event`. That channel accepts only these three names and checks their payloads. Each is sent once when the page
  opens, not again while the same deck or folder stays open (the app's development mode, which starts effects twice,
  can show a second one). A script cannot call it, because it is not on the
  host API's allowlist.
- **What does not send an event:** imports (CSV, Anki, deck files and plug-in imports), the MCP
  server's tools, undo, sync, notes, recording an answer (use the study hooks), and a suspension that a plug-in asked
  for with `study.outcome`. The one-time move of decks with subdecks into folders (an older version's data, also after
  an import that brings subdecks) changes the decks without a `decks.changed`, like an import: a plug-in that keeps deck
  ids should read `decks:list` again when it is told `app.ready`. There is no event for the start of a study session.

### 1.9 Plug-ins that need each other

A plug-in can build on another. The manifest says so with two lists: `requires` (ids of the plug-ins it needs) and
`exports` (names of its own script's handlers that the plug-ins which require it may call).

- **Waiting:** a plug-in runs only when everything it requires is running (on, passed its checks, loaded). Until then
  its status is "Waiting for another plug-in", the user's switch stays on, and it is not checked yet. The manager gives
  the reason for each missing one: "Needs <name>, which is not installed", "…is off", "…failed its checks", "…is still
  loading" or "…is waiting for what it needs". Required plug-ins load first, in the script and in the window.
- **Stopping and coming back:** when a required plug-in is switched off, reloaded, updated, uninstalled or fails, the
  plug-ins that require it stop, script and window module, and wait. They start again by themselves when it runs
  again, and are told `app.ready` with the reason `reload`. The user's switch is not touched. The manager warns before
  uninstalling a plug-in that others need.
- **Cycles:** plug-ins that are on and need each other, directly or through others, cannot run. All of them are turned
  off with the notice "These plug-ins need each other: A, B", and the notice says that they stay off, also after a
  restart. That includes a plug-in the user switched on on purpose: it is switched off again until the circle is gone
  and the user switches it on once more. An update that would close a cycle is rolled back like
  any update that fails its checks.
- **Script to script:** `backend.host('plugin.call', '<plug-in id>', '<name>', ...args)` calls an exported handler of a
  required plug-in and returns its answer. The caller must list the target in `requires` and the target must list the
  name in `exports`; arguments and answer are JSON; it may take up to 120 seconds. Otherwise it fails with a plain
  message, for example "<name> does not export <handler>", "<name> does not list <id> in requires, so it may not call
  it", or that the target is turned off, still being checked or waiting. The checks refuse it (1.3).
- **Window to window:** what `activate` returns (it may be a promise) is the module's export. A plug-in that lists the
  id in `requires` gets it with `await api.require('<plug-in id>')`, which waits until that module's `activate` has
  finished and rejects for an id not in `requires`, for a plug-in without a window module, for one that failed to load
  and after 10 seconds. When a required module is unloaded or reloaded, the modules that require it are unloaded and
  activated again, so call `api.require` in `activate` and do not keep the result across reloads.
- **The adapter pattern:** a base plug-in offers something that other plug-ins extend, for example a registry of
  providers. Its `activate` returns an object, such as `{ register(provider) { … } }`. Each adapter plug-in lists the
  base in `requires`, calls `const base = await api.require('<base>')` in its `activate` and registers through it. In a
  script, the base lists a handler in `exports` and the adapter calls it with `plugin.call`. This replaces looking for
  the other plug-in through a global variable of the window: the app loads the base first and keeps an adapter waiting
  while the base is missing, off or broken.
- **Not covered:** `requires` takes ids only (no version, no optional requirement), and the install confirmation does
  not list it; the manager shows it afterwards.

A base module and an adapter module, as plain functions (`plugin.json` of the adapter has `"requires": ["base"]`):

```ts
// ui.tsx of the plug-in "base"
export function activate(api: PluginUiApi) {
  const providers = new Map<string, Provider>()
  return { register: (id: string, provider: Provider) => void providers.set(id, provider) }
}

// ui.tsx of an adapter
export async function activate(api: PluginUiApi) {
  const base = (await api.require('base')) as { register(id: string, provider: Provider): void }
  base.register('my-adapter', myProvider)
}
```

### 1.10 Menu items and shortcuts

A plug-in lists menu items in its manifest and registers what each one does in its window module.

- **Declare:** `menuItems: [{ "id": "…", "label": "…", "shortcut": "…" }]` (1.2 and 4.2). Declaring any adds the point
  `menu.item`.
- **Act:** `api.register.menuItem({ id, run(host) })` for each declared id; an id that is not declared fails the load.
  A declared item without a handler shows the message "<name> has no action for this item" when chosen. An error
  thrown by `run` shows as a message with the plug-in's name.
- **Where it appears:** on macOS and Windows the application menu gets a **Plug-ins** menu after **Go**, with one group
  per plug-in under its name; only plug-ins that are on and working are listed, and the menu changes when they do.
  Choosing an item makes the main process send `plugins:menuItem` (`{ pluginId, itemId }`) to the window, which runs
  the handler. Linux has no application menu: the window catches the accepted shortcuts itself, after the app's own.
  On every system the manager lists the items with a **Run** button.
- **Shortcut syntax:** modifiers joined by `+`, then one key. Modifiers are `CommandOrControl` (also `CmdOrCtrl`,
  `Command`, `Cmd`, `Control`, `Ctrl`: ⌘ on a Mac, Ctrl elsewhere) and `Shift`, each at most once, with
  `CommandOrControl` among them. `Alt` and `Option` are not offered: AltGr sends Ctrl+Alt on Windows and Linux (AltGr+Q
  types @ on a German keyboard) and Option+letter types a character on a Mac, so such a shortcut would swallow typing.
  The key is a letter, a digit, F1 to F12 or one of `, . / ; [ ] \ = -`.
  A shortcut that does not fit makes the manifest invalid. Case does not matter; the app keeps the form
  `CommandOrControl+Shift+T`.
- **Conflicts:** the app's own shortcuts, and the ones the system takes (copy, paste, quit and so on, on any system),
  always win. Between plug-ins, working plug-ins come first, then the lower id, then the order in the manifest. A
  shortcut that is refused is not shown and does not work, but the item stays usable from the menu and the manager.
- **Example use:** a plug-in such as a voice mode can bring its menu item and shortcut back this way.

### 1.11 Card types

A plug-in can bring card types of its own, next to the built-in ones.

- **Declare:** `cardTypes: [{ "id": "…", "label": "…" }]` (at most 10; `id` matches `^[a-z][a-z0-9-]{0,39}$`; `label` at most
  60 characters) and a `ui` module. This adds the point `card.type`.
- **What is stored:** a card holds the type as one of its variants, `{ type: 'plugin', plugin, kind, data }`: the
  plug-in's id, the declared `id` as `kind`, and `data`, any JSON of at most 16 KB (16384 bytes in UTF-8) and 20 levels
  of nesting. The 20 variants a card may have are shared with the built-in types. The variant stays on the card when the
  plug-in is switched off or uninstalled; it is just not asked then.
- **Register:** `api.register.cardType({ id, label, render({ card, data, host, onAnswer }), edit?({ data, onChange, host }) })`
  (an id that is not declared fails the load). `render` shows the question and lets the learner answer; it calls
  `onAnswer({ verdict: 'right' | 'partly' | 'wrong', detail? })`. Only the first call counts. The app then shows the
  card's back and the verdict, and suggests a rating: right is Good, partly is Hard, wrong is Again. `edit` is the part of
  the card editor that changes `data` (the editor gets a chip for the type when it exists); without it the data comes
  only from imports, MCP tools and plug-ins.
- **When it is asked:** only when the plug-in is running, it declares that kind and the setting **Plug-in types**
  (`pluginTypes`, on by default, in Settings › Card types) is on. It is one switch for all plug-ins.
- **When it fails:** a `render` that throws, or a type that is not registered, leaves the plain card with its **Show
  answer** button.
- **Where it travels:** the variants go through CSV, deck files, the MCP server and plug-in imports (`variants`, 4.3).
  They are not part of AI suggestions (`cards.suggestVariants` offers only the built-in types), the PDF print, or the
  preview in the card viewer.

### 1.12 Themes

A plug-in can offer color themes, as data in the manifest, with no script or window module (a plug-in may consist only
of `themes`).

- **Declare:** `themes: [{ "id": "…", "label": "…", "light": { … }, "dark": { … } }]`: at most 10 themes, `id` as for card
  types, `label` at most 60 characters, at least one of `light` and `dark`, and at most 60 entries in each. This adds
  the point `theme`.
- **What a theme may set:** the 18 variables of `THEME_VARIABLES` in `src/shared/pluginThemes.ts`: `--bg-base`,
  `--surface`, `--surface-2-base`, `--text`, `--muted`, `--border-base`, `--accent`, `--accent-text`,
  `--accent-hover-mix` (mixed into the accent on hover: black for light text, white for dark), `--new`,
  `--learning`, `--review`, `--again`, `--hard`, `--good`, `--easy`, `--on-rating` (the text on the rating colors) and `--radius`. Colors are hex (`#rgb`, `#rgba`,
  `#rrggbb`, `#rrggbbaa`) or `rgb()`, `rgba()`, `hsl()`, `hsla()` with plain numbers; `--radius` is `0` or a number
  with `px`, `rem` or `em`. A value has at most 80 characters, so `url(`, `var(` and the like never pass. Anything else
  makes the manifest invalid.
- **How it is used:** the window gets the themes of plug-ins that are on through the channel `plugin:themes`
  (`api.pluginThemes()`), checks them again and sets the variables on the page. The choice is the Appearance setting
  `pluginTheme`, `plugin:<plugin id>/<theme id>`, made with **Plug-in theme** in Settings › Appearance. A theme that
  has only `light` or only `dark` leaves the other mode as it is. When the plug-in is off or removed, the app falls
  back to the normal look.

### 1.13 Graph views

- **Declare:** `graphViews: [{ "id": "…", "label": "…" }]` (at most 10; `label` at most 40 characters) and a `ui`
  module. This adds the point `graph.view`.
- **Register:** `api.register.graphView({ id, label, icon?, render({ graph, deckIds, host, selectedCardId, onSelectCard, onEditCard }) })`.
  `graph` is a deep-frozen copy of the page's data, `{ nodes, edges, topics, groups, method }` (no notice and no node
  positions), of the cards of the page's decks: all decks, one deck, or the decks of a folder or a space, on the card
  graph of a folder or a space as on the main one. `deckIds` lists those decks, `null` for all. `onSelectCard(id)` does what clicking a card in the built-in graph does: it selects the card, marks its
  topic and opens the practise dialog. `onEditCard(id)` loads the card and opens the editor.
- **On the page:** while at least one view is loaded, a toggle group appears with **Graph** (the built-in view) and the
  plug-in's views. A view that throws shows the standard error box, and the **Graph** tab brings the built-in view
  back. When the plug-in is not loaded, the page shows the built-in graph.

### 1.14 Statistics blocks

- **Declare:** `statsBlocks: [{ "id": "…", "title": "…" }]` (at most 10; `title` at most 60 characters) and a `ui`
  module. This adds the point `stats.block`.
- **Register:** `api.register.statsBlock({ id, title, render({ host, deck, deckIds, stats, heatmap }) })`. `deckIds` are
  the decks the numbers are of, `null` for all decks; `deck` is always null (there are no deck pages). `stats` and
  `heatmap` are deep-frozen copies of the numbers of those decks, loaded for the block (`heatmap` is null until it has
  loaded).
- **On the page:** the blocks appear inside the start page's expanded **Statistics** section, after the built-in
  charts (all decks), and in the **Statistics** module of a space and below the statistics of a folder (the decks in
  it, with those of the folders inside). In a space whose statistics the user split into parts (tiles, counts,
  progress, heatmap) the blocks go with the whole **Statistics** module only. Each is in an error boundary. This
  differs from `dashboard.block`, which is free-form, gets no statistics (only the ids of the decks, in a space) and sits where the user put it.

### 1.15 Sync targets

- **Declare:** `syncTargets: [{ "id": "…", "label": "…" }]` (at most 5; needs `main`). This adds the point `sync.target`.
- **Handler:** `sync.target(targetId, op, args)` in the script, with the operations `list { prefix }` (answers
  `[{ path, size, modified }]`, the files whose path starts with the prefix), `read { path }` (`{ base64 }`, or
  `{ base64: null }` for a file that is not there), `write { path, base64 }` and `delete { path }`. Paths are relative
  with `/` and are checked by the app; `base64` is checked too, and a file is at most 64 MB either way. A listing may
  have up to 100,000 entries, and a call may take up to 120 seconds (`src/main/pluginSync.ts`).
- **Secrets:** keep passwords and keys in the plug-in's settings under keys starting with `_` (section 2); the
  plug-in's own settings section configures them.
- **In the app:** Settings › Sync lists the target next to **A folder** and **WebDAV**, and stores
  `{ kind: 'plugin', pluginId, targetId }`. When the plug-in is off, not installed or no longer offers the target, the
  sync is paused with a message, the synced data stays, and the sync resumes when the plug-in is on again.
- **For authors of a store:** the sync keeps its locks as files and emulates "only if new" by reading first and then
  writing, so a store has to make `write` atomic and show a written file to `list` and `read` at once. A local or network
  folder does. A store that is eventually consistent, or that two devices can write to in the same instant without
  one of them noticing, can let two devices take the same lock.

### 1.16 Space backgrounds

A plug-in can offer backgrounds for spaces, as data in the manifest, with no script or window module (a plug-in may
consist only of `spaceBackgrounds`). This is a complete plug-in, `plugin.json` alone in the folder `nature`:

```json
{
  "api": 1,
  "id": "nature",
  "name": "Nature",
  "version": "1.0.0",
  "author": "Ada",
  "description": "Quiet backgrounds for spaces.",
  "spaceBackgrounds": [
    {
      "id": "hills",
      "label": "Hills",
      "light": { "background": "#e8f3ea", "ink": "#1f5a3224" },
      "dark": { "background": "#14241a", "ink": "#c8f0d41f" },
      "color": "mint",
      "pattern": "waves",
      "tile": { "size": 48, "path": "M0 36 Q12 20 24 36 T48 36", "line": 2 }
    },
    {
      "id": "evening",
      "label": "Evening",
      "light": { "background": "#f3e8f5", "ink": "#4a1f5a1f" },
      "dark": { "background": "#22162a", "ink": "#ffffff1a" },
      "color": "lilac",
      "pattern": "dots"
    }
  ]
}
```

- **Declare:** at most 20 backgrounds, `id` as for card types and unique, `label` at most 40 characters. This adds the
  point `space.background`.
- **Colors:** `light` and `dark` are both required. `background` is the color of the page, `#rrggbb`. `ink` is the color
  of the pattern, `#rrggbb` or `#rrggbbaa`. Text sits on both, so a light background must be light (a relative luminance
  of at least 0.6), a dark one dark (at most 0.12), and the ink must not cover it: laid over the background, it must
  keep a luminance of at least 0.25 in light and at most 0.15 in dark. An ink with a low opacity, as in the example,
  always fits.
- **Pattern:** `tile` is an SVG path that repeats: `size` is the side of the square in pixels (8 to 240) and also its
  coordinate system, `path` is the `d` of the path (starts with `M`, at most 4000 characters: path commands, digits,
  spaces, `,`, `.`, `+` and `-`; no exponents and no line breaks). With `line` (0.25 to 12) the path is drawn as a line
  of that width, without it the path is filled. For a pattern without seams, a line that leaves the tile on one side
  must come in at the same place on the other.
- **Fallback:** `color` (`plain`, `sky`, `aqua`, `mint`, `sun`, `sand`, `peach`, `rose`, `lilac`, `slate`; default
  `plain`) and `pattern` (`none`, `dots`, `grid`, `lines`, `stripes`, `diamonds`, `checks`, `rings`, `waves`; default
  `none`) are what the space shows when the plug-in is off or removed. Without a `tile`, `pattern` is also drawn over
  the background, in the color of `ink`.
- **How it is used:** the window gets the backgrounds of plug-ins that are on through the channel `plugin:backgrounds`
  (`api.pluginBackgrounds()`) and checks them again. A space, or the defaults for new spaces, keeps the choice as
  `background`, `plugin:<plugin id>/<background id>`, beside its `color` and `pattern`. The MCP tools report it, and
  setting a color or pattern through them removes it. Anything else in a value makes the manifest invalid; the rules
  are in `src/shared/pluginBackgrounds.ts`.

## 2. Security and trust

**A plug-in is a program, and installing one means trusting its author.** Install plug-ins only from people you
trust. These are the facts behind that sentence.

- **Some scripts run in a sandbox.** A script with api 2 or later that declares none of `network`, `files` and
  `programs` runs in QuickJS, a JavaScript engine in WebAssembly, in a process of its own (`src/main/pluginSandbox.ts`).
  It reaches no files, no network, no programs and no environment variables. It has only the protocol, so it can ask the
  app for what its permissions allow, and call what the plug-ins it requires export (4.5 lists what it can use and its
  limits). With a permission such as `net:api.example.com` the app makes HTTPS requests for it, to that host only.
  This covers the script only: a window module still has the whole app API.
- **A host in the permissions is a way out for data.** A script can send whatever it can read to the hosts it names.
  The app checks each request and each redirect: HTTPS on the standard port, and a listed name. It resolves the name
  itself, refuses it when one of its addresses is a loopback, private or link-local one, and connects to the addresses
  it checked. It does not check what is sent or who runs the host.
- **Every other script is an ordinary program**, that is one with api 1 or with `network`, `files` or `programs`. It is
  run by the app's Bun with all the user's rights: it can read and write the user's files, use the network and start
  other programs. Running in its own process protects the app from crashes, not the computer from the plug-in. Such a
  script gets a reduced environment: `PATH`, `HOME`, `USER`, `LOGNAME`, `SHELL`, `LANG`, `LC_*`, `TZ`, the temp folders,
  the Windows system variables, `XDG_*`, proxy and SSL certificate variables, `DISPLAY` and the Wayland variables, and
  everything that starts with `BRAINSPACE_`. Other variables of the app's environment, such as API keys and tokens, are
  not passed on. This keeps secrets out by accident; it does not stop a plug-in from reading files or asking other
  programs.
- **The host API allowlist is not a sandbox.** `backend.host('invoke', channel, …)` only reaches the channels of the
  app's API listed in `src/main/pluginHostApi.ts`; that limits what a plug-in can ask the app, not what the process of
  a script outside the sandbox can do. From api 2 each channel also needs its permission (4.2).
  `settings:get` returns only an allow list of settings (`cardTypes`); every other setting, such as the MCP server's token, is hidden, and a new setting stays hidden until it is added to the list on purpose.
- **A script can read and change the user's notes.** The allowlist includes `notes:write` (replace the text of an
  existing note), `notes:createNote` and `notes:createFolder`, besides the read channels. It has no way to delete,
  rename or move a note or folder, and no path may reach a hidden file or folder (a name starting with a dot). A write
  replaces the whole text and the app keeps no earlier version; it does not check whether the note changed since the
  plug-in read it, so a plug-in with `notes:write` can write over any note, also one the user is editing (the window
  keeps unsaved typing and saves it over the plug-in's text). The `notes.write` permission (`cards` for api 1) says so.
- **Events carry ids only.** `cards.changed` and `decks.changed` name the kind of change and the ids, not card text or
  deck names (1.8). The window reports `deck.opened`, `folder.opened` and `study.ended` over the channel `app:event`, which accepts only
  those three events with checked payloads; it is not on the allowlist, so a script cannot send events.
- **`plugin.call` is not a boundary between plug-ins.** It only reaches plug-ins listed in the caller's `requires`
  and handlers listed in the target's `exports`, and carries JSON. Scripts outside the sandbox can also read each
  other's files (1.9). A script in the sandbox can use whatever a plug-in it requires exports.
- **What an import may carry is limited** so that nonsense cannot reach the database: at most 20 card types per card,
  progress values within fixed ranges, and at most 200 images of up to 10 MB each and 100 MB together (4.3). This
  protects the app's data, not the computer.
- **A plug-in's menu shortcuts cannot replace the app's.** The app's own and the system's shortcuts always win, and
  each plug-in may list at most 20 menu items (1.10).
- **A plug-in's window module runs inside the app's own window.** It gets the whole app API (`api.app`, the same
  object as `window.api`), which is internal and has no version. It can do whatever the window can do, including
  reading the page.
- **The `cards.*`, `notes.*`, `mcp` and `net:<host>` permissions are enforced, the others are not.** From api 2, a call
  of the script to the app without its permission fails with an error that names it (4.2 and 4.5). `network`, `files`
  and `programs` are what the plug-in says it does: BrainSpace shows them before installing. Declaring any one of them
  takes the script out of the sandbox, and nothing stops it from doing more. A plug-in with api 1 has full access to
  the app's data, and none of its permissions is checked. The window module is not covered yet: it gets the whole
  `api.app` whatever its api, until it runs in a frame (#118). `plugin.call` can reach what a required plug-in exports, even if that plug-in
  has more permissions.
- **The checks do not find malicious plug-ins**, only plug-ins that crash, hang or break core features (section
  1.3). A plug-in can recognize the scratch copy.
- **A script outside the sandbox can change its own files and other plug-ins'**, since all of them are ordinary files in
  the data folder, and the app reloads a plug-in when its files change.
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
- **There is no signing and no publisher check.** BrainSpace cannot tell who made a `.bsplugin` file.

The install confirmation (section 1.4) is there so that nothing of a plug-in runs before the user has seen what it
declares and has been told to trust the source.

## 3. What a plug-in cannot do yet

- Its card types are not suggested by AI (`cards.suggestVariants` offers only the built-in types), not printed in the
  PDF quiz and not shown in the card viewer's preview (1.11).
- The scheduler: a plug-in can change the rating, set the due date or the number of days, and suspend the card
  (`study.rating`, `study.outcome`), but not the stability, difficulty or state.
- Events do not cover everything: notes, imports, sync, undo, changes through the MCP server and the settings are not
  announced (1.8).
- Notes: a script can create notes and folders and replace the text of a note, but not delete, rename or move them or
  add images. A notes editor tool works on the text of the open note.
- Menu items are declared in the manifest and live in one **Plug-ins** menu: no items in other menus, no menu on
  Linux (shortcuts and the manager's **Run** button instead).
- A theme sets only the 18 variables of `THEME_VARIABLES`: no fonts, no images, no CSS of its own (1.12). A space
  background is one color for each mode and one path in one color: no gradients, no pictures (1.16). A sync target
  is plain file storage (list, read, write, delete): no locking and no "only if new" write (1.15). The app's sync keeps
  its locks as files and emulates "only if new" by looking first and then writing, so two devices that write at the
  same moment can both win: a store must make `write` atomic and `list`/`read` see it at once (a local or network
  folder does; an eventually consistent store may not).
- Plug-ins can require other plug-ins, but not a version of them, and not optionally.

## 4. How to write a plug-in

This section uses what exists in the repository: the contract in `specs/plugins.md`, the types in
`src/shared/plugins.ts`, `src/shared/pluginUi.ts` and `src/shared/pluginBackend.ts`, the build helper in
`plugins/lib/`, and `plugins/dialog` as a complete example.

### 4.1 Decide what the plug-in is made of

| It needs… | It has… | Example |
| --- | --- | --- |
| to react to studying or to changes in the app, answer AI questions, read or write files, talk to a service, add MCP tools, import or export formats | a **script** (`main`) | `study.afterAnswer`, `import.format` |
| to show something in the window: a page, button, menu item, panel, block, editor tool, card rendering, settings, an item in the Plug-ins menu | a **window module** (`ui`) | `deck.action`, `settings` |
| both | both; the window module calls the script with `api.call(name, ...)` | the dialog plug-in |
| only colors or backgrounds for spaces | `themes` or `spaceBackgrounds` in the manifest, no script and no window module | a theme pack |

At least one of `main`, `ui`, `themes` and `spaceBackgrounds` is required. A plug-in that only has a `ui` has no process and cannot hook into the
script-side points. A script never touches the window directly: it answers calls and sends events.

### 4.2 The manifest (`plugin.json`)

It sits at the top of the plug-in folder and is validated by `parseManifest` each time the plug-in loads.

| Field | Required | Meaning |
| --- | --- | --- |
| `id` | yes | `a-z`, `0-9` and `-`, at most 40 characters, and **equal to the folder name** |
| `name`, `version` | yes | shown in the manager; give every release a new `version` |
| `author`, `description` | no | shown in the manager |
| `api` | yes | the plug-in interface it is written for: `2` now, `1` still works; a higher number is refused |
| `minAppVersion` | no | the oldest BrainSpace the plug-in works with, as `x.y.z`; an older app refuses to install or load it. A suffix such as `-beta` is ignored. Not checked in `pnpm dev` |
| `main` | one of the two (or `themes`, `spaceBackgrounds`) | the script, relative to the folder (built: `main.mjs`) |
| `icon` | no | a PNG, SVG or WebP file in the plug-in's folder (at most 256 KB), shown beside the plug-in's name in the plug-in manager; without one the manager shows a puzzle piece. A build with `plugins/lib/build.mjs` copies it |
| `ui`, `styles` | one of the two (or `themes`, `spaceBackgrounds`) | the window module and its CSS (built: `ui.js`, `ui.css`); name `styles` only when the build produces a CSS file |
| `extends` | no | the extension points it uses (table in 1.2); the manager shows them |
| `permissions` | no | what the plug-in may do, for its `api`: the names listed below the table |
| `mcpTools` | no | tools for the MCP server: `{ name, description, arguments: { <name>: { type: "string" \| "number" \| "boolean", description, optional? } } }` |
| `importFormats`, `exportFormats` | no | `{ id, label, extensions }` and `{ id, label, extension }`; the app lists them in menus and Settings › Your data. An extension is `a-z` and `0-9`, with single `.`, `_` or `-` between them (`csv`, `tar.gz`), at most 32 characters; a leading dot is dropped and upper case becomes lower case. Anything else, such as a `/`, a `\`, `..` or `*`, makes the manifest invalid |
| `keepAlive` | no | keep the script running when idle (default: it is stopped after a minute without requests and started again by the next one) |
| `requires` | no | ids of plug-ins that must be running before this one (at most 10; not itself, none twice); see 1.9 |
| `exports` | no | names of script handlers that the plug-ins which require this one may call with `plugin.call` (at most 50; letters, digits, `_`, `.`, `-`, starting with a letter, at most 64 characters); each must be answered by the script |
| `cardTypes` | no | `{ id, label }`, at most 10: `id` matches `^[a-z][a-z0-9-]{0,39}$` and is unique, `label` at most 60 characters. Needs `ui`; implies `card.type` (1.11) |
| `themes` | no | `{ id, label, light?, dark? }`, at most 10: `id` as for card types, `label` at most 60 characters, at least one of `light` and `dark`, each a map of at most 60 variables from `THEME_VARIABLES` to values (1.12). Implies `theme`; a plug-in may have `themes` and neither `main` nor `ui` |
| `spaceBackgrounds` | no | `{ id, label, light, dark, color?, pattern?, tile? }`, at most 20: `id` as for card types, `label` at most 40 characters, `light` and `dark` each `{ background, ink }` in hex, `color` and `pattern` built-in names, `tile` `{ size, path, line? }` (1.16). Implies `space.background`; a plug-in may have `spaceBackgrounds` and neither `main` nor `ui` |
| `graphViews` | no | `{ id, label }`, at most 10, `label` at most 40 characters. Needs `ui`; implies `graph.view` (1.13) |
| `statsBlocks` | no | `{ id, title }`, at most 10, `title` at most 60 characters. Needs `ui`; implies `stats.block` (1.14) |
| `syncTargets` | no | `{ id, label }`, at most 5, `label` at most 60 characters. Needs `main`; implies `sync.target` (1.15) |
| `menuItems` | no | `{ id, label, shortcut? }`, at most 20: `id` is `a-z`, `0-9` and `-`, starts with a letter, at most 40 characters and unique; `label` at most 60 characters; `shortcut` as in 1.10. The window module registers what each one does |

Paths must stay inside the folder; the files named must exist. Declaring `mcpTools`, `importFormats`, `exportFormats`,
`menuItems`, `cardTypes`, `graphViews`, `statsBlocks`, `themes`, `spaceBackgrounds` or `syncTargets` also adds `mcp.tool`,
`import.format`, `export.format`, `menu.item`, `card.type`, `graph.view`, `stats.block`, `theme`, `space.background` or
`sync.target` to `extends`.

The interface number `api` covers only the manifest and the extension points (what you register in the window and
the handlers a script offers). It does **not** cover `api.app`: that is the app's own internal interface
(`window.api`), has no version and can change with any release of BrainSpace. A plug-in that uses `api.app` can break
when the app changes; keep such use small and in one place.

**Permissions by api.** An `api: 2` plug-in declares any of `cards.read` (read decks and cards), `cards.write` (change
them), `cards.delete` (delete decks and cards), `notes.read`, `notes.write` (write notes, and create notes and folders)
and `mcp` (use the MCP server). BrainSpace checks each of them on the calls of the script to the app (4.5). It also
accepts `network`, `files` and `programs`. They are not checked one by one: a script that declares any of them runs as
an ordinary program, and a script that declares none runs in the sandbox (section 2).

`net:<host>`, such as `net:api.example.com`, lets the script ask the app for HTTPS requests to that host (`fetch.open`
in 4.5) and keeps it in the sandbox. Declare one for each host, also for those a request is redirected to. The user sees
"Connect to api.example.com" before the install, and a host that an update adds is shown as new. The host is a full
name in lower case with at least one dot; a name with other letters is written in its `xn--` form. A wildcard, a port, a
path, an IP address, `localhost` and names ending in `.localhost`, `.local` or `.internal` make the manifest invalid.

Each permission stands alone: for
example `cards.write` does not allow reading. An `api: 1` plug-in declares `cards`, `network`, `files` or `programs`.
`cards` means full access to the decks, cards and notes; nothing is checked, and the plug-in may call every channel of
4.5. A name of the other api is refused when the manifest is read. The window module (`ui`) is not covered yet: it gets
the whole `api.app` whatever the api, until it runs in a frame (#118). `plugin.call` can reach what a required plug-in
exports, even if that plug-in has more permissions.

### 4.3 The extension points and what each one needs

**Window module** (register in `activate`, only for points listed in `extends`; anything else makes the load fail):

| Point | Register with | What you give |
| --- | --- | --- |
| `page` | `register.page` | `{ id, title, icon?, hidesPanel?, render({ host, params }) }`; open it with `host.openPage(id, params)`; `hidesPanel` is the id of a panel of yours that shows the same, whose button is hidden while the page is open |
| `nav` | `register.nav` | `{ id, label, icon?, pageId, params?, placement? }`: a sidebar entry that opens one of your pages; it goes into the sidebar's **Plug-ins** section, or below **Card graph** with `placement: 'main'` (for a page people open as often as the app's own) |
| `panel` | `register.panel` | `{ id, title, icon, render({ host, request, requestId, close }) }`; the top bar gets a toggle button; `host.openPanel(id, request)` opens it with a request |
| `dashboard.block` | `register.dashboardBlock` | `{ id, title, render({ host, deck, deckIds, groupDeckIds, version }) }`; a user can also add it to a group of a space, where `deckIds` are the decks of the space and `groupDeckIds` those of the group (both null elsewhere, `deck` null in a space); `version` goes up each time the app reloads its data, such as after studying |
| `deck.action` | `register.deckAction` | `{ id, label, icon?, title?, visible?(deck), disabled?(deck), onClick(deck, host) }` (`deck` is null on "All decks") |
| `deck.menu` | `register.deckMenu` | `{ id, label, visible?(deck), onClick(deck, host) }` |
| `card.menu` | `register.cardMenu` | `{ id, label, onClick(card, host) }` |
| `editor.toolbar` | `register.editorTool` | `{ id, label, icon, run(editor, host) }` with `editor.selectedText()`, `replaceSelection(text)`, `insertHtml(html)` |
| `note.toolbar` | `register.noteTool` | `{ id, label, icon, run(editor, host) }` with `editor.path`, `text()`, `selectedText()`, `replaceSelection(text)`, `insertText(text)` (Markdown source of the open note) |
| `card.render` | `register.cardRenderer` | `(html, { side, cardId }) => html \| Promise<html>`; the result is sanitized afterwards |
| `settings` | `register.settings` | `{ id, title, render({ host }) }`; the app draws the titled panel around it, so render only the content. All sections of a plug-in share one page, named after the plug-in, below **Plug-ins** in the settings sidebar |
| `menu.item` | `register.menuItem` | `{ id, run(host) }` for an item declared in the manifest's `menuItems` (1.10) |
| `card.type` | `register.cardType` | `{ id, label, render({ card, data, host, onAnswer }), edit?({ data, onChange, host }) }` for a type declared in `cardTypes`; `onAnswer({ verdict: 'right' \| 'partly' \| 'wrong', detail? })` (1.11) |
| `graph.view` | `register.graphView` | `{ id, label, icon?, render({ graph, deckIds, host, selectedCardId, onSelectCard, onEditCard }) }` for a view declared in `graphViews` (1.13) |
| `stats.block` | `register.statsBlock` | `{ id, title, render({ host, deck, deckIds, stats, heatmap }) }` for a block declared in `statsBlocks` (1.14) |

`host.view` says where the user is, and changes as they move. A panel can use it to follow them:

| Field | Value |
| --- | --- |
| `kind` | `deck`, `folder`, `note`, `pdf`, or `other` for pages such as the calendar. Studying and the card graph count as the deck or folder they are for |
| `deckId` | the deck, or null for all decks and for other kinds |
| `path` | the path of the folder, note or PDF, else null |
| `space` | the path of the space the page is in, else null; of a space within a space, the outer one |
| `card` | on the study page `{ id, answerShown, reversed }`, else null. While `answerShown` is false, do not show or send the hidden side: the back, or the front when `reversed` is true |

It is missing in BrainSpace 0.4.0 and older.

**Script** (a handler with the point's name in `serve`; the checks refuse a declared point without a handler):

| Point | Called with | Should return |
| --- | --- | --- |
| `study.rating` | `{ cardId, deckId, rating, takenMs }` | `{ rating }` with a whole number from 1 to 4, or null for no change |
| `study.beforeAnswer` | the same, with the final rating | nothing |
| `study.afterAnswer` | the same plus `leech`, `suspended`, `due`, and `originalRating` when `study.rating` changed the rating | nothing |
| `study.outcome` | `{ cardId, due, intervalDays }` | null for no change, or `{ due }`, `{ intervalDays }` and `{ suspend: true }` (alone or together); see "Answers to the study points" below |
| `study.judgeTypedAnswer` | `(question, expected, given)` | `{ verdict: "right" \| "partly" \| "wrong", feedback }` |
| `cards.suggestVariants` | `(front, back, types)` | `{ variants: [...] }` of the card types in `src/shared/cardTypes.ts`; invalid ones are dropped |
| `import.format` | `(formatId, fileName, base64)` | `{ deck?: "Path::Of::Deck", cards: [{ front, back, tags?, variants?, progress? }], images?: [{ name, base64 }] }`; see "What an import may carry" below |
| `export.format` | `(formatId, cards)` | `{ content, base64? }` (UTF-8 text, or base64 for binary) |
| `mcp.tool` | `(toolName, args)` | text or any JSON value; an error becomes a tool error |
| `sync.target` | `(targetId, op, args)` with `op` `list`, `read`, `write` or `delete` | `list`: `[{ path, size, modified }]`; `read`: `{ base64 }` or `{ base64: null }`; `write` and `delete`: nothing (1.15) |
| `cards.changed`, `decks.changed`, `app.ready`, `deck.opened`, `folder.opened`, `study.ended` | one payload object, see 1.8 | nothing (the answer is ignored) |

Any other handler name is yours: the window module calls it with `api.call('name', ...args)`. A name listed in
`exports` is also called by the script of a plug-in that requires this one.

**Answers to the study points.** An answer goes through these steps (the same `answerCard` runs in the app and in the
checks):

1. `study.rating` may change the rating. Plug-ins are asked one after the other and each gets the rating the one before
   chose. An answer that is not a whole number from 1 to 4 is skipped.
2. `study.beforeAnswer` is told the final rating.
3. The answer is recorded by the scheduler, with the final rating.
4. `study.outcome` may change what the scheduler decided; each plug-in gets the result of the one before. `intervalDays`
   in the payload is the number of days until due for a card in review and null for other cards. Answer with `{ due }`
   (epoch ms, from a day ago to 36500 days ahead), or with `{ intervalDays }` (a whole number of days from 0; larger
   than 36500 is cut to 36500; the card is then due that many days from now), or with `{ suspend: true }` to suspend
   the card after the answer (only the boolean `true` counts). `due` wins when both are given, and a value equal to the
   one the plug-in was given counts as not given. A value the app cannot use, such as a due date out of range or a
   negative number of days, makes the whole answer skipped.
5. The due date is set, and the card suspended if asked. A suspension by a plug-in does not send `cards.changed`.
6. `study.afterAnswer` is told the final `rating`, the `due` after step 5 and, when `study.rating` changed it,
   `originalRating`. Its `suspended` tells whether the card was suspended, by the app's own leech rule or by a plug-in
   in step 5.

A plug-in that fails, is too slow (about 2 seconds) or answers with something the app cannot use earns a strike; its answer is left out and the others carry on. Undo takes back
the answer (with the rating that was recorded) and the due date, but not a suspension by a plug-in: the card stays
suspended until the user unsuspends it.

**What an import may carry.** `import.format` answers with cards that all have a non-empty `front` and `back`
(otherwise the import fails) and optionally `tags` (a string), `variants`, `progress`, and a list of `images`. What is
not valid is left out and the rest is imported:

- `variants`: an array of the card types in `src/shared/cardTypes.ts`, which may include a plug-in's own
  (`{ type: 'plugin', plugin, kind, data }`, 1.11). Invalid ones are dropped, the card stays, and at
  most the first 20 valid ones are kept.
- `progress`: `{ state: "new" | "learning" | "review", due?, reps?, lapses?, intervalDays?, lastReview?, suspended? }`.
  `due` and `lastReview` are whole epoch milliseconds (`due` from 2000-01-01 to 36500 days from now, `lastReview` from
  2000-01-01 to a day from now), `reps` and `lapses` whole numbers from 0 to 100000, `intervalDays` a whole number from 0
  to 36500. A field that is null counts as missing and unknown fields are ignored; if any field is not valid, the whole
  `progress` is dropped and the card is imported as a new card. Defaults: `reps` 1; for a review card `intervalDays` at
  least 1 and `due` that many days from now; for a learning card `due` now; `lastReview` for a review card one
  interval before `due`. A `new` card gets no progress, only the suspension when `suspended` is true. The app creates no
  review history from it, so the statistics do not count it as studied here.
- A card with the same front and back that is in the deck already is not added again; if it was never studied, it takes
  the progress (it counts as updated), otherwise it counts as a duplicate.
- `images`: `{ name, base64 }` entries for the media folder, which cards refer to as `<img src="name">`. A name is a
  plain file name (no `/`, `\`, `:`) with the extension png, jpg, jpeg, gif, webp, svg, avif or bmp. At most 200 images,
  each at most 10 MB decoded and all together at most 100 MB. One that is not valid base64, has a bad name or type, is too
  large or cannot be stored is skipped, as is everything beyond the limits, and `imagesSkipped` in the import result
  counts them (the window does not show the number). When the media folder already holds a different file of that name,
  the image is stored with a hash added to the name, and the `<img src>` values that match exactly are changed to it.
- Card fields are stored as given and sanitized when they are shown, as with CSV. The number of cards in one import is
  not limited.

**Card renderers that wait.** A renderer registered with `register.cardRenderer` may return a promise. The card is shown
at once, with the results of the synchronous renderers (sanitized), and replaced when the promises are done. The
renderers run in the order they were registered, each getting the previous one's output; one that rejects, returns
something other than a string or takes longer than 3 seconds is skipped (and reported like a part that fails, which
turns the plug-in off if it happens within 5 seconds of loading). The result is sanitized like any card content, and a
result for a card that is no longer shown is dropped. A renderer may be called again with a different input when an
earlier renderer's result changed it.

### 4.4 A complete small example

A plug-in "Answer counter": the script counts answers, the window shows the number on the start page and has a
button to reset it. Put it in `plugins/answer-counter/` (id equals folder name).

`plugins/answer-counter/plugin.json`

```json
{
  "id": "answer-counter",
  "name": "Answer counter",
  "version": "1.0.0",
  "author": "You",
  "description": "Counts the answers you give and shows the number on the start page.",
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
    rename, move, setLook, getOptions, setOptions, delete, forget), `cards:*` (add, update, delete,
    suspend, reset, move, search, get, intervals, setVariants, addVariants), `study:session`, `study:answer`,
    `study:undo`, `stats:get`, `stats:heatmap`, `undo:change`, `settings:get` (only the `cardTypes` setting; every other
    setting is hidden) and `notes:read`, `notes:tree`, `notes:search`, `notes:backlinks`, `notes:write`,
    `notes:createNote`, `notes:createFolder`. `study:answer` returns `{ reviewId, leech, suspended }`; pass that
    `reviewId` to `study:undo` to take back exactly that answer. Without it, the last answer made on this device since
    its card was reset is taken back. Both answer false when the card changed since. Other channels
    (files, windows, other plug-ins, deleting, renaming or moving notes) are refused. This is a limit on what the
    plug-in can ask the app; it is not the sandbox (section 2).
    From api 2 each channel needs a permission (4.2): `cards.read` for `decks:list`, `decks:recent`,
    `decks:getOptions`, `cards:search`, `cards:get`, `cards:intervals`, `study:session`, `stats:get` and
    `stats:heatmap`; `cards.write` for the other `decks:*` and `cards:*` channels, `study:answer`, `study:undo` and
    `undo:change`; `cards.delete` for `decks:delete` and `cards:delete`; `notes.read` for the notes read channels;
    `notes.write` for `notes:write`, `notes:createNote` and `notes:createFolder`. `settings:get` needs none. A call
    without its permission fails with an error that names it. The host call `mcp` needs `mcp`.
    Changes made through `invoke` send the events of 1.8 to the other plug-ins, with your id as `source`.
  - **Notes:** a path is relative to the notes folder, with `/` between its parts, and no part may start with a dot.
    `notes:write(path, text)` replaces the text of an existing note: the path must end in `.md`, the text is a string
    of at most 2 MB, and a note that is not there fails (create it first). `notes:createNote(folder, name)` makes an
    empty note (give the name without `.md`; `folder` is "" for the top level; missing folders are made; it fails if
    the note exists) and returns its path. `notes:createFolder(parent, name)` makes a folder and returns its path. A
    name may not contain `/ \ : * ? " < > |` or start with a dot. After a successful write or create the window is told
    as with `changed()`: the notes list is refreshed and the open note is read again. If the user has typed in that
    note and not saved yet, the typing is kept and saved about 0.6 seconds later, replacing what the plug-in wrote.
  - `plugin.call(pluginId, name, ...args)`: runs an exported handler of a plug-in you list in `requires` and returns its
    answer (1.9). It fails with a message when the plug-in is not listed, does not export the name or is not
    running, and always during the checks, so catch the error where a handler uses it.
  - `settings.all()` and `settings.set(key, value)`: the plug-in's own settings (null removes a key). **Keys starting
    with `_` are never given to the window.** They are kept in the system's keychain; if it cannot keep one, `settings.set` rejects with an error and nothing is stored (section 2). The plug-in always gets its own secrets back.
  - `paths()`: `{ data, media }`, the plug-in's own data folder and the folder of the card images.
  - `mcp()`: address and token of the internal MCP server (loopback, random token) for a plug-in that lets an AI use
    BrainSpace's tools; null if unavailable. It gives access to the whole tool set. A script needs `network` to connect
    to it, so it is of no use in the sandbox.
  - `changed()`: tells the window that cards or decks changed, so it reloads them.
  - `fetch.open({ url, method?, headers?, body? })`: makes an HTTPS request to a host of a `net:<host>` permission (api
    2, 4.2) and returns `{ id, status, headers }` once the answer begins. `fetch.read(id)` returns the next part of the
    answer as soon as it is there, and null at the end. `fetch.cancel(id)` ends the request; nothing more arrives.
    - **Bytes:** a body and each part is a string with one character from 0 to 255 for each byte. A part can end in the
      middle of a UTF-8 character, so put the parts (or a whole line of them) together before you decode:
      `decodeURIComponent(escape(bytes))` gives the text, `unescape(encodeURIComponent(text))` the bytes of a text, and
      `Uint8Array.from(bytes, (c) => c.charCodeAt(0))` an array. All of them work in the sandbox.
    - **Redirects** are followed, at most 5, and each must lead to a listed host. As in `fetch`, a POST becomes a GET
      after 301 and 302, every method but HEAD after 303, and `authorization` and `cookie` are left out when the host
      changes. Other headers, such as an `x-api-key`, are sent on. No cookies are kept.
    - **Headers:** the names in the answer are in lower case. You cannot set `host`, `connection`, `content-length`,
      `accept-encoding` and others that belong to the connection. The app asks for an answer without compression.
    - **Limits:** 8 requests open at a time, 5 MB for a body, 50 MB for an answer, 64 KB for a part. A request fails
      when the server sends nothing for 120 seconds, and ends when you do not read for 60 seconds. It also ends when the
      script stops, so read a long answer inside a handler or set `keepAlive`. Until `fetch.open` returns there is no
      id, so it cannot be cancelled before that.
    - During the checks every request fails with an error. The app connects directly and does not use a proxy that is
      set in the environment.

    ```ts
    const { id, status } = await backend.host<{ id: number; status: number }>('fetch.open', {
      url: 'https://api.example.com/v1/ask',
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: unescape(encodeURIComponent(JSON.stringify({ question })))
    })
    let bytes = ''
    for (let part; (part = await backend.host<string | null>('fetch.read', id)) !== null; ) bytes += part
    if (status !== 200) throw new Error(`The service answered with ${status}`)
    const answer = JSON.parse(decodeURIComponent(escape(bytes)))
    ```
- **Telling the window** with `backend.emit(name, payload)`; the window module listens with `api.on(name, handler)`.
  Both sides pass JSON only: send binary data as base64.
- **Being told by the app:** list `cards.changed`, `decks.changed`, `app.ready`, `deck.opened`, `folder.opened` or `study.ended` in
  `extends` and handle it by name (1.8). The payload has ids only; the answer is ignored. Ask for details with
  `invoke` (for example `cards:get`), and mind that an `app.ready` handler that does slow work earns a strike.
- **The sandbox:** a script with `api: 2` and none of `network`, `files` and `programs` runs in it (section 2).
  - It has the JavaScript language (ES modules, promises, typed arrays), `setTimeout` and `clearTimeout`, `console` (its
    output goes to stderr) and what `serve` needs: `node:readline`, `process.stdin` and `process.stdout`. There is no
    `fetch` (ask the app with `fetch.open`), `require`, `Buffer`, `atob`, `TextDecoder`, `URL`, `crypto`, `setInterval`
    or `process.env`, so bring your own code to decode the base64 of an import, for example.
  - `main` must be one JavaScript file. Every other `import` is refused, also of the plug-in's own files, with a message
    that names the module; `plugins/lib/build.mjs` bundles everything into one file.
  - It may use 64 MB of memory, work for 2 seconds without a pause (`await` a `setTimeout` between the parts of longer
    work; awaiting something that is already there is not a pause), send the app 16 MB and 10,000 messages a second, and
    have 1,000 timers at a time. One timer too many throws an error. Going over one of the other limits ends the
    process: the open requests fail with the reason, the plug-in gets a "strike" (1.3), and the next request starts the
    script again.
  - To leave the sandbox, declare the permission for what the script needs: `files`, `network` or `programs`. It then
    runs as an ordinary program, and the user is told so before installing. For known web services `net:<host>` is
    enough, and the script stays in the sandbox.
- **Environment:** the environment of a script outside the sandbox is reduced (section 2). It has
  `BRAINSPACE_PLUGIN_ID`, `BRAINSPACE_PLUGIN_DATA` (your data folder, the same as `paths().data`) and
  `BRAINSPACE_MEDIA_DIR`. Do not expect variables such as API keys to be there; ask the user and keep them in the
  plug-in's settings. Keep state on disk (in the sandbox: in the settings), not only in memory: a script without
  `keepAlive` is stopped after a minute without requests.
- **Sync targets:** the handler `sync.target` answers the operations of 1.15; a call may take up to 120 seconds, and
  the app checks every path and every answer. Keep the credentials under `_` keys of the settings.
- **Time:** study hooks and events have about 2 seconds (`study.rating`, `study.beforeAnswer`, `study.afterAnswer`,
  `study.outcome`, `cards.changed` and the rest of 1.8); `study.judgeTypedAnswer`,
  `cards.suggestVariants` and window requests have up to 120 seconds. A hook that fails or is too slow is skipped, adds
  a "strike", and five strikes turn the plug-in off. A request that is too slow fails alone; the script is restarted
  only when it then also does not answer a ping within one second.
- **Runtime:** the app's own Bun (outside the sandbox). SQLite works through `bun:sqlite` (see `src/main/sqlite.ts`,
  which also runs under Node for tests). Uploads from the window arrive in your `upload(base64)` handler, and files you
  keep in `<data>/files/` are served at `{mediaBase}/plugin/<id>/files/<name>` (`api.fileUrl(name)`); declare the
  handlers `upload` and `removeUpload` if you take uploads.
- **Many dependencies:** bundle them with the build so that nothing needs installing on the user's computer. A plug-in
  with its own npm packages needs a `package.json` in its folder and an entry in `pnpm-workspace.yaml` so that
  `pnpm install` and the lockfile include them.
- **Not allowed:** importing anything from `electrobun`, reaching into the app's files, or relying on being the only
  plug-in (ids of registered parts are scoped per plug-in; MCP tool names that are already taken are left out).

### 4.6 What the window module can do

- `activate(api)` is called once after the script passed its checks. `api` has: `call`, `on`, `app` (the app's API,
  `window.api`: internal, unversioned, see 4.2), `settings.all()` and `settings.set()` (the visible settings),
  `fileUrl`, `uploadUrl`, `register`, `require`, `id` and `version`.
- A module may also export `deactivate()`. It is called when the plug-in is unloaded or reloaded, or fails to load,
  so that it can stop timers and remove listeners it added itself. After that, `api.on` and `api.register` calls of
  that instance are ignored.
- `activate` may return a value (or a promise of one) for the plug-ins that require this one; they get it with
  `await api.require('<id>')` (1.9). `activate` must finish within 10 seconds.
- Built as one script (IIFE `BrainSpacePlugin`). `react`, `react/jsx-runtime` and `react-dom` come from the app, so
  there is one React; do not bundle your own.
- You may import the app's own components and helpers at build time through the `@/` alias
  (`@/components/shadcn/button`, `@/util`, …). They are bundled into your `ui.js`, which makes it larger: importing
  the card renderer pulls in MathJax and the highlighter and adds about 2.7 MB. Import only what you need.
- Follow `AGENTS.md` for UI in this repository: CSS modules, the shadcn components, `lucide-react` icons, colors from
  the CSS variables, and check both themes.
- Every part you register is wrapped in an error boundary. If a part throws, a small error box replaces it and the
  rest of the window carries on; a throw in the first seconds after loading turns the plug-in off. `card.render` runs
  in a try/catch and falls back to the original HTML. A renderer may return a promise (see "Card renderers that wait"
  in 4.3).
- `register.menuItem({ id, run(host) })` gives a declared menu item its action (1.10); an id that is not in the
  manifest's `menuItems` fails the load.
- `register.noteTool({ id, label, icon, run(editor, host) })` adds an icon button in a row above the notes editor (the
  row is not there when no plug-in registered a tool). `editor.text()` is the Markdown source of the open note and
  `editor.path` its path. `replaceSelection` and `insertText` are changes of the editor, so the user can undo them, and
  they are saved like typing; each `insertText` is one undo step. An error is shown as a message with the plug-in's
  name.
- `register.cardType`, `register.graphView` and `register.statsBlock` take what the manifest's `cardTypes`, `graphViews`
  and `statsBlocks` declare (an id that is not declared fails the load), as described in 1.11, 1.13 and 1.14. Each
  part sits in an error boundary like the others.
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
  and must have a handler for every script-side point in `extends` (the events too) and for every name in `exports`.
  Do heavy start-up work lazily (load big libraries
  on first use), so a missing service or key never stops it from starting.
- **core:** your hooks run for real against a scratch database: studying, import/export and the rest. So
  `study.rating`, `study.beforeAnswer`, `study.afterAnswer` and `study.outcome` must answer within 5 seconds, not
  throw, and answer with null or a value the app accepts (a rating from 1 to 4, a sane due date, a number of days; see
  4.3). Each event you declare is called once with a sample payload and must answer within 5 seconds without throwing.
  Your `export.format` is called with the scratch cards and must return `{ content }`. The plug-ins you require are
  not running there, so `plugin.call` fails during the checks.
- **window:** `activate` returns without throwing and only registers declared points.

A declared `sync.target` needs a handler in the script, but the checks never call it.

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
- Permissions in the manifest say what the plug-in really does. Users decide on them; `network`, `programs` and `files`
  are not enforced, so prefer `net:<host>` when the script only needs known web services.
- The version is raised for every release, so that the manager shows an update and the window loads the new module
  instead of a cached one.
- Long work reports progress or runs in the background; a window request that takes more than 120 seconds fails.
- The settings section renders only its content (the app draws the panel and the title).
- Do not import large app components just for a small piece of UI; the window loads your `ui.js` when it starts.
- Keep use of `api.app` small: it is not versioned.
- A handler that calls `plugin.call` catches the error: during the checks (and while the other plug-in is off or
  waiting) the call fails. The same goes for `api.require` in `activate`, which rejects when the other module is not
  ready.
- An `app.ready` handler (and any event handler) answers within 2 seconds: answer first and do slow work in the
  background. A handler that reacts to `cards.changed` by changing cards does not start a loop with another plug-in.
- Every name in `exports` has a handler, every plug-in you call with `plugin.call` or `api.require` is in your
  `requires`, and every item in `menuItems` has a `register.menuItem` handler.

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
- `src/main/__tests__/fixtures/plugins/base-provider` and `adapter`: a plug-in that others build on and one that
  requires it (`exports`, `requires`, `plugin.call`, `api.require`); `fake-events` handles the events and `menu-items`
  declares menu items. `card-types` declares a card type, `themes-only` is a plug-in made of themes alone, `backgrounds-only` one made of space
  backgrounds alone and
  `fake-sync-target` answers `sync.target` from a folder.
- `src/shared/pluginUi.ts`: the exact types of everything `api.register` accepts.
