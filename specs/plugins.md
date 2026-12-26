# Plug-ins

See the issue "Plug-ins" for the requirements. This file holds the contract the parts are built against.

## A plug-in

A folder (or a `.bsplugin` zip with `plugin.json` at its top) installed into `<data dir>/plugins/<id>/`. Its data (settings,
files) is in `<data dir>/plugin-data/<id>/`, apart from its code: an update replaces the code, an uninstall may also remove
the data. `plugin.json` is parsed by `parseManifest` in `src/shared/plugins.ts` (`extends` names what it hooks into,
`permissions` what it may do (from api 2, the `cards.*`, `notes.*`, `mcp` and `net:<host>` calls of its script to
the app are enforced;
`network`, `files` and `programs` are statements the app shows but does not enforce; a script that declares none of them
runs in the sandbox), `main` its script, `ui` its window
module (not limited by the permissions yet), `requires` the ids of plug-ins that must be running before it (at most 10), `exports` the script handlers those
plug-ins may call (at most 50 names), `menuItems` its menu items: `{ id, label, shortcut? }`, at most 20, `id` of
`a-z`, `0-9` and `-` starting with a letter, `label` at most 60 characters, `shortcut` an accelerator as below).
`menuItems` implies the point `menu.item`. Further fields: `cardTypes` (`{ id, label }`, at most 10, `id` of `^[a-z][a-z0-9-]{0,39}$`, `label` at most 60 characters, needs `ui`, implies `card.type`), `themes`
(`{ id, label, light?, dark? }`, at most 10, `label` at most 60 characters, at least one of `light` and `dark`, each a map of at most 60
of the 16 variables of `THEME_VARIABLES` in `src/shared/pluginThemes.ts` to a hex, `rgb`/`rgba`/`hsl`/`hsla` color or, for `--radius`, `0` or a number
with `px`, `rem` or `em`; at most 80 characters; implies `theme`; a plug-in may have `themes` and no `main` or `ui`), `graphViews` (`{ id, label }`, at most 10, `label` at most 40
characters, needs `ui`, implies `graph.view`), `statsBlocks` (`{ id, title }`, at most 10, `title` at most 60 characters, needs `ui`, implies
`stats.block`) and `syncTargets` (`{ id, label }`, at most 5, needs `main`, implies `sync.target`). How the parts work, how to write one and what a plug-in can and cannot do: [docs/plugins.md](../docs/plugins.md).

