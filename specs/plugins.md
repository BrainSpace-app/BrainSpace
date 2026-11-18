# Plug-ins

See the issue "Plug-ins" for the requirements. This file holds the contract the parts are built against.

## A plug-in

A folder (or a `.bsplugin` zip with `plugin.json` at its top) installed into `<data dir>/plugins/<id>/`. Its data (settings,
files) is in `<data dir>/plugin-data/<id>/`, apart from its code: an update replaces the code, an uninstall may also remove
the data. `plugin.json` is parsed by `parseManifest` in `src/shared/plugins.ts` (`extends` names what it hooks into,
`permissions` what it may do, `main` its script, `ui` its window module).

- **Script (`main`)**: runs in its own process (the app's Bun) and speaks JSON lines (`src/main/plugins.ts`). It calls
  `serve(handlers)` from `src/shared/pluginBackend.ts`. Handlers are named by what calls them: the extension points
  (`study.beforeAnswer`, `study.afterAnswer`, `study.outcome`, `study.judgeTypedAnswer`, `cards.suggestVariants`,
  `import.format`, `export.format`, `mcp.tool`) and any other name its window module calls with `api.call`.
  `backend.host(name, ...)` asks the app (`src/main/pluginHostApi.ts`); `backend.emit(name, payload)` tells the window.
  Keys of its settings that start with `_` (e.g. an API key) never reach the window.
- **Window module (`ui`)**: one script (IIFE, global `BrainSpacePlugin`), see `src/shared/pluginUi.ts`.

## Checks on every load (src/main/pluginChecks.ts)

1. manifest and files; 2. the script starts and answers (`$hello`), with a handler for each extension point it declares;
3. the core still works with the plug-in's hooks active, on a scratch database: decks, adding and editing cards,
studying (answers through the hooks), CSV and deck file export/import, the plug-in's own formats, the database's
integrity and backup; 4. the window loads the module and registers without throwing (reported with `plugin:uiReport`).
A plug-in that fails is turned off and the user is told which and why. A plug-in that was still loading when the app
died at the last start is turned off at the next start (crash marker in `plugins.json`).

## Channels (window → main)

`plugin:list` → `PluginInfo[]`; `plugin:uiSources` → `PluginUiSource[]`; `plugin:uiReport(id, ok, error)`;
`plugin:call(id, name, args)`; `plugin:settings(id)`; `plugin:setSetting(id, key, value)`; `plugin:setEnabled(id, on)`;
`plugin:reload(id)`; `plugin:uninstall(id, removeData)`; `plugin:install()` and `plugin:installFolder()` →
`InstallResult | null`; `plugin:notices()`; `plugin:dismissNotice(id)`; `data:importPlugin(pluginId, formatId, deckId)` and
`data:exportPlugin(pluginId, formatId, deckId | null)` → `ImportResult | ExportResult | null`.
Events (main → window): `plugins:changed`, `plugins:notice` (`PluginNotice`), `plugins:message` (`{ id, name, payload }`).

## Served by the media server (`{mediaBase}` = `http://127.0.0.1:<port>/<token>`)

`{mediaBase}/plugin/<id>/ui/<file>` the plug-in's module and styles (only for enabled plug-ins that passed the script
checks); `POST {mediaBase}/plugin/<id>/upload` forwards the body to the script's `upload(base64)` and answers with its
JSON; `GET|DELETE {mediaBase}/plugin/<id>/files/<name>` serves / removes (script's `removeUpload(name)`) files of
`<plugin data>/files/`.
