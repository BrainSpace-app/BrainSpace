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
| Linux   | `brainspace_<debian version>_<amd64\|arm64>.deb` (installs to `/opt/BrainSpace`, starts as `brainspace`), `BrainSpace-<version>-linux-<arch>.AppImage` |

Electrobun's stable build in `out/app/` is only a launcher that unpacks the app from an archive on first start
(into `~/.local/share/com.brainspace.app` on Linux); the .deb, the AppImage and the Windows .zip are made from
Electrobun's update archive `dist/stable-<os>-<arch>-BrainSpace.tar.zst`, which holds the whole app. The .deb needs
`dpkg-deb`, the AppImage [appimagetool](https://github.com/AppImage/appimagetool) (`$APPIMAGETOOL` or on the
PATH; `pnpm dist:packages --no-appimage` skips it). The Linux packages use the system's WebKitGTK and GTK
(`libwebkit2gtk-4.1-0`, `libgtk-3-0t64`, `libsoup-3.0-0`, `libayatana-appindicator3-1`), which the .deb depends on.
Electrobun's own Linux installer (`*-Setup.tar.gz`) and the update files are not released: the app has no
`release.baseUrl`, so it does not update itself.

At startup the app compares its version with the tag of the latest GitHub release (`src/main/updateCheck.ts`, rules in
`src/shared/version.ts`) and shows a notice when it is a major version behind (before 1.0: a newer minor version), or when
the release's notes carry the line `Security: yes`, which the maintainers add by hand when they publish a release that
fixes a security problem (the notes are made from PR titles, so the word alone would raise the notice for everyone).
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
with `BRAINSPACE_SMOKE_TEST=1` and an empty `BRAINSPACE_DATA_DIR`: once the window has loaded, the app asks it
whether it rendered without errors, checks that the database was created, writes `smoke-result.json` into the data
folder and quits with exit code 0 or 1 (`src/main/smoke.ts`, `src/renderer/src/smoke.ts`,
`src/renderer/src/smokeCapture.ts`). On Linux it runs under `xvfb-run` when that is installed.
`pnpm check:binaries <package>` checks that a package holds exactly one
Bun (whose `bun:sqlite` is the app's SQLite) and only executables and libraries for its own system and
architecture, and no better-sqlite3 or other Node addon (only the tests use better-sqlite3).

`.github/workflows/ci.yml` runs on pull requests: typecheck, lint (once, on Linux x64), tests, `pnpm dist`, `pnpm dist:packages`, the start
check and the binary check on Linux x64, Windows x64 and macOS arm64. A tag `v<version>` or a manual run does the same on
Linux, Windows and macOS, each on x64 and arm64. A tag (it must match `version` in package.json, which
electrobun.config.ts uses too) also creates a GitHub release with the packages.
The job `sync server` runs the app's server tests against the sync server release `server-version.json` names.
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
  - `menu.ts` - the application menu (macOS and Windows; Linux has none), with the shortcuts from `src/shared/shortcuts.ts`
  - `mcp.ts` - the MCP server for AI assistants (tools in `src/shared/mcpTools.ts`)
  - `sync.ts` - sync in the app: the target and its secrets, and when the engine runs
  - `media.ts` - the image folder, which `mediaServer.ts` serves to the UI on `127.0.0.1` with a secret token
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
- `server-version.json` - the release of the sync server ([BrainSpace-Server](https://github.com/BrainSpace-app/BrainSpace-Server), its own repository) the app
  is tested against. `pnpm test` runs the app against the real server when `BRAINSPACE_SYNC_SERVER` names its binary,
  or `BRAINSPACE_SERVER_SRC` a checkout of that repository and Go is installed (`src/sync/__tests__/serverHarness.ts`).
  `node scripts/sync-server.mjs` downloads the release's Linux binary and prints its path (with `gh` signed in, or
  `GH_TOKEN`, while that repository is private):
  `BRAINSPACE_SYNC_SERVER=$(node scripts/sync-server.mjs) pnpm test`. The app speaks the server's API version
  `SERVER_API` (`src/sync/server.ts`) and uses an optional ability only when the server lists it in `features`; a
  change that needs the server goes to its repository first and into a release, then this file gets its version.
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
- `docs/help/licenses.md` - the help page of third-party licenses, written by `pnpm licenses` (`scripts/licenses.mjs`) from the packages the window's bundle uses and the app's production dependencies; CI fails when it is behind (`--check`), so run it after changing dependencies
- `docs/help/` - the in-app help, one Markdown page per topic. Keys are written `[[⇧⌘N]]` and shown in the form of each system, links to other pages `[text](help:studying#deck-options)`, screenshots `![Alt text](screenshots/home.webp)` from `docs/help/screenshots/`, each also as `<name>.dark.webp` for the dark theme (only those are bundled); `<!-- menu-shortcuts -->` becomes the table of the menu's shortcuts
- `native/` - the macOS helpers in Swift: speech recognition and PDF printing, built by `native/build.mjs`

## Plug-ins

How plug-ins work, how to write one, what the checks do and what is not protected (a plug-in is a program with the user's rights, not a sandbox) is in [plugins.md](plugins.md). The contract is in `specs/plugins.md`; the manifest is parsed by `src/shared/plugins.ts`, what a window module may register is typed in `src/shared/pluginUi.ts`, and the functions a script offers are served with `src/shared/pluginBackend.ts`. A plug-in is installed into `<data dir>/plugins/<id>/`; its settings and files are in `<data dir>/plugin-data/<id>/`, apart from its code, and `<data dir>/plugins.json` keeps the user's switch, the latest check and the crash marker. The plug-ins in this repository are `plugins/dialog` and `plugins/embeddings`.

The main process files (none imports Electrobun except `handlers.ts` and `index.ts`, so the tests can use the rest):

- `pluginManager.ts` - `PluginManager`: finds, checks, runs and turns off plug-ins, installs, updates (with rollback) and removes them, and is the app's `Hooks`. Installing is two steps: `stage` / `stageFolder` unpack a file or folder into a staging folder and hand the window what it shows in the confirmation (nothing of the plug-in runs), and `install(token)` moves it in, checks and starts it; `discardStaged(token)` drops it. `start()` is never waited for and never throws. `watch()` looks every 1.5 s at the size and time of change of each plug-in's `plugin.json`, script, module and styles; a change that holds still for two looks (so a build still writing is not loaded half done) reloads the plug-in (`reload`: read the files again, stop the old process, check, start), a removed folder drops it, and a folder copied in is taken in. A rebuilt plug-in's window module gets a new address (`?v=<version>-<hash of the files>`), so the window loads the new one.
- `plugins.ts` - one plug-in's process: JSON lines over stdin and stdout. The script gets an allowlisted environment (`PATH`, `HOME`, `USER`, `LOGNAME`, `SHELL`, `LANG`, `LC_*`, `TZ`, temp folders, Windows system variables, `XDG_*`, proxy and SSL certificate variables, `DISPLAY`/Wayland, and `BRAINSPACE_*`), not the app's whole one, so API keys and tokens of the app's environment are not passed on.
- `pluginChecks.ts` - what every plug-in goes through each time it loads: its files, its script (`$hello`, a handler for each extension point it declares) and the core on a scratch database with the plug-in's hooks active (decks, cards, studying through `answerCard`, undo, CSV and deck file round trips, its export formats, backup, integrity, its MCP tools). The window's step is reported later (`plugin:uiReport`). These checks find plug-ins that crash or break the app, not harmful ones.
- `pluginHooks.ts` - the hooks over plug-in processes: forgiving in the app (a failing or slow plug-in is skipped, five strikes turn it off), strict in the checks.
- `hooks.ts`, `coreOps.ts`, `serviceHandlers.ts` - the app asks plug-ins through `Hooks`; the handlers and the checks run the same `answerCard`, `importWithPlugin`, `exportWithPlugin` and so on.
- `pluginHostApi.ts` - what a script may ask of the app with `backend.host(...)`: an allowlist of the app's channels (`settings:get` returns only the settings on `PLUGIN_READABLE_SETTINGS`, today `cardTypes`; every other setting is hidden, and a new one stays hidden until it is added to that list on purpose), its own settings and folders, and the internal MCP server. It limits what a script can ask the app, it is not a sandbox.
- `pluginInstall.ts` - unpacking a `.bsplugin` (a zip with `plugin.json` at its top) or a folder into a staging folder, refusing files outside it and archives with too many or too large files before unpacking; `packFolder` makes the archive.
- `pluginStore.ts`, `pluginTools.ts` - the state file and settings (plain text in `plugin-data/<id>/settings.json`); the plug-ins' MCP tools as zod shapes. `mcp.ts` registers them on the external MCP server and on a second, internal one that starts when a plug-in asks for it. `mediaServer.ts` serves a plug-in's window module and files.

The tests: `src/main/__tests__/plugin*.test.ts` run the plug-ins in `src/main/__tests__/fixtures/plugins/` (a working one and broken ones that crash, never answer, throw or hang in studying, answer the scheduler with nonsense, and so on) with Node; `pluginFixtures.ts` copies one and adds `backend.mjs`, made from `src/shared/pluginBackend.ts`.
