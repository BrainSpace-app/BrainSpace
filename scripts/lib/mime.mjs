// The file types of BrainSpace for Linux's file managers: a MIME type and an icon for each, which the .deb and the
// AppImage install (scripts/package.mjs). macOS gets its icons from the .icns files (scripts/pre-build.ts).

export const FILE_TYPES = [
  { ext: 'bsdeck', mime: 'application/x-brainspace-deck', comment: 'BrainSpace deck', icon: 'deck-file-256.png' },
  { ext: 'bsspace', mime: 'application/x-brainspace-space', comment: 'BrainSpace space', icon: 'space-file-256.png' },
  { ext: 'bsplugin', mime: 'application/x-brainspace-plugin', comment: 'BrainSpace plug-in', icon: 'plugin-file-256.png' }
]

/** The name of a type's icon in the icon theme: its MIME type with the `/` as `-`. */
export const iconName = (type) => type.mime.replace('/', '-')

/** The shared-mime-info file that tells the system what the extensions are; the icon of a type is found by its name. */
export function mimeXml(types = FILE_TYPES) {
  const entries = types.map(
    (type) => `  <mime-type type="${type.mime}">
    <comment>${type.comment}</comment>
    <glob pattern="*.${type.ext}"/>
  </mime-type>`
  )
  return `<?xml version="1.0" encoding="UTF-8"?>
<mime-info xmlns="http://www.freedesktop.org/standards/shared-mime-info">
${entries.join('\n')}
</mime-info>
`
}
