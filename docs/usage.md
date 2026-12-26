# Using BrainSpace


## Studying and editing

Decks with per-deck options (daily limits, learning steps, FSRS or SM-2, desired retention), study with
keyboard shortcuts (space, 1-4, Z to undo), add/edit/delete/suspend/reset cards, tags, search, statistics,
CSV/TSV import and export (there is no save dialog in Electrobun: exports ask for a folder, save there under a
free name and show the file), Anki `.apkg` import (including images, the learning progress and the review history; large packages show a progress bar), and database backup.

Card types (`src/shared/cardTypes.ts`): besides its front and back, a card can have variants: multiple choice,
true/false, matching, cloze (gaps written `{{answer}}`), ordering, typed answer and reversed (the back is asked, the front is the answer). They are edited in the card
editor and in Add cards (Advanced), by hand or with "Suggest with AI"; with "Automatically add other card types" switched on in Add
cards, AI makes them for each card added, to review afterwards if you like. Through MCP, `add_cards` and
`update_card` and `update_cards` take `variants`. The MCP server's instructions explain to the AI why card types
help, which type suits which knowledge, how to add them through the tools, and whether the learner has them switched
on. A card keeps one schedule: while studying it is shown at random as the basic card or as one of its
variants, among the types enabled in Settings › Card types. There the whole feature can be switched off (cards are
then studied as front and back, and the editors and the PDF quiz hide card types), AI can make card types for every
card added, and an AI plug-in, when one is installed, makes them. BrainSpace checks the answer and suggests a rating, which
Enter accepts: one button rates the card that way and goes on (the keys 1–4, or "Other rating", pick another). Typed answers that match apart from case, accents or a typo count as right; otherwise an AI plug-in judges
them when "AI checks typed answers" is on. Deck files carry the card types, CSV exports them as JSON in a
`types` column (only when there are some), and the Anki import turns cloze notes into cards with a cloze type. The
PDF study sheet prints question and answer by default; "Quiz to tick" prints cards with other types as tasks to tick,
match, number or fill in, with the answers below or at the end. The voice dialog mode keeps using front and back.

