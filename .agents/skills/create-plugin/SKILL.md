---
name: create-plugin
description: Scaffold a new BrainSpace plug-in in plugins/<id> (plugin.json, script, window module, build.mjs, build test, README) that passes the app's load checks. Use when asked to create, start, scaffold or add a plug-in, or to add an extension point to an existing one.
argument-hint: "<id> <what it should do>"
---

# Create a BrainSpace plug-in

The contract lives in the repository; read it instead of guessing. Before writing anything, read:

- `docs/plugins.md` sections 1.2 (extension points), 3 (what plug-ins cannot do yet) and 4 (how to write one)
- `src/shared/plugins.ts` (`parseManifest`), `src/shared/pluginUi.ts` (`PluginUiApi`), `src/shared/pluginBackend.ts` (`serve`)
- `plugins/dialog/` as the complete example (`plugin.json`, `build.mjs`, `build.test.mjs`, `src/main.ts`, `src/ui.tsx`)

## 1. Pin down the design

From the user's request decide, and say in a few lines before writing code:

- **id**: `a-z`, `0-9`, `-`, at most 40 characters. It is the folder name. Check `plugins/<id>` does not exist.
- **Parts**: a script (`main`) for script-side points, files, network, services, MCP tools, import/export; a window
  module (`ui`) for anything shown; both when the window calls the script with `api.call`. Neither for color themes
  (`themes`) and backgrounds for spaces (`spaceBackgrounds`): they are data in `plugin.json` (sections 1.12 and 1.16).
- **`extends`**: only the points it really uses. A window module that registers an undeclared point fails to load; a
  declared script point without a handler fails the process check.
- **`permissions`**: every one of `cards`, `network`, `files`, `programs` the plug-in uses. They are shown to the user
  before install, so do not leave one out. With `api: 2` they are `cards.*`, `notes.*`, `mcp`, `net:<host>`, `network`,
  `files` and `programs` (section 4.2), and a script that declares none of the last three runs in a sandbox without
  files, network, programs, `Buffer` or `process.env` (section 4.5).
- If the request needs something listed in section 3 of `docs/plugins.md` (for example deleting or renaming notes,
  being told about sync or undo, changing a card's difficulty), say so and propose what is possible instead. Do not change the app's plug-in host unless the
  user asks for that.

Ask the user only if the purpose is unclear; otherwise choose sensible defaults and state them.

## 2. Write the files

```
plugins/<id>/
  plugin.json        # api: 1; main: "main.mjs"; ui: "ui.js"; styles: "ui.css" only if there is CSS
  build.mjs          # buildPlugin({ id, dir, backend?, ui?, copy? }) + cliOptions(), export a build<Name>() like plugins/dialog/build.mjs
  build.test.mjs     # adapted from plugins/dialog/build.test.mjs
  README.md          # what it does, what it needs, what it reads/writes/runs/sends, build and install, parts
  src/main.ts        # serve(handlers) from ../../../src/shared/pluginBackend
  src/ui.tsx         # export function activate(api: PluginUiApi)
  src/<Name>.module.css
```

Script rules (`src/main.ts`):

- Create `handlers`, call `serve(handlers)`, then `Object.assign(handlers, {...})`, as in the docs example.
- Never write to stdout (`console.log`): it is the protocol channel. Log with `console.error`.
- Study hooks must answer fast (about 2 s) and never throw. `study.outcome` returns a sane due date or `null`.
- Load heavy libraries lazily, so the script starts within 15 s even without a key or service.
- Keep state in `backend.host('settings.set', …)` or the data folder, not only in memory: an idle script is stopped
  after a minute unless `keepAlive` is set.
- Secrets go in settings keys starting with `_` (hidden from the window). Never import `electrobun`.
- Put logic with side effects behind injected dependencies (like `plugins/dialog/src/controller.ts`) so it can be
  tested in Node with Vitest.

Window module rules (`src/ui.tsx`):

- React comes from the app; import hooks from `react` as usual and do not bundle another React.
- Follow `AGENTS.md`: CSS modules, shadcn components via `@/components/shadcn/...`, `lucide-react` icons, colors from
  the CSS variables only, no code comments.
- Keep `api.app` use small and in one place: it is the app's internal, unversioned API.
- Import only the app modules you need; each one is bundled into `ui.js`.
- If the module starts timers or adds its own listeners, export `deactivate()` too and stop them there.

Build test (`build.test.mjs`): build into a temp folder with `pack: true`, then assert that `readManifest` and
`stageArchive` accept it, that `ui.js` starts with `var BrainSpacePlugin=` and imports nothing, and that the script
answers `$hello` with every handler it declares. Drop the parts for a plug-in without a script or window module.

If the plug-in has its own npm dependencies, add a `package.json` to its folder and the folder to `pnpm-workspace.yaml`,
then run `pnpm install`.

## 3. Verify

Run all of these and fix what fails:

```sh
node plugins/<id>/build.mjs --pack      # build/plugins/<id>/ and <id>.bsplugin
pnpm typecheck
pnpm lint
pnpm test
```

To try it in the app, build into the dev data folder while `pnpm dev` runs; the app reloads it by itself:

```sh
node plugins/<id>/build.mjs data/plugins/<id>
```

The plug-in manager (Settings › Plug-ins) shows each load check with its error. If the user wants to see it working,
use the `run` skill.

## 4. Finish

- Add the plug-in to the plug-in lists in `README.md` and the first paragraph of `docs/plugins.md`.
- Commit in small steps with Conventional Commits, for example `feat(plugins): add the <name> plug-in`.
- For the pull request: describe everything the plug-in reads, writes, runs and sends (`CONTRIBUTING.md`).
