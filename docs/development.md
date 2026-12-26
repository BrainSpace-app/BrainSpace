# Development reference

See [CONTRIBUTING.md](../CONTRIBUTING.md) to take part.

```sh
pnpm install
pnpm dev        # run the app; the UI hot-reloads, main process changes restart it
pnpm test
pnpm typecheck
pnpm lint       # ESLint (eslint.config.js)
pnpm build      # a development build of the app into out/app/
pnpm dist       # the release build: the app, a .dmg and an update archive into dist/ (unsigned)
pnpm dist:packages      # the release packages from dist/ into dist/release/ (scripts/package.mjs)
pnpm smoke <package>    # start check of a packaged app (scripts/smoke.mjs)
pnpm check:binaries <package>  # only this system's binaries in a package (scripts/check-binaries.mjs)
```

The macOS helpers in `native/` (speech recognition, PDF printing) need the Xcode command line tools. The
unsigned macOS app opens after a right-click › Open the first time.

Data: `pnpm dev` keeps the database and images in `data/` (not in Git), the packaged app in
`~/Library/Application Support/BrainSpace`. `BRAINSPACE_DATA_DIR` overrides both.

## Packages and CI

`pnpm dist` builds with Electrobun for the system and architecture it runs on. Both builds run Electrobun through `scripts/build.mjs`, which leaves out the plists actool prints for the macOS icon and hdiutil's deprecation warning. `pnpm dist:packages` then makes
the release packages in `dist/release/`:

