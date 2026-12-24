# Sync server

Issue: https://github.com/BrainSpace-app/BrainSpace/issues/6 (this pull request closes it). It builds on the sync
through a folder or WebDAV (`specs/sync-cloud.md`) and adds a third target with the same engine.

The server was built in `server/` and then moved, with its history, to its own repository
(https://github.com/BrainSpace-app/BrainSpace-Server), where its own criteria below are checked. This repository keeps
the app's side and tests it against the server version in `server-version.json`. The app speaks the server's API
version, switches off what the server does not list in `features` (`/api/v1/info`), and refuses to connect to a
server that lacks one of the features it needs (`REQUIRED_FEATURES` in `src/sync/server.ts`, checked at connect).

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
      `resources/icon.svg`. The server is built with copies (`scripts/update-assets.sh` in the server's repository
      updates them); its tests fail when a copy differs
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
- [ ] A top-level deck can be shared with another user of the server, to read or to edit, at once or as an invitation
      (`PUT /docs/{doc}/members/{name}?invite=1`: they are listed as `invited` and get neither keys nor updates until
      they accept under Settings › Sync server › Invitations, where they can also decline or block the one who
      offered). The invitation carries the deck's name wrapped for the invited user's public key (feature
      `invitation-name`), so the server never sees it and the invitation names the deck. They get the deck, its
      subdecks and images, and keep their own learning progress: progress and reviews
      stay in their own `user` document and never enter a shared deck's document. The document's keys are wrapped for
      the other user's public key (ECDH P-256) on the sharing device; before that, the dialog shows that key as a short
      code and as eleven words to compare with the other person by phone or in person, and sharing sends the code that
      was compared.
- [ ] Ending a share stops what the other user receives and gives the document a new key: a new key id, wrapped copies
      (BSK3) for the remaining members, and a snapshot under the new key in place of the updates, so that every stored
      ciphertext from then on names the new id and the removed member cannot open any of them. What they already
      fetched stays with them; the dialog says that removing cannot take that back. A member can leave a deck
      themselves. The owner can also offer the deck to a member who can edit (`POST /docs/{doc}/owner`): they become
      its owner when they accept the invitation (role `owner` under Invitations), and the old owner becomes a member
      with write.
- [ ] Changes to a deck shared for reading are not sent.

App, the server's newer functions (each a `features` entry at `/api/v1/info`):

- [ ] The account on the server: the app sends the device's name with the sign-in and its renewals (`device_name` at
      `/token`), so the server's list of the account's sign-ins names it; the list is shown (GET /sessions), one sign-in
      can be ended (DELETE /sessions/{id}), and "Sign out everywhere" (POST /logout/all) ends them all, this one too,
      and ends the sync with the server here. Signing in again sends the account's email as `login_hint`; the providers
      at `/api/v1/info` carry `available: false` when the server cannot reach them, and the settings say the server's
      registration mode (`open`, `invite`, `approval`, `closed`) when the address is checked.
- [ ] The account's ways to sign in are managed from the app: GET /account/identities (whether a password is set, the
      linked providers), links to link or unlink a provider (POST /account/identities/{provider}, DELETE
      /account/identities/{id} — a 409 when it is the last way to sign in) and to set a first password or change it
      (PUT /account/password, whose other sign-ins end; POST /account/password/link for a first one). "Manage
      account…" opens the server's account page ({address}/account) in the browser; the settings show what the
      account's own decks hold (GET /account/storage: total and quota, per deck).
- [ ] The event stream opens with a one-time ticket (POST /events/ticket, then GET /events?ticket=… without the
      Authorization header, a new ticket for each connection); the events are `doc`, `invitations` and `presence`.
- [ ] Every update an app makes carries its author inside the encrypted blob: the magic `BSU1` and JSON `{u, d, t,
      x}` — the user's name on the server (null when syncing with a folder only), the device id, epoch milliseconds,
      and the Yjs update in base64 in `x`; consecutive changes by the same author go as one update. An update without
      the magic is an older one without an author, and is read as it is.
