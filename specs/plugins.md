# Plug-ins

See the issue "Plug-ins" for the requirements. This file holds the contract the parts are built against.

## A plug-in

A folder (or a `.bsplugin` zip with `plugin.json` at its top) installed into `<data dir>/plugins/<id>/`. Its data (settings,
files) is in `<data dir>/plugin-data/<id>/`, apart from its code: an update replaces the code, an uninstall may also remove
the data. `plugin.json` is parsed by `parseManifest` in `src/shared/plugins.ts` (`extends` names what it hooks into,
`permissions` what it says it does (a declaration the app shows but does not enforce), `main` its script, `ui` its window
module). How the parts work, how to write one and what a plug-in can and cannot do: [docs/plugins.md](../docs/plugins.md).

- **Script (`main`)**: runs in its own process (the app's Bun) and speaks JSON lines (`src/main/plugins.ts`). It calls
  `serve(handlers)` from `src/shared/pluginBackend.ts`. Handlers are named by what calls them: the extension points
  (`study.beforeAnswer`, `study.afterAnswer`, `study.outcome`, `study.judgeTypedAnswer`, `cards.suggestVariants`,
  `import.format`, `export.format`, `mcp.tool`) and any other name its window module calls with `api.call`.
  `backend.host(name, ...)` asks the app (`src/main/pluginHostApi.ts`); `backend.emit(name, payload)` tells the window.
  Keys of its settings that start with `_` (e.g. an API key) are secrets: they never reach the window and are kept in the
  system's keychain (see "Where the secrets are kept"). `settings:get` (the app's settings, through `invoke`) returns only an allow list of settings to a script (`cardTypes`); every other setting is hidden, and a new setting stays hidden until it is added to the list on purpose.
  The script runs with an allowlisted environment (PATH, HOME, USER, LOGNAME, SHELL, LANG, LC_*, TZ, temp dirs, Windows
  system variables, XDG_*, proxy and SSL certificate variables, DISPLAY and Wayland variables, and everything starting with
  `BRAINSPACE_`); other variables, such as API keys and tokens, are not passed on. The host API is an allowlist of what a
  script may ask the app, not a sandbox: the script is an ordinary program with the user's rights.
- **Window module (`ui`)**: one script (IIFE, global `BrainSpacePlugin`), see `src/shared/pluginUi.ts`.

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

1. manifest and files; 2. the script starts and answers (`$hello`), with a handler for each extension point it declares;
3. the core still works with the plug-in's hooks active, on a scratch database: decks, adding and editing cards,
studying (answers through the hooks), CSV and deck file export/import, the plug-in's own formats, the database's
integrity and backup; 4. the window loads the module and registers without throwing (reported with `plugin:uiReport`).
The checks find plug-ins that crash, hang or break core features, not harmful ones. A plug-in that fails is turned off and the user is told which and why. A plug-in that was still loading when the app
died at the last start is turned off at the next start (crash marker in `plugins.json`).

## Channels (window → main)

`plugin:list` → `PluginInfo[]`; `plugin:uiSources` → `PluginUiSource[]`; `plugin:uiReport(id, ok, error)`;
`plugin:call(id, name, args)`; `plugin:settings(id)`; `plugin:setSetting(id, key, value)`; `plugin:setEnabled(id, on)`;
`plugin:reload(id)`; `plugin:uninstall(id, removeData)`; installing takes two steps: `plugin:stage()` (a file the user picks)
or `plugin:stageFolder()` (a folder) unpack the plug-in into a staging folder and return what the manager shows in its
confirmation (name, version, author, description, what it hooks into, what it declares, for an update the newly declared
permissions) with a `token`, or null when the user cancelled; nothing of the plug-in runs yet. Then `plugin:install(token)` installs, checks and starts it →
`InstallResult`, or `plugin:discardStaged(token)` throws the staged copy away. `plugin:notices()`; `plugin:dismissNotice(id)`; `data:importPlugin(pluginId, formatId, deckId)` and
`data:exportPlugin(pluginId, formatId, deckId | null)` → `ImportResult | ExportResult | null`.
Events (main → window): `plugins:changed`, `plugins:notice` (`PluginNotice`), `plugins:message` (`{ id, name, payload }`).

## Served by the media server (`{mediaBase}` = `http://127.0.0.1:<port>/<token>`)

`{mediaBase}/plugin/<id>/ui/<file>` the plug-in's module and styles (only for enabled plug-ins that passed the script
checks); `POST {mediaBase}/plugin/<id>/upload` forwards the body to the script's `upload(base64)` and answers with its
JSON; `GET|DELETE {mediaBase}/plugin/<id>/files/<name>` serves / removes (script's `removeUpload(name)`) files of
`<plugin data>/files/`.
