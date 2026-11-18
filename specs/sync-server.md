# Sync server

Issue: https://github.com/BrainSpace-app/BrainSpace/issues/6 (this pull request closes it). It builds on the sync
through a folder or WebDAV (`specs/sync-cloud.md`) and adds a third target with the same engine.

The server was built in `server/` and then moved, with its history, to its own repository
(https://github.com/BrainSpace-app/BrainSpace-Server), where its own criteria below are checked. This repository keeps
the app's side and tests it against the server version in `server-version.json`. The app speaks the server's API
version and switches off what the server does not list in `features` (`/api/v1/info`).

## Goal

A small server that anyone can run with one Docker Compose command lets BrainSpace apps sync without a cloud folder
and share decks with other people on the server. Everything it stores is encrypted by the apps; the server cannot read
decks, cards or images.

## Acceptance criteria

Server (`server/`, Go):

- [ ] `docker compose up -d` in `server/` starts it with the built-in database (SQLite): one container, one volume.
      `docker-compose.postgres.yml` adds Postgres, which the server waits for. The server runs its migrations itself
      and restarts on failure. Configuration: `.env` (public URL, port, limits, database password) and
      `config/config.yaml` (who may sign in).
- [ ] The same store code and the same tests run on SQLite and Postgres.
- [ ] Sign-in: accounts with a password (Argon2id), signed in with the email address or the user name, and any
      number of OpenID Connect providers from the config file. Each of the two can be switched off; with both off the
      server does not start.
- [ ] Creating an account on the sign-in page is optional and off by default; otherwise an administrator adds
      accounts with `brainspace-sync user add <name> [email]`.
- [ ] With SMTP configured: a new account confirms its email address through a mailed link before it can sign in,
      and "Forgot your password?" mails a link that sets a new password (once, within an hour, signing the account
      out everywhere). The pages do not reveal whether an address has an account; an address gets at most one mail a
      minute. Without SMTP there is no reset link and no confirmation.
- [ ] The server's pages look like the app, and stay so: colors (light and dark), type, controls and panels come
      from the app's own stylesheet (`src/renderer/src/theme.css`, which `styles.css` imports) and the logo from
      `resources/icon.svg`. The server is built with copies (`pnpm server:assets`); its tests fail when a copy differs
      from the app's file. The pages have no colors or control styles of their own, only their layout.
- [ ] The app signs in as an OAuth 2.0 native app (authorization code with PKCE): the server shows its own sign-in
      page and redirects only to the user's own computer or the app's scheme. The app gets an access token (1 hour)
      and a refresh token that works once. The app never sees an account's password.
- [ ] A versioned API under `/api/v1`, described in `server/openapi.yaml`: documents as numbered updates, snapshots,
      images, the user's keys, document keys per member, members, and server-sent events when a document changes.
- [ ] A user can read and write only their own documents and those shared with them; read-only members cannot write.
- [ ] Limits: one upload, and what the documents a user owns may hold.
- [ ] HTTPS behind a reverse proxy or with the server's own certificate; apps refuse `http://` except on the same
      computer.
- [ ] `docs/self-hosting.md`: start, HTTPS, sign-in ways, accounts, limits, backup, update.

App:

- [ ] Settings has a section "Sync server" next to "Sync" (a folder or WebDAV): address, sign in (in a window of the
      app, or in the browser), then the sync password: chosen on the first device (with a recovery key shown once),
      entered on the others.
- [ ] The server is set up in addition to the sync through a folder or WebDAV, not in its place: each of the two can
      be connected and disconnected on its own, with its own status, error and sync password. With both, both get
      all decks, cards, images, progress and reviews; a device with both passes on what one brings to the other,
      without sending a target what it has already. One of them failing does not stop the other. Sharing works
      whenever the server is set up.
- [ ] A database and settings from when there was one target only keep syncing with that target, without sending or
      reading everything again.
- [ ] Tokens and the vault key stay in the main process and are left out of database backups.
- [ ] Changes on another device arrive within seconds (the server's events), not only at the regular interval.
- [ ] "Share" on a deck (its page, the sidebar's context menu, File > Share Current Deck…) opens sharing with people
      through the server. Saving a deck as a file, which was called Share, is "Export deck…"; the share dialog points
      to it where sharing is not possible.
- [ ] A top-level deck can be shared with another user of the server, to read or to edit. They get the deck, its
      subdecks and images, and keep their own learning progress. The document's keys are wrapped for the other user's
      public key (ECDH P-256) on the sharing device; the dialog shows a short code of that key to compare.
- [ ] Ending a share stops what the other user receives and gives the document a new key; the document's updates on
      the server are replaced by a snapshot under it. A member can leave a deck.
- [ ] Changes to a deck shared for reading are not sent.

Review of #96 (app):

- [ ] Vault keys, tokens and a WebDAV password are kept in the system's keychain (Bun.secrets); without a keychain,
      or when it fails, in the settings as before. Secrets already in the settings move to a keychain that appears.
- [ ] A key's short code has 128 bits. Sharing sends the code the user compared; a device remembers each key it
      shared with, warns when the server gives another one, and does not wrap a new document key for a changed one.
      The key agreement binds both public keys (BSK3).
- [ ] A new sync password has at least 10 characters, with a hint and "Suggest one"; changing it says that the data's key stays.
- [ ] Signing in uses the browser by default, the app's window is the second way.
- [ ] Decks other users share are not written to an unencrypted folder or WebDAV target.

General:

- [ ] Every dependency is under a permissive license (MIT, BSD, ISC, Apache-2.0, MPL-2.0); the server's CI job checks
      it, and the Docker image carries the license texts.
- [ ] `pnpm typecheck`, `pnpm test`, `pnpm lint` pass; `go vet ./...` and `go test ./...` pass in `server/`.

## Implementation notes (optional)

- The server's tests include an OpenID Connect provider made for the test. The app's tests against the server
  (`src/sync/__tests__/server.test.ts`, `src/main/__tests__/syncServer.test.ts`) build the real binary when Go is
  installed and are skipped otherwise; CI runs them in the server's job.
- The engine names its targets (`cloud`, `server`). Per target and document it keeps how far the target was read
  (`sync_cursors`) and up to which entry of the update log the target has the document (`sync_sent`); a log entry
  notes the target it came from and is not sent back there. A target without a `sync_sent` row for a document
  gets what it lacks of the document, computed against what was just read from it.
- A document id exists once per owner, so two users who imported the same deck file do not collide; a user has at
  most one document of an id, so such a deck cannot also be shared with them.

## Out of scope

- A web interface for the server, server-side search or statistics (the server cannot read the data).
- Sharing through a folder or WebDAV (there are no users there; deck files remain).
- The mobile app.
- Signing updates, so that a member with write access cannot be told apart from another by the server.