"Print as PDF…" (in a deck's ⋯ menu, its right-click menu, or File › ⌘P) saves the deck with its subdecks as a
study sheet: a cover page with the topics, then every card with its answer below it or, to test yourself, the
answers at the end of each topic. The sheet is the app's own page, saved with its styles; images are scaled down to
print size and put into the page first (`src/renderer/src/components/PrintDialog.tsx`, `print.css`). Electrobun
cannot print by itself, so no PDF library is involved: on macOS a small Swift program (`native/pdf/`) prints the
page with WebKit into an A4 PDF and adds the footer with the page numbers; on Windows and Linux a Chromium browser
does it headless (Edge, which every Windows has, or Chrome, Chromium, Edge or Brave on Linux;
`BRAINSPACE_CHROMIUM=/path/to/browser` names another), with the footer from the page's `@page` rule. Where there
is none, the page opens in the default browser to be printed there. A progress bar shows the steps, as when
importing a package.

A bar at the top shows where you are (All decks › … › deck) and has back and forward (⌘[ ⌘]) and a button to hide the sidebar (⌘\\). The sidebar's edge can be dragged to change its width. Search (⌘K, or Search in the sidebar) opens a dialog that finds decks, spaces, folders, notes, PDFs and cards. The sidebar is a deck navigator: decks fold open, + adds a deck, and
dragging a deck onto another nests it (onto "All decks" makes it top-level). The All decks page starts with the decks studied last (the deck studying was started in, so a parent deck stands
for its subdecks), to jump back in. Each deck opens a dashboard with
its progress, today's counts, statistics, subdecks and cards, plus buttons to study and add cards. A deck can
have a description, an emoji icon and a background image for its dashboard (click the deck's icon); photos are scaled down to 2600 pixels wide when chosen. Dashboard sections (today,
progress, activity heatmap, subdecks, statistics, cards) can be folded. The pencil button (or ⋯ › Edit dashboard)
starts an edit mode: blocks sit on a grid of four columns, are dragged into place and set to ¼, ½, ¾ or full width,
taken off and added back, and text blocks (written with the card editor) and image blocks can be placed anywhere.
The description is the "About" block. A deck edited this way keeps its own layout (stored with the deck); the
others, and All decks, use the default one. The activity
heatmap shows a year of study days with the daily average, share of days learned and streaks; answer times are
recorded from this version on. Importing an Anki package again gives cards that were imported before, and never studied here, their Anki progress. Settings has the theme,
a background tint, the accent color, the layout (sidebar side and width, content width, subdecks as tiles or a
list, density), whether animations play (**Animations: Off** turns them off; **Like the system** follows the system’s
Reduce motion setting), and import, export and backup.

Decks nest to any depth, e.g. degree › semester › subject. Studying, browsing, counting or exporting a deck
includes its subdecks. As in Anki, a full deck name is written `Parent::Child`: import and export
use it, and typing `Semester 1::Math` as a new deck name creates both levels. Databases from before subdecks
existed are upgraded: deck names containing `::` (from earlier Anki imports) become real subdecks.

The dialog mode is a plug-in (`plugins/dialog/`, see its README, `docs/plugins.md` and `specs/plugins.md`); without it nothing of it
appears in the app. Build it with `pnpm plugins:build` (→ `build/plugins/dialog.bsplugin`) and install it in the plug-in
manager, or put the folder from `node plugins/dialog/build.mjs data/plugins/dialog` into `pnpm dev`'s data folder.
With it, "Talk" on a deck quizzes you by voice: an OpenAI model (default `gpt-5.4-nano`) words
each due card as a spoken question, a voice reads it (OpenAI's `gpt-4o-mini-tts` by default; or the macOS system
voice through `say`, which can be a Siri voice; or the plain macOS voices), macOS speech recognition listens to your answer, and
the model grades it, says what was missing, and the card is scheduled with that grade (which the buttons can change).
The model sees the session's last cards (questions, answers, grades), so each question leads on from the one before.
Say "repeat" or "stop", or type the answer instead. Images on the front show while it asks, and the card with its
images shows after each answer. When the back has an image, the question asks you to describe it; the model only sees
images if "Card images" is on in Settings, otherwise you grade yourself (say again, hard, good or easy, or click). Each deck can have its own language, chosen in the dialog; its
subdecks use it too. The API key is entered in Settings › Dialog mode, kept in the system's keychain (as the sync's keys below); where the keychain cannot keep it, you get an error and it is not saved. A key saved by an older version stays in the plug-in's own settings file, which only your user account can read on macOS and Linux, until it is moved to the keychain. It has a name the window never
receives, and is only used by the plug-in's script (`plugins/dialog/src/controller.ts`). The speech recognition is a small Swift
program (`plugins/dialog/native/speech/`), compiled by the plug-in's build on macOS (Xcode command line tools) and
shipped inside the plug-in. macOS asks once for the microphone and speech recognition, for "BrainSpace Speech".

