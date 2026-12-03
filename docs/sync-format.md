# BrainSpace sync targets

A sync target is a set of files in a folder (kept in sync by a cloud client) or on a WebDAV server. Devices exchange
changes only through these files. The code is in `src/sync/`: `files.ts` (the layout), `crypto.ts` (encryption),
`folder.ts` and `webdav.ts` (where the files are), `engine.ts` (what the files mean).

This document describes **format version 1**.

## Layout

| Path                                       | Content                                                                 |
| ------------------------------------------ | ----------------------------------------------------------------------- |
| `format.json`                              | What this is and whether it is encrypted                                |
| `keys.json`                                | Encrypted targets: the vault key, wrapped with the sync password        |
| `docs/<doc>/<device>/<seq>.yupd`           | An update a device wrote; `<seq>` is a 12-digit number, counting up     |
| `docs/<doc>/<device>/snapshot-<seq>.ysnap` | The document's whole state as the device had it after its update `<seq>` |
| `docs/<doc>/keys/<key id>.key`             | Encrypted targets: a key of the document, wrapped with the vault key    |
| `docs/<doc>/media/<id>`                    | An image the document's cards or decks use                              |

`<device>` is a random id each installation makes for itself. **A device only writes files in its own `<device>`
folders, and never changes a file once it is written** (it is written under a temporary name `.tmp-…` and linked to
its name, which fails when the name is taken; on WebDAV with `If-None-Match: *`; readers ignore names they do not
know). Two devices therefore never write the same file, and a cloud client never has a conflict to resolve. A device
whose write finds the file there already shares its id with another installation (a copy of its database): it takes
a new id and writes everything again under it. Images are named by their content and written once. The exceptions
are `format.json` and `keys.json`, which changing the sync password rewrites. A new encrypted target gets `keys.json`
before `format.json`: a `keys.json` without `format.json` is a setup that has not finished (or whose `format.json` has
not arrived yet), and is finished with its sync password. Temporary files older than an hour are removed. iCloud
Drive leaves a hidden `.<name>.icloud` for a file it moved off a Mac: it counts as the file, which is read once
iCloud has brought it back.

A device with 50 updates of a document writes a snapshot and removes its own updates the snapshot covers, and its
older snapshots. Readers remember per device the last update and the last snapshot they read. A file that cannot be
read (still arriving, damaged, changed) is skipped together with that device's later updates and tried again on the
next sync. The same goes for an update that is not there yet while a later one is: a device's updates are numbered
without gaps and read in that order, so none is left out when a cloud client delivers them out of order. A newer
snapshot of that device covers the gap.

## `format.json`

```json
{ "format": "brainspace-sync", "version": 1, "compatible": 1, "encryption": "aes-256-gcm" }
```

- `version`: the format version the target was created with.
- `compatible`: the oldest format version that can use the target. A BrainSpace older than that refuses it and asks
  to be updated.
- `encryption`: `none` or `aes-256-gcm`.

## Documents

