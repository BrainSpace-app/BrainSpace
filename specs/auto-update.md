# Automatic updates

## Goal

BrainSpace downloads a newer release in the background and installs it when the user clicks **Restart and update**.
Until now it only shows a link to the release page, and only for releases with breaking changes or a security fix.

## Acceptance criteria

- [ ] The macOS app and the app installed with the Windows Setup download any newer release, patch versions included, at
      startup and then show "BrainSpace x.y.z is ready to install".
- [ ] **Restart and update** finishes the normal shutdown (sync, plug-ins, database), installs the update and starts the
      new version. The app never restarts by itself.
- [ ] **Later** hides the notice until the next start. **What's new** opens the release page. The notice is a banner in the
      window: it takes no focus and covers nothing.
- [ ] Settings › Updates › **Check now** asks GitHub at once, tells any newer release, and tells "You have the latest
      version" from a check that failed.
- [ ] The .deb, the AppImage and the Windows .zip never replace themselves. They keep the notice with **View release**.
- [ ] When the download fails, the app behaves as before: a notice with a link for a major or security release, else
      nothing.
- [ ] An older release never replaces a newer app, for example a prerelease.
- [ ] Settings › Updates › Automatic updates switches the daily check and the download off.
- [ ] A release carries the update files for macOS and Windows.
- [ ] `docs/help/troubleshooting.md` describes it.

## Implementation notes

- Electrobun's native `Updater` checks, downloads, verifies (SHA-256) and installs. `release.baseUrl` in
  `electrobun.config.ts` points to `https://github.com/<repository>/releases/latest/download`, which leaves
  prereleases out.
- `src/main/updateCheck.ts` still asks GitHub once a day and decides whether a release is newer. Only then does
  `src/main/selfUpdate.ts` start the updater, which itself only compares build hashes.
- The app's `before-quit` handler holds the first quit until the shutdown is done, which would cancel the update. So the
  shutdown runs first and the update is applied after it.
- `scripts/package.mjs` copies the update files into `dist/release/` and sets `updateAuthority` to `external` in the
  packages that must not replace themselves.
- `scripts/check-binaries.mjs` does not read `.json` files: `ci.yml` skips them.

## Out of scope

- Delta patches (`generatePatch`): every update downloads the whole app, about 45 to 55 MB.
- Installing without a click, for example when the app quits.
- Self-updating .deb, AppImage and Windows .zip packages.
- Developer signatures for macOS and Windows.
