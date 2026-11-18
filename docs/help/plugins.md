# Plug-ins

Plug-ins add features to BrainSpace: a new way to study, buttons on a deck, tools in the card editor, import and
export formats, settings of their own, or tools for AI assistants connected through MCP. Features that need an
account or a program outside BrainSpace, such as the voice quiz, come as plug-ins too:
without them, nothing of them shows in the app.

## Installing, updating and removing

Open **Plug-ins** in the sidebar. This is the plug-in manager.

- **Install from file…** takes a `.bsplugin` file.
- **Install from folder…** takes a plug-in's folder.
- Installing a plug-in that is installed already **updates** it. If the new version fails its checks, the old
  version is put back and the manager says so.
- **Uninstall…** removes a plug-in. Tick **Also delete its data** to remove its settings and files too; without it
  they are kept in case you install the plug-in again. Your decks and cards are never removed with a plug-in.

Only install plug-ins from people you trust. A plug-in is a program, and the manager shows what it may do before
you turn it on: read and change your decks and cards, connect to the internet, read and write files, or run other
programs.

## The plug-in manager

Each plug-in is listed with its name, version, author and description, and with:

- **Hooks into**: the parts of the app it extends, for example a page, a button on the deck dashboard or an import
  format.
- **May**: what it is allowed to do on your computer.
- **The switch**: turns it on or off. Turning a plug-in on checks it first.
- **Last check**: each step of its latest check with its result and time, and the error if a step failed.
- **Errors while it ran**: problems it caused after it was turned on.
- **Reload** (reads the plug-in's files again, restarts it and checks it; this also happens by itself when its files change) and **Uninstall…**.

## Checks

Every time a plug-in loads, BrainSpace checks that it

1. has a valid plug-in file,
2. starts without crashing,
3. does not break the core: adding and editing cards, studying, CSV and deck file import and export and the
   database still work with it, tried on a scratch copy and never on your decks, and
4. loads in the window without an error.

## When a plug-in fails

A plug-in that fails a check, crashes, or makes a part of the window fail is **turned off**, and a notice at the
top of the window says which plug-in and why. The rest of BrainSpace carries on as before: one faulty plug-in never
stops the app. Open the manager for the details of the failed step. After the plug-in's author fixed it, install
the update, or click **Reload** and turn it back on.

If BrainSpace was closed while a plug-in was still loading, that plug-in is turned off at the next start.

## Import and export formats

A plug-in can bring its own file formats. They appear in the **⋯** menu of a deck as **Import …** and
**Export as …**, and in **Settings › Your data**, next to the built-in ones.
