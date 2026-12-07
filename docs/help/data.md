# Import, export and backup

BrainSpace keeps everything on your computer: one database file for your decks, cards and progress, and a
folder with the images on your cards. This page explains how to bring cards in, get them out, print them,
and keep a safe copy.

## Anki packages

You can import decks you exported from Anki as an `.apkg` file, or your whole Anki collection as a `.colpkg`
file. Start the import in one of these places:

- **File › Import Anki Package…** or [[⇧⌘I]]
- The **⋯** menu on the **All decks** page
- **Import deck file** in the sidebar or at the bottom of **All decks** ([[⌘O]]), which takes deck files and
  Anki packages alike
- **Settings › Your data › Import Anki package (.apkg, .colpkg)**

Choose the file, and BrainSpace does the rest. Large packages show a progress bar while the images and cards
are read. When it is done, a short message tells you how many cards were added, updated or skipped.

What is taken over:

- **Decks and subdecks**, with the same names and nesting as in Anki. Missing decks are created.
- **The fields of each note.** The first field becomes the front. All other fields are put together on the
  back, separated by an empty line.
- **Tags.**
- **Images** that the cards show. Each image can be up to 64 MB.
- **Your learning progress:** whether a card is new, learning, in review or relearning, when it is due next,
  its interval and ease, and whether it is suspended.
