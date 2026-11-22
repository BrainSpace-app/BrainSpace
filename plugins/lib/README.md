# plugins/lib

`build.mjs` builds a plug-in into a folder the app installs, with Vite (one build per plug-in, see `plugins/dialog/build.mjs`):

```js
import { buildPlugin, cliOptions } from '../lib/build.mjs'
await buildPlugin({ id: 'x', dir, backend: { entry: 'src/main.ts' }, ui: { entry: 'src/ui.tsx' }, copy: ['native'], ...cliOptions() })
```

- `backend`: `src/…` → `main.mjs`, one ESM file for Bun/Node; `node:` and `bun:` builtins stay external, everything else is bundled (also `src/shared/pluginBackend.ts`).
- `ui`: → `ui.js` (IIFE `BrainSpacePlugin`, with `react`, `react/jsx-runtime` and `react-dom` from `window.__brainspaceHost`) and `ui.css` (CSS modules and the `@/` alias for `src/renderer/src` work; use `ui: "ui.js"`, `styles: "ui.css"` in plugin.json).
- `copy`: files or folders (`'path'` or `{ from, to }`) taken along; `plugin.json` always is.
- `target`: where to write (default `build/plugins/<id>`, e.g. `data/plugins/<id>` for `pnpm dev`); `pack: true` also writes `<target>.bsplugin` (`packFolder` of the app).
- Command line of a plug-in's build.mjs (`cliOptions`): `node plugins/<id>/build.mjs [target] [--pack]`; `pnpm plugins:build` builds and packs all.
