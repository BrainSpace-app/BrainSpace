# Sync through a folder or WebDAV

Issue: https://github.com/BrainSpace-app/BrainSpace/issues/73 (this pull request closes it). The server of
https://github.com/BrainSpace-app/BrainSpace/issues/6 follows in a second pull request and uses the same engine.

## Goal

BrainSpace can keep its decks, cards, images, learning progress and review history in sync across devices through a
folder the user chooses (iCloud Drive, Dropbox, OneDrive, Syncthing, …) or a WebDAV server, optionally encrypted
with a sync password. Changes made on two devices are merged without losing either side's work. Sync is off by
default, and the app works as before without it or when the target cannot be reached.

## Commits

Build it in these four steps, one commit each (Conventional Commits), with `pnpm typecheck`, `pnpm test` and
`pnpm lint` passing after every step.

1. `feat(sync): add the sync engine` – criteria under Database, Documents, Merging, Engine
2. `feat(sync): sync through a folder` – Folder, Images, Settings
3. `feat(sync): encrypt the sync target with a password` – Encryption
4. `feat(sync): sync through WebDAV` – WebDAV

## Acceptance criteria

Database (`src/main/db.ts`):

- [ ] Every deck, card and review has a `uid`. A migration fills missing deck and card uids and adds `revlog.uid`;
      rows inserted without one get one (trigger). The migration checks columns, not `user_version`, as the deck
      file columns do. An existing database without uids migrates without losing rows (test).
- [ ] Triggers on `decks`, `cards` and `revlog` record every insert, update and delete in `sync_dirty (kind, uid, op)`,
      so all ways of writing are covered (UI, imports, MCP, the assistant) without changing the store's write methods.
      Changes that only touch columns that are not synced record nothing.
- [ ] While the engine applies remote changes the triggers record nothing (a flag row they check), so applied changes
      are not sent back (test: after applying, `sync_dirty` is empty).
- [ ] Tables `sync_docs (doc_id, state, cursor)` for the Yjs documents and how far the target was read, and
      `sync_log` for the updates since, of which the pending ones have not reached the target.

Documents (`src/sync/`):

- [ ] One Yjs document per top-level deck holds that deck, its subdecks and their cards: name, parent, description,
      icon, cover, dashboard, options; front, back, tags, variants, deck. It also lists the images they use (name → SHA-256).
- [ ] One `user` document holds the list of deck documents, each card's progress by card uid (state, due, reps, last
      review, suspended, reset marker and time) and the reviews by uid.
- [ ] Chat conversations and settings are not synced.

Merging:

- [ ] Deck and card fields: the last writer wins per field. Front changed on A and tags changed on B keep both.
- [ ] Reviews from both devices are all kept. Undoing an answer removes its review on the other device too.
- [ ] Progress: every device writes its own entry per card with the time; the entry written last is the card's
      progress, with its `reps`. The time is that of the change, not of the sync: the app writes changes into the
      documents every few seconds and when it quits, also while the target cannot be reached, so an answer given
      offline does not replace a newer one from another device by being synced later.
- [ ] After applying remote changes the database is valid: two decks with the same name under one parent → the later
      one gets ` (2)`; a cycle in the deck tree → the deck moves to the top level; a card whose deck is gone → the
      document's top deck. These repairs are themselves synced.
- [ ] Deleting a deck or card on A deletes it on B. A card edited on B while A deleted it stays deleted.
- [ ] Moving a deck from one top-level deck into another moves it and its cards between documents and keeps their
      uids, progress and reviews.

Engine:

- [ ] `SyncEngine` takes a `Store`, a `MediaStore` and a `SyncTransport` (`listDocs`, `pull`, `push`, optional
      `compact` and `watch`, `hasMedia`/`getMedia`/`putMedia`). `sync()` writes local changes into the documents,
      pulls, applies in one SQLite transaction, pushes the updates the target has not got (kept in `sync_log`:
      Yjs deletions do not show in state vectors), and reports whether data changed. The documents are only in
      memory while there is something to do.
- [ ] First sync: an empty target receives everything; a filled target and a filled local database are merged by
      uid, after an automatic database backup into the data folder.
- [ ] An in-memory transport for tests. Tests with two and three stores cover the merging cases, plus: a `.bsdeck`
      import and a CSV import on A arrive on B; syncing twice changes nothing; the same card studied offline on
      both devices.

Folder:

- [ ] The target's layout is documented in `docs/sync-format.md`: `format.json` (`format`, `version`, `compatible`,
      `encryption`), `docs/<doc>/<device>/<seq>.yupd`, `docs/<doc>/<device>/snapshot-<seq>.ysnap`,
      `docs/<doc>/media/<id>`, `keys.json`. Document ids on the target are random.
- [ ] A device only writes files in its own `<device>` folders and never changes a file once written (temporary
      name, then rename), so the cloud client cannot produce conflict copies. Media files are written once.
- [ ] When a device has many update files for a document it writes a snapshot and removes its own updates the
      snapshot covers.
- [ ] A device's update files are read in the order of their numbers, without gaps: an update that arrives after a
      later one (cloud clients deliver in any order) is waited for, not left out; a newer snapshot covers a gap.
- [ ] Incomplete, empty or unreadable files are skipped and read again later; a target with a newer `compatible`
      than the app knows is refused with a message to update BrainSpace.
