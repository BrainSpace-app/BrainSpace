# Sync for real multi-device use and the mobile app

The sync through a folder or WebDAV (`specs/sync-cloud.md`) and the sync server (`specs/sync-server.md`) are built.
This spec comes from an audit of them end to end, and closes the gaps that matter once people sync several devices
every day and a second client, the mobile app, joins.

## Audit

What already holds, and stays as it is:

- **Change tracking**: triggers note every write in `sync_dirty`, whatever made it. Applying remote changes writes
  nothing back (`Store.migrateSync`, `SyncRows.applying`).
- **Merging**: per-field last-writer-wins in Yjs maps. Reviews are add-only. Progress is one entry per device, and
  the newest wins, written as `max(now, newest + 1)` so a device whose clock is behind still wins with a fresh
  answer. Tree repairs (name clashes, cycles, orphaned cards) are synced too.
- **Delivery**: cursors per target and document, the `sync_log` of updates not sent yet, and a 429 with
  `Retry-After` waited out per document. A snapshot is guarded by `X-Seq`. An update that cannot be read is set
  aside and listed, never applied in part. Pushing the same update twice changes nothing, because Yjs ignores an
  update it has.
- **Offline**: changes go into the documents within seconds, also offline. Failures back off up to five minutes and
  show in the status.
