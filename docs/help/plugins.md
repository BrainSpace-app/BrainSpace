# Plug-ins

Plug-ins add features to BrainSpace: a new way to study, buttons on a deck, tools in the card editor or the notes
editor, items in a **Plug-ins** menu, import and export formats, color themes, backgrounds for spaces, other places to sync to,
other views of the card graph, extra blocks among the statistics, card types of their own, settings of their own, or tools for AI assistants
connected through MCP. Features that need an
account or a program outside BrainSpace, such as the voice quiz, come as plug-ins too:
without them, nothing of them shows in the app.

> **Only install plug-ins from people you trust.** A plug-in is a program. Unless BrainSpace says that it runs in a
> sandbox, it can do anything you can do on this computer once it is installed: read and change your files, use the
> internet and start other programs. BrainSpace's
> checks find plug-ins that crash or break the app, not plug-ins that are harmful. More on this in
> [Install only from people you trust](help:plugins#install-only-from-people-you-trust).

## Installing, updating and removing

Open **Settings** in the sidebar and choose **Plug-ins**. This is the plug-in manager.
A plug-in with settings of its own gets its own page in the list below **Plug-ins**, while it is on.

- **Install from file…** takes a `.bsplugin` file.
- **Install from folder…** takes a plug-in's folder.
- After you choose the file or folder, the manager shows a **confirmation** first. Nothing is installed or run until
  you click **Install**. It shows the plug-in's name, version, author and description, what it hooks into, what it can
  do in BrainSpace, what it says it does, and that BrainSpace has not checked it. Read it, and install the plug-in only
  if you trust where it comes from.
- Installing a plug-in that is installed already **updates** it. The confirmation then also shows what the new
  version says it does that the old one did not, and each host it can newly connect to. If the new
  version fails its checks, the old version is put back and the manager says so.
- **Uninstall…** removes a plug-in. Tick **Also delete its data** to remove its settings and files too; without it
  they are kept in case you install the plug-in again. Your decks and cards are never removed with a plug-in.

## Install only from people you trust

A plug-in can have a script, which works in the background, and a part in the window. These things are worth knowing:

- **Some scripts run in a sandbox.** Such a script cannot reach your files or other programs, nor the internet
  except as the next point says. In BrainSpace it can do only what the manager lists, and use what the plug-ins it needs
  offer it. A script runs in the sandbox when the plug-in is made for this version and does not say that it uses the
  internet, files or other programs.
- **A script in the sandbox can connect to the hosts the manager lists**, for example **Connect to api.example.com**,
  and to no others. BrainSpace makes the encrypted connection for it. The script can send there whatever it can read,
  such as your cards if it may read them, so install it only if you trust these hosts too.
- **Every other script is an ordinary program**, started by BrainSpace with your rights. The manager and the
  confirmation say so.
- **A plug-in's permissions limit only its script, not its window part.** For a plug-in made for this version,
  BrainSpace refuses the calls of its script to your decks, cards and notes or to its tools that it did not declare. Its
  window part is not limited yet, and a script outside the sandbox can still read your files. A plug-in made for an older
  version of BrainSpace has full access to your decks, cards and notes, and the manager says so.
- **What a plug-in "says it does" is its own claim.** The manager lists it under **Says it also** (connecting to the
  internet, reading and writing files, running other programs) so that you can decide. BrainSpace does not enforce it:
  a plug-in that says one of these things runs outside the sandbox and can do more than it says.
- **The checks do not protect you from a harmful plug-in.** They find plug-ins that crash, hang or break features of
  BrainSpace. A plug-in made to do harm can pass them.
- **A plug-in's parts in the window run inside BrainSpace's own window**, with the same access to your decks and
  cards as the app has.
- **A plug-in whose script is outside the sandbox can change files**, including its own and other plug-ins'.
- **Settings of a plug-in are stored in the plug-in's folder** (`plugin-data` next to your database), unencrypted; on
  macOS and Linux only your user account can read them (on Windows your profile folder's permissions apply). Secrets
  such as an API key are kept in your system's keychain instead. If the keychain cannot keep one (it is locked, or
  your system has none), BrainSpace shows an error and does not save it; it is never written to the folder instead.
  The keychain protects copies of the folder and backups, but not against a plug-in or any other program running as
  you: the plug-in gets its own secrets when it asks. Uninstalling a plug-in with **Also delete its data** removes its
  secrets too, in the background; if the keychain does not answer, they may stay there.
- BrainSpace cannot tell who made a plug-in file. There is no signature and no list of approved authors.

If you are unsure about a plug-in, do not install it.

## The plug-in manager

Each plug-in is listed with its name, version, author and description, and with:

- **Hooks into**: the parts of the app it extends, for example a page, a widget on the start page or an import
  format.
- **What it can do**: **May do in BrainSpace** lists what BrainSpace checks for its script, such as reading your cards
  or connecting to a host; a plug-in with a window part is shown with full access, because that part is not limited
  yet. **Says it also** lists
  what the plug-in says it does on your computer, which BrainSpace does not check; it is left out for a plug-in that is
  only a script in the sandbox. The manager also says whether the script runs in a sandbox. A plug-in made for an older version
  is shown with full access to your decks, cards and notes.
- **The status**: **Working**, **Checking…**, **Off**, **Turned off: failed its check**, or **Waiting for another
  plug-in** (see below).
- **Needs** and **Needed by**: shown when a plug-in works together with others (see below).
- **Menu items**: the items the plug-in adds to the **Plug-ins** menu, with their shortcuts and a **Run** button (see
  below).
- **The switch**: turns it on or off. Turning a plug-in on checks it first.
- **Last check**: each step of its latest check with its result and time, and the error if a step failed.
- **Errors while it ran**: problems it caused after it was turned on.
- **Reload** (reads the plug-in's files again, restarts it and checks it; this also happens by itself when its files change) and **Uninstall…**.

Updating a plug-in you switched off leaves it off. A plug-in that BrainSpace turned off because it failed is turned on
again when its update passes the check. A plug-in can name the oldest version of BrainSpace it works with; an older
BrainSpace refuses to install it and says so.

## Plug-ins that need other plug-ins

Some plug-ins build on another plug-in. The manager then shows **Needs: …** under the description, and the plug-in
it builds on shows **Needed by: …**.

- A plug-in that needs another one starts only when that one is installed, on and working. Until then its status is
  **Waiting for another plug-in**, the manager says which one is missing, and its switch stays as you set it.
- When you turn off, reload, update or uninstall a plug-in that others need, those stop too, and they start again by
  themselves when it works again. **Uninstall…** tells you which ones will stop.
- Plug-ins that need each other cannot work. They are all turned off and stay off, also after a restart, even one you
  switched on yourself; the notice says so. Switch one on again once they no longer need each other.

## The Plug-ins menu and shortcuts

A plug-in can add items to a **Plug-ins** menu, some with a keyboard shortcut. On macOS and Windows the menu is in the
menu bar, after **Go**, and lists the plug-ins that are on and working. Linux has no menu bar: the shortcuts work in
the window. On every system, the manager lists a plug-in's items with a **Run** button.

BrainSpace's own shortcuts always come first. If a plug-in asks for a shortcut that BrainSpace or another plug-in
already uses, it does not get it: the item still works from the menu and with **Run**. Shortcuts with Alt or Option are
not offered to plug-ins, as they type characters on some keyboards.

## Plug-ins and your notes

A plug-in can create notes and folders and change the text of your notes. It cannot delete, rename or move them. A
change replaces the whole text of a note, and BrainSpace does not keep the old text, so keep backups of notes that
matter, and a plug-in does not check that the note stayed as it read it. If you have a note open and have typed in it since it was last saved, your typing is kept and saved
over what the plug-in wrote. A plug-in can also add buttons above the notes editor that change the text of the open
note; undo works for those changes ([[⌘Z]]).

## What plug-ins are told

A plug-in can be told when cards or decks are added, changed or deleted, when BrainSpace has started it, when you open a deck, a folder or a space
and when you finish studying, so that it can react. These messages name the card or deck; they do not contain what is
written on your cards. Like everything a plug-in does, this is up to the plug-in: see
[Install only from people you trust](help:plugins#install-only-from-people-you-trust).

## Checks

Every time a plug-in loads, BrainSpace checks that it

1. has a valid plug-in file,
2. starts without crashing,
3. does not break the core: adding and editing cards, studying, CSV and deck file import and export and the
   database still work with it, tried on a scratch copy and never on your decks, and
4. loads in the window without an error.

A plug-in that needs others is checked once they work.

These checks protect against plug-ins that crash or break features. They do not tell whether a plug-in is safe or
harmful: the scratch copy keeps your decks out of the test, but it is no protection against a plug-in that wants to
do harm.

## When a plug-in fails

A plug-in that fails a check, crashes, or makes a part of the window fail is **turned off**, and a notice at the
top of the window says which plug-in and why. The rest of BrainSpace carries on as before: one faulty plug-in never
stops the app. Open the manager for the details of the failed step. After the plug-in's author fixed it, install
the update, or click **Reload** and turn it back on.

If BrainSpace was closed while a plug-in was still loading, that plug-in is turned off at the next start.

## Themes, space backgrounds, sync targets, graph views, statistics and card types

- **Icon:** a plug-in can bring a picture of its own, which the plug-in manager shows beside its name. Without one it shows a puzzle piece.
- **Themes:** a plug-in can offer color themes. Choose one with **Plug-in theme** in **Settings › Appearance**. A theme may
  style only the light or only the dark mode; the other mode stays as it is. When the plug-in is off or removed,
  BrainSpace looks as usual again.
- **Space backgrounds:** a plug-in can offer backgrounds for spaces, next to the built-in colors and patterns. When the
  plug-in is off or removed, the space shows a built-in color and pattern instead; it gets the background back when the
  plug-in is on again.
- **Sync targets:** a plug-in can offer a place to sync to, next to **A folder** and **WebDAV** in the sync settings.
  Set it up in the plug-in's own settings, then check it in the sync settings. When the plug-in is off or removed, syncing
  pauses with a message and the data stays; it goes on when the plug-in is on again.
- **Graph views:** with a plug-in that offers views of the card graph, the graph page gets a switch between **Graph** and
  the plug-in's views, also on the card graph of a folder or a space. If a view fails, **Graph** shows the usual graph again.
  Views receive visible notes with `kind: 'note'`, `path`, and `name`. Cards have `id` and `deckId`. Treat a missing
  `kind` as `'card'` for older graphs. Match each edge's `source` and `target` to node keys such as `card:12` and
  `note:Bio/Cells.md`. The built-in comparison method is `tfidf`.
- **Statistics:** a plug-in can add blocks after the usual charts in the **Statistics** widget of the start page and
  of a space, and below the statistics of a folder. In a space they show the numbers of its decks.
- **Pages:** a plug-in can add pages with an entry in the sidebar, in the **Plug-ins** section or below **Card graph**.
  When the plug-in is off or removed, its entries go away.
- **Widgets in a space:** a plug-in can also offer a widget that you add to a group of a space with **Add widget**, under
  **Plug-ins**.
  It knows which decks are in the space and in its group, so it can show something about them, such as the time spent on them.
- **Card types:** a plug-in can bring card types of its own. They are asked while studying like the others, and
  a card's editor can show them when the plug-in has a form for them. Switch them on or off with **Plug-in types** in **Settings › Card types**.
  When the plug-in is off, the cards are studied as front and back and keep their plug-in types for later.

## Import and export formats

A plug-in can bring its own file formats. They appear in the **⋯** menu of a deck as **Import …** and
**Export as …**, and in **Settings › Your data**, next to the built-in ones.
