#!/usr/bin/env node
// Makes the release packages from `pnpm dist`'s output in dist/ and puts them into dist/release/, for this
// system and architecture:
//
//   macOS    BrainSpace-<version>-macos-<arch>.dmg            Electrobun's .dmg, renamed
//   Windows  BrainSpace-<version>-win-<arch>-Setup.zip        Electrobun's installer (Setup.exe and its payload)
//            BrainSpace-<version>-win-<arch>.zip              the app itself, to run from any folder
//   Linux    brainspace_<debian version>_<amd64|arm64>.deb    the app in /opt/BrainSpace, started as `brainspace`
//            BrainSpace-<version>-linux-<arch>.AppImage       the app in one file (needs appimagetool)
//            BrainSpace-<version>-linux-<arch>.AppImage.zsync for AppImageUpdate (not for a prerelease)
//
// Electrobun's own Linux installer (a .tar.gz with a self-extracting `installer`) and the update files
// for Linux are not release packages. On macOS and Windows the update files (stable-<os>-<arch>-*: the archive,
// update.json and checksum.json) are copied as they are: the installed app updates itself from them.
// The .deb, the AppImage and the Windows .zip are made from the update archive dist/stable-<os>-<arch>-*.tar.zst,
// which holds the whole app (the folder in out/app/ is only a launcher that unpacks it on first start).
//
//   node scripts/package.mjs [--no-appimage]
//
// appimagetool is taken from $APPIMAGETOOL or the PATH (https://github.com/AppImage/appimagetool); --no-appimage
// skips the AppImage where it is not installed. The .deb needs dpkg-deb.
import { execFileSync } from 'node:child_process'
import { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, join, relative } from 'node:path'
import { parseArgs } from 'node:util'
import { zipSync } from 'fflate'
import { appImageUpdateInformation } from './lib/appimage.mjs'
import { extractTarZst } from './lib/archive.mjs'
import { debianText, debianVersion } from './lib/debian.mjs'
import { FILE_TYPES, iconName, mimeXml } from './lib/mime.mjs'

const { values } = parseArgs({ options: { 'no-appimage': { type: 'boolean', default: false } } })
const root = join(import.meta.dirname, '..')
const dist = join(root, 'dist')
const release = join(dist, 'release')
const work = join(root, 'out', 'package')
const { version, description, repository } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const os = { darwin: 'macos', win32: 'win', linux: 'linux' }[process.platform]
const arch = process.arch
if (!os || !['x64', 'arm64'].includes(arch)) throw new Error(`unsupported system ${process.platform}-${arch}`)
const name = (suffix) => `BrainSpace-${version}-${os}-${arch}${suffix}`
// here, not in deb(): a version the .deb cannot have stops the packaging on every system, before anything is unpacked
const debVersion = debianVersion(version)

/** The one file in dist/ whose name matches, else an error. */
function distFile(pattern) {
  const found = existsSync(dist) ? readdirSync(dist).filter((f) => pattern.test(f)) : []
  if (found.length !== 1) throw new Error(`expected one file like ${pattern} in dist/, found ${found.length} (run pnpm dist)`)
  return join(dist, found[0])
}

/** The app unpacked from the update archive into out/package/app; returns the app's folder. */
function unpackApp() {
  const dir = join(work, 'app')
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  extractTarZst(distFile(new RegExp(`^stable-${os}-${arch}-.*\\.tar\\.zst$`)), dir)
  const entries = readdirSync(dir)
  if (entries.length !== 1) throw new Error(`expected one folder in the update archive, found ${entries.join(', ') || 'nothing'}`)
  const app = join(dir, entries[0])
  leaveUpdatesToOthers(app)
  return app
}

function leaveUpdatesToOthers(app) {
  const path = join(app, 'Resources', 'version.json')
  writeFileSync(path, JSON.stringify({ ...JSON.parse(readFileSync(path, 'utf8')), updateAuthority: 'external' }))
}