- [ ] The app syncs at start, shortly after local changes, when the folder changes and every few minutes. Errors
      show in the status and never block the app. (The folder is looked into every 20 seconds, not watched: a
      recursive watcher fails hard when the folder is moved or deleted.) After remote changes the window reloads its data
      (`data:changed`).

Images:

- [ ] Images that synced decks and cards refer to (fields, cover, dashboard) are uploaded when the target lacks
      them and downloaded when missing locally. A card whose image has not arrived yet shows it once it has.

Settings:

- [ ] Settings has a Sync section: off / folder / WebDAV, the folder picker, the status (last sync, error, what is
      pending), Sync now and Disconnect. Disconnecting keeps the local data and the target's files.
- [ ] Sync settings and secrets are stored per device, not synced, never sent to the window after being saved, and
      not part of what the assistant or MCP can read.
- [ ] `docs/usage.md` explains setting up sync, what is and is not synced, and the lost-password case.

Encryption:

- [ ] Optional when setting up a folder or WebDAV target: a sync password. Then every update, snapshot and image
      on the target is encrypted with AES-256-GCM, and image names on the target do not reveal their content hash.
- [ ] Keys: a random vault key per target, wrapped with a key derived from the password (Argon2id, memory-hard, parameters
      stored in `keys.json`); a random key per document, wrapped with the vault key. Blobs carry the id of the
      document key they use, so a document's key can change later.
- [ ] Setting it up shows a recovery key once. A second device joins with the password or the recovery key.
      Changing the password rewraps the vault key; other devices keep working.
- [ ] A wrong password, or a blob that was changed or moved to another document, is rejected with a clear error and
      nothing is applied.
- [ ] Test: with a password set, no file on the target contains a known card text or image bytes.
- [ ] Encryption stays the user's choice. Without a password the settings say that the target is not encrypted,
      and the connect button says "without encryption". The controller refuses a target that is not encrypted
      unless the user agreed (`format.json` is not authenticated). A new sync password has at least 10 characters.
- [ ] WebCrypto, and `hash-wasm` (MIT) for Argon2id, which WebCrypto does not have.

WebDAV:

- [ ] A WebDAV target (URL, user, password) uses the same layout and encryption as the folder, with `fetch` only, so
      it can run on the mobile app later. It polls for changes.
- [ ] Tests run against a small WebDAV server started in the test.
- [ ] Only `https://` URLs are accepted, except for `localhost`.

Robustness (review of #84):

- [ ] Progress and reviews from other devices are checked field by field; what does not fit is left out. A
      progress time more than five minutes ahead of this device's clock counts as the oldest.
- [ ] An update that cannot be read is left out at once; an entry the database refuses is tried with the next two
      syncs, then left out. The settings list both; the rest is synced.
- [ ] A file is never written twice: folder writes link the temporary file into place, WebDAV writes send
      `If-None-Match: *`. A device whose write finds its file taken gets a new id and sends everything again.
- [ ] An incoming image whose name another image has here is kept under `<name>-<hash>`, and the document's cards
      and covers are pointed at it.
- [ ] WebDAV: listings decode every XML entity and skip a name that cannot be decoded; 401, 403, 423, 507 and an
      untrusted certificate each have their own message.

General:

- [ ] `pnpm typecheck`, `pnpm test` and `pnpm lint` pass.
- [ ] The pull request text lists every new dependency with its license; `resources/Credits.html` names Yjs.

## Implementation notes (optional)

- Dependencies: `yjs` (MIT, with `lib0`, MIT) is the only one expected. The project is AGPL-3.0-or-later: add
  nothing that is not MIT, BSD, ISC, Apache-2.0, MPL-2.0 or (A)GPL-3-compatible, check the license of the version
  you add including what it pulls in, and do not copy code from other sync projects.
- `src/sync/` must not import `electrobun/main`. Its core (documents, merging, engine, encryption, WebDAV) uses no
  Node-only modules: the mobile app on `feat/mobile-capacitor` will run it in a worker. Only the folder transport
  uses `node:fs`.
- Reuse the store's deck file methods for applying: `decksByUid`, `cardsByUid`, `insertDeck`, `updateDeckContent`,
  `insertCard`, `updateCardContent`, `setProgress`, `deckRows`, `cardRows`, `reviewRows`, `transaction`. The deck
  file columns `origin` and `base` are local and not synced; deck files must keep working.
- Use `Y.Map`s, not `Y.Text`: card fields are HTML, and merging it by character can break it.
- Bun's SQLite (app) and better-sqlite3 (tests) both go through `src/main/sqlite.ts`; add blob support there if needed.
- Blob format: `BSE1 | key id | nonce | ciphertext+tag`, with the document id and the kind of blob as additional
  authenticated data. Image name on an encrypted target: HMAC of the content hash with the document key.
- Settings UI: a `SyncSettings` component like `McpSettings`, styles in `css/SyncSettings.module.css`. Secrets
  follow `PRIVATE_SETTINGS` in `src/main/dialog.ts`. New channels go through `src/main/handlers.ts`,
  `src/shared/api.ts` and `src/renderer/src/bridge.ts`; the engine starts in `src/main/index.ts`.
- The format carries `version` and `compatible` like deck files (`src/main/deckFile.ts`).

## Out of scope

- The sync server, accounts, sign-in and shared decks (issue #6, next pull request). Keep `SyncTransport` and the
  encryption layer free of folder specifics so the server transport can be added.
- Google Drive or other provider APIs.
- The mobile app.
- Syncing appearance, settings or assistant conversations.
