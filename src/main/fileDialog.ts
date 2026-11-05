// The file types for Electrobun's open dialog (Utils.openFileDialog). macOS and Windows take extensions
// ("csv,tsv"); on Linux, Electrobun hands each entry to GTK as a pattern as it is, where "csv" would only match a
// file named "csv", so the dialog would show nothing but folders.

/** A pattern for files with this extension in any case, e.g. "*.[cC][sS][vV]": GTK's patterns are case-sensitive. */
const anyCase = (extension: string): string =>
  '*.' + [...extension].map((ch) => (ch.toLowerCase() === ch.toUpperCase() ? ch : `[${ch.toLowerCase()}${ch.toUpperCase()}]`)).join('')

/** `allowedFileTypes` for files with these extensions (without the dot) on this platform. */
export function dialogFileTypes(extensions: string[], platform: NodeJS.Platform = process.platform): string {
  return (platform === 'linux' ? extensions.map(anyCase) : extensions).join(',')
}