function updateFiles() {
  return ['update\\.json', 'checksum\\.json', '.*\\.tar\\.zst'].map((suffix) => {
    const from = distFile(new RegExp(`^stable-${os}-${arch}-${suffix}$`))
    const to = join(release, basename(from))
    copyFileSync(from, to)
    return to
  })
}

const run = (cmd, args, env = {}, cwd = undefined) =>
  execFileSync(cmd, args, { stdio: 'inherit', cwd, env: { ...process.env, ...env } })

function walk(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) walk(full, out)
    else out.push(full)
  }
  return out
}

/** 755 for folders and executables, 644 for the rest, as a package installed by root should have them. */
function normalizeModes(dir) {
  chmodSync(dir, 0o755)
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) normalizeModes(full)
    else if (entry.isFile()) chmodSync(full, statSync(full).mode & 0o111 ? 0o755 : 0o644)
  }
}

/** The MIME types of the app's files and their icons, in the share folder of a .deb (`usr/share`) or an AppDir. */
function installFileTypes(share) {
  mkdirSync(join(share, 'mime/packages'), { recursive: true })
  writeFileSync(join(share, 'mime/packages/brainspace.xml'), mimeXml())
  const icons = join(share, 'icons/hicolor/256x256/mimetypes')
  mkdirSync(icons, { recursive: true })
  for (const type of FILE_TYPES) copyFileSync(join(root, 'resources', type.icon), join(icons, `${iconName(type)}.png`))
}

/** The app's .desktop entry, for the .deb and the AppImage. */
const desktopEntry = (exec) => `[Desktop Entry]
Type=Application
Name=BrainSpace
Comment=${description}
Exec=${exec} %U
Icon=brainspace
Terminal=false
StartupWMClass=BrainSpace
Categories=Education;
`

function deb(app) {
  const debArch = { x64: 'amd64', arm64: 'arm64' }[arch]
  const pkg = join(work, 'deb')
  rmSync(pkg, { recursive: true, force: true })
  cpSync(app, join(pkg, 'opt/BrainSpace'), { recursive: true, verbatimSymlinks: true })
  mkdirSync(join(pkg, 'usr/bin'), { recursive: true })
  // a script, not a symlink: Electrobun's launcher finds the app from the path it was started as
  writeFileSync(join(pkg, 'usr/bin/brainspace'), '#!/bin/sh\nexec /opt/BrainSpace/bin/launcher "$@"\n')
  chmodSync(join(pkg, 'usr/bin/brainspace'), 0o755)
  mkdirSync(join(pkg, 'usr/share/applications'), { recursive: true })
  writeFileSync(join(pkg, 'usr/share/applications/brainspace.desktop'), desktopEntry('brainspace'))
  mkdirSync(join(pkg, 'usr/share/pixmaps'), { recursive: true })
  copyFileSync(join(root, 'resources/icon.png'), join(pkg, 'usr/share/pixmaps/brainspace.png'))
  installFileTypes(join(pkg, 'usr/share'))
  mkdirSync(join(pkg, 'usr/share/doc/brainspace'), { recursive: true })
  // the AGPL in full: Debian's /usr/share/common-licenses does not have it
  writeFileSync(
    join(pkg, 'usr/share/doc/brainspace/copyright'),
    `${readFileSync(join(root, 'scripts/lib/debian-copyright'), 'utf8').replace('@REPOSITORY@', repository)}License: AGPL-3.0-or-later
${debianText(readFileSync(join(root, 'LICENSE'), 'utf8'))}
`
  )
  normalizeModes(pkg)
  const kib = Math.ceil(walk(pkg).reduce((sum, f) => sum + statSync(f).size, 0) / 1024)
  mkdirSync(join(pkg, 'DEBIAN'))
  // the system webview and GTK, which Electrobun's libNativeWrapper.so links against (t64: Ubuntu 24.04 and later)
  writeFileSync(
    join(pkg, 'DEBIAN/control'),
    `Package: brainspace
Version: ${debVersion}
Architecture: ${debArch}
Maintainer: BrainSpace <noreply@brainspace.invalid>
Installed-Size: ${kib}
Depends: libwebkit2gtk-4.1-0, libgtk-3-0t64 | libgtk-3-0, libsoup-3.0-0, libayatana-appindicator3-1
Section: education
Priority: optional
Homepage: https://github.com/${repository}
Description: ${description}
${debianText(`BrainSpace is a desktop app for learning with flashcards. It schedules
reviews with a TypeScript port of Anki's scheduler and the FSRS memory model.
Cards and images are stored locally, in a SQLite database and a media folder.`)}
`
  )
  // dpkg-deb refuses a group- or world-writable control folder, which a umask of 0 (the CI container) gives
  normalizeModes(join(pkg, 'DEBIAN'))
  const out = join(release, `brainspace_${debVersion}_${debArch}.deb`)
  run('dpkg-deb', ['--build', '--root-owner-group', '-Zxz', pkg, out])
  return out
}

