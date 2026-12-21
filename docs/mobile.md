# Mobile app (Android, iOS)

BrainSpace also builds as an app for Android and iOS with [Capacitor](https://capacitorjs.com). It is the same
window as the desktop app. On the phone you can create decks, add and edit cards (images included), study and see
statistics, share and import deck files, and import Anki packages. Settings › Sync keeps it the same as the desktop
app, through a folder on the phone (one that Syncthing or a cloud app keeps in sync, chosen in the system's folder
picker) or a WebDAV server. The sync's keys and the WebDAV password are kept in the Android Keystore or the iOS
Keychain.

The mobile app has no plug-ins, MCP server, notes, PDFs, folders, spaces, card graph, CSV import or export, or
backups. Their buttons are hidden.

Folders, spaces and the notes folder are not part of the sync yet, so the phone shows a flat list of decks. A deck
with subdecks that the desktop turned into a folder arrives as separate decks, plus a "Default (<name>)" deck with
the parent deck's own cards. No cards or progress are lost, only the grouping. Syncing folders and spaces is
[#244](https://github.com/BrainSpace-app/BrainSpace/issues/244); syncing notes, PDFs and other files is
[#245](https://github.com/BrainSpace-app/BrainSpace/issues/245).

The app is not in an app store, so you install it yourself (see below). Publishing it in a store has not been decided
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

CI builds the debug APK too. A pull request only checks that it builds; a manual run or a release keeps it as the
artifact `apk-android` for 7 days. Each run signs it with a new debug key, so uninstall the app before you install an
APK from another run (this deletes its data).

The app icon and the splash screens are made from `resources/icon.svg` by `scripts/mobile-icons.mjs`, which draws
them with a Chromium-based browser. Run it again when the icon changes:

```sh
BRAINSPACE_CHROMIUM=/path/to/chrome node scripts/mobile-icons.mjs
```

## Installing

### Android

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

## How it works

- `mobile/vite.config.ts` builds the window from `src/renderer` with `mobile/src/bridge.ts` in place of the
  desktop's Electrobun bridge. `import.meta.env.MODE` is `mobile`, and `platform.ts` sets `isMobile`.
- The window looks like an iOS app on both systems: a tab bar (Home, Decks, Calendar; `TabBar.tsx`) in place of the
  sidebar, a navigation bar with the back button, and small dialogs as sheets. Its styles are in `mobile/src/mobile.css`,
  which only the mobile build loads, so the desktop's stay as they are.
- The desktop's `Store` and `Service` (`src/main/db.ts`, `service.ts`) run in a web worker (`mobile/src/worker.ts`)
  on SQLite compiled to WebAssembly (`@sqlite.org/sqlite-wasm`). The database is a file in the origin private file
  system (OPFS), through SQLite's `opfs-sahpool` VFS. `src/main/serviceHandlers.ts` answers the same channels as
  on the desktop.
- Card images are stored in the app's data folder with `@capacitor/filesystem` (`mobile/src/media.ts`) and shown
  from its Capacitor URL.
- Node's modules, which the shared modules also import for desktop-only parts, are replaced by
  `mobile/src/node.ts` in the mobile bundle.
