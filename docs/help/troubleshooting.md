# Troubleshooting and FAQ

Something not working as expected? Here are the most common problems and what you can do about them.

## The app does not start

**On macOS:** BrainSpace is not signed with an Apple developer certificate yet, so macOS blocks it the first
time. Right-click the app and choose **Open**, then confirm. On newer macOS versions, try to open it once,
then go to **System Settings › Privacy & Security** and click **Open Anyway**. You only need to do this once.

**On Windows:** the app is not signed either, so Windows may warn you before it runs. If you downloaded the
`Setup.zip`, unzip it first and run the `Setup.exe` inside. The other `.zip` holds the app itself and runs
from any folder once it is unzipped.

**On Linux:** BrainSpace uses the system's WebKitGTK and GTK. They are not part of the app. Install the `.deb`
with your package manager (for example `sudo apt install ./brainspace_….deb`), so these libraries are
installed with it. If you use the AppImage, make sure these packages are installed:
`libwebkit2gtk-4.1-0`, `libgtk-3-0t64` (or `libgtk-3-0`), `libsoup-3.0-0` and
`libayatana-appindicator3-1`. Starting the app from a terminal (`brainspace` after installing the `.deb`)
shows error messages that help to find the cause.

**If it started before and now does not:** the problem may be in the data folder. To check, start BrainSpace
once with an empty folder. BrainSpace uses the folder named in the environment variable `BRAINSPACE_DATA_DIR`
instead of its usual one. On Linux, for example:

```
BRAINSPACE_DATA_DIR=/tmp/brainspace-test brainspace
```

If BrainSpace starts that way,
your own data folder is the cause. Do not delete it: make a copy first (see
[Where your data is stored](help:data#where-your-data-is-stored)).

## A card looks wrong

- **Cards from Anki:** BrainSpace does not use Anki's card templates or their styling. You see the note's
  fields: the first one on the front, all others on the back. Sound tags are left as text, because only images
  are imported. Cloze notes are the exception: they become cards with a cloze card type. Notes that made several
  cards in Anki (for example a reversed card) come in as one card. See [Anki packages](help:data#anki-packages).
- **Strange formatting:** open the card, edit it, and use **HTML** in the field's toolbar to see and fix the
  field's HTML directly. See [HTML view](help:editor#html-view).
- **A formula shows as plain text:** formulas need Anki's delimiters, `\( … \)` for inline formulas and
  `\[ … \]` for display formulas. See [Formulas](help:editor#formulas).
- **Cards written by an AI assistant:** the MCP server only keeps the formatting the card editor knows and
  removes the rest. Ask the assistant to use simpler formatting.
- **From a CSV file:** check that the separator and the columns are right. The first row only counts as a
  header if it has columns named `front` and `back`. See [CSV](help:data#csv).

## Images are missing

Card images are files in the `media` folder next to the database, and cards refer to them by file name.
An image disappears when the card can no longer find its file.

- **After restoring a backup or moving to a new computer:** the database backup does not include the images.
  Copy the `media` folder as well. See [Backing up](help:data#backing-up).
- **After an Anki import:** only images that the cards show are imported, and each image can be at most
  64 MB. Images that were missing in the Anki package itself are missing here too.
- **iPhone photos (HEIC):** BrainSpace converts them to JPEG on the Mac. On Windows and Linux, HEIC images are
  not supported. Convert them to JPEG or PNG first.
- **Only one image is broken:** edit the card and add the image again. See
  [Images and cropping](help:editor#images-and-cropping).

## macOS asks for microphone permission again

The dialog mode plug-in listens with a small helper program called "BrainSpace Speech". macOS remembers the
microphone and speech recognition permissions for that program, by its signature.

BrainSpace is not signed with an Apple developer certificate yet. Each new version of the helper therefore
looks like a different program to macOS, so after an update macOS asks again. Simply allow it again.

If macOS does not ask and the dialog mode plug-in says the microphone or speech recognition is not allowed:

1. Open **System Settings › Privacy & Security › Microphone** and turn on **BrainSpace Speech**.
2. Do the same under **Privacy & Security › Speech Recognition**.
3. If an old entry is there but does not help, remove it with the **−** button, if your macOS version offers
   one, and start the dialog mode plug-in again so macOS asks anew.

If it still does not work, you can reset the permissions in the Terminal and let macOS ask again:

```
tccutil reset Microphone com.brainspace.speech
tccutil reset SpeechRecognition com.brainspace.speech
```

## The AppImage won't start

- **Make it executable.** Right-click the file, open its properties and allow it to run as a program, or run
  `chmod +x BrainSpace-*.AppImage` in a terminal.
- **FUSE is missing.** An AppImage mounts itself with FUSE. Many newer Linux versions, for example Ubuntu
  22.04 and later, do not install it by default. On Ubuntu and Debian, install it with
  `sudo apt install libfuse2` (on Ubuntu 24.04 the package is called `libfuse2t64`).
- **Without FUSE:** you can also start the AppImage without mounting it. It then unpacks itself into a
  temporary folder each time:

```
./BrainSpace-*.AppImage --appimage-extract-and-run
```

- **The system libraries are missing.** The AppImage uses your system's WebKitGTK and GTK, see
  [The app does not start](help:troubleshooting#the-app-does-not-start).
- **Still stuck?** Start the AppImage from a terminal to see its error messages. Or use the `.deb` package
  instead, which installs everything it needs.

## Updating BrainSpace

Once a day at most, BrainSpace asks GitHub for the latest release when it starts. What happens next depends on how you
installed it:

- **On macOS, and on Windows with the Setup:** BrainSpace downloads a newer version in the background and tells you when
  it is ready. Click **Restart and update** to install it. **Later** hides the notice until the next start.
- **With the `.deb`, the AppImage or the Windows `.zip`:** BrainSpace does not replace itself. It tells you when a
  release has breaking changes (a new major version, before 1.0 a new minor version) or fixes a security problem. Click
  **View release** to open the page with the downloads. **Not now** hides the notice for that release; the notice about
  a security fix comes back after three days.

If the download fails, BrainSpace shows the notice with **View release** for these important releases and stays quiet
about smaller ones. It tries again at the next start.

To look for an update yourself, click **Check now** in **Settings › Updates**. It also shows smaller releases, and works
when automatic updates are off.

Your decks, cards and settings stay as they are. To stop the daily check and the download, switch off **Settings › Updates ›
Automatic updates**. Nothing from your decks or cards is sent either way.

## Updating the AppImage

The AppImage can update itself in place with [AppImageUpdate](https://github.com/AppImageCommunity/AppImageUpdate) or
an app manager built on it, such as AppImageLauncher. It finds the latest BrainSpace release on GitHub and downloads
only the parts of the file that changed. The new version is saved next to the old one, under its own name. With
AppImageUpdate's command line tool, `--overwrite` replaces the old file instead, so a launcher entry that points to it
keeps working:

```
appimageupdatetool --overwrite BrainSpace-*.AppImage
```

If AppImageUpdate says the AppImage has no update information, it is an older version: download the current one once
from the release page, and from then on it can be updated this way. A prerelease (a version such as `1.0.0-beta.1`)
is never updated this way; download it from the release page instead.
