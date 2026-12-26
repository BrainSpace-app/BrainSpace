# Mobile app (Android, iOS)

BrainSpace also builds as an app for Android and iOS with [Capacitor](https://capacitorjs.com). The phone app is for
studying on the go, with a window of its own and three tabs:

- **Learn**: what is due today, with one button to study it all, and the decks to study one at a time. The **+**
  adds a card (a deck, a front and a back).
- **Statistics**: the streak, today's answers, how much is remembered, the cards by stage, and the reviews due in the
  next two weeks.
- **Settings**: Sync, importing a deck file or an Anki package, and the version.

Settings › Sync keeps it the same as the desktop app, through a folder on the phone (one that Syncthing or a cloud app
keeps in sync, chosen in the system's folder picker) or a WebDAV server. The sync's keys and the WebDAV password are
kept in the Android Keystore or the iOS Keychain. The phone cannot sign in to a BrainSpace sync server yet.

Everything else is for the desktop: editing and browsing cards, deck options, card types other than basic and
reversed (the phone asks them as basic cards), plug-ins, the MCP server, notes, PDFs, folders, spaces, the card graph,
the calendar, CSV import or export, printing, and backups.

The desktop app syncs folders, spaces and the notes folder too, but the phone does not read them yet, so it shows a flat
list of decks. A deck
with subdecks that the desktop turned into a folder arrives as separate decks, plus a "Default (<name>)" deck with
the parent deck's own cards. No cards or progress are lost, only the grouping. Syncing folders and spaces is
[#244](https://github.com/BrainSpace-app/BrainSpace/issues/244); syncing notes, PDFs and other files is
[#245](https://github.com/BrainSpace-app/BrainSpace/issues/245).

The app is not in an app store. On Android, [Obtainium](https://obtainium.imranr.dev) installs it from the GitHub releases
and keeps it up to date; on iOS you build and install it yourself (see below). Publishing it in a store has not been decided
yet. The Play Store would be possible as far as the license is concerned. Apple's App Store would be a problem:
BrainSpace is licensed under the AGPL, its scheduler is ported from Anki, which is AGPL too, and the App Store terms
add restrictions that the AGPL does not allow.

## Building

Requirements:

- Everything from [development.md](development.md).
- For Android: JDK 21 and the Android SDK, with `ANDROID_HOME` set. The dev container has both (see
  `.devcontainer/android-sdk.sh`).
- For iOS: a Mac with Xcode.

```sh
pnpm mobile:build     # builds the window into out/mobile and copies it into mobile/android/ and mobile/ios/
pnpm mobile:apk       # the same, then a debug APK: mobile/android/app/build/outputs/apk/debug/app-debug.apk
pnpm mobile:android   # opens the Android project in Android Studio
pnpm mobile:ios       # opens the iOS project in Xcode
```

`pnpm mobile:apk:release` builds the release APK (see [Releases](#releases)).

CI builds the debug APK too. A pull request only checks that it builds; a manual run keeps it as the artifact
`apk-android` for 7 days. Each run signs it with a new debug key, so uninstall the app before you install an
APK from another run (this deletes its data).

The app icon and the splash screens are made from `resources/icon.svg` by `scripts/mobile-icons.mjs`, which draws
them with a Chromium-based browser. Run it again when the icon changes:

```sh
BRAINSPACE_CHROMIUM=/path/to/chrome node scripts/mobile-icons.mjs
```

## Installing

### Android

Releases carry a signed `BrainSpace-<version>-android.apk`. To install it and get updates:

1. Install [Obtainium](https://obtainium.imranr.dev).
2. On the phone, open [Add BrainSpace to Obtainium](https://apps.obtainium.imranr.dev/redirect?r=obtainium://add/https://github.com/BrainSpace-labs/BrainSpace),
   or add `https://github.com/BrainSpace-labs/BrainSpace` in Obtainium by hand.
3. Install BrainSpace from Obtainium. It reports every new release from then on.

The APK can also be downloaded from the [releases](https://github.com/BrainSpace-labs/BrainSpace/releases) and opened
directly, without update notices.

A debug build is signed with another key, and builds from before the first signed release have another app ID
(`io.github.brainspaceapp.brainspace`), so neither can be updated to a release: sync, uninstall the old app, install
the release and sync again.

#### Debug builds

Copy `app-debug.apk` to the phone and open it. Android asks you to allow installing apps from this source once.
Alternatively, with USB or wireless debugging turned on in the developer options, run `adb install app-debug.apk`.

Wireless debugging (Android 11+) also works from the dev container, which has no USB access. On the phone, open
Developer options › Wireless debugging › Pair device with pairing code, then run `adb pair <ip>:<pairing port>`
and `adb connect <ip>:<port>`.

A debug APK is signed with a debug key. To update an installed app, install a newer build signed with the same key.
Uninstalling the app deletes its data.

### iOS

Open the project with `pnpm mobile:ios`, choose your Apple ID as the team under Signing & Capabilities, connect the
iPhone and run the app.

- With a free Apple ID, the app runs for 7 days. After that, install it again from Xcode; the data is kept.
- With a paid Apple Developer account, the app runs for one year.

## Releases

`pnpm mobile:build` writes `mobile/android/app/identity.properties`, which the Gradle build reads
(`scripts/lib/mobileIdentity.ts`):

- **App ID:** made from `repository` in package.json, `BrainSpace-labs/BrainSpace` becomes
  `io.github.brainspacelabs.brainspace`. Android and iOS treat another ID as another app that starts without the old
  one's data, so a test fails when the ID changes. If the repository moves after the first signed release, keep the old
  ID. The iOS project holds the ID itself, and the same test compares it.
- **Version:** `versionName` is `version` in package.json, and `versionCode` is a number that rises with it. Supported are
  `x.y.z` and `x.y.z-<alpha|beta|rc>.<1 to 29>`.

The release workflow signs the APK and attaches it to the GitHub release. It needs two repository secrets, and without
`ANDROID_KEYSTORE_BASE64` it publishes the release without an APK and leaves a warning in the run. Create the key once:

```sh
keytool -genkeypair -keystore brainspace-release.keystore -storetype PKCS12 -alias brainspace \
  -keyalg RSA -keysize 4096 -validity 10000 -dname "CN=BrainSpace"
base64 < brainspace-release.keystore | gh secret set ANDROID_KEYSTORE_BASE64
gh secret set ANDROID_KEYSTORE_PASSWORD
```

Keep the keystore and its password in a safe place outside GitHub and never commit them. Android only installs an update
signed with the same key, so without it nobody can update an installed app.

To build a signed APK locally, set `ANDROID_KEYSTORE_FILE` (an absolute path) and `ANDROID_KEYSTORE_PASSWORD` and run
`pnpm mobile:apk:release`. Without them the APK is unsigned and cannot be installed.

## How it works

- `mobile/vite.config.ts` builds the phone's window from `mobile/index.html` and `mobile/src/ui`. It shows a few of
  the desktop window's parts (the sync settings, the deck file import, card content) from `src/renderer`, with
  `mobile/src/bridge.ts` in place of the desktop's Electrobun bridge. `import.meta.env.MODE` is `mobile`, and
  `platform.ts` sets `isMobile`.
- `@capacitor/keyboard` shrinks the window above the on-screen keyboard (`resize: 'native'` in
  `capacitor.config.ts`), so a sheet's fields stay in view.
- The desktop's `Store` and `Service` (`src/main/db.ts`, `service.ts`) run in a web worker (`mobile/src/worker.ts`)
  on SQLite compiled to WebAssembly (`@sqlite.org/sqlite-wasm`). The database is a file in the origin private file
  system (OPFS), through SQLite's `opfs-sahpool` VFS. `src/main/serviceHandlers.ts` answers the same channels as
  on the desktop.
- Card images are stored in the app's data folder with `@capacitor/filesystem` (`mobile/src/media.ts`) and shown
  from its Capacitor URL.
- Node's modules, which the shared modules also import for desktop-only parts, are replaced by
  `mobile/src/node.ts` in the mobile bundle.