- **Script (`main`)**: runs in its own process (the app's Bun) and speaks JSON lines (`src/main/plugins.ts`). It calls
  `serve(handlers)` from `src/shared/pluginBackend.ts`. Handlers are named by what calls them: the extension points
  (`study.rating`, `study.beforeAnswer`, `study.afterAnswer`, `study.outcome`, `study.judgeTypedAnswer`,
  `cards.suggestVariants`, `import.format`, `export.format`, `mcp.tool`, `sync.target`), the events (`cards.changed`, `decks.changed`,
  `app.ready`, `deck.opened`, `folder.opened`, `study.ended`), the names in its `exports`, and any other name its window module calls
  with `api.call`. `backend.host(name, ...)` asks the app (`src/main/pluginHostApi.ts`); `backend.emit(name, payload)`
  tells the window.
  Keys of its settings that start with `_` (e.g. an API key) are secrets: they never reach the window and are kept in the
  system's keychain (see "Where the secrets are kept"). `settings:get` (the app's settings, through `invoke`) returns only an allow list of settings to a script (`cardTypes`); every other setting is hidden, and a new setting stays hidden until it is added to the list on purpose.
  A script with api 2 or later and none of `network`, `files` and `programs` (`runsInSandbox` in `src/shared/plugins.ts`)
  runs in the sandbox: the process runs `src/main/pluginSandbox.ts`, which evaluates `main` as one ES module in QuickJS
  (WebAssembly) with `setTimeout`, `clearTimeout`, `console`, `process.stdin`, `process.stdout` and a stand-in for
  `node:readline`; every other import is refused. The same JSON lines go in and out. The process ends with the reason on
  stderr when the script uses more than 64 MB, works for more than 2 seconds without a pause or sends more than 16 MB or
  10,000 lines within a second; more than 1,000 timers are refused. It runs in the folder of the sandbox, not of the
  plug-in (Bun would load a `bunfig.toml` there), and of the environment it gets only `TZ` and, on Windows, `SystemRoot`
  and `windir`. The build bundles it into `plugin-sandbox/pluginSandbox.mjs` in the app's resources.
  Every other script runs with an allowlisted environment (PATH, HOME, USER, LOGNAME, SHELL, LANG, LC_*, TZ, temp dirs, Windows
  system variables, XDG_*, proxy and SSL certificate variables, DISPLAY and Wayland variables, and everything starting with
  `BRAINSPACE_`); other variables, such as API keys and tokens, are not passed on. The host API is an allowlist of what a
  script may ask the app, not a sandbox: a script outside the sandbox is an ordinary program with the user's rights. The host calls are
  `invoke(channel, ...args)`, `settings.all`, `settings.set`, `paths`, `mcp`, `changed`, `plugin.call(pluginId, name,
  ...args)`, `fetch.open(request)`, `fetch.read(id)` and `fetch.cancel(id)`. The last three make HTTPS requests to the
  hosts of the `net:<host>` permissions (`src/main/pluginFetch.ts`): the app checks the host before each request and
  redirect, refuses names that lead to a local address, and gives the answer in parts when the script asks for them, as
  strings with one character per byte. The requests end with the process, and all of them fail during the checks.
  `invoke` reaches the card, deck, study and stats channels, `undo:change`, `settings:get` and the notes
  channels `notes:read`, `notes:tree`, `notes:search`, `notes:backlinks`, `notes:write(path, text)`,
  `notes:createNote(folder, name)` and `notes:createFolder(parent, name)`; notes cannot be deleted, renamed or moved. For
  notes, a path is a string and no part of it may start with a dot; `notes:write` takes a `.md` path and at most 2 MiB of
  UTF-8 text and changes an existing note only, over the whole text, without checking that the note did not change since the plug-in read it. After a successful write or create the window is told that data changed.
  `plugin.call` reaches only a plug-in listed in the caller's `requires`, only a name listed in its `exports`, and only
  while it is running (JSON arguments and answer, up to 120 seconds); it is refused while the caller is being checked.
