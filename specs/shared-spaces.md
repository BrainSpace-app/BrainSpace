# Shared spaces

Builds on the sync of folders, spaces, notes and files (`specs/sync.md`, #311) and on the sync server
(`specs/sync-server.md`). It needs a server with the features `shared-spaces` and `share-links`
(BrainSpace-Server, `openapi.yaml`).

## Goal

People who use the same sync server work in one space together: whoever has the link joins, everyone puts decks, notes,
PDFs and files into it, everything reaches everyone, each person learns the cards for themselves, and what a person puts
under **Private** stays with them. Everyone sees who is in the space.

## How it works

- A shared space **is a normal space**: a folder with a page (`spaces`), decks (`deckFolders`), notes, PDFs and files.
  Every view, widget and command for spaces works in it unchanged.
- It has one document on the server, `s-<uuid>`, with one key and one list of members. The document holds what a deck
  document holds (`decks`, `cards`, `media`, `history/…`, `conflicts`) for **every deck in the space**, and what the
  `user` document holds for the notes folder (`files`, `values`, `aliases`), limited to the space's folder. The space's
  own folder is the root of `files` (uid `''`), so each member can keep the folder where they like and name it as they like.
- The setting `sharedSpaces` maps the document to the folder on this device: `{ "s-…": "Uni/Algebra" }`.
- **Personal and never in the document:** learning progress, reviews, bookmarks and suspended cards (`user` document, as
  for shared decks), `folderLimits`, `favoriteSpaces`, `spaceDefaults`, `spaceResume`, whether a group or widget is folded.
- **Private:** everything in the folder `Private` directly inside the shared space, on disk and for decks, belongs to
  the member alone. It is in the member's `user` document (and in `d-…` documents for decks), so it reaches their own
  devices only. The rule goes by the place alone (`isPrivatePath`), so it also holds for files moved in Finder.
- The `user` document leaves out what is shared, and keeps for each shared space where its folder is (`shared/<doc>`).
- A deck is in exactly one document: that of the shared space it is in, else its own `d-…`. Moving a deck, note or file
  into the space shares it; moving it out or into `Private` removes it for the others and keeps it for whoever moved it.
- An app that does not know `s-…` documents ignores them. The mobile app shows the decks of shared spaces and studies
  them; it has no folders yet.

## Rules that protect data

- Leaving, being removed, or a document that is gone leaves the folder and all it holds on the device as an ordinary space.
- Only a member who may write changes the document. What a reader changes stays on their device, and the app says so.
- Disconnecting the server, an unreachable server or a missing notes folder deletes nothing.
- What another member deletes goes to the Trash here. A change beats a deletion, as in `specs/sync.md`.
- A shared space cannot be inside another one, and a space with a deck that is shared on its own is not shared until
  that sharing ended. The app names the deck.
- A joined space never takes over an existing folder: it gets a free name.
- Documents of other people are kept out of unencrypted cloud storage (`othersDocs`).
- When the owner ends the sharing, the document on the server is deleted (feature `doc-delete`), but only after the
  owner's app had all of it, files and images included, put it into the owner's own documents and sent those. Until then,
  and when something of it is missing on that device, it stays on the server. The other devices of the owner, and
  members, find it gone and keep an ordinary space.

## Who gets the keys

Whoever runs the server can add members and keys to its database. The apps do not trust it with either:

- **New keys go only to people who were let in.** Joining through a link, the app sends a proof made with the space's
  newest key over the space, the account's name and its public key; the server stores it (feature `member-proof`) and
  cannot make one. The owner's app gives a new key to a member with a right proof, or whom it added or confirmed itself. It
  renews the proofs after each new key, so a removed person, who knows the older ones, cannot be let in again, and the
  owner's other devices know the members too.
- Any other member gets no keys. The owner sees them as not confirmed (`unconfirmed` in `SharedSpaceMember`). **Compare
  words…** and **They match** confirms them and gives them the newest key; else the owner removes them. On a server
  without `member-proof`, everyone who joined through a link is shown like this until then; they read the space with the
  keys from the link.
- A member and whoever runs the server can still let someone in together, as long as the member is in the space: the
  proof they make is a right one. That person is in the list of members, so the owner should look at it when removing
  someone.
- **A member takes new keys only from the owner.** The sealed part of a link holds the owner's public key, and each copy
  of a key proves that its owner made it. The owner's own devices take only keys wrapped with their vault key.
- The formats, and what remains to be trusted to the server, are in `docs/sync-format.md`.

## Links

A link is `https://<server>/join/<id>#<secret>`. `id` is 32 hexadecimal characters, `secret` 32 random bytes in base64url.
The part after `#` is never sent to a server by a browser or the app. With HKDF-SHA-256 (input `secret`, salt the
UTF-8 bytes of `id`, 32 bytes):

- `proof`: info `brainspace-link-proof`, sent as base64url. The server keeps only its SHA-256.
- `key`: info `brainspace-link-key`. AES-256-GCM with it seals `{ "name": …, "keys": [{ "id": …, "key": base64 }],
  "owner": base64 }`, the newest key first and `owner` the owner's public key, a 12 byte nonce before the ciphertext, with the additional data `brainspace-link\n<doc>\n<id>`.

Server API, under `/api/v1`, all with a signed-in account:

| Request | Who | What |
| --- | --- | --- |
| `PUT /docs/{doc}/links/{id}` | owner | `{ role: "read" or "write", proofHash: hex SHA-256 of the proof's text, data: base64, expiresAt: ISO date or null, uses: number or null }` → 201; 409 when the id exists |
| `GET /docs/{doc}/links` | owner | `[{ id, role, createdAt, expiresAt, usesLeft }]` |
| `DELETE /docs/{doc}/links/{id}` | owner | 204 |
| `GET /links/{id}` with the header `X-Link-Proof` | anyone signed in | `{ doc, owner, role, expiresAt, data, member: boolean }` |
| `POST /links/{id}/join` | anyone signed in | `{ proof, keys: [{ id, wrapped: base64 }], memberProof }`, the keys wrapped by the app for its own account → 200 `{ doc, owner, role }` |
| `PUT /docs/{doc}/members/{name}/proof` | owner | `{ proof }` → 204; `GET /docs/{doc}/members` returns it to the owner |
| `DELETE /docs/{doc}` | owner of an `s-` document | 204; updates, files, keys, links and members are gone |

- An unknown, expired, used up or revoked link and a wrong proof all answer 404 with the same body, and count against a limit.
- Joining is one transaction: the membership, the keys and the count of uses. It answers 409 when the newest key of the
  document is not among `keys`; the app then reads the link again. A member who joins again keeps their role and uses nothing up.
- Joining tells the members through the event stream, like an accepted invitation. It is in the audit log.
- Someone the owner blocked, or who blocked the owner, gets the 404.
- Removing a member deletes all links of the document in the same transaction, because the removed person knows them.
- `GET /join/{id}` is a page for people who open the link in a browser: what to install and enter, with this server's
  address, and how to get an account on this server. It never reads the part after `#` on the server.
- Documents named `s-<uuid>` are accepted everywhere `d-<uuid>` is.

The address of a link stays on the device that made it, stored like the sign-in. Other devices of the owner list the
link without it.

## Who is there

`GET /docs/{doc}/members` lists the members. While a shared space is open and the window is visible, the app sends
presence (`{ "here": true }`, sealed as today) at once and every 30 seconds; a member seen in the last 60 seconds counts as here.

## Only what is needed

- The window tells which shared spaces it shows (`sharedSpaces:open`), also from **Only for me** and beside another page,
  and that none is open once it has been hidden for a minute. The server pushes updates of these spaces only.
- An opened space is read at once. The others are read when the app starts. Changes made here are always sent.
- With the socket (server feature `socket`) nothing is asked regularly, except that everything is read again once an hour,
  counted from the last time everything was read. What the server tells of is
  synced after 50 ms. While a space is open, changed cards are looked for twice a second and its folder is watched.
- The members are read again only when the server says that they changed.
- The app numbers each list of open spaces it sends, and waits for the answer with that number before it reads them. An
  upload names the app's socket (`X-Socket`), so only that connection is not told of it.
- Without the socket (an older server, or a proxy that blocks it) every space is asked for with each sync, also the closed
  ones. An app whose window never told (mobile) follows all of its spaces.

## Activity

Members see who worked on what and when. The types and the calls are in `src/shared/spaceActivity.ts`.

- The app of whoever changes something writes the entry into the map `activity` of the shared document, in the same
  transaction as the change. So it is encrypted like the rest, reaches everyone, and new members see what was before.
- An entry has the time, the user name, the action, the kind and the uid of the item, its name at that time, and a count.
  Entries of one person on one item within 30 minutes become one. Many cards added to a deck are one entry with a count.
- At most 500 entries per space stay; the oldest go first. Entries another member broke are skipped, not shown.
- **Never in it:** anything in **Only for me**, learning progress, reviews, bookmarks, limits, or what a card or note says.
- `by` is what the writing member's app claims, as with "Edited by" today. The help says so.
- A reader writes nothing, so has no entries. Joining and leaving comes from the member list as each device sees it.
- What is new since the last visit is kept per person, in the `user` document, so all devices of a person agree.
- **Working on:** presence says which item of the space someone has open, as its uid. It is forgotten after 60 seconds.
  An item in **Only for me** or outside the space is never named. An older app ignores it.

## Writing a note together

While two or more members have the same note open, their apps send each other the typing at once. The code is in
`src/sync/liveNote.ts` (one note), `src/sync/liveNotes.ts` (sessions, sending, files) and `src/renderer/src/liveNote.ts`
(the editor). It is loaded only when someone else has the note open.

- It starts when presence says that another member has the note open, and ends when the note is closed, deleted or no
  longer shared. The server needs only `presence`.
- Each app has a copy of the shared document. Typing changes the note's `Y.Text` in the copy. The updates go to the others
  in the field `live` of the encrypted presence message, at most one every 0.6 seconds per space, or every 0.15 seconds over the
  socket until about 80 went out in a row (the server allows 120 at once and 120 a minute) and 4 KB each. Longer ones go in up to 16 parts; what is longer still waits for the sync.
- Messages can get lost. Every 10 seconds each app says what it has, and the others send what is missing.
- Before a sync reads the files, the copy goes into the shared document. These are the same changes the others already
  have, so nothing is in the text twice. The sync stays what counts: without live messages everything still arrives.
- A file that holds a text the copy once had is not an edit. Any other text is merged as an edit from another program.
- Updates from someone who may only read are dropped. An update that changes anything but the note's text ends the live
  session and does not reach the shared document.
- Only the app of whoever types saves the file and writes the activity.
- A note with Windows line ends is not live.

## Progress of a sync

`SyncStatus.server.progress` and `SyncStatus.cloud.progress` (`SyncProgress`, or null) tell how far a running sync is, in
bytes. It is set only once a sync has run for more than 2 seconds. `remainingMs` is null until there is enough to tell.
The sidebar shows it next to the state of the sync.

## Acceptance criteria

- [ ] **Share space…** in a space's menu shares it. The dialog shows the link, the members and their roles.
- [ ] A link can be for reading or editing, can expire and can have a number of uses. It can be copied and revoked.
- [ ] **Join a shared space…** takes a link. Without a connection to that server the app says what to enter and leads there.
- [ ] Files, notes, PDFs with their highlights, decks, cards with images, the page and nested spaces reach every member.
- [ ] Each member's progress stays theirs, also after others edit, move or delete cards.
- [ ] **Private** is shown as **Only for me**; items move between it and the space from their menu.
- [ ] The space shows its members, and who is here now. The sidebar and **All spaces** mark shared spaces.
- [ ] Roles, removing, leaving, a rekey after removing and an unreachable server follow the rules above.
- [ ] `docs/help/shared-spaces.md` says step by step what to enter where, for whoever runs the server, whoever shares and
      whoever joins. The server's `docs/self-hosting.md` says what to set.
- [ ] A member or a key that the server made up gets nothing: no key goes to that member, nothing is written with that key.
- [ ] Ending a space frees the owner's storage on the server.
- [ ] A space shows who changed what and when, what is new since the last visit, and who is working on what now.
- [ ] Two members who have the same note open see each other's typing and cursors, and the sync adds nothing twice.
- [ ] A sync that takes longer shows how far it is and about how long it still takes.
- [ ] Tests with two and three devices, with random changes, and against the real server.
- [ ] `pnpm typecheck`, `pnpm lint` and `pnpm test` pass.

## Out of scope

- Folders, notes and files of shared spaces in the mobile app.
- Live cursors between two devices of one person: the server passes presence on to other members only.
- Members on different servers, and joining without an account.