- **Your review history**, so the statistics and the activity heatmap include your Anki reviews.
- Cards that sat in a filtered deck in Anki go back to their original deck.
- **Cloze notes** become cards with a cloze [card type](help:card-types). The front shows the text with its gaps
  as […] (or Anki's hint), and the back shows the whole text with the answers in bold. While studying, you can
  also be asked to fill in the gaps.

What is not taken over:

- **Card templates and styling.** BrainSpace does not run Anki's templates or their CSS. You see the plain
  fields instead.
- **Only one card per note.** If a note made several cards in Anki (for example a reversed card), only the
  first one is imported.
- **Sound and video.** Only images are copied.
- **Anki's deck options.** The imported decks use BrainSpace's own options, which you can change later.
- Notes whose first field or all other fields are empty are skipped and counted as invalid rows.

Importing the same package again is safe. A card with the same front and back in the same deck is skipped as
a duplicate. If that card was never studied in BrainSpace, it takes over its Anki progress instead.

The collection inside a package can be at most 256 MB.

## CSV

CSV and TSV files are plain text tables that you can make or edit in a spreadsheet program.

### Importing a CSV file

Open the deck you want to import into, then choose **Import CSV…** in its **⋯** menu, or
**File › Import CSV into Current Deck…**. You can pick `.csv`, `.tsv` and `.txt` files.

- The separator is found by itself: tab, semicolon or comma.
- If the first row has column names, and two of them are `front` and `back`, the columns are matched by
  name. `tags` and `deck` are optional.
- Without such a header, the columns are taken in this order: front, back, tags, deck.
- Tags can be separated by spaces, commas or semicolons.
- A `deck` column puts the card into that deck instead of the one you opened. Write the full name from the
  top, with `::` between the levels, for example `Semester 1::Math`. Missing decks are created.
- Rows without a front or a back are skipped.
- A card with the same front and back as one already in the deck is skipped as a duplicate.
- Lines at the start that begin with `#` are ignored, so text exports from Anki work too.

Imported cards are new cards. A CSV file has no learning progress.

### Exporting as CSV

- To export one deck with its subdecks: **Export CSV…** in the deck's **⋯** menu, or **File › Export
  Current Deck as CSV…** ([[⌘E]]).
- To export every card: **File › Export All Cards as CSV…** ([[⇧⌘E]]), or **Settings › Your data ›
  Export all cards (CSV)**.

BrainSpace asks for a folder and saves the file there under a name like `brainspace-cards-2026-11-07.csv`.
If that name is taken, a number is added. The file is then shown in its folder.

The file has the columns front, back, tags and deck, with the full deck name. Front and back are saved with
their formatting as HTML. The file is UTF-8, so Excel shows accents and special letters correctly.

A CSV export holds only the text of your cards. It has no learning progress, no review history and no
images. For a full copy, see [Backing up](help:data#backing-up).

## Deck files

A deck file ends in `.bsdeck`. It holds a deck with its subdecks, cards, images and options. Use it to give a
deck to someone else, or to move it to another device.

### Exporting a deck file

Choose **Export deck file (.bsdeck)…** in the **⋯** menu on the deck's dashboard or in the deck's right-click menu in
the sidebar. **Share** is for sharing a deck with people through a sync server, with every change after that: see
[Sync and sharing](help:sync#sharing-a-deck).

You can add your name, which is optional, and choose **Include my learning progress**. Click
**Save deck file…** and choose a folder. BrainSpace saves the file there and shows it.

![The Share dialog of a deck: a field for your name, Include my learning progress, the number of cards and images and the file's size, and Save deck file….](screenshots/share.webp)

### Importing a deck file

Start the import in one of these places:

- **Import deck file** at the bottom of the sidebar
- **File › Import Deck File…** or [[⌘O]]
- The **⋯** menu on the **All decks** page
- **Settings › Your data › Import deck file (.bsdeck)**
- On macOS, double-click the file

BrainSpace first shows what is in the file and what importing it would change. Nothing changes until you click
**Import**. **Import into** sets where the new deck goes. If the file has learning progress, you can take it
over. This never replaces progress you already have.

The whole import can be undone afterwards.

### Updating a deck

If you already have the deck, the button says **Update**, and the deck stays where it is. What you have learned
is kept: no card starts over.

- A card that both you and the file changed keeps your version, unless you tick **Use the file’s**.
- Cards that are no longer in the deck stay with you, unless you choose to delete them.

## Space files

A space file ends in `.bsspace`. It holds a whole folder or space: its decks with your learning progress, its notes,
PDFs with your highlights and comments, other files, its subfolders and the pages of the spaces in it. Use it to share a course, or to move it to another
device.

### Exporting a folder or space

- In a space, click **Export** at the top right.
- On a folder's page, click **Export**.
- In the sidebar, right-click a space or folder and choose **Export space (.bsspace)…** or **Export folder
  (.bsspace)…**.

Choose where to save it. BrainSpace says how many decks, notes and files went into it.

To export only one deck, right-click it in a folder or space and choose **Export deck file (.bsdeck)…**.

### Importing into a folder

A space file, a deck file or an Anki package can go into any folder:

- **Drop it** on a space, or on a folder in the sidebar.
- In a space, or on a folder's page, click **Import**.
- In the sidebar, right-click a folder and choose **Import deck file, space or Anki package…**, or right-click a
  space and choose **Import into this space…**.
- **Import deck file** at the bottom of the sidebar, or a double-click on macOS, imports a space file at the top
  level.

A space file always makes a new folder named after it. If the name is taken, a number is added.

A deck that you have already, for example from importing the same file before, is updated and stays in the folder it is
in. Only decks that are new to you go into the folder you import into. This is the same for a single deck file. The
message after the import says how many decks stayed where they are. The page of an imported space shows these decks too.

**Undo** in the message takes the whole import back at once. An Anki package cannot be taken back this way.

## Printing as PDF

You can turn a deck, with its subdecks, into a study sheet to print or read on a tablet. Choose
**Print as PDF…** in the deck's **⋯** menu, in its right-click menu in the sidebar, or use
**File › Print Current Deck as PDF…** ([[⌘P]]).

To print every deck in a folder or space at once, right-click the folder or space in the sidebar and choose
**Print as PDF…**. Each deck, with its subdecks, becomes a topic of the sheet; a folder without decks has no such
entry.

In the dialog you choose:

- **A design:** Playful (colorful and cheerful), Clean (white, fine lines), Notebook (ruled paper,
  highlighter) or Classic (serif, like a book).
- **Answers:** below each question, or at the end of each topic to test yourself.
- **Colors:** color, or black and white to save ink.

![The Print dialog of a deck: the four designs Playful, Clean, Notebook and Classic, the choices for Answers and Colors, and Save as PDF….](screenshots/print.webp)

BrainSpace remembers your choice for next time.

The sheet starts with a cover page that lists the topics (the subdecks). Then come all the cards, each with
three small boxes to tick off when you knew it. The pages are A4, with the deck name and page numbers at the
bottom. Images are scaled down to print size.

Click **Save as PDF…**, choose a folder, and BrainSpace saves the PDF there and opens it.

- On the Mac, the PDF is made by the app itself.
- On Windows, Microsoft Edge makes the PDF in the background. It comes with every Windows.
- On Linux, BrainSpace uses Google Chrome, Chromium, Microsoft Edge or Brave, if one of them is installed.

If no such browser is found, the study sheet opens in your default web browser instead. Click **Print…** at
the top of the page, and choose to save as PDF or to print it there.

## Backing up

A backup is a copy of your whole database: all decks, cards, learning progress, review history and settings. Plug-ins and their own data are kept in the `plugins` and `plugin-data` folders
next to the database and are not part of the backup.

Choose **File › Back Up Database…** ([[⇧⌘B]]) or **Settings › Your data › Back up database**. Pick a
folder, and BrainSpace saves a file like `brainspace-backup-2026-11-07.db` there and shows it.

Two things to know:

- **The backup does not include your images.** They are in a separate folder (see
  [Where your data is stored](help:data#where-your-data-is-stored)). Copy that `media` folder along with
  the backup.
- **The backup contains your settings,** but not those of sync and the MCP server, which hold secrets. Set these
  up again after you go back to a backup.

There is no restore button in the app yet. To go back to a backup:

1. Quit BrainSpace.
2. Open the data folder and move `brainspace.db` somewhere else, together with `brainspace.db-wal` and
   `brainspace.db-shm` if they are there.
3. Copy your backup file into the folder and rename it to `brainspace.db`.
4. Put your copy of the `media` folder back, if you need it.
5. Start BrainSpace.

To move to a new computer, quit BrainSpace and copy the whole data folder.

## Where your data is stored

BrainSpace keeps a folder called `BrainSpace` in your system's folder for app data:

| System | Folder |
| ------ | ------ |
| macOS | `~/Library/Application Support/BrainSpace` |
| Windows | `%APPDATA%\BrainSpace`, usually `C:\Users\<your name>\AppData\Roaming\BrainSpace` |
| Linux | `~/.config/BrainSpace` (or `$XDG_CONFIG_HOME/BrainSpace` if you set that) |

Inside it you find:

- `brainspace.db`: the database with your decks, cards, progress and settings. While the app runs, SQLite may
  keep two helper files next to it, `brainspace.db-wal` and `brainspace.db-shm`.
- `media`: the images on your cards and the background images of your decks.

Deleting a card does not delete its images. They stay in the `media` folder.

If the environment variable `BRAINSPACE_DATA_DIR` is set, BrainSpace uses that folder instead. This is
mostly useful for testing.