function appImage(app) {
  const tool = process.env.APPIMAGETOOL || 'appimagetool'
  const appDir = join(work, 'BrainSpace.AppDir')
  rmSync(appDir, { recursive: true, force: true })
  cpSync(app, join(appDir, 'usr/lib/BrainSpace'), { recursive: true, verbatimSymlinks: true })
  writeFileSync(
    join(appDir, 'AppRun'),
    '#!/bin/sh\nHERE="$(dirname "$(readlink -f "$0")")"\nexec "$HERE/usr/lib/BrainSpace/bin/launcher" "$@"\n'
  )
  chmodSync(join(appDir, 'AppRun'), 0o755)
  writeFileSync(join(appDir, 'brainspace.desktop'), desktopEntry('BrainSpace'))
  copyFileSync(join(root, 'resources/icon.png'), join(appDir, 'brainspace.png'))
  copyFileSync(join(root, 'resources/icon.png'), join(appDir, '.DirIcon'))
  installFileTypes(join(appDir, 'usr/share'))
  normalizeModes(appDir)
  const out = join(release, name('.AppImage'))
  const updateInformation = appImageUpdateInformation(version, arch, repository)
  const update = updateInformation ? ['--updateinformation', updateInformation] : []
  // APPIMAGE_EXTRACT_AND_RUN: appimagetool is an AppImage itself, and CI runners have no FUSE. It writes the .zsync
  // file into the current folder, hence release/.
  run(
    tool,
    ['--no-appstream', ...update, appDir, out],
    { ARCH: { x64: 'x86_64', arm64: 'aarch64' }[arch], APPIMAGE_EXTRACT_AND_RUN: '1' },
    release
  )
  if (!updateInformation) return [out]
  const zsync = `${out}.zsync`
  if (!existsSync(zsync)) throw new Error(`appimagetool wrote no ${relative(root, zsync)}`)
  return [out, zsync]
}

function zip(app) {
  const files = {}
  for (const file of walk(app)) files[relative(join(app, '..'), file).split('\\').join('/')] = readFileSync(file)
  const out = join(release, name('.zip'))
  writeFileSync(out, zipSync(files, { level: 6 }))
  return out
}

rmSync(release, { recursive: true, force: true })
mkdirSync(release, { recursive: true })
const made = []
if (os === 'macos') {
  made.push(join(release, name('.dmg')))
  copyFileSync(distFile(/\.dmg$/), made[0])
  made.push(...updateFiles())
} else if (os === 'win') {
  made.push(join(release, name('-Setup.zip')))
  copyFileSync(distFile(/-Setup\.zip$/), made[0])
  made.push(zip(unpackApp()))
  made.push(...updateFiles())
} else {
  const app = unpackApp()
  made.push(deb(app))
  if (values['no-appimage']) console.log('AppImage skipped (--no-appimage)')
  else made.push(...appImage(app))
}
for (const file of made) console.log(`${relative(root, file)}  ${(statSync(file).size / 1e6).toFixed(1)} MB`)