- [ ] The card viewer of a synced deck shows "Last edited by user@device · time" and a history of the card's versions
      (front, back, tags, variants, who and when; up to 50, kept in the deck's document in a list per card,
      `history/<card uid>`, so that versions two devices add offline are both kept), each of
      which can be restored as a new change. When offline edits of two authors to a card merge, the card is marked
      "changed by two people" (the document's `conflicts` map, naming both), until one of them edits it again.
- [ ] Key verification: the share dialog and the member list show a member's key as eleven words (the first 121 bits
      of the SHA-256 of the public key, 11 bits per word, BIP39 English words). The owner can mark a member as
      verified: the record (public key, keyVersion, and a signature over `brainspace-verify-v1\nname\nkey\nversion`
      with the owner's key pair) is stored in the vault, encrypted with the vault key, and is read by the owner's other
      devices too. A member whose key or keyVersion changed since the verified record is warned about, to compare the
      words again before sharing more.
- [ ] Presence: while a card of a shared deck is open for editing (never while studying), the app tells the deck's
      other members: POST /docs/{doc}/presence with a blob sealed under the document key (kind `presence`), at most
      every 10 seconds per document (the server allows 120 a minute per document; a 429 with Retry-After is waited
      out). It arrives as `event: presence`, opened with the document key, and the editing view shows who edits the
      card right now (dropped after 30 seconds of silence).
- [ ] Write limits: a 429 with Retry-After on an update or an image is waited out per document — what waits stays
      pending, it is not lost. An update that cannot be applied is set aside named by its number (`#n`, listed in the
      settings), and the owner can delete one update of a deck on the server (DELETE /docs/{doc}/updates/{n}; 409 when
      a snapshot already stands for it), from the share dialog.
- [ ] Snapshots carry X-Seq, the last update the app had read when it built the state: PUT
      /docs/{doc}/snapshot?upto=n with the header `X-Seq: n`, the body a blob sealed as an update. A 409 means the
      snapshot would replace updates not read yet: the app then reads everything first and tries the snapshot again.
- [ ] An image's hash is checked after decrypting it (the id promises the hash): bytes that do not match are
      discarded and remembered per document, and the own copy is uploaded again under another id — a new document key
      gives one.

Review of #96 (app):

- [ ] Vault keys, tokens and a WebDAV password are kept in the system's keychain (Bun.secrets); without a keychain,
      or when it fails, in the settings as before. Secrets already in the settings move to a keychain that appears.
- [ ] A key's short code has 128 bits. Sharing sends the code the user compared; a device remembers each key it
      shared with, warns when the server gives another one, and does not wrap a new document key for a changed one.
      The key agreement binds both public keys (BSK3).
- [ ] A new sync password has at least 10 characters, with a hint and "Suggest one"; changing it says that the data's key stays.
- [ ] Signing in uses the browser by default, the app's window is the second way.
- [ ] Decks other users share are not written to an unencrypted folder or WebDAV target, also after the server is
      disconnected.
- [ ] Verify marks only the key whose words the dialog showed, and refuses a key that differs from the pinned one.
- [ ] Removing a member wraps the new key for every remaining member first; the other members' devices write with
      the new key from their next sync.
- [ ] Folders, spaces, notes and PDFs are not synced or shared yet, and the usage guide, the share dialog and the
      help say so (#244, #245).

General:

- [ ] An empty deck syncs and can be shared, and arrives empty on the other devices.
- [ ] A deck with many cards (e.g. 5,000) syncs and shares completely, including after the snapshot that replaces its
      updates on the server.
- [ ] Undoing an edit of a card in a synced or shared deck reaches the other devices like any other change.
- [ ] The sync settings, the share dialog and the card history work and read well in the light and the dark theme.
- [ ] `docs/help/sync.md` describes setting up sync, sharing, invitations, comparing keys and what is not synced.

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
- Learning progress and reviews live only in the `user` document, which the server keeps per user and which is not
  shared; a deck document holds decks, cards, images, and — with authors noted — the cards' `history` and
  `conflicts` maps, never progress or reviews.

## Out of scope

- A web interface for the server, server-side search or statistics (the server cannot read the data).
- Sharing through a folder or WebDAV (there are no users there; deck files remain).
- The mobile app.
- Signing updates at the server, so that a member with write access cannot be told apart from another by the server
  (the apps do note each update's author inside the encrypted update, which the server cannot read).
