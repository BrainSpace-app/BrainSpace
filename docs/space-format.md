# BrainSpace space files (`.bsspace`)

A space file holds a folder, or a space, with everything in it:
- its decks, as deck files;
- its notes, PDFs and other files, with what was highlighted and commented in the PDFs;
- its subfolders;
- the pages of the spaces in it: its own, when the folder is a space, and those of its subfolders.

Use it to share a whole course, or to move it to another device. The code is in:
- `src/main/spaceFile.ts`: packing and unpacking;
- `src/shared/spaceFile.ts`: the manifest, and converting a space's page.

This document describes **format version 2**.

## The file

A zip archive:

| Entry             | Required | Content                                                                         |
| ----------------- | -------- | ------------------------------------------------------------------------------- |
| `manifest.json`   | yes      | What the file is: format version, name, folder or space, counts, date           |
| `decks.json`      | no       | The deck files in `decks/` and the folder each one was filed in                 |
| `decks/<n>.bsdeck` | no       | Each deck of the folder as a [deck file](deck-format.md), with its progress     |
| `dirs.json`       | no       | The folder's subfolders, also the empty ones                                    |
| `files/<path>`    | no       | The notes (`.md`) and other files of the folder, at their paths below it        |
| `spaces.json`     | no       | The pages of the folder and its subfolders that are spaces                      |
| `annotations.json` | no      | The highlights and comments in the folder's PDFs                                |
| `media/<name>`    | no       | The pictures of the pages' image modules                                        |

Paths in the file are relative to the exported folder and use `/`. Hidden files and folders, those whose names start
with a dot, are left out.

A file holds at most 65,535 entries. The export refuses a folder that would need more.

## `manifest.json`

```json
{
  "format": "brainspace-space",
  "version": 2,
  "compatible": 1,
  "app": "0.1.0",
  "exportedAt": 1795000000000,
  "name": "Analysis II",
  "path": "Semester 2/Analysis II",
  "kind": "space",
  "decks": 3,
  "notes": 12,
  "files": 4
}
```

| Field        | Meaning                                                                            |
| ------------ | ---------------------------------------------------------------------------------- |
| `format`     | Always `brainspace-space`                                                          |
| `version`    | The format version the file was written in                                         |
| `compatible` | The oldest format version that can import the file correctly                       |
| `app`        | The BrainSpace version that wrote it                                               |
| `exportedAt` | When it was written, in epoch milliseconds                                         |
| `name`       | The folder's name; the import makes a folder of this name                          |
| `path`       | The folder's path in the notes folder it came from; see [references](#references-to-pdfs-and-notes) |
| `kind`       | `space` when the folder itself is a space, otherwise `folder`                      |
| `decks`      | Number of decks in `decks/`                                                        |
| `notes`      | Number of notes (`.md` files) in `files/`                                          |
| `files`      | Number of other files in `files/`                                                  |

## `decks.json`

```json
[
  { "file": "decks/0.bsdeck", "folder": "" },
  { "file": "decks/1.bsdeck", "folder": "Week 1" }
]
```

`folder` is the subfolder the deck was filed in, relative to the exported folder. `""` is the exported folder itself.
Each deck file holds the cards' learning progress, because a space file is meant to move a whole course.

## `spaces.json`

```json
[
  { "folder": "", "space": { "color": "sky", "pattern": "dots", "groups": [] }, "exams": [{ "id": "k3x9", "title": "Final", "date": "2027-02-01", "time": "09:00", "room": "A1" }] },
  { "folder": "Week 1", "space": { "color": "mint", "pattern": "grid", "groups": [] } }
]
```

`folder` is the subfolder that is a space, relative to the exported folder. `""` is the exported folder itself. A plain
folder can hold spaces too. `space` is the page as BrainSpace keeps it (see `src/shared/spaces.ts`), with references made
independent of the computer it came from:

- **A deck module** names its deck by its index in `decks.json` (`"deck": 0`), not by a database id.
- **A folder, note or file module** names its target by its path below the exported folder.
- **An image module** names its picture by its file name in `media/`.
- **An exam module** names its exam in `exams` by `eventId`. A module whose exam is not among them keeps only its `date`.

Modules that point at something that is not in the file are left out when it is written.

`exams` (optional, from version 2) lists the exams of the space's calendar: `id`, `title`, `date`, `time` (`null` or
`"HH:MM"`) and `room`. Only exams are written, not lectures, deadlines or study blocks. The import adds each exam to the
calendar of the imported space with a new id and points the exam modules at it; an exam of that space with the same
title, date and time is not added twice. Taking back the import takes back the exams it added.

## `annotations.json`

```json
[{ "pdf": "Week 1/Slides.pdf", "annotations": [{ "id": "…", "page": 2, "kind": "highlight", "color": "yellow", "rects": [], "quote": "…", "comment": "…", "createdAt": 1795000000000, "updatedAt": 1795000000000 }] }]
```

`pdf` is the PDF's path below the exported folder. The annotations are as BrainSpace keeps them (see `PdfAnnotation` in
`src/shared/pdfs.ts`).

## References to PDFs and notes

Notes and cards refer to a PDF, and notes to another note, by its path in the notes folder, as
`[[pdf:Uni/Math/Slides.pdf#page=2]]`. The file keeps these references as they are. `path` in the manifest says where the exported
folder was, so the import can point them at the new folder.

## Importing

- The import makes a new folder, named after `name`, in the folder the user chose. If that name is taken, a number
  is added: `Name 2`, `Name 3`, … It never writes into an existing folder.
- Subfolders, notes and files are written below it. A name that BrainSpace or Windows does not allow, such as `What?`,
  `etc.` or `Aux`, is changed to one that is: `What-`, `etc`, `Aux-`. If that name is taken in its folder, a number is
  added. The decks, pages and references follow the new names.
- References below `path` to PDFs and notes of the file are changed to where they are now, in the imported notes and, for
  PDFs, in the cards the import added. Notes and cards that were here before are not touched.
- A file that cannot be written is skipped. The message after the import names the first few things that did not come in.
- Each deck is imported like a deck file with its progress. A deck that is new here is filed in its folder, or in the
  new folder itself when its folder did not come in. A deck that is here already (with the same `uid`) is updated and
  stays in the folder it is in; the message after the import says how many did.
- The pages are converted back: deck indexes become the ids of the decks here, paths are put below the new folder, and
  pictures are saved to the app's media. A picture that cannot be saved is left out and named in the message. Modules that point at something that did not come in are left out.
- Annotations are added to their PDFs. An annotation that this version cannot read is left out.
- If the import fails, everything it made is taken back.
- The whole import can be undone at once: the new folder, the decks it added and where they were filed, and the page.

## Safety

A space file can come from anyone, so the import checks what it reads:

- Paths must be relative, use `/`, and contain no `.` or `..` parts and no hidden names. Entries with other paths
  are skipped and named in the message.
- A file over 1 GB, a JSON entry over 50 MB, or more than 65,535 entries is refused. So is a file that unpacks to more
  than 2 GB, counted together with what its deck files unpack to. This is checked before anything is unpacked.
- Entries that this document does not name are not unpacked.
- Nothing is written before the manifest has been read and checked.

## Compatibility

The rules are the same as for [deck files](deck-format.md#compatibility):

- **Every later BrainSpace imports every earlier file.** Changes to the format only add fields; existing fields keep
  their meaning. If a change cannot be made that way, raise `version`, and make the importer convert the old form.
- **Older BrainSpace versions import newer files** as far as they understand them. They skip what they do not know.
  A file they cannot import correctly raises `compatible`; such a file is refused with a message to update the app.
