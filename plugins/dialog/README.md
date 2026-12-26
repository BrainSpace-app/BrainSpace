# Dialog mode plug-in

Study by talking. A plug-in of this repository, and the reference for how one is made (see [docs/plugins.md](../../docs/plugins.md)): nothing of the dialog mode is in the app
itself, and without this plug-in there is no Talk button, no menu item and no settings section for it.

BrainSpace reads each due card aloud as a question (worded by an OpenAI model, in the deck's own language), listens to
your answer with macOS speech recognition, the model grades it and says what was missing, and the card is scheduled with
that grade. Images on the front are shown; with "Card images" on they are also sent to the model.

## What it needs

- An **OpenAI API key** of your own (Settings › Dialog mode). It is kept in the system's **keychain** under `_openaiKey`
  (service `BrainSpace plug-ins`, name `dialog/_openaiKey`): the window never receives it. Where the keychain cannot keep it, saving the key
  fails with an error and nothing is written to disk; a key an older version left in
  `<data dir>/plugin-data/dialog/settings.json` (mode 0600 on macOS and Linux) is moved to the keychain the next time the
  plug-in reads its settings. Any program running as you can still get it. The cards' text goes to OpenAI; your voice stays on the Mac.
- **macOS** for speech recognition (and for the "System voice" and "macOS voices"). Talk is only offered on a Mac. The helper
  (`native/speech`, Swift) is compiled by the plug-in's build with `swiftc` (Xcode command line tools) and ends up in the
  plug-in as `native/speech/brainspace-speech`; built elsewhere, the plug-in works but reports speech recognition as missing.
- Permissions it asks the user for: `network` (OpenAI), `programs` (the speech helper, `say`), `files` (card images),
  `cards` (reads and answers cards).

## Build and install

```
pnpm plugins:build                              # build/plugins/dialog/ and build/plugins/dialog.bsplugin
node plugins/dialog/build.mjs data/plugins/dialog   # straight into the data folder of pnpm dev
```

While the app runs with **Developer mode** on (in the plug-in manager), building into its data folder is enough: the app notices that the plug-in's files changed (once they stop changing) and reloads the plug-in, so it need not be uninstalled and installed again. **Reload** in the plug-in manager does the same by hand.

Install `dialog.bsplugin` in the plug-in manager (sidebar › Plug-ins); the manager shows what the plug-in says it does and asks for confirmation first. The build uses `plugins/lib/build.mjs`.

## Parts

- `plugin.json`: extends `page`, `deck.action`, `deck.menu`, `settings`.
- `src/main.ts` → `main.mjs`: the script, `serve(handlers)`. `src/controller.ts` holds the logic with its dependencies injected
  (host calls, `fetch`, platform, helper path) so that it is tested in Node. Handlers: `status`, `configure`, `setKey`,
  `question`, `deckLanguage`, `setDeckLanguage`, `grade`, `listen` (emits `listening` events with the partial text),
  `stopListening`, `voice` (base64 MP3: messages are JSON lines), `say`, `stopSaying`.
- It uses the host's `settings.all` / `settings.set` (`config`, `decks` = language per deck id, `_openaiKey`), `paths` (media
  folder, card images are read from there by plain file name) and `invoke` of `cards:get` and `decks:list`.
- `src/ui.tsx` → `ui.js`, `ui.css`: registers the page `dialog` (`host.openPage('dialog', { deckId })`), the deck action and deck
  menu item "Talk", and the settings section. It studies with `api.app.study` / `api.app.answer`, and takes components of the
  app at build time (`@/components/…`). `src/speech.ts` picks the voice engine and plays the MP3.
- Tests: `src/*.test.ts` (text, language resolution, prompts with a mocked `fetch`, image selection, grading), `build.test.mjs`
  (builds the plug-in, checks the manifest, the window module, and runs the script through `serve`).

## Not covered by the extension points

The old shortcut ⇧⌘D and the menu entry "Study Current Deck by Voice" are gone from the app. A plug-in can now add menu items and shortcuts (`menuItems` in `plugin.json`, see `docs/plugins.md`), so this plug-in could bring them back; it does not yet.
