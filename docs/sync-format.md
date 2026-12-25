# BrainSpace sync targets

A sync target is a set of files in a folder (kept in sync by a cloud client) or on a WebDAV server. Devices exchange
changes only through these files. The code is in `src/sync/`: `files.ts` (the layout), `crypto.ts` (encryption),
`folder.ts` and `webdav.ts` (where the files are), `engine.ts` (what the files mean).

This document describes **format version 3**. Versions 1 (v0.3.0–v0.3.2) and 2 are still read: a target made by them is
rewritten to version 3 on the first sync of a newer app (see `format.json` below). An encrypted target then needs a
reader that knows format 3 — this app; an unencrypted one can still be used by a BrainSpace that knows format 2. A
BrainSpace that knows less refuses the target when it reads its `format.json`.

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
not arrived yet), and is finished with its sync password. Temporary files older than an hour are removed. On
Android, replacing one of these two files sets the old one aside as `.old-<name>` until the new one has its name; the
Android app puts it back when the app ended in between. iCloud
Drive leaves a hidden `.<name>.icloud` for a file it moved off a Mac: it counts as the file, which is read once
iCloud has brought it back.

A device with 50 updates of a document writes a snapshot and removes its own updates up to the snapshot's number, and
its snapshots below it. Files with a higher number stay, such as one of its own that has not arrived completely.
Readers remember per device the last update and the last snapshot they read. A file that cannot be read (still
arriving, damaged, changed) is skipped together with that device's later updates and tried again on the next sync.
The same goes for an update that is not there yet while a later one is: a device's updates are numbered without gaps
and read in that order, so none is left out when a cloud client delivers them out of order. A newer snapshot of that
device covers the gap.

## `format.json`

```json
{ "format": "brainspace-sync", "version": 3, "compatible": 3, "encryption": "aes-256-gcm" }
```

- `version`: the format version that last wrote the target. A target made with version 1 or 2 is rewritten to
  version 3 on the first sync of an app that knows version 3.