- **Window module (`ui`)**: one script (IIFE, global `BrainSpacePlugin`), see `src/shared/pluginUi.ts`. `activate(api)`
  may return a value (or a promise of one): a plug-in that lists the id in `requires` gets it from `api.require(id)`
  once that `activate` has finished (it rejects for an id not in `requires`, for a plug-in without a window module, for
  one that failed to load, and after 10 seconds). The loader loads required modules first and unloads a module's
  dependants when it unloads. `api.register.menuItem` takes the handler of a declared item (`{ id, run(host) }`; an id not
  in `menuItems` fails the load), `register.noteTool` a tool of the notes editor (`note.toolbar`; its `run(editor, host)`
  gets a `NoteEditorHandle`: `path`, `text()`, `selectedText()`, `replaceSelection(text)`, `insertText(text)`), and a
  `register.cardRenderer` function may return `string | Promise<string>`: the card shows at once with the synchronous
  results and is replaced when the promises are done, in registration order, with 3 seconds per renderer; a renderer
  that rejects, times out or returns no string is skipped. `register.cardType({ id, label, render({ card, data, host, onAnswer }), edit?({ data, onChange, host }) })`
  gives a card type declared in `cardTypes` (`onAnswer({ verdict: 'right' | 'partly' | 'wrong', detail? })`, the first call
  counts; right suggests Good, partly Hard, wrong Again), `register.graphView({ id, label, icon?, render({ graph, deckIds, host,
  selectedCardId, onSelectCard, onEditCard }) })` a view declared in `graphViews` (`graph` is a deep-frozen copy of `{ nodes, edges,
  topics, groups, method }` of the page's decks, `deckIds` those decks, null for all; also on the graph of a folder or a space), and `register.statsBlock({ id, title, render({ host, deck, deckIds, stats, heatmap }) })` a block declared in
  `statsBlocks` (`deck` null; `deckIds` the decks of the numbers, null for all: the start page, or a space's Statistics module or a folder's statistics with their decks; `stats` and `heatmap` deep-frozen, `heatmap` null until loaded); an id that is not declared fails the load.

## Card types, themes, sync targets

A plug-in's card type is a variant `{ type: 'plugin', plugin, kind, data }` (`src/shared/cardTypes.ts`): `kind` is the declared id,
`data` is JSON of at most 16 KB (16384 UTF-8 bytes) and 20 levels; a card has at most 20 variants together. It is kept when the plug-in is off or
removed, and asked only when the plug-in is live, declares the kind and the setting `pluginTypes` (default on) is on. A `render` that throws or an
unregistered kind leaves the plain card. Variants pass through CSV, deck files, the MCP server and plug-in imports, not AI suggestions,
the PDF print or the card viewer's preview. The Appearance setting `pluginTheme` is `plugin:<pluginId>/<themeId>`; a theme with one mode leaves
the other as it is, and an unknown theme (plug-in off) falls back to the default. The window checks the themes again before it sets the variables.

A sync target answers `sync.target(targetId, op, args)` (`src/main/pluginSync.ts`): `list { prefix }` gives `[{ path, size, modified }]` (at most
100,000), `read { path }` gives `{ base64 }` or `{ base64: null }`, `write { path, base64 }` and `delete { path }` give nothing. Paths are relative with `/`
(no empty, `.` or `..` parts, at most 512 characters), `base64` is valid, a file is at most 64 MB, a call at most 120 seconds. The sync stores
`{ kind: 'plugin', pluginId, targetId }` as its target; while the plug-in is not running the sync is paused with a message and its data is kept. The checks need the
handler and never call it.

## Events and the study flow

The events are script points: `cards.changed` `{ kind, cardIds, deckId?, source? }` with `kind` one of `added`, `updated`,
`deleted`, `moved`, `suspended`, `reset`, `variants`; `decks.changed` `{ kind, deckId, source? }` with `kind` one of
`created`, `renamed`, `moved`, `deleted`, `options`, `look`, `forgotten`; `app.ready` `{ reason }` (`start`, `install`,
`enable`, `reload`), sent only to the plug-in that went live; `deck.opened` `{ deckId | null }`, `folder.opened`
`{ path, space }` and `study.ended` `{ deckId | null, deckIds, answered }` (`deckId` null for a list of decks), reported by the window. They carry ids only and are sent without waiting, after the change
succeeded, once per call of the app's API; a failure only counts as a strike. When a plug-in's own `invoke` caused a change, the
event has `source` (that plug-in's id) and that plug-in is not told. Changes that do not send an event:
imports, the move of subdecks into folders, MCP tools, undo, sync, notes, answers, and a suspension by `study.outcome`.

`answerCard` (`src/main/coreOps.ts`) runs `study.rating` (a filter: `{ rating }` of 1 to 4 or null; anything else is
skipped), `study.beforeAnswer` with the final rating, the scheduler, `study.outcome` (a filter: null, or `due` (epoch ms,
from a day ago to 36500 days ahead), `intervalDays` (a whole number from 0, cut to 36500; `due` wins) and `suspend: true`;
an invalid value drops the answer), the due date and the suspension, and `study.afterAnswer`, which has `originalRating`
only when the rating was changed. Undo takes back the answer and the due date, not a suspension by a plug-in.

`import.format` answers `{ deck?, cards: [{ front, back, tags?, variants?, progress? }], images?: [{ name, base64 }] }`.
A card needs a front and a back. Invalid `variants` are dropped (at most 20 valid ones are kept) and so is a `progress`
with any invalid field (the card is then new); `progress` is `{ state: 'new' | 'learning' | 'review', due?, reps?, lapses?,
intervalDays?, lastReview?, suspended? }` and is taken only by a card that was not studied here. Images: at most 200, 10 MB
each and 100 MB together, extensions png, jpg, jpeg, gif, webp, svg, avif, bmp; one that cannot be stored is skipped and
counted in `ImportResult.imagesSkipped`. `importWithPlugin(service, hooks, media, pluginId, format, fileName, base64,
deckId)` in `src/main/coreOps.ts`.

## Menu items and shortcuts

An accelerator is modifiers joined by `+` and one key. Modifiers: `CommandOrControl` (also `CmdOrCtrl`, `Command`, `Cmd`,
`Control`, `Ctrl`) and `Shift`, each at most once, with `CommandOrControl` among them (`Alt` and `Option` are refused: AltGr and the Mac's Option type characters). Key: a
letter, a digit, F1 to F12 or one of `, . / ; [ ] \ = -`. A manifest with another form is invalid. `normalizeAccelerator`
(`src/shared/pluginShortcuts.ts`) gives `CommandOrControl+Shift+T`. The app's own shortcuts (every spelling, and the
Mac's role shortcuts) always win; among plug-ins the working ones are served first, then by id, then in manifest order. A
refused shortcut is `null` in `PluginInfo.menuItems`, and the item stays usable. macOS and Windows get a **Plug-ins** menu
after **Go** with the items of plug-ins that are on and working (action `plugin:<pluginId>:<itemId>`); choosing one sends
the event `plugins:menuItem`. Linux has no application menu: the window catches the accepted shortcuts after the app's own.
The manager lists every item with a **Run** button.

## Where the secrets are kept

Settings are JSON in `<data dir>/plugin-data/<id>/settings.json`, written to a temporary file, flushed and renamed, with
mode 0600 in a 0700 folder (macOS and Linux; on Windows the user's profile permissions apply). Settings whose key starts
with `_` go to the system's keychain instead, which `Bun.secrets` reaches (service `BrainSpace plug-ins`, name
`<id>/<key>`, the value as JSON); the file lists their names under `$keychain`, as a keychain cannot be listed. Options
considered, per platform:

| Platform | Store | Used |
| --- | --- | --- |
| macOS | Keychain | yes, through `Bun.secrets` |
| Windows | Credential Manager | yes, through `Bun.secrets` |
| Linux | Secret Service (GNOME Keyring, KWallet) over libsecret | yes, through `Bun.secrets`; without one a secret cannot be stored |
| any | an encrypted file with a key the app keeps | no: the key would have to be next to the file, which protects nothing |
| any | the file only (0600) | only where there is no keychain object at all: a check's scratch copy and tests |

The sync already keeps its keys the same way (`src/main/secrets.ts`), so no new dependency. Rules:

- The keychain is the only home of a secret. When it cannot keep one (locked, no Secret Service, no answer within 60 s),
  `settings.set` fails with an error that says so and nothing is written: the secret is never put into the file as a
  fallback, and an older value is not overwritten.
- A secret that an older version left in the file stays there, and is still given to the plug-in, until the plug-in's
  next `settings.all` moves it to the keychain and reads it back. If that fails it stays in the file and is tried again.
- Clearing a secret deletes the entry; when the keychain cannot, the call fails and the name stays listed.
- A plug-in's calls to the keychain run one after the other, per plug-in. Uninstalling with its data removes the folder
  at once and deletes the entries in the background, after the plug-in's calls that were still waiting and before any
  call made after a reinstall; calls that were waiting when the data was removed do nothing.
- Not protected: the plug-in's own script gets its secrets when it asks, and any program running as the same user can
  ask the keychain or read the file.

## Checks on every load (src/main/pluginChecks.ts)

1. manifest and files; 2. the script starts and answers (`$hello`), with a handler for each script point it declares
(the events too) and for each name in `exports`;
3. the core still works with the plug-in's hooks active, on a scratch database: decks, adding and editing cards,
studying (answers through the hooks), one sample of each declared event, CSV and deck file export/import, the plug-in's
own formats, the database's integrity and backup (the plug-ins it requires are not started, so its `plugin.call` is
refused, and the scratch app has no notes to write); 4. the window loads the module and registers without throwing (reported with `plugin:uiReport`).
The checks find plug-ins that crash, hang or break core features, not harmful ones. A plug-in that fails is turned off and the user is told which and why. A plug-in that was still loading when the app
died at the last start is turned off at the next start (crash marker in `plugins.json`).

A plug-in is checked and started only when all it requires is running; until then its `PluginInfo.status` is `waiting`
(the other values are `ok`, `checking`, `failed`, `disabled`), the user's switch is untouched, and `waitingFor` and
`waitingReason` say what is missing (`Needs <name>, which is not installed | is off | failed its checks | is still loading
| is waiting for what it needs`, joined by `; `). When a required plug-in stops (off, reload, update, uninstall, failed),
the plug-ins that require it stop and come back by themselves (`app.ready` reason `reload`). Plug-ins that are on and
need each other are all turned off for good, also one the user switched on (`These plug-ins need each other: A, B. They are switched off and stay off, …`); an update that closes a cycle is rolled
back. `PluginInfo` also has `requires`, `exports`, `neededBy` (ids) and `menuItems` (`{ id, label, shortcut | null }`), `cardTypes` and `syncTargets` (`{ id, label }`), `graphViews` (`{ id, label }`), `statsBlocks` (`{ id, title }`)
and `themes` (`{ id, label }`).
`PluginUiSource.requires` lists the plug-ins whose modules load first; all of them are running.

## Channels (window → main)

`plugin:list` → `PluginInfo[]` (`icon` is the manifest's `icon` file as a `data:` address, or null); `plugin:themes` → `PluginThemeGroup[]` (`{ pluginId, pluginName, themes }` of the plug-ins that are on; `api.pluginThemes()`); `plugin:uiSources` → `PluginUiSource[]` (the module's and styles' file names as the manifest gives them, and a `revision` that changes when the plug-in's files do); `plugin:uiFile(id, file)` → the text of that file, for a plug-in that is on and a file its manifest names as `ui` or `styles` (the window loads the module from a `blob:` URL and the styles as a `<style>` element, so its content security policy names no port); `plugin:uiReport(id, ok, error)`;
`plugin:call(id, name, args)`; `plugin:settings(id)`; `plugin:setSetting(id, key, value)`; `plugin:setEnabled(id, on)`;
`plugin:reload(id)`; `plugin:uninstall(id, removeData)`; installing takes two steps: `plugin:stage()` (a file the user picks)
or `plugin:stageFolder()` (a folder) unpack the plug-in into a staging folder and return what the manager shows in its
confirmation (name, version, author, description, what it hooks into, what it declares, for an update the newly declared
permissions) with a `token`, or null when the user cancelled; nothing of the plug-in runs yet. Then `plugin:install(token)` installs, checks and starts it →
`InstallResult`, or `plugin:discardStaged(token)` throws the staged copy away. `plugin:notices()`; `plugin:dismissNotice(id)`; `data:importPlugin(pluginId, formatId, deckId)` and
`data:exportPlugin(pluginId, formatId, deckId | null)` → `ImportResult | ExportResult | null`. `app:event(name, payload)`
reports `deck.opened`, `folder.opened` or `study.ended` to the plug-ins; any other name or an invalid payload is an error, and the channel
is not on the host API's allowlist, so scripts cannot call it.
Events (main → window): `plugins:changed`, `plugins:notice` (`PluginNotice`), `plugins:message` (`{ id, name, payload }`),
`plugins:menuItem` (`{ pluginId, itemId }`, a menu item was chosen in the application menu).

## Served by the media server (`{mediaBase}` = `http://127.0.0.1:<port>/<token>`)

`POST {mediaBase}/plugin/<id>/upload` forwards the body to the script's `upload(base64)` and answers with its
JSON; `GET|DELETE {mediaBase}/plugin/<id>/files/<name>` serves / removes (script's `removeUpload(name)`) files of
`<plugin data>/files/`. Uploads and removals from a page other than the app's window (by the `Origin` header) get 403.