An MCP server ([Model Context Protocol](https://modelcontextprotocol.io)) lets AI assistants such as Claude
work with your cards: list decks, search, add and edit cards, suspend or delete them (with undo), read
statistics, and study (next card, answer). Assistants are told how cards can be designed (headings, highlights,
colors, tables, foldable hints, formulas, code) and can shape whole decks (`create_deck`, `get_deck`, `update_deck` for name, place in the tree, description, icon,
background and study options, `move_cards`) and put images on cards: `add_image` stores a picture from a web
address, a file on the Mac or base64, and returns the `<img>` to use. It is off until switched on in Settings, listens only on
`127.0.0.1` while the app runs, and needs a bearer token; Settings shows the setup for Claude Code, Claude
Desktop and other clients. Changes made through it show in the window right away, with a note at the bottom that
says what changed ("Through MCP: Changed 12 cards") and an Undo where it can be undone; a burst of changes makes one
note. Many cards are changed in one call with `update_cards`, and their tags with `tag_cards`. To improve decks,
`similar_cards` finds related cards (in other decks too) by their words, `find_duplicates` cards that say almost the
same, `problem_cards` the ones forgotten most and `card_history` a card's answers; `get_card` reads one card. Results
come as text and as structured content. For clients that use them, the decks are also resources
(`brainspace://decks`, `brainspace://deck/{id}` with the cards), and there are prompts to improve a deck, to be
quizzed on one and to make cards from a text. See `src/main/mcp.ts` and `src/main/similar.ts`.

Card fields use a [Lexical](https://lexical.dev/) rich text editor. Its toolbar groups the formatting in menus:
paragraph style (text, heading, subheading, quote), bold, italic and underline, more (strikethrough, highlight,
subscript, superscript), text and background colors, lists, alignment, and insert (tables, formulas, code blocks,
images); inside a table its rows and columns can be added and removed. "HTML" shows the field's HTML to edit
directly. `src/shared/cardHtml.ts` lists this formatting: the MCP server accepts exactly that and removes the rest.
Code blocks ("</> Code" in the toolbar) are highlighted with [highlight.js](https://highlightjs.org/), which
detects the language unless one is chosen; it loads only when a card shows code. Code from Anki's syntax
highlighting add-on (a table of line numbers next to the code) becomes a plain code block.
Formulas use Anki's delimiters, `\( inline \)` and `\[ display \]`, and are typeset with MathJax
(loaded only when a card contains a formula). In the editor, formulas are shown typeset; "∑ Math" or a click
on a formula opens a dialog with highlighted TeX and a live preview. Typing `\( … \)` also creates a formula.

Cards can show images: use "Image" in the field's toolbar, paste an image, or drop one onto the field.
Before an image is inserted you can crop it. HEIC/HEIF photos (e.g. from an iPhone) are converted to JPEG
with macOS's built-in `sips`; on other systems HEIC is not supported.
Like in Anki, the field stores `<img src="file.png">` and the file is kept in `data/media/`.
The database backup does not include that folder; copy it separately. Deleting a card leaves its images in place.

Studying follows Anki's v3 scheduler: learning cards due within the learn ahead limit (20 minutes) count as due,
and are shown early when nothing else is left. Reviews are taken by due day, in random order within a day; new cards
deck by deck in tree order, spread evenly between the reviews. A card is only taken while its own deck and every deck
above it (up to the one studied) have room in their daily limits, and the review limit also caps new cards. A card
forgotten 8 times, then every 4 more, is a leech: it gets the tag "leech" and, if the deck's options say so, is
suspended. Suspending a card while studying takes it out until it is unsuspended in the deck's card list;
Undo (Z) takes back suspending as well as answers.

Not ported yet: filtered decks, preview mode, the load balancer, and FSRS parameter optimisation.
Every review is stored in `revlog`, so parameters can be fitted later. When a card is deleted, its reviews go with it;
only when they were given, the rating, the time taken, the kind of card and the deck stay, in `deleted_card_answers`, for
the statistics, streaks and daily limits. Imported reviews are not kept.

## Card graph

The card graph shows which cards are alike: similar cards form topics, and topics that are linked a lot form groups.
Open it from "Card graph" in the sidebar (all decks) or with the Graph button on a deck's dashboard. Cards are compared
by their words, or by meaning with the optional Meaning plug-in ("Compare by").

- Two views, switched at the top left of the graph. **Brain**: the graph as one brain. A group of topics is a lobe, a
  topic a fold of its lobe, a card a neuron, and cards like no other card are the cerebellum. Each deck's brain has
  its own colors and furrows: its lobes in hues around the deck's color, which comes from the deck's icon (or its
  parent deck's). A deck with subdecks, and all decks, color each lobe by the subdeck most of its cards are in.
  **Map**: topics as discs, groups as areas around them.
- Zoom with the wheel, a pinch, the buttons at the top left, or `+` and `-`; `0` shows all; drag or use the arrows to
  pan. Zooming in goes from groups to topics to cards. Clicking a group or topic zooms to it, as does clicking a topic
  in the list.
- Clicking a card opens it with the rest of its topic. Explore records nothing; Practice answers the cards, which sets
  when they are due next.
- To move a topic, hold the pointer still on it for a moment and then drag (or drag with alt held). In the brain a
  topic moves within its lobe, and takes the lobe along when pulled out of it. Places are kept between openings;
  Rearrange lays the view out anew.
- Glow by memory (brain): cards are drawn by how likely you are to recall them now. Solid with a glow is remembered
  well, fainter is fading, a ring is a card not studied yet. Lobes and folds stay grey and glassy until you study
  their cards, keep some color once you have (even if you have forgotten them since), and become solid as you know
  them. The cards you answered in the last three days sparkle, and their topics light up.
- Animate (brain): impulses travel along the links while the page is open. They pause while the window is hidden and
  with the system's "reduce motion" setting.
- Topic size splits the cards more or less finely; Ignored words leaves words such as course names out of the topics'
  names and of comparing by words.

## Sync across devices

Sync is off until you set it up in Settings › Sync. It keeps decks, cards, your learning progress, bookmarks,
the review history, folders, spaces, the calendar, notes, PDFs with their highlights and other files the same on all
your devices. Appearance and other settings, assistant conversations and plug-ins are not synced.

**Notes and files** are synced from the notes folder, also when they are changed, renamed or moved outside the app. The
switch **Sync notes and files** turns this off per device; folders and spaces are synced either way. It starts off when
the notes folder is in iCloud Drive, Dropbox or a similar folder. Changes to different passages of a note on two devices
are merged; when both changed the same passage, the other version becomes a note beside it, "… (conflict <date>)".
Something deleted on one device goes to the Trash on the others. When another member deletes a deck of a shared space
or many of its cards, a deck file (`.bsdeck`) with what was here goes to the Trash too. When the notes folder is missing or suddenly empty,
nothing is deleted elsewhere. Files over 50 MB and notes over 2 MB stay on their device, and the settings list them.
On a sync server, the old versions of changed files count towards the storage.

BrainSpace works as before when the sync target cannot be reached; changes wait and are sent later.

There are two places to sync with, each with its own section in Settings: **cloud storage** ("Sync": a folder or a
WebDAV server) and a **BrainSpace sync server** ("Sync server"). Use either, or both at once (see below).

- **A folder** that a cloud service keeps in sync on each computer: iCloud Drive, Dropbox, OneDrive, Syncthing, the
  Nextcloud client. Choose the same folder on every device. If the folder holds other things, BrainSpace makes a
  `BrainSpace` folder in it. The app looks into the folder every 20 seconds; how fast changes arrive depends on the
  cloud service.
- **A WebDAV server** (Nextcloud, ownCloud, many NAS): enter the folder's address (`https://…`), your user name and
  a password; use an app password if the server offers them. The server is asked every 5 minutes, and half a minute
  after a change here.
- **A BrainSpace sync server** that you or someone you know runs ([how to run one](https://github.com/BrainSpace-app/BrainSpace-Server/blob/main/docs/self-hosting.md)): enter its
  address and sign in on the server's page, which opens in your browser (where your password manager and passkeys
  work), with your email address and password or through a provider the server offers (a provider the server cannot
  reach just now is marked as such). Where the server allows it, you can create an account or have a link to set a
  new password sent to you on that page; when the address is checked, the server's account-creation mode is said
  (open, only with an invite link, or only once an administrator approves). When you sign in again, the account's
  email is already named on the page. "or in a window of BrainSpace" shows the same page in a window of the app
  instead. Then choose a sync password (on the first device) or enter it (on the others). Changes arrive within
  seconds. A server always encrypts, and it is the only target through which decks can be shared with other people
  (see below).

**The account on the server.** Once signed in, Settings › Sync server also shows the account on the server:
**Sign-ins** — every device signed in on the server, each named (the app sends this device's name with the sign-in),
with when it began and was last used and a Sign out for each, this device marked; and "Sign out everywhere…", which
signs the account out on the server on every device, this one too, and stops the sync with it here (when the server
does not confirm it, this device stays connected and says so, as the other sign-ins still work). **Sign-in
methods** — whether the account has a password (change it there; the account's other sign-ins end — or set a first one
through a link the server mails), the providers linked to the account (unlink, unless it is the last way to sign in)
and the ones the server offers that are not linked yet (link). **Storage on the server** — how much your own decks
hold there, of the quota when the server has one. **Account page** ("Manage account…") opens the server's own page
for the account (`https://…/account`) in the browser: profile, devices, sign-in methods, storage and decks.
**Invitations** — the decks other people offered you (see below): each with its name, when the one who offered sent
it along, and Accept, Decline, or Block the one who offered; below them, the names you blocked, with Unblock.

**Cloud storage and a server at once.** Setting up the server does not replace the folder or WebDAV sync, and the
other way round: with both, both get all decks, cards, images, progress and reviews, and each has its own status,
sync password and Disconnect. A device that has both passes on what one brings to the other, so a device that only
uses the folder and one that only uses the server still end up the same, as long as one device with both syncs now
and then. When one of the two cannot be reached, the other goes on. Decks that other people share with you through
the server go to your cloud storage only when it is encrypted with a sync password: a folder or WebDAV target that is
not encrypted does not get them, also after you disconnect the server.

The first device starts the sync and sends everything. Each further device is connected to the same place: what is
there is merged with what is on the device, and a copy of the device's database is saved first in `backups/` in the
data folder (a file like `before-sync-2026-05-04T12-30-00-000Z.db`, with the sync settings removed from it). A new
installation's empty Default deck makes way for the one that arrives.

This version moves the sync's state in the database from one target to one row per target, and that move cannot be
undone. Going back to an older BrainSpace afterwards therefore means restoring the `before-sync-*.db` copy from
`backups/` (sync is then off in it; set it up again). A `before-sync-*.db` copy is written only when a device connects
a sync target while its library has at least one card. Without such a copy there is no way to re-sync into an older
BrainSpace: every target this version writes is sync format 2 (see [sync-format.md](sync-format.md)), and an older
BrainSpace refuses to read such a target. Only what was in the copy comes back: every edit made after the
`before-sync-*.db` copy — also one made before the upgrade — is lost. Sync (Settings › Sync) before going back.

When two devices changed things while apart:

- Changes to different fields of a card or deck are both kept; of two changes to the same field, one wins.
- Reviews from both devices are kept. A card's schedule is the one written last; it is not worked out again from
  the reviews of both devices, so when both studied the same card while apart, the schedule follows only the later
  answers. A schedule written by a device whose clock is more than five minutes ahead counts as the oldest.
- A deleted card or deck stays deleted. Each device keeps counting the answers to its cards that had reached it; that
  count is not synced itself. Cards added to a deck that another device deleted meanwhile are kept in
  another deck.
- Two decks with the same name in the same place: the newer one gets a number, e.g. `Biology (2)`.
- Two different images with the same file name (pasted images are often all `image.png`): the one that arrives is
  kept under its name with part of its content hash added, e.g. `image-1a2b3c4d.png`, and its cards are pointed at
  that name. Only when two devices add different images with one name to the same top-level deck before either has
  synced do the cards of both show one of them.
- Something another device wrote that cannot be used here (an entry of a newer or faulty BrainSpace, a damaged
  file) is left out after a few tries, and Settings › Sync lists it; the rest is synced.

**Encryption.** When starting a sync you can set a sync password. Then everything on the target is encrypted on your
device (AES-256-GCM) before it is written: whoever can see the folder or the server sees neither card texts, deck
names nor images, only how many files there are, how big they are and when they change. Each device needs the
password once. When the password is set, BrainSpace shows a recovery key once: keep it somewhere safe. With the
password and the recovery key both lost, the data on the target cannot be read by anyone; your devices keep their
data, and you can stop syncing and start a new sync in an empty folder. Changing the password (Settings › Sync)
keeps the recovery key and the other devices working: the data stays encrypted with the same key, which the new
password now opens. Someone who learned the old password and kept a copy of the keys file can therefore still read
it; against that, stop syncing and start a new sync in an empty folder (or with a new account on a server). A sync
password needs at least 10 characters. Whoever holds the target's files (the cloud provider, too) can try passwords
on their own computers; BrainSpace derives the key with Argon2id, which makes each try cost memory as well as time,
but a short or common password can still be found. "Suggest one" fills in a passphrase of random words; you can
also choose one you remember more easily.

Encryption is your choice. **Without a sync password the target is not encrypted:** whoever can open the folder or
the server, the cloud provider included, can read the cards and change or add some. Settings › Sync says so before
the sync starts, and joining a target that is not encrypted needs a click on "Connect without encryption". A target
cannot be encrypted later; stop syncing and start a new, encrypted sync in an empty folder instead.

Encryption keeps the content secret and unchanged, but not complete: whoever can change the files can hide the
newest ones or put back older ones, and the devices do not notice. They then lack the changes in those files until
the files are back.

A copy of the database that keeps syncing (Migration Assistant, a copied virtual machine) uses the same device id as
the original at first. When one of them finds a file in its device folder that it did not write, it takes a new id
and sends everything again.

**Sharing decks with people.** With a sync server, choose Share on a deck (the button on its
page, its context menu in the sidebar, or File › Share Current Deck…), enter the other person's user name on the
server and choose whether they can read or edit. They get the deck with its cards and images on their next sync,
and every change after that. Folders and spaces cannot be shared: to share a course, share each of its decks. The
other person gets each deck at the top level, and the space's page, notes and PDFs stay with you. Everyone keeps their own learning progress: progress and reviews stay in each user's
own document on the server and never enter the shared deck. To give someone a copy without a server,
use Export deck… instead: it saves the deck as a file (`.bsdeck`) that they import.

- Before you share, the dialog shows the other person's key as a short code and as eleven words (the dialog also
  shows the words they see for your key). Read the words to each other by phone or in person, to be sure the server
  gave you the right person's key; your own key's code is in Settings › Sync server ("Your key"). BrainSpace remembers
  the key and warns when the server gives another one for that person later.
- As the owner you can mark a member's key as **verified** (Verify, after comparing the words with them): a verified
  mark shows next to them in the share dialog's member list, together with their words. Verify marks the key whose
  words the list shows: when the server gives another key for them at that moment, or one that differs from the key
  this device knew for them, Verify is refused and says so. If the server later gives
  another key (or key version) for a verified member, the list warns that it is not the verified key — compare the
  words again before sharing more.
- With "Invite them first", the other person is invited and gets nothing yet: they see the deck under Settings ›
  Sync server › Invitations — its name (sent along wrapped for their key, so the server cannot read it), what they
  may do and when it was offered — and Accept, Decline or Block you there. Until they accept, they are listed in the
  share dialog as "invited, not answered yet".
- A deck someone else shares with you goes to your devices through the server only, not into a folder or WebDAV
  target that is not encrypted, where the cloud provider could read it.
- "Can read" is enforced by the server: someone who can read the deck holds its keys too, so a server you do not
  trust could let their changes through.
- The server only passes on what your device encrypted for the other person; it cannot read the deck.
- "Can edit" means everything: adding, changing and deleting cards, for everyone. Changes made to a deck
  that is shared for reading stay on that device (and are sent should the owner allow editing later).
- While you edit a card of a shared deck, the others editing it see "name is editing this card right now" in the
  card view (nothing is sent while studying). In the card view you also see who last edited the card
  ("Last edited by name@device · time") and its History: every recorded version with who and when, each of which can
  be restored ("Restore this version" makes it the card again, as a new change). If two people changed the same card
  while offline and the merge combined their edits, the card says "Changed offline by two people (…)": the merge
  kept one side of each field, and the history shows both. Who edited a card is what that member's app wrote into
  the encrypted change: it tells which member's app sent it, but a member can write another member's name there, so
  it is not proof (see [sync-format.md](sync-format.md#trusted-to-the-server)).
- Removing someone stops what they receive and gives the deck a new key: everything stored on the server from then on
  is sealed with the new key, so they cannot read what comes later — except an update a member's device had already
  written under the old key (see [sync-format.md](sync-format.md)). Images uploaded before the removal are re-encrypted
  with the new key and the old copies deleted from the server when the server can delete media (feature
  `media-delete`); on an older server they stay sealed with the old key until uploaded again, so the removed member
  can be kept from them only by the server's membership check (tracked in
  [BrainSpace-Server#61](https://github.com/BrainSpace-app/BrainSpace-Server/issues/61)). The new key is made for every remaining member
  before the person is removed; when that fails (e.g. the server gives another key for a member than this device
  knew), nothing changes and the dialog says why. The other members' devices write with the new key from their next
  sync on. What they already fetched stays with them —
  removing cannot take that back. They can also leave a shared deck themselves; it then stays on their device as
  their own copy.
- As the owner you can also "Make owner" a member who can edit: they become the deck's owner when they accept under
  Invitations, and you become a member who can edit.
- As the owner you can delete a single update of the deck on the server: enter its number in the share dialog
  (e.g. one a member's app cannot use); the members are told the deck changed, and the server no longer hands that
  update out. An update a snapshot already stands for cannot be deleted on its own.
- A deck cannot be shared with someone who already has the same deck as their own, for example from the same deck
  file (the same holds when they are invited: accepting then fails and the invitation stays).
- If a shared deck has the same name as one of yours, the newer of the two gets a number, as with your own devices.
  With "Can edit" that new name is the deck's name for everyone.

**Stop syncing** ends the sync with that place on this device; for a sync server the button is **Sign out**, at the top
of its section, and also ends the sign-in of this device. The data on this device and on the target stays, and the other place, when set up, goes on. The keys that open the synced data, the sign-in on
a sync server and a WebDAV password are kept in the system's keychain (the Keychain on macOS, the Credential Manager on
Windows, the Secret Service of GNOME or KDE on Linux), so a copy of the database file does not open them; the sync
password itself is not stored. BrainSpace keeps them nowhere else: on a device without a keychain (Linux without GNOME
Keyring or KWallet, for example) Settings › Sync asks for the sync password (or the recovery key) after each start
before syncing goes on. It then also opens the sign-in on the server, which is kept encrypted with the sync's key. A
WebDAV password is not kept at all then: it is asked for after each start as well. The sync's state is stored in the
database. Both are left out of database backups, so a restored backup sets sync up anew.

The files on the target are described in [sync-format.md](sync-format.md).

## Shared spaces

People with accounts on the same sync server can work in one space: its decks, notes, PDFs and files. Learning progress
stays personal. The owner opens **Share** in the space, makes a link with a role (`Can edit` or `Can read`) and sends it;
the others open it with **All spaces › Join a shared space…**. The owner can change a member's role later; `Can read` also
ends the links for editing.

**Only for me** in the menu of a widget, group, deck, note, file or folder keeps it from the others, and **Share with
everyone here** gives it back. A small lock marks it. Decks, notes, files and folders move into the folder **Only for me** of
the space (`Private` on the disk); dragging something out asks first. Neither an exported space nor a copy made with **Save a
copy…** contains what is only for you.

[Shared spaces](help/shared-spaces.md) describes everything step by step, from setting up the server.