- **Auth**: OAuth 2.0 with PKCE, a refresh token that works once, and renewals shared across clients
  (`renewOnce`). The server takes a used refresh token once more within 30 seconds, for an answer that got lost
  (`refreshGrace` in the server's `internal/server/auth.go`).
- **Versioning**: the server's API version and `features`, and `format.json` with `version` and `compatible` in a
  folder.

The gaps this spec closes:

1. **Signed out means starting over.** When the server ends a sign-in (a sign-in ended under Settings, "Sign out
   everywhere" on another device, a refresh token used after its grace period), the only way back is
   **Disconnect**, then signing in again. Disconnecting forgets the vault key (the sync password has to be entered
   again), the cursors (everything is read again), the pinned keys of the people one shares with, and any rekey
   that has not finished.
2. **No version for the documents themselves.** On a server, nothing tells an app that a document holds data in a
   form it does not know. Today the desktop app is the only client. Once the mobile app ships, the two update at
   different times, and an older app keeps writing to documents whose meaning has moved on. Only the folder has a
   guard (`format.json`), and it covers the folder layout, not the documents' content.
3. **A dead event stream goes unnoticed.** After sleep or a network change, the connection to `GET /events` can
   stay open without data. The app then waits forever, and changes from other devices arrive only with the
   five-minute poll, not "within seconds". The server sends `: ping` every 25 seconds, but the app does not watch
   for it.
4. **No guide for a second client.** `docs/sync-format.md` describes every byte, but not the order of the steps or
   the rules a client has to keep so that it does not damage what the desktop app wrote.

## Goal

A device that was signed out of the sync server can sign in again from the settings and go on syncing where it
stopped. An app never writes to documents meant for a newer version. Changes from other devices keep arriving
within seconds after sleep. The mobile app can be built from the documented protocol alone.

## Acceptance criteria

Signing in again:

- [ ] When the server no longer accepts this device's sign-in, Settings › Sync server shows an alert that says the
      device is signed out and that the data and the sync password stay, with **Sign in again…** (in the browser)
      and a second way in a window of the app, as when connecting. The error no longer says to disconnect.
- [ ] Signing in again opens the server's sign-in page with the account's email as `login_hint`. When it is done,
      only the device's tokens are replaced: the vault key, the cursors, the pinned keys, the pending rekeys and the
      decks kept out of unencrypted storage stay, and the next sync reads only what is new (test).
- [ ] Signing in as another account is refused with a message that names both accounts, and nothing changes.
- [ ] Ending this device's own sign-in under the account's sign-ins leads to the same alert, not to "Disconnect and
      sign in again".
- [ ] The alert reads well in the light and the dark theme.

The documents' version:

- [ ] Each document may hold a map `meta` with `compatible`: the lowest document format a reader must know in order
      to write to the document. A missing value counts as 1. This version of the app knows format 1
      (`DOC_FORMAT` in `src/sync/engine.ts`) and writes no `meta` yet.
- [ ] When a document read from a target has a `compatible` above `DOC_FORMAT`, the sync with that place stops
      before it changes anything: nothing is applied to the database, no cursor moves, and nothing is sent. The
      place's error says to update BrainSpace. The other place goes on (test with two engines and a memory
      transport).
- [ ] `docs/sync-format.md` describes `meta.compatible` and when a writer raises it: a change that an older reader
      would corrupt by writing raises it, while a field that older readers simply ignore does not.

The event stream:

- [ ] When no data, not even a ping, has come over the event stream for 60 seconds, the app closes it and opens a
      new one with a new ticket, and starts a sync, since events may have been missed (test with a stream that
      stalls).

A guide for clients:

- [ ] `docs/sync-format.md` has a section "Writing a client". It gives the steps in order (info and features, sign
      in, keys, list, pull, merge, write, push, snapshot, events, presence) and the rules a client must keep: what it
      writes and never writes (progress only under its own device's key, `at` as `max(now, newest + 1)`, no
      progress or reviews in a deck document, `history` and `conflicts`), a document shared for reading is not
      written to, a pending rekey stops writes, `meta.compatible`, a 429 is waited out per document, a refresh token
      works once (with 30 seconds of grace), and redirects are not followed.
- [ ] `docs/help/sync.md` describes signing in again, and that an older app stops syncing with a message once a
      newer one needs it.

General:

- [ ] `pnpm typecheck`, `pnpm lint` and `pnpm test` pass. The tests against the real server
      (`src/main/__tests__/syncServer.test.ts`) cover signing in again and pass with the server's binary.

## Implementation notes

- Signing in again: `SyncController.signInAgain(how)` in `src/main/sync.ts` reuses `signIn` with the stored address,
  checks the user against `config.server.target.user`, saves only `tokens` (`save('server', { tokens })`, which
  also writes the keychain), clears the place's error and backoff, `close('server')` so that the next `open` builds
  a client with the new tokens, and syncs. The status gets `signedOut: boolean` (`SyncPlaceStatus` in
  `src/shared/sync.ts`), set from a `SignedOutError` (`src/sync/server.ts`), also when `open` finds no tokens. New
  channel `sync:signInAgain` in `src/main/handlers.ts`, `src/shared/api.ts` and `src/renderer/src/bridge.ts`.
- The alert sits in `SyncSettings.tsx` next to the `locked` alert and uses the same `Alert`, `Button` and
  `Spinner` from `components/shadcn/` and the classes in `css/SyncSettings.module.css`.
- The document check lives in `SyncEngine.sync` after the pulled updates are merged and before `apply`. It throws
  inside `guarded`, so the transaction rolls back and the documents are read again from the database.
- The stream's idle timer lives in `ServerTransport.watch`: a controller per connection, aborted when 60 seconds
  pass without a chunk. The controller does not act on the `open` event the stream sends yet; it should start a
  sync (`live.poked` in `src/main/sync.ts`), since events may have been missed while the stream was closed.
- Tests run in Node without `electrobun/main`. The server tests need the server's binary
  (`BRAINSPACE_SYNC_SERVER`, or `BRAINSPACE_SERVER_SRC` with Go).

## What the server must do

Nothing for this spec. The app relies on what the server does today, as of BrainSpace-Server `689939a`:

- `POST /token` with `grant_type=refresh_token` takes a used refresh token once more within 30 seconds and answers
  with new tokens in place of the ones its first use issued. Any later reuse ends the sign-in, and the server answers 400.
- `GET /events` writes `: ping` every 25 seconds.
- `GET /api/v1/me`, `/authorize` with `login_hint`, and `POST /token` with `device_name`, as now.

If the server ever changes these, the 60-second idle timeout and the client guide have to follow.

## Out of scope

- Signing updates, invitations or wrapped keys, and fencing writes after a member is removed on the server
  (BrainSpace-Server#61). Both are known and documented in `docs/sync-format.md`.
- An idempotency key for `POST /docs/{doc}/updates`. An update sent twice after a lost answer is stored twice but
  merges as one, and the next snapshot drops it.
- Syncing folders, spaces, notes and PDFs (#244, #245).
- The mobile app itself, and anything only it needs (a custom URL scheme for the sign-in redirect is already
  allowed by the server).
- Keeping pending rekeys through **Disconnect** or **Sign out everywhere**. With signing in again, being signed
  out no longer needs a disconnect.