| System  | Packages |
| ------- | -------- |
| macOS   | `BrainSpace-<version>-macos-<arch>.dmg` (Electrobun's) |
| Windows | `BrainSpace-<version>-win-<arch>-Setup.zip` (Electrobun's installer, a Setup.exe with its payload), `BrainSpace-<version>-win-<arch>.zip` (the app itself, runs from any folder) |
| Linux   | `brainspace_<debian version>_<amd64\|arm64>.deb` (installs to `/opt/BrainSpace`, starts as `brainspace`), `BrainSpace-<version>-linux-<arch>.AppImage` and its `.zsync` file for AppImageUpdate |

Electrobun's stable build in `out/app/` is only a launcher that unpacks the app from an archive on first start
(into `~/.local/share/com.brainspace.app` on Linux); the .deb, the AppImage and the Windows .zip are made from
Electrobun's update archive `dist/stable-<os>-<arch>-BrainSpace.tar.zst`, which holds the whole app. The .deb needs
`dpkg-deb`, the AppImage [appimagetool](https://github.com/AppImage/appimagetool) (`$APPIMAGETOOL` or on the
PATH; `pnpm dist:packages --no-appimage` skips it). The Linux packages use the system's WebKitGTK and GTK
(`libwebkit2gtk-4.1-0`, `libgtk-3-0t64`, `libsoup-3.0-0`, `libayatana-appindicator3-1`), which the .deb depends on.
Electrobun's own Linux installer (`*-Setup.tar.gz`) and the update files are not released: the app has no
`release.baseUrl`, so it does not update itself. The AppImage carries update information
(`scripts/lib/appimage.mjs`) that points AppImageUpdate at the `.zsync` file of the latest GitHub release; a
prerelease carries none.

At startup the app compares its version with the tag of the latest GitHub release (`src/main/updateCheck.ts`, rules in
`src/shared/version.ts`) and shows a notice when it is a major version behind (before 1.0: a newer minor version), or when
the release's notes carry the line `Security: yes`, which the maintainers add by hand to the draft while `release.yml`
builds it, or right after it is published, when a release fixes a security problem (the notes are made from PR titles, so the word alone would raise the notice for everyone).
Newer patch and minor versions are left alone. Prereleases are not looked at, and without network or a readable release nothing is shown.
The check runs at most once a day: the answer and its ETag are kept in the `updateCheckCache` setting, and after a day the
request carries `If-None-Match`, so that an unchanged release is a 304, which does not count against GitHub's limit of 60
requests an hour per address. Settings › Updates › Check for updates (`checkForUpdates`, on by default) switches it off.
"Not now" hides the notice for that release; a notice about a security fix comes back three days later
(`src/shared/updateNotice.ts`).

The .deb's version is the SemVer version in Debian's order (`scripts/lib/debian.mjs`): `0.1.0-beta.1` becomes
`0.1.0~beta.1`, which apt treats as older than `0.1.0`. Only versions that keep their SemVer order in dpkg are
accepted: `x.y.z`, or `x.y.z-<prerelease>` with dot-separated numbers (no leading zeros) and the words `alpha`, `beta`
and `rc`. Anything else (`1.0.0-beta-1`, `1.0.0-rc1`, `1.0.0+build.5`) fails `pnpm test` and `pnpm dist:packages` on
every system. On a GitHub release the .deb's file name shows a `.` in place of the `~`, as GitHub renames such characters
in uploads; the version inside the package stays the same.

`pnpm smoke <package>` starts a packaged app (a .deb, .zip, .tar.zst or AppImage, an app folder or the launcher)
with `BRAINSPACE_SMOKE_TEST=1` and a fresh `BRAINSPACE_DATA_DIR` that holds one tiny plug-in with a window module and a
script in the sandbox (`scripts/fixtures/smoke-plugin`): once the window has loaded, the app asks it whether it rendered without errors,
checks that the database was created and that the window loaded the plug-in's module and styles (under the window's
content security policy), writes `smoke-result.json` into the data folder and quits with exit code 0 or 1
(`src/main/smoke.ts`, `src/renderer/src/smoke.ts`, `src/renderer/src/smokeCapture.ts`). On Linux it runs under `xvfb-run` when that is installed.
`pnpm check:binaries <package>` checks that a package holds exactly one
Bun (whose `bun:sqlite` is the app's SQLite) and only executables and libraries for its own system and
architecture, and no better-sqlite3 or other Node addon (only the tests use better-sqlite3).

`.github/workflows/ci.yml` runs on pull requests: typecheck, lint (once, on Linux x64), tests, `pnpm dist`, `pnpm dist:packages`, the start
check and the binary check on Linux x64. A manual run or a release does the same on Linux, Windows and macOS, each on
x64 and arm64.
To release, raise `version` in package.json (electrobun.config.ts uses it too) with a pull request, then start
`.github/workflows/release.yml` on `main`: Actions > Release > Run workflow. It drafts a GitHub release for the version,
runs `ci.yml`, which attaches the packages, and publishes the release once every job passed. Publishing also creates the
tag `v<version>`; a version that has a tag already is refused. If a job fails for a reason outside the code, rerun the
failed jobs. When the only cause is that GitHub had no free runner, `.github/workflows/retry-missing-runner.yml` does
that by itself after 30 minutes, up to three times, for a release as well as for a manual run of `ci.yml`. After a fix
on `main`, start the workflow again with the same version: it uses the draft that is there, so delete the draft first if
its notes should list the fix. An earlier run can then no longer attach or publish anything, and no run changes a
published release.
The job `sync server` runs the app's server tests against the release pinned in `server-version.json` — its `version`,
whose Linux asset is downloaded and checked against the pinned `sha256` (or, when `server-version.json` names a `ref`,
against that ref built from source); pull requests from forks skip it, as they
cannot read the server's private repository.
A pull request that only changes documentation skips the build, and the job `Check` reports the result in every case.
pnpm's version is pinned by `packageManager` in package.json; Bun comes with Electrobun (in `~/.hutch`).

## Layout

- `src/shared/scheduler/` - the algorithm, pure TypeScript with no Electrobun dependency
  - `fsrs.ts` - FSRS-6 memory model (stability, difficulty, forgetting curve), ported from fsrs-rs v6.6.2
  - `types.ts`, `steps.ts`, `fuzz.ts`, `learning.ts`, `review.ts`, `relearning.ts` - Anki's card state machine
    (new -> learning -> review -> relearning), ported from `rslib/src/scheduler/states/`
  - `index.ts` - `nextStates(state, ctx)` returns the next state for each answer button
- `src/main/` - the main process (Bun); `index.ts` opens the window and connects it through RPC
  - `study.ts` - deck options, study-day handling, fuzz seed, and due dates (the glue Anki keeps in `scheduler/answering/`)
  - `db.ts` - SQLite storage (through `sqlite.ts`: Bun's built-in SQLite in the app, better-sqlite3 in the tests) (`decks`, `cards`, and `revlog` for every answer), with schema migrations
  - `service.ts` - the app's operations (decks, cards, studying, undo, stats, import/export), no Electrobun dependency
  - `serviceHandlers.ts` - the channels that need only the service (decks, cards, studying, stats, settings); `handlers.ts` adds what needs the system (files, dialogs, plug-ins)
  - `menu.ts` - the application menu (macOS and Windows; Linux has none), with the shortcuts from `src/shared/shortcuts.ts` and a Plug-ins menu that `pluginMenu.ts` describes
  - `mcp.ts` - the MCP server for AI assistants (tools in `src/shared/mcpTools.ts`)
  - `sync.ts` - sync in the app: the target and its secrets, and when the engine runs
  - `media.ts` - the image folder, which `mediaServer.ts` serves to the UI on `127.0.0.1` with a secret token, together with the page that plays YouTube videos (`videoPlayer.ts`: YouTube refuses to play without a referrer, which a `views://` window does not send; the page is loaded from `http://localhost:<port>/`, not `127.0.0.1`, because YouTube rejects an IP address as the embedder for some videos)
  - `apkg.ts` - Anki package import (note fields and their images)
  - `stats.ts` - statistics
  - `cardGraph.ts` - the card graph: similar cards by their words (TF-IDF) or by embeddings, links and topics, no Electrobun dependency; `similarity.ts` compares embeddings, in worker threads for many cards; `leiden.ts` finds its topics and groups; `graphMemory.ts` keeps topic ids and each view's places between openings; `strength.ts` tells how well a card is remembered now, for the brain view
  - `plugins.ts` - the plug-in process: JSON lines over stdin and stdout; `embeddings.ts` caches the embeddings of the plug-ins that have embedding methods, `graphMethods.ts` offers them to the card graph
  - `pluginManager.ts` and the files around it, see [Plug-ins](#plug-ins)
- `plugins/dialog/` - the dialog mode (a voice quiz with OpenAI), a plug-in, not part of the app; see its README
- `src/sync/` - sync across devices, without Electrobun (see [sync-format.md](sync-format.md))
  - `engine.ts` - the Yjs documents next to the database: writes local changes into them and remote changes back
  - `rows.ts` - the engine's SQL; the tables and the triggers that note changes are made in `db.ts` (`migrateSync`)
  - `transport.ts` - what a sync target must do; `files.ts` - a target made of files; `folder.ts`, `webdav.ts` - where
    the files are; `server.ts` - BrainSpace's sync server as a target, and sharing; `crypto.ts` - end-to-end
    encryption with WebCrypto
- `server-version.json` - which sync server ([BrainSpace-Server](https://github.com/BrainSpace-app/BrainSpace-Server), its own repository) the app
  is tested against: its `repository`, the `version` of the release to use, and the `sha256` of its Linux asset per
  architecture (`amd64`, `arm64`); a download that does not match the pinned hash fails. Optionally a `ref` to build
  from source instead. `pnpm test` runs the app against the real server when `BRAINSPACE_SYNC_SERVER` names its binary,
  or `BRAINSPACE_SERVER_SRC` a checkout of that repository and Go is installed (`src/sync/__tests__/serverHarness.ts`).
  `node scripts/sync-server.mjs` downloads the pinned release's Linux binary, verifies its hash and prints its path
  (with `gh` signed in, or `GH_TOKEN`, while that repository is private):
  `BRAINSPACE_SYNC_SERVER=$(node scripts/sync-server.mjs) pnpm test`. To test another release by hand, use
  `node scripts/sync-server.mjs --version <x.y.z>` (checked against that release's SHA256SUMS).
  To bump the pin: `node scripts/sync-server.mjs --latest` prints the newest release, download its Linux assets
  (e.g. with `gh api -H 'Accept: application/octet-stream' …/releases/assets/<id>`), put their SHA-256 into `sha256`
  and the tag into `version`, and make sure `pnpm test:server` passes against it. The app speaks the server's API version
  `SERVER_API` (`src/sync/server.ts`) and uses an optional ability only when the server lists it in `features`; a
  change that needs the server goes to its repository first and into a release, which the tests then use; until the
  release, set `ref` in this file to the server's branch, and remove it again afterwards.
  `pnpm test:server` runs only the tests against the server; the server's CI runs them too, against the app commit
  its `app-version.json` names, and opens a pull request there when a newer app commit fails them
- `src/renderer/src/theme.css` - the look the app shares with the sync server's sign-in pages: colors, type, controls
  and panels (`styles.css` imports it). The server is built with copies of it and of `resources/icon.svg`; after
  changing either, update them there (`scripts/update-assets.sh` in the server's repository). Styles that only the
  app uses stay in `styles.css`
- `plugins/embeddings/` - the optional "Meaning" plug-in (Sentence-BERT), not part of the app; see its README
- `src/shared/csv.ts` - CSV/TSV import and export
- `src/shared/rpc.ts`, `wire.ts` - the messages between the main process and the window (bytes as base64)
- `src/renderer/` - React UI; `bridge.ts` makes `window.api` from the RPC
  - `views/` - the pages: deck dashboards, Study, Settings, Help
  - `help.ts` - the help: the pages in `docs/help/` (Markdown, bundled into the app), their search, and the list of the menu's shortcuts; `components/HelpLink.tsx` is the "?" that shows a section
  - `components/` - dialogs (add cards, edit card, deck options), the sidebar, dashboard sections, and
    `ui.tsx` with small shared controls (icon button, segmented control, color swatches, name field, dialog buttons)
  - `hooks.ts` (`useRun` shows errors as a toast, `useLoad` fetches data), `data.ts` (import, export, backup),
    `settings.ts` (settings stored in the database), `decks.ts` (deck tree helpers), `images.ts`,
    `graphLayout.ts` and `edgeBundles.ts` (the card graph's layout in levels and its bundled links)
  - `graph/` - the card graph's views (specs/card-graph-views.md): `stage.ts` owns the canvas, camera and pointer
    for the scene shown; `scene.ts` says what a view is, `registry.ts` lists them; `mapScene.ts` draws the map;
    `brainOutline.ts`, `brainLayout.ts`, `powerCells.ts`, `sulci.ts` (its furrows), `brainScene.ts` and `pulses.ts`
    make the brain view
- `eslint.config.js` - the linter: typescript-eslint with type information, and the rules of hooks for the UI.
  Its plugins are in the workspace package `tools/eslint/` with their own TypeScript 6: typescript-eslint needs
  TypeScript's JavaScript API, which TypeScript 7 (the project's `tsc`) no longer has
- `electrobun.config.ts`, `vite.config.ts` - the app's build; `scripts/` - the dev server and build hooks (app icon, native helpers, Info.plist and the About window's `resources/Credits.html`), and the packages, start check and binary check (see Packages and CI)
- `resources/BrainSpace.icon` - the macOS icon (Icon Composer), with its own colors for the dark icon style; `icon.png` and `icon.svg` for the other systems and builds without Xcode, `icon-256.png` for Windows (its .ico takes at most 256 px)
- `resources/deck-file.svg`, `space-file.svg`, `plugin-file.svg` (with the 1024 px `*-file.png` made from them, and the 256 px `*-file-256.png` for Linux) - the icons of `.bsdeck`, `.bsspace` and `.bsplugin` files. macOS gets them as `.icns` (`scripts/pre-build.ts`, `fileAssociations` in `electrobun.config.ts`); the .deb and the AppImage install them with their MIME types (`scripts/lib/mime.mjs`). Windows has none: Electrobun's installer registers no file types
- `docs/help/licenses.md` - the help page of third-party licenses, written by `pnpm licenses` (`scripts/licenses.mjs`) from the packages the window's bundle uses and the app's production dependencies; CI fails when it is behind (`--check`), so run it after changing dependencies
- `docs/help/` - the in-app help, one Markdown page per topic. Keys are written `[[⇧⌘N]]` and shown in the form of each system, links to other pages `[text](help:studying#deck-options)`, screenshots `![Alt text](screenshots/home.webp)` from `docs/help/screenshots/`, each also as `<name>.dark.webp` for the dark theme (only those are bundled); `<!-- menu-shortcuts -->` becomes the table of the menu's shortcuts
- `native/` - the macOS helpers in Swift: speech recognition and PDF printing, built by `native/build.mjs`

## Plug-ins

How plug-ins work, how to write one, what the checks do and what is not protected (a script outside the sandbox is a program with the user's rights) is in [plugins.md](plugins.md). The contract is in `specs/plugins.md`; the manifest is parsed by `src/shared/plugins.ts`, what a window module may register is typed in `src/shared/pluginUi.ts`, and the functions a script offers are served with `src/shared/pluginBackend.ts`. A plug-in is installed into `<data dir>/plugins/<id>/`; its settings and files are in `<data dir>/plugin-data/<id>/`, apart from its code (the settings as unencrypted JSON, readable only by the user on macOS and Linux; on Windows the profile folder's permissions apply; settings starting with `_` are in the system's keychain, and not stored at all when it cannot keep them), and `<data dir>/plugins.json` keeps the user's switch, the latest check and the crash marker. The plug-ins in this repository are `plugins/dialog` and `plugins/embeddings`.

The main process files (none imports Electrobun except `handlers.ts` and `index.ts`, so the tests can use the rest):

- `pluginManager.ts` - `PluginManager`: finds, checks, runs and turns off plug-ins, installs, updates (with rollback) and removes them, and is the app's `Hooks`. A plug-in goes live in `load` (check, then `activate`, which also tells it `app.ready` with the cause: `start`, `install`, `enable` or `reload`); one whose `requires` are not all live waits instead (`wait`, status `waiting`, the cause is kept in `pendingCause`), and `resume` starts the waiting ones after each plug-in that went live. `deactivate` stops the plug-ins that require the one it stops, which wait for it and come back through `resume`; `cycleOf` finds plug-ins that need each other (`failCycle` turns them all off, and an update that closes a cycle is rolled back); `callBetween` serves the host call `plugin.call`. `list()` also resolves the plug-ins' shortcuts once (`acceptedShortcuts`), so `PluginInfo.menuItems` holds what a plug-in really got. Installing is two steps: `stage` / `stageFolder` unpack a file or folder into a staging folder and hand the window what it shows in the confirmation (nothing of the plug-in runs), and `install(token)` moves it in, checks and starts it; `discardStaged(token)` drops it. `start()` is never waited for and never throws. `watch()` looks every 1.5 s at the size and time of change of each plug-in's `plugin.json`, script, module and styles; a change that holds still for two looks (so a build still writing is not loaded half done) reloads the plug-in (`reload`: read the files again, stop the old process, check, start), a removed folder drops it, and a folder copied in is taken in. A rebuilt plug-in's window module gets a new `revision` (a hash of its files), so the window loads the new one. `readUiFile` gives the window the text of the module and styles the manifest names (`plugin:uiFile`); the window loads the module from a `blob:` URL and the styles as a `<style>` element, so its content security policy (`src/renderer/index.html`) lets scripts come from `'self'` and `blob:` and names no port.
- `pluginEvents.ts` - telling plug-ins what happened (`cards.changed`, `decks.changed`, `app.ready`, `deck.opened`, `folder.opened`, `study.ended`): `announce` (every plug-in that hooks into the point) and `announceTo` (one), both without waiting and without failing. `asPlugin(id, work)` marks the work as that plug-in's (AsyncLocalStorage), so the events it causes carry `source` and skip that plug-in (`Hooks.notify(point, payload, except?)`, `ProcessHooks.notifyOne`). `serviceHandlers.ts` announces after each successful card and deck call; `appEvents.ts` checks what the window reports over `app:event` (only `deck.opened`, `folder.opened` and `study.ended`) and passes it on. The move of subdecks into folders (`foldersFromSubdecks`) and imports work on the store, not through `serviceHandlers.ts`, so they announce nothing.
- `pluginMenu.ts` - the Plug-ins menu as plain descriptors (`pluginMenu`, and the action string `plugin:<pluginId>:<itemId>` with `parsePluginMenuAction`); `menu.ts` turns them into the native menu, one `setMenu()` builds the whole menu bar from the state `menu.ts` keeps (the spaces of `setMenuSpaces` and the plug-ins of `setMenuPlugins`), so the Plug-ins and Spaces menus are built together. `index.ts` calls `setMenuPlugins` (`refreshMenu`) only when the menu's content changed, and its one click handler sends `plugins:menuItem` to the window for `plugin:` actions and `menu` for the others (`space:<path>` among them). `src/shared/pluginShortcuts.ts` holds the accelerator syntax (`normalizeAccelerator`) and the conflict rule (`acceptedShortcuts`: the app's `coreAccelerators()` from `shortcuts.ts` always win, then live plug-ins, then by id and manifest order).
- `pluginSandbox.ts` - the program that runs a script in the sandbox (`runsInSandbox` in `src/shared/plugins.ts`): QuickJS in WebAssembly with a fixed memory, a stand-in for `node:readline`, and a second thread that ends the process when the script works too long without a pause. `scripts/lib/pluginSandbox.mjs` bundles it into `build/plugin-sandbox` for `pnpm dev` and `pnpm build`, and the app finds it with `helperPath`; the tests run the source.
- `plugins.ts` - one plug-in's process: JSON lines over stdin and stdout. A script outside the sandbox gets an allowlisted environment (`PATH`, `HOME`, `USER`, `LOGNAME`, `SHELL`, `LANG`, `LC_*`, `TZ`, temp folders, Windows system variables, `XDG_*`, proxy and SSL certificate variables, `DISPLAY`/Wayland, and `BRAINSPACE_*`), not the app's whole one, so API keys and tokens of the app's environment are not passed on.
- `pluginChecks.ts` - what every plug-in goes through each time it loads: its files, its script (`$hello`, a handler for each extension point it declares) and the core on a scratch database with the plug-in's hooks active (decks, cards, studying through `answerCard`, undo, one sample of each event it declares (`EVENT_POINTS`), CSV and deck file round trips, its export formats, backup, integrity, its MCP tools; `BACKEND_POINTS` lists what needs a handler, and `exports` must be answered too; `plugin.call` is refused there). The window's step is reported later (`plugin:uiReport`). These checks find plug-ins that crash or break the app, not harmful ones.
- `pluginHooks.ts` - the hooks over plug-in processes: forgiving in the app (a failing or slow plug-in is skipped, five strikes turn it off), strict in the checks.
- `hooks.ts`, `coreOps.ts`, `serviceHandlers.ts` - the app asks plug-ins through `Hooks`; the handlers and the checks run the same `answerCard`, `importWithPlugin`, `exportWithPlugin` and so on. `answerCard` runs `study.rating`, `study.beforeAnswer`, the scheduler, `study.outcome` (`acceptRating` and `acceptOutcome` decide what the core takes), the due date and suspension, and `study.afterAnswer`. `importWithPlugin(service, hooks, media, pluginId, format, fileName, base64, deckId)` checks an import's variants, progress (`parsePluginProgress`, turned into the app's progress by `progressFromPlugin`) and images (`storePluginImages`, which also gives `ImportResult.imagesSkipped`).
- `pluginHostApi.ts` - what a script may ask of the app with `backend.host(...)`: an allowlist of the app's channels (`settings:get` returns only the settings on `PLUGIN_READABLE_SETTINGS`, today `cardTypes`; every other setting is hidden, and a new one stays hidden until it is added to that list on purpose), its own settings and folders, and the internal MCP server. It limits what a script can ask the app, it is not a sandbox. `checkNotesCall` holds the extra rules for notes (a string path, no hidden parts, `PLUGIN_NOTE_BYTES` for a write), and a write or create tells the window through `changed`. The host call `plugin.call` goes to the manager's `callBetween`.
- `pluginFetch.ts` - the HTTPS requests a script asks for with `fetch.open`, `fetch.read` and `fetch.cancel`: `PluginFetches` holds the open requests of one plug-in, checks the address before each request and redirect against its `net:<host>` permissions, and has the limits. `sendOverHttps` uses `node:https` with `publicLookup` instead of `fetch`, so that the connection goes to exactly the addresses that were checked not to be local. `PluginProcess` ends the requests through `onGone`; the checks pass no `PluginFetches`, so nothing leaves the computer there.
- `pluginSync.ts` - the sync target a plug-in offers (`syncTargets`): `pluginFiles` turns the plug-in's `sync.target` handler (`list`, `read`, `write`, `delete`) into the `Files` the sync engine uses, and checks every path (`checkSyncPath`), every base64 (`decodeBase64`, at most `MAX_SYNC_FILE_BYTES`, 64 MB) and every answer; `PluginSyncHost` is what `sync.ts` needs of the plug-ins (`describe`, `call`). No Electrobun import. `sync.ts` stores the target as `{ kind: 'plugin', pluginId, targetId }` and pauses with a message (`pluginProblem`) while the plug-in is not running.
- `pluginInstall.ts` - unpacking a `.bsplugin` (a zip with `plugin.json` at its top) or a folder into a staging folder, refusing files outside it and archives with too many or too large files before unpacking; `packFolder` makes the archive.
- `pluginStore.ts`, `pluginTools.ts` - the state file and settings (JSON in `plugin-data/<id>/settings.json`, mode 0600 in a 0700 folder on POSIX; `PluginSettings` tightens older files and writes them through a flushed temporary file; its async methods, used by the host API and the window's `plugin:setSetting`, keep `_` keys in the keychain as `BrainSpace plug-ins` / `<id>/<key>`, listed under `$keychain` in the file, and fail instead of writing a secret to the file; each plug-in's calls run in their own queue, and `remove` deletes its folder and entries on uninstall; given no keychain object (a check's scratch copy, tests) it keeps secrets in the file); the plug-ins' MCP tools as zod shapes. `mcp.ts` registers them on the external MCP server and on a second, internal one that starts when a plug-in asks for it. `mediaServer.ts` serves the files a plug-in stored and takes its uploads; not its window module.

To check by hand that the window refuses a script from another local port (`src/main/__tests__/contentSecurityPolicy.test.ts` guards the policy itself): start `python3 -m http.server 8765` in a folder with a file `x.js` (`console.log('ran')`), run `pnpm dev`, open the window's developer tools (View › Developer Tools, Ctrl+Alt+I) and run `document.head.append(Object.assign(document.createElement('script'), { src: 'http://127.0.0.1:8765/x.js' }))` in the console. The console must show that the policy refused to load the script, and "ran" must not appear. The same with `src: URL.createObjectURL(new Blob(["console.log('ran')"]))` must print "ran" (that is how a plug-in's module loads).

The window's side is in `src/renderer/src/plugins/`:

- `loader.ts` - loads the window modules (`inLoadOrder`: required ones first), keeps what `activate` returned for `api.require` (10 seconds), and unloads the modules that require one that unloads. `registry.ts` holds what is registered (`registrationsFor(pluginId, declared, target, menuItemIds, cardTypeIds, statsBlockIds, graphViewIds)` also takes the ids of the manifest's `menuItems`, `cardTypes`, `statsBlocks` and `graphViews`, and checks them).
- `slots.tsx` - the parts the plug-ins add to the app's pages; `renderCardHtml` returns `{ html, finish }`: the synchronous renderers' result at once, and `finish` for the asynchronous ones (`CARD_RENDERER_TIMEOUT_MS`, 3 s). `components/CardContent.tsx` shows `html` and replaces it when `finish` resolves, if it still belongs to the same render.
- `menuItems.ts` - `runMenuItem` runs a menu item's handler (from the application menu through `onPluginMenuItem`, from the manager's **Run** button, or from a shortcut); `shortcutsOf` lists the shortcuts the window itself catches on Linux, through the fifth argument of `listenForShortcuts` in `windowShortcuts.ts`.
- `NoteTools.tsx` - the row of notes editor tools above the editor and `NoteEditorHandle` (over the editor's CodeMirror view, which `MarkdownEditor` gives out through its `onEditor` prop). `noteSession.ts` has `notesChangedElsewhere`, which the window calls on `data:changed`: the notes list is loaded again and the open note is read again unless it holds unsaved typing.
- `themes.ts` - `usePluginThemes` (the themes of the plug-ins that are on, from `api.pluginThemes()`, kept current on `plugins:changed` and checked again) and `applyThemeVariables`, which sets only allowed variables with valid values on the root element. `appearance.ts` picks the chosen theme (`pluginTheme`) and mode, and `components/ThemeGallery.tsx` has the **Plug-in theme** select. `src/shared/pluginThemes.ts` has `THEME_VARIABLES`, the value rules and `parseThemes` (the manifest) and `sanitizeThemeGroups` (the window).
- `backgrounds.ts` - `useLoadedBackgrounds` (the space backgrounds of the plug-ins that are on, from `api.pluginBackgrounds()`, kept current on `plugins:changed` and checked again) and `SpaceBackgroundsContext`, which hands them to the spaces; `spaceLook.ts` turns one into a class and CSS variables. `src/shared/pluginBackgrounds.ts` has the value rules, `parseBackgrounds` (the manifest), `sanitizeBackgroundGroups` (the window) and `tileImage`, which makes the SVG of a tile.
- `PluginQuestion.tsx` - a card asked as a plug-in's card type (`cardTypeOf` finds the registered type; the renderer sits in `PluginBoundary`, and `onFail` lets `Study.tsx` fall back to the plain card). `onAnswer` is turned into a verdict and a suggested rating there. The editor part (`edit`) is used by `components/VariantsEditor.tsx`.
- The graph views and the statistics blocks are rendered by `views/CardGraph.tsx` (a toggle group, a deep-frozen copy of the graph, `deckIds` of its scope, `onSelectCard` and `onEditCard`; it serves the graph of all decks, a deck, a folder and a space) and `PluginStatsBlocks` in `plugins/slots.tsx` (in the start page's Statistics section, the Statistics module of `SpaceView.tsx` and `FolderPage.tsx`; it loads `stats` and `heatmap` of its `deckIds` itself, only when a plug-in has a block, which is why `stats:get` and `stats:heatmap` take a deck, a list of decks or null).
- `util.ts` has `tellPlugins`, which `App.tsx` (`deck.opened`, `folder.opened`) and `Study.tsx` (`study.ended`, with `deckId` null and `deckIds` for a list of decks) call; it sends `app:event`.

The tests: `src/main/__tests__/plugin*.test.ts` run the plug-ins in `src/main/__tests__/fixtures/plugins/` (a working one and broken ones that crash, never answer, throw or hang in studying, answer the scheduler with nonsense, and so on; also `fake-events`, `throws-on-event`, `missing-event-handler`, `errors-on-ready` for the events, `base-provider`, `adapter` and `calls-on-ready` for plug-ins that need each other, `rating-filter` and `garbage-rating` for `study.rating`, and `menu-items`; `card-types` declares a card type, `themes-only` only themes, `backgrounds-only` only space backgrounds and `fake-sync-target` answers `sync.target` from a folder) with Node; `pluginFixtures.ts` copies one and adds `backend.mjs`, made from `src/shared/pluginBackend.ts`.
