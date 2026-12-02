# Sync in the mobile app

PR: https://github.com/BrainSpace-app/BrainSpace/pull/72 (on `feat/mobile-capacitor`)

## Goal

The mobile app syncs with the desktop as the desktop does: through a sync folder on the device (e.g. one that
Syncthing or a cloud app keeps in sync) or through a WebDAV server, encrypted or not, with the same Settings section.

## Acceptance criteria

- [ ] Settings › Sync shows in the mobile app. Setting up, syncing now, changing the sync password, unlocking and
      disconnecting work as on the desktop.
- [ ] "Choose folder…" opens the system's folder picker (Android: Storage Access Framework, iOS: the Files app). The
      app keeps access to the folder after a restart. Settings names the folder, not its content URI.
- [ ] A WebDAV server that sends no CORS headers (Nextcloud, ownCloud, a NAS) works: the requests go through native
      code, with their bodies as bytes (the sync's blobs are binary, encrypted ones too).
- [ ] The vault key and the WebDAV password are kept in the Android Keystore and the iOS Keychain, not in the
      database.
- [ ] Cards, progress, decks and images sync both ways between a phone and a desktop through the same folder or
      WebDAV target, also when the images were added on the phone after the app started.
- [ ] The window cannot read or change the sync's setting through `settings:get`/`settings:set`, as on the desktop.
- [ ] Tests (Vitest, Node): the sync controller runs on a platform given to it (files, folder, secrets, media), and
      the desktop's tests keep passing. The worker answers every `sync:` channel (`dispatch.test.ts`).

## Implementation notes

- The controller (`src/main/sync.ts`) becomes platform-neutral in `src/sync/controller.ts`, with a `SyncPlatform`
  for what differs: the files of a target, folder checks, a copy of the database before the first sync, and the
  secrets. `src/main/sync.ts` keeps the desktop's platform (Node's file system, `MediaStore`, the keychain).
- `SyncMedia.read` and `write` may answer later (a promise): the mobile app's media folder is only reachable from the
  window. `refresh` reads which images are there before each sync.
- In the mobile app the controller runs in the database worker. What only the window can do (the native plug-in,
  the media folder) goes through the worker's host channels, as for deck files.
- A small Capacitor plug-in in the app projects (`BrainSpaceNative`, Java and Swift): pick a folder, list, read,
  write (exclusive or replacing, through a temporary file) and remove files in it; HTTP with any method (OkHttp on
  Android); secrets. No other new JavaScript dependency.
- A folder target in the mobile app is the folder's URI (Android) or bookmark (iOS), `#`, and the path inside it.
  `SyncTarget` gets an optional `label` for Settings.

## Out of scope

- The sync server (#6).
- A copy of the database before the first sync in the mobile app: the first sync merges, it does not replace.
- Watching the folder for changes: it is looked at every 20 seconds, as on the desktop.