- `compatible`: the oldest format version that can use the target: 3 on an encrypted target, 2 on an unencrypted one.
  A BrainSpace older than that refuses it and asks to be updated ("This sync folder was made by a newer BrainSpace.
  Update BrainSpace to use it.") — that is how `readFormat` in `src/sync/files.ts` decides. An older device reads
  `format.json` when it connects to a target or is asked about one, so it refuses a target whose `compatible` is above
  its version. A device that is already connected does not read `format.json` again while it syncs, so it keeps
  syncing — the version bump protects devices that (re)connect, not ones that never look at `format.json` again.
- `encryption`: `none` or `aes-256-gcm`.

What version 2 adds over version 1: updates carry a `BSU1` author envelope (below) on **every** target, folder and
WebDAV included — in version 1 only a sync server had them. A version 1 reader cannot unwrap them: it fails to apply
the update, sets it aside, and still advances its cursor, so it would silently miss the edits in it. That is why a
version 2 target says `compatible: 2`: a version 1 device that reads `format.json` refuses the target instead.

What version 3 adds over version 2: on encrypted targets, updates and snapshots in a device's folder are `BSE2` blobs,
bound to their place (below). A version 2 reader cannot open them: it counts them as files that cannot be read and
waits for them, so it misses every later edit of that device. That is why an encrypted version 3 target says
`compatible: 3`. Unencrypted blobs did not change, so an unencrypted target stays at `compatible: 2`.

**Upgrading a shared target.** Before the first upgraded device syncs to a target that older devices also use, stop
sync on those devices (or disconnect the target there): a device that is already connected does not read `format.json`
again while it syncs, so it would keep syncing and miss edits — reconnecting does not help, because the refusal
happens only when `format.json` is read. A v0.3.x device sets the `BSU1` updates aside and misses the edits in them.
On an encrypted target, a version 2 device cannot open the new `BSE2` updates and snapshots at all, and no snapshot
covers that gap: it has to be updated before it syncs with the target again. On an unencrypted target, a version 2
device keeps working, and the gap of a v0.3.x device that stays connected is covered once a device with 50 updates of
a document has written a snapshot (old readers read unencrypted snapshots as they are); until then the edits it set
aside stay missing on that device.

## Documents

Updates and snapshots are [Yjs](https://yjs.dev) updates (`Y.encodeStateAsUpdate`, update format 1). Applying them
in any order, any number of times, gives the same document. In format version 2, what an update holds after
decrypting (or as it is, when unencrypted) can also be a `BSU1` envelope that names the author — the Yjs update is
inside it (see below); a plain Yjs update is one from format version 1, and is read as it is. Snapshots stay plain
Yjs updates.

- `d-<uid of a top-level deck>`: that deck with its subdecks and their cards. A deck document never holds progress
  or reviews — those are only in the `user` document. The folder or space a
  deck is in is in the `user` document, so a shared deck arrives without it.
  - `decks`: map of deck uid → map `name`, `parent` (uid or null), `description`, `icon`, `cover`, `dashboard`
    (JSON text or null), `config` (JSON text of the study options that differ from the defaults), `createdAt`.
  - `cards`: map of card uid → map `deck` (uid), `front`, `back`, `tags`, `variants` (the card's
    variants as a JSON array in a string, or null), `createdAt`.
  - `media`: map of image file name → SHA-256 of its content (hex).
  - `history/<card uid>`: an array (one per card, at the top of the document) of JSON texts, the card's recorded
    versions, at most 50: `{ by, at, front, back, tags, variants }`, where `by` is `user@device` on a server (just the
    device in a folder), and `at` is epoch milliseconds. Each device appends; versions two devices append while
    offline are both kept. Readers sort them by `at` and leave out entries that are not such an object. Written when
    an update that carries an author changes the card.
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

  - `files`: map of uid → map of a folder, note or file of the notes folder: `kind` (`folder`, `note` or `file`), `name`
    (with the extension), `parent` (the uid of its folder, `''` at the top). A note has `text`, a `Y.Text`; a file has
    `hash`, the SHA-256 of its content (hex), and its bytes are stored like an image of the `user` document, and may have
    `size`, their number, which is only used to tell how long a sync takes.
    `v/text/<device>` and `v/place/<device>` are `{ n, seen }`: how often that device changed the content, or the name
    or folder, of the entry, and the counts of all devices (`text/<device>` or `place/<device>` → `n`) it knew then.
    A device writes only its own. Entries without these fields were not changed since they were made.
  - `aliases`: map of uid → uid. When two devices made the same folder, or a file with the same content, at the same
    place, the one with the uid that sorts first stays; the other is removed and points to it here. The uid of a
    deleted note or file that a device brought back points to its new entry.
  - `deleted`: map of uid → the counts the deleting device knew of the entry. A device that knows a higher count has
    a change the deletion did not know, and brings the item back under a new uid.
  - `values`: map of key → JSON text. `place/<deck uid>`: the reference of the deck's folder. `limit/<folder>`,
    `favorite/<folder>`: the folder's daily limits, and that it is a favorite. `space/<folder>`: the page's `color`,
    `pattern`, `icon` and `groups` (`id`, `title`, `collapsed`, `modules`: the ids in order).
    `block/<folder>/<module id>`: one module, a deck as `deck` (its uid) and a path as `ref`. A module that no group
    lists goes at the end of the last group. `event/<id>`: a calendar event, its `space` a reference. `defaults`: the
    look of new spaces. `mark/<file>/<id>`: a highlight in a PDF.
  - `media`: map of image file name → SHA-256, for the images on the pages of spaces.

- `s-<uuid>`: a shared space, only on a sync server. It holds what a deck document holds, for every top-level deck in the
  space, and `files`, `aliases` and `values` as in the `user` document, limited to the space's folder. That folder has no
  entry of its own: `''` is the space's folder in `parent`, references and keys. Nothing in the folder `Private` at its
  top is in the document, and a value that points there is left out.
  - A deck has no `config`: study options stay with each member, in the map `options` of their `user` document (deck uid →
    JSON text).
  - `space`: map with `format`, the version of this layout (1).
  - `edits`: map of `<card uid>/<device>` → how often that device changed the card.
  - `gone`: map of a removed card's uid → the `edits` its remover had seen, `{ <device>: count }`; `deck/<deck uid>` for a
    deck that was deleted or moved out. A device whose own count is higher puts the card back.
  - What a member keeps after a space ended for them holds other people's content. The `user` document and the decks'
    documents that got it list the space in the map `released`: space document id → the folder's name in the `user`
    document (`true` once the user agreed to send it), → 1 in a deck's document. A document that lists a space the user
    has not agreed to is not written to a target without encryption. A deck that takes decks or cards of such a
    document takes over its list.
  - `activity`: map of `<first 8 characters of the writing device's id>/<number from 0 to 499>` → `{ t, s, b, d, a, k, u, n,
    f, c }`, what members did in the space. `t` is when it was last done, `s` when it began (missing: `t`), `b` the user
    name, `d` the first 8 characters of the device that wrote it last (missing: the one in the key), `a` the action
    (`added`, `edited`, `renamed`, `moved` or `deleted`), `k` the kind (`note`, `pdf`, `file`, `folder`, `deck`, `card` or
    `page`), `u` the uid of the entry or deck (`''` for the page of the space itself), `n` its name then, `f` its name
    before a rename, `c` how many (missing: 1). For cards `u` and `n` are the deck's, never what the card says.
    - A writer adds only what its own user changed on that device, in the transaction of the change. It adds nothing for
      received changes, repairs, conflict copies and the first upload, and nothing about `Private` or about places outside
      the space: an item that is moved there is `deleted`, one that comes from there is `added`.
    - What one user does to one item within 30 minutes of `s` is one entry; cards have one for each deck and action. Above
      500 entries the oldest are removed. A device uses its numbers again, so the number of keys stays small.
    - Readers leave out an entry with a wrong type, and one whose `t` is more than five minutes ahead of their clock. They
      take an item's name and place now from its uid. `b` is what the writer says; it is not signed.
    - The map does not raise `compatible`: an older app leaves it alone, and its changes have no entry.
    - Who joined or left is not in the document. Each device compares the server's member list with the one it knew.
  - In the `user` document, the map `activitySeen` says what the user has looked at: `<space document id>/<first 8 characters
    of the device's id>` → `{ t, d, m }`, the time of the visit, the newest `t` of each writing device in `activity` then, and
    the members then. A device writes only its own key; the newest of each counts. An entry that is newer than its writer's
    `d`, and is not the user's own, is new. The keys of a space are removed when it ends here.
  - A link to a PDF of the space in a card is `@<document id>/<path in the space>`.
  - In the `user` document, the value `shared/<document id>` is the uid of the folder the space is in, and a reference to
    something in a shared space is `<document id>:<reference>`. A deck is in the shared document or in its own, never in
    both; a device that finds it in both for two syncs in a row gives the own one a new uid (`<uid>-c2`). The own one
    keeps its uid when its document is shared on its own.
  - A deck or card that a member puts into a second shared document counts there only once the first one no longer has
    it. Each device remembers which shared document an entry belongs to; while two have it, the map `owners` of the
    `user` document names it (`decks/<uid>` or `cards/<uid>` → document id), so that all devices of a user agree. The
    entry in the other document is neither used nor removed. What a device remembers counts more than `owners`, and only
    a device that remembers writes there. One that finds an entry in two documents and cannot tell shows neither until
    another device of the user has said which one counts. When a space ends here, a copy stays of what was left out.

A **reference** names something in the notes folder: the uid of its entry, or, when it has none, the uid of the nearest
folder above it (nothing at the top), `/` and the rest of the path. `<folder>` and `<file>` in keys are always uids.

**Rules for the notes folder.** A client compares what it has with what it had after its last sync, and writes only
what changed here. It first reads the documents, then takes in its own changes, then sends. After reading, it repairs
what two devices can do together, always in the order of the uids so that every device does the same: a parent that is
missing or not a folder becomes the top, a circle of folders is cut, and two entries with one name (capitals do not
matter) become one or get a number. When the entry of an item here became another one that way and the contents differ
by now, the text or file here is kept as a conflict copy. When two devices changed a file, or the same passage of a note,
without knowing of each other (neither `seen` has the other's count), both versions are kept, one as a conflict copy.
A name with `/` or `\`, or that starts with a dot, is
ignored. A change beats a deletion that was made without knowing it, also a change that was taken in but not sent yet,
and what another device deleted goes to the Trash. A file's bytes are sent before the entry that names them.
What a device had after its last sync is saved together with its own changes, and again with each file it moves or
downloads, so an interrupted sync goes on from there.

Every document can also hold `meta`: a map with `compatible`, the lowest document format an app must know to write to
the document (a number; missing means 1). The format described here is 1. An app that finds a higher `compatible` in
the `user` document stops syncing with that target before it changes anything, and asks the user to update; in
another document it leaves out only that document, neither reads nor writes it, and names it. A
writer raises `compatible` only for a change that an app knowing the lower format would damage by writing, such as a
field whose meaning changes or a value older apps would overwrite with a wrong one. A new field that older apps
simply leave alone does not raise it. No version of BrainSpace writes `meta` yet.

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
- **Updates and snapshots in a device's folder** (format 3): `BSE2` in place of `BSE1`, with
  `<kind>|<doc>|<device>/<file>` as additional data, `<file>` being the blob's file name (`000000000007.yupd`,
  `snapshot-000000000050.ysnap`). Copied to another name, it does not decrypt. Once a device writes `BSE2` blobs, a
  `BSE1` blob of it can only be a copy, so `BSE1` blobs a device wrote before format 3 are read only where nothing
  shows that the device has moved on:
  - A reader takes the device's newest snapshot that opens, and a `BSE2` snapshot over any `BSE1` one. A `BSE1`
    snapshot is not taken when the newest update up to its number is `BSE2`, or once the reader has read a `BSE2`
    blob of that device; it then counts as a file that cannot be read. A `BSE1` snapshot that could be taken but lies
    below the one taken does not.
  - A reader does not read `BSE1` updates of a device after it has read a `BSE2` blob of that device.
  - A device counts its own files from the newest `BSE2` file that opens where it is. Without one, it counts from the
    newest `BSE1` file; a `BSE2` file that does not open never counts. So a copy under a huge number does not use up
    its numbers. A file in the place of one it writes next is never written over, as it may be one of its own that
    has not arrived completely: the device goes on under a new id, as when another installation uses its id.
  - A device that writes a snapshot may find one under that name already, when an earlier snapshot stopped before
    its updates were removed. It removes its updates for that file only when a reader would take it: it opens where
    it is, and it is `BSE2`, or the newest update up to its number, if there is one, is `BSE1`. Otherwise it removes
    nothing and goes on under a new id.
- **Image names**: HMAC-SHA-256 of the content's SHA-256 (hex text) under the document key, in hex.

Not hidden from whoever can read the target: the number of documents (top-level decks) and devices, the sizes of
files and when they are written.

Not protected:

- `format.json` is not authenticated. A device that joins a target which says `none` asks the user to agree to
  syncing without encryption; devices already connected keep their keys.
- Completeness and freshness. Blobs in a device's folder are bound to their place since format 3, but nothing
  records how many files there should be. Until a device has written its first `BSE2` blob, and for a `BSE1` snapshot
  of a device whose folder holds no `BSE2` snapshot and no `BSE2` update up to its number, copies of its older `BSE1` blobs
  can still be put under other numbers. Whoever can change the files cannot read or alter an update, but
  can hold back the newest files or put back an older snapshot, and no device notices. A signed list of the last
  number per device would close this; no format version has one.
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
  differs is not covered by the signature any more, so the app can tell the change. `owners`, encrypted the same way
  (additional data `brainspace-owners`), is JSON `{ <doc>: <public key> }`: whose keys the user takes for each shared
  space they joined, so that their other devices know it too.
- Every member of a document has their own copies of its keys. The owner's and their devices' are wrapped with the
  vault key (`BSK1`, as above). A copy for someone the document is shared with is `BSK3`: a public key made for this
  one wrapping (65 bytes), a 12-byte nonce, and the document key encrypted with AES-256-GCM under
  HKDF-SHA-256(ECDH(that key, the member's key), salt of 32 zero bytes, info `key|<doc>|<key id>` followed by the
  raw points of the key made for this wrapping and of the member's key), with `key|<doc>|<key id>` as additional
  data.
- **The nonce of a `BSK3` copy says who made it.** It is the first 12 bytes of HMAC-SHA-256 over `key|<doc>|<key id>`,
  the point made for this wrapping and the document key, under HKDF-SHA-256(ECDH(the sender's key, the member's key),
  salt of 32 zero bytes, info `brainspace-key-sender` followed by the raw points of the sender's and the member's key).
  Only the two of them can make it. The key the copy is encrypted with is used once, so the nonce need not be random,
  and apps from before open the copy as any other. Copies those apps made have a random nonce and prove nothing.
- **Which keys count.** A key is *proven* when this user's vault key opens it (`BSK1`), or when its nonce is right for
  the owner's public key as this device knows it: from the sealed part of the link, from the vault (`owners`), from a
  key the user compared or was given on accepting an invitation, or, for a deck, from the first time this device saw
  it shared.

  | Document | Reads with | Writes with |
  | --- | --- | --- |
  | `user`, a shared space the user owns | the user's own copies (`BSK1`) | the same |
  | a shared space someone else owns | proven keys | proven keys |
  | a deck the user owns | the user's own copies, and keys this device used before | the same |
  | a deck someone else owns | every key | proven keys; without one, the key this device wrote with before, or the first listed |

  A device remembers for each document which key it writes with and which ones came before. It moves on only to a proven
  key that it has not seen yet and that is listed first, and never back to an older one. When no key it may write with
  is listed, it sends nothing for that document and says so. An owner's app stores its own copies (`BSK1`) of the keys of
  a deck it took over. Decks owned when an app with these rules first syncs keep the keys listed then.
- **Document key ids** are 8 random bytes in hex; a blob names the id of the key it was sealed with (the 8 bytes after
  `BSE1`). The key to write with is the document's first proven one in the list every device sees. When sharing ends, the owner
  makes a new key, gives the remaining members their copies (PUT `/docs/{doc}/keys/{id}` with one wrapped copy per
  member), and replaces the document's updates by a snapshot under it — so every stored ciphertext from then on names
  the new id, and the removed member, who has only the old keys, cannot open any of them. The exception is an update a
  member's device wrote under the old key before it read the new key list, which the removed member can still open
  (the write fence for that is [BrainSpace-Server#61](https://github.com/BrainSpace-app/BrainSpace-Server/issues/61),
  see "Not protected" below). Images uploaded before the removal are rewritten only on a server that can delete
  media (feature `media-delete`): the rekey then re-uploads every image the document refers to under the new key
  and deletes the blobs under the old key's ids (`DELETE /docs/{doc}/media/{id}`, the owner only, 204 also when the
  image is not there). On an older server an image found under any of the document's known keys counts as uploaded,
  so they stay sealed under the old key until they are uploaded again under the new one — until then, whether the
  removed member can still fetch them relies on the server's membership check (server-side rejection of old-key
  access is tracked in the same issue). All the copies are made
  before the member is removed (`DELETE /docs/{doc}/members/{name}`), so a key that cannot be looked up or checked
  stops the removal before anything changed. The other members' devices read the document's key list again once per
  sync before they first write to it, and from then on write with the new key.
- **An unfinished rekey is retried, not dropped.** The removing app keeps one "rekey pending" entry per document in
  its settings from when the removal starts, and clears it only after the new key, all wrapped copies and the
  snapshot under the new key are uploaded — and, on a server with `media-delete`, the images re-uploaded under the
  new key and their blobs under the old key's ids deleted. On every start and every sync the pending rekeys are retried before
  anything is written to those documents (they are not written to while a rekey is pending), and the share dialog
  offers to finish one ("Removal of X not finished") even though the member is no longer listed. A crash after the
  member DELETE therefore cannot leave the remaining members without the new key, or the stored updates readable
  under the old one.
- A key's short code, shown to compare before sharing, is the first 16 bytes of the SHA-256 of the public key, in hex,
  in groups of four (128 bits). As words to read out, it is the first 121 bits of that hash, 11 bits per word in the
  BIP39 English wordlist: eleven words (the remaining 7 bits of the 16 bytes are not shown as words).
- Marking a member as verified carries the short code of the key the dialog showed; the app refuses when the server's
  key for them does not have that code, or differs from the key the device remembered for them.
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
  429 with a `Retry-After` header (seconds, or an HTTP date; 60 seconds when it is neither) when the member writes too
  often; the app waits that out per document. Each batch of updates a target took counts as sent at once, so a 429
  for a later batch does not send an earlier one again. An update
  that cannot be applied is set aside by its number, and the owner can delete one update of a document
  (`DELETE /docs/{doc}/updates/{n}`; 409 when a snapshot already stands for it).
- **Images**: after decrypting, the app checks the content's SHA-256 against the hash the id promises; bytes that do
  not match are discarded (remembered per document), and the own copy is uploaded again under another id — each
  document key gives the image another id. With feature `media-delete` the owner can also delete one image of a
  document (`DELETE /docs/{doc}/media/{id}`; 204 when it is not there, 403 for a non-owner), which a rekey uses to
  drop the blobs under the old key's ids.
- **Member proofs** (feature `member-proof`, shared spaces only): base64url of HMAC-SHA-256 over
  `brainspace-member\n<doc>\n<public key, base64>\n<user name>`, under HKDF-SHA-256(the document key, salt `<doc>`, info
  `brainspace-member-proof`). A joining app sends it as `memberProof`, made with the newest key in the link; the owner's
  app stores one with `PUT /docs/{doc}/members/{name}/proof` for those it added and, after a new key, for everyone who
  got it. `GET /docs/{doc}/members` returns `proof` to the owner. The owner's app gives a new key only to a member whose
  proof is right under the newest key, or whom this device confirmed under it. A pinned or verified key alone is not
  enough: it says who someone is, not that they still belong to the space.
- **Presence**, as the app reads it: the document and the sender (`from`) are the server's; of the opened content only
  `card`, `here` and `on` are used. In a shared space the content is `{ "here": true, "on": <uid> }`: the member has the space
  open, and works on the note, file or deck with that uid. `on` is missing when nothing is open, or when it is in `Private`
  or outside the space. Both count for 60 seconds. An uid that is not in the space here is not shown.
- Decks other users shared with this user are kept out of an unencrypted cloud target. The app keeps their ids in its
  settings, also after the server is disconnected; a deck leaves that list only when the server lists this user as
  its owner (e.g. after leaving the deck, which makes the copy the user's own).
- Requests to the server follow no redirects, so tokens and passwords go only to the configured address.

### Trusted to the server

What the encryption does not protect against a server that cannot be trusted:

- Who is a member, and the "read" role. Readers hold the same document keys as writers and updates are not signed,
  so a server that ignores the role could let a reader's changes through. The server also tells signed-in users
  whether a user name exists (`GET /users/<name>/key`). In a shared space a member the server made up gets no keys; for
  a deck shared on its own, the owner's app gives the next key, when it removes someone, to every listed member, and
  notices only a public key that changed.
- **The first contact by name.** Someone who accepts an invitation takes the owner's public key as the server gives it,
  unless they know it already. A server could therefore create an invitation "from Ada" that carries document keys it
  knows, and read what the recipient then writes there. The same holds for the first time a device sees a deck that was
  shared before keys named their sender. Wrapped deck names name no sender at all. A link to a shared space has none of
  this: the owner's key is in its sealed part.
- **Decks others own are read with every key**, for the copies older apps make. The server could put a key into such a
  deck, or claim that someone else owns one of the user's decks, and add cards to it. Nothing is written with that key.
- **What is missing or old.** The server can hold back changes, keys and members. A device that never saw a document
  before cannot tell that the server lists an older key first, or leaves out the newest one.
- **"Edited by" is claimed by the writer.** The author in a `BSU1` envelope (and so `by` in a card's history and the
  names in `conflicts`) is what the writing member's app put there. A member can name another member; it tells which
  app sent a change only when every member's app is honest.
- **One key for two uses.** The user's P-256 key pair is used for ECDH (wrapping keys for them) and, imported again
  as ECDSA, to sign the verified records. No practical attack on this is known for P-256, but using one key for two
  algorithms is advised against; a separate signing key in the vault would avoid it.
- Removing a member is not fenced on the server: a member's device that wrote under the old key before it read the
  new key list can still have its update stored under the old key, which the removed member can open. The server-side
  write fence for this is tracked in
  [BrainSpace-Server#61](https://github.com/BrainSpace-app/BrainSpace-Server/issues/61); the app side (retrying an
  unfinished rekey before writing to the document, see above) is part of this format version.

Signing invitations and updates with the sender's key would close the points about roles, decks and authors; it is not
part of this format version.

## Writing a client

What another app, such as the mobile app, has to do to sync with a BrainSpace sync server alongside the desktop app.
The sections above give the bytes; this one gives the order and the rules. `src/sync/` is the reference: it uses
only `fetch`, WebCrypto, Yjs and `hash-wasm`.

### Steps

1. **Info.** `GET /api/v1/info` must answer `name: "brainspace-sync"` and `api: 1`. Refuse a server that lacks a
   feature the client needs (the desktop app's list is `REQUIRED_FEATURES` in `src/sync/server.ts`).
2. **Sign in.** OAuth 2.0 authorization code with PKCE (`S256`) at `/authorize`, client id `brainspace`, redirecting
   to `http://127.0.0.1:<port>/callback` or to the app's own scheme. Send `login_hint` when signing in to a known
   account. Exchange the code at `POST /token` (form-encoded, with `device_name`). The access token lasts an hour.
3. **Keys.** `GET /api/v1/keys` gives `keys.json` with the key pair. Open the vault key with the sync password or the
   recovery key. On the account's first device, create it and `PUT` it without `If-Match`. Replacing existing keys needs
   `If-Match` with their ETag. On a 412 another device was faster: read again. `GET /docs/{doc}/keys` gives this user's wrapped copies of a document's keys (`BSK1` or `BSK3`). See "Which keys count" for the ones to use.
4. **List.** `GET /docs` gives each document with this user's `role` (`owner`, `write`, `read`).
5. **Pull.** For each listed document, and for `user`, read `GET /docs/{doc}/updates?after=<cursor>` until
   `X-More` is gone. Open each blob, unwrap a `BSU1` envelope, and apply the Yjs update. Stop at a blob that does not
   open, so the cursor stays before it and it is tried again. A 404 for a document read before means it is no longer
   shared with this user, and the copy here becomes their own.
6. **Check the format.** If a document's `meta.compatible` is above the format the client knows, stop before writing
   anything to the database, moving a cursor or pushing (see "Documents").
7. **Apply.** Write what changed into the local database, then repair the tree (name clashes, cycles, cards without
   a deck) as described under "Documents". The repairs are changes like any other.
8. **Write.** Put local changes into the documents, then save the database rows, the documents and the cursors in one
   transaction.
9. **Push.** `POST /docs/{doc}/updates` with each update sealed (kind `update`) in a `BSU1` envelope. Keep an update
   pending until the server answered 200. Before the first write to a document in a sync, read its key list again
   and write with its first proven key.
10. **Snapshot.** The owner replaces a document's updates once the server holds 100 (`X-Update-Count`):
    `PUT /docs/{doc}/snapshot?upto=n` with `X-Seq: n`. On a 409, read everything, then try again.
11. **Images.** `POST /docs/{doc}/media/query` with the ids, then `PUT` or `GET /docs/{doc}/media/{id}`. Check the
    SHA-256 after decrypting.
12. **Events.** `POST /events/ticket`, then `GET /events?ticket=…` without the Authorization header. Sync on `doc`
    and whenever a stream opens. Open a new stream with a new ticket when it breaks, or when 60 seconds pass without
    data (the server pings every 25 seconds). Poll every few minutes as well.

### Rules

- Fields of decks and cards are plain values in `Y.Map`s, set one field at a time. Never replace a whole entry, so
  fields this client does not know stay as they are. Never use `Y.Text` for them.
- Progress goes only under `<card uid>/<this device>`, with `at` set to `max(now, newest at of the card + 1)`, and
  written within seconds of the change, also offline. The device id is random per installation.
- Reviews are only added, or removed when an answer is undone. Progress and reviews never go into a deck document.
- When a card's content changes, append a version to `history/<card uid>` (at most 50), and remove the card from
  `conflicts`.
- Do not write to a document whose role is `read`, or to one whose rekey after a removal has not finished. Keep its
  local changes pending.
- A 429 is waited out per document (`Retry-After`). What waits stays pending.
- On a 401, renew the tokens once and repeat the request. A refresh token works once, and once more within 30 seconds
  for an answer that got lost. Share one renewal among requests made at the same time. A 400 from `/token` means the
  device is signed out: sign in again and replace only the tokens, keeping the vault key, the cursors and the pending
  changes.
- Follow no redirects (`redirect: "error"`), so tokens and passwords go only to the configured address.