Updates and snapshots are [Yjs](https://yjs.dev) updates (`Y.encodeStateAsUpdate`, update format 1). Applying them
in any order, any number of times, gives the same document. On a sync server, what an update holds after decrypting
can also be a `BSU1` envelope that names the author — the Yjs update is inside it (see below).

- `d-<uid of a top-level deck>`: that deck with its subdecks and their cards. A deck document never holds progress
  or reviews — those are only in the `user` document.
  - `decks`: map of deck uid → map `name`, `parent` (uid or null), `description`, `icon`, `cover`, `dashboard`
    (JSON text or null), `config` (JSON text of the study options that differ from the defaults), `createdAt`.
  - `cards`: map of card uid → map `deck` (uid), `front`, `back`, `tags`, `variants` (the card's
    variants as a JSON array in a string, or null), `createdAt`.
  - `media`: map of image file name → SHA-256 of its content (hex).
  - `history`: map of card uid → JSON text of the card's recorded versions, oldest first, at most 50 entries:
    `{ by, at, front, back, tags, variants }`, where `by` is `user@device` on a server (just the device in a
    folder), and `at` is epoch milliseconds. Written when an update that carries an author changes the card.
  - `conflicts`: map of card uid → the two authors whose offline edits of the card merged, as `"them and me"`;
    removed when one of them edits the card again.
- `user`: what is the user's own.
  - `docs`: map of document id → 1, the deck documents this user has.
  - `reviews`: map of review uid → `{ c: card uid, r: rating, t: reviewed at, b: state before, a: state after, d: due,
    pd: previous due, pl: previous last review, ms: time taken, im: imported, lt: leech tag added, ls: leech
    suspended }`. Reviews are only added, or removed when an answer is undone.
  - `progress`: map of `<card uid>/<device>` → `{ state, due, reps, lastReview, suspended, bookmarked, resetAfter, resetAt, at }`.
    Each device writes its own entry; the entry with the newest `at` (epoch ms) is the card's progress. `resetAt` is
    when the card was last reset (null: never), and the reviews made after it, by `t`, count for the card's history;
    `resetAfter` is the uid of the last review before the reset (null: it had none). Entries from versions without
    `resetAt` count from the time of the `resetAfter` review. Entries from versions without `bookmarked` leave the
    card's bookmark as it is.

Times are epoch milliseconds; card states are the JSON the scheduler stores.

Readers check every entry: a review or progress entry whose fields have other types is left out, and a progress `at`
more than five minutes after the reader's clock counts as 0. An update Yjs cannot read is left out; an entry the
database refuses is tried with the next two syncs, then left out. Both are shown in the settings.

A deck or card that is in several deck documents (two devices moved it to different places at the same time)
counts in the one whose id sorts first.

## Unencrypted blobs

Updates and snapshots: the bytes `BSP1`, the Yjs update, and the SHA-256 of the update (32 bytes), so an incomplete
file is recognised. Images are stored as they are, under the SHA-256 of their content (hex).

## Encrypted blobs

- **Vault key**: 32 random bytes per target. `keys.json` holds it encrypted with AES-256-GCM (additional data
  `brainspace-vault`) under a key derived from the sync password (NFKC) with Argon2id (32 bytes; by default 64 MiB,
  3 passes, 1 lane); the salt and the costs are in the file. `check` is the text `brainspace` encrypted with the vault key, to verify a recovery key. The recovery
  key is the vault key in Crockford base32, in groups of four.
- **Document keys**: 32 random bytes, id 8 random bytes (hex). `docs/<doc>/keys/<id>.key` is `BSK1`, a 12-byte
  nonce, and the key encrypted with the vault key (additional data `key|<doc>|<id>`). Writers use the document's
  first key by id; readers use the key a blob names.
- **Blobs** (updates, snapshots, images, presence): `BSE1`, the key id (8 bytes), a 12-byte nonce, and the content encrypted
  with AES-256-GCM under the document key, with `<kind>|<doc>` as additional data (`kind`: `update`, `snapshot`,
  `media`, and `presence` on a server). A blob moved to another document or kind does not decrypt.
- **Image names**: HMAC-SHA-256 of the content's SHA-256 (hex text) under the document key, in hex.

Not hidden from whoever can read the target: the number of documents (top-level decks) and devices, the sizes of
files and when they are written.

Not protected:

- `format.json` is not authenticated. A device that joins a target which says `none` asks the user to agree to
  syncing without encryption; devices already connected keep their keys.
- Completeness and freshness. Blobs are bound to their document and kind, not to their number or device, and
  nothing records how many files there should be. Whoever can change the files cannot read or alter an update, but
  can hold back the newest files or put back an older snapshot, and no device notices. A signed list of the last
  number per device would close this; format version 1 has none.
- Unencrypted targets: anyone who can write to the target can add or change decks, cards and progress.

```json
{
  "version": 1,
  "kdf": { "name": "Argon2id", "memory": 65536, "iterations": 3, "parallelism": 1, "salt": "<base64>" },
  "vault": { "nonce": "<base64>", "data": "<base64>" },
  "check": { "nonce": "<base64>", "data": "<base64>" }
}
```

## On a BrainSpace sync server

A sync server ([BrainSpace-Server](https://github.com/BrainSpace-app/BrainSpace-Server), API in its `openapi.yaml`) holds the same documents with the
same encrypted blobs, always encrypted. What differs from a folder:

- Updates are kept per document in the order they arrive, each with a number. `GET /docs/{doc}/updates?after=n`
  answers a sequence of records — an 8-byte big-endian number, a 4-byte big-endian size, the blob — with the headers
  `X-More: 1` while more follow and `X-Update-Count` with how many the document holds; a device remembers the last
  number it read. A snapshot is an update like any other (kind `update`) that replaces the ones up to its number.
- **Update envelope**: after the blob is opened, what an update holds is either a plain Yjs update — one from before
  authors were noted, read as it is — or an envelope: the magic `BSU1` followed by UTF-8 JSON
  `{ "u": <user name on the server, or null>, "d": <device id>, "t": <epoch ms>, "x": <the Yjs update, base64> }`.
  Consecutive changes by the same author are merged into one update with one envelope.
- The user's keys (`/api/v1/keys`) are the `keys.json` above plus a key pair: `publicKey` (ECDH P-256, the raw point
  in base64), which the server hands to other users, and `privateKey` (PKCS #8, encrypted with the vault key,
  additional data `brainspace-private-key`). The same file can also hold `verified`: the members the owner marked as
  verified, encrypted with the vault key (additional data `brainspace-verified`), as JSON
  `{ <name>: { publicKey, keyVersion, signature } }`, where `signature` is ECDSA P-256/SHA-256 (base64) with the
  owner's key pair over the text `brainspace-verify-v1\n<name>\n<publicKey>\n<keyVersion>`. A key or keyVersion that
  differs is not covered by the signature any more, so the app can tell the change.
- Every member of a document has their own copies of its keys. The owner's and their devices' are wrapped with the
  vault key (`BSK1`, as above). A copy for someone the document is shared with is `BSK3`: a public key made for this
  one wrapping (65 bytes), a 12-byte nonce, and the document key encrypted with AES-256-GCM under
  HKDF-SHA-256(ECDH(that key, the member's key), salt of 32 zero bytes, info `key|<doc>|<key id>` followed by the
  raw points of the key made for this wrapping and of the member's key), with `key|<doc>|<key id>` as additional
  data.
- **Document key ids** are 8 random bytes in hex; a blob names the id of the key it was sealed with (the 8 bytes after
  `BSE1`). The key to write with is the document's first in the list every device sees. When sharing ends, the owner
  makes a new key, gives the remaining members their copies (PUT `/docs/{doc}/keys/{id}` with one wrapped copy per
  member), and replaces the document's updates by a snapshot under it — so every stored ciphertext from then on names
  the new id, and the removed member, who has only the old keys, cannot open any of them.
- A key's short code, shown to compare before sharing, is the first 16 bytes of the SHA-256 of the public key, in hex,
  in groups of four (128 bits). As words to read out, it is the first 128 bits of that hash, 11 bits per word in the
  BIP39 English wordlist: eleven words.
- A device remembers the public key of each user it shared with. When the server later gives another key for that
  user, the device shows it before sharing again and does not use it to give that user a new key when sharing ends
  for someone else.
- **Members and invitations**: `PUT /docs/{doc}/members/{name}` with `{ role, keys }` makes a member at once (204);
  with `?invite=1` it invites (202) — the member is listed with state `invited` and gets no keys and no updates until
  they accept. `GET /docs/{doc}/members` lists them with `role` (`owner`, `write`, `read`) and `state` (`member`,
  `invited`); `DELETE` ends a share (or a leave). `GET /invitations` lists the decks offered to this user;
  `POST /invitations/{owner}/{doc}/accept` (409 when the user already has a deck of their own with the same
  contents) and `/decline` answer one. `PUT/DELETE/GET /users/me/blocked[/{name}]` block and unblock a user: to them,
  the account then answers like a name without one, and their open invitations to the blocker are removed.
  `POST /docs/{doc}/owner` with `{ name }` offers the deck to a member who can edit (409 otherwise); they become its
  owner when they accept the invitation with role `owner`.
- **Snapshots**: `PUT /docs/{doc}/snapshot?upto=n` with the header `X-Seq: n`, where `n` is the last update the app
  had read when it built the state; the body is a blob sealed as an update under the document's key. The server
  accepts it only when `X-Seq` covers everything (409 otherwise); the app then reads all the updates first and tries
  the snapshot again. Only the owner's snapshot is accepted. The app writes one when the server holds 100 updates of
  a document.
- **Events**: `POST /events/ticket` gives a one-time ticket; `GET /events?ticket=…` (server-sent events, without the
  Authorization header) then streams `event: doc` when a document may have something new, `event: invitations`, and
  `event: presence` with data `{"doc", "from", "data"}`.
- **Presence**: `POST /docs/{doc}/presence` carries a blob sealed like any other with the document's key, kind
  `presence` (additional data `presence|<doc>`) — the content is e.g. JSON `{ "card": <card uid> }`. The server
  passes it only to the document's other members, as the `presence` event above, where each opens `data` with the
  document key. Too often is answered 429 with `Retry-After`.
- **Write limits**: `POST /docs/{doc}/updates`, `PUT /docs/{doc}/media/{id}` and `POST /docs/{doc}/presence` answer
  429 with a `Retry-After` header when the member writes too often; the app waits that out per document. An update
  that cannot be applied is set aside by its number, and the owner can delete one update of a document
  (`DELETE /docs/{doc}/updates/{n}`; 409 when a snapshot already stands for it).
- **Images**: after decrypting, the app checks the content's SHA-256 against the hash the id promises; bytes that do
  not match are discarded (remembered per document), and the own copy is uploaded again under another id — each
  document key gives the image another id.
- Trusted to the server: who is a member, and the "read" role. Readers hold the same document keys as writers and
  updates are not signed, so a server that ignores the role could let a reader's changes through. The server also
  tells signed-in users whether a user name exists (`GET /users/<name>/key`).
