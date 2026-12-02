import { runProgram, type Run } from './runProgram'

/** How large the icons are drawn, in pixels: a file's tile shows them at 3rem, sharp on a Retina screen. */
export const ICON_PIXELS = 128

// Finder's icon of each file, drawn into a PNG: the icon of the app that opens it (a PDF in PDFgear shows
// PDFgear's), as JavaScript for Automation can reach AppKit without a helper to build.
const MAC_ICONS = `ObjC.import('AppKit')
function run(argv) {
  const size = Number(argv[0])
  const ws = $.NSWorkspace.sharedWorkspace
  const out = {}
  for (const path of argv.slice(1)) {
    const image = ws.iconForFile(path)
    const rep = $.NSBitmapImageRep.alloc.initWithBitmapDataPlanesPixelsWidePixelsHighBitsPerSampleSamplesPerPixelHasAlphaIsPlanarColorSpaceNameBytesPerRowBitsPerPixel(null, size, size, 8, 4, true, false, $.NSDeviceRGBColorSpace, 0, 0)
    $.NSGraphicsContext.saveGraphicsState
    $.NSGraphicsContext.setCurrentContext($.NSGraphicsContext.graphicsContextWithBitmapImageRep(rep))
    image.drawInRectFromRectOperationFraction($.NSMakeRect(0, 0, size, size), $.NSZeroRect, $.NSCompositingOperationSourceOver, 1)
    $.NSGraphicsContext.restoreGraphicsState
    out[path] = rep.representationUsingTypeProperties($.NSBitmapImageFileTypePNG, $()).base64EncodedStringWithOptions(0).js
  }
  return JSON.stringify(out)
}`

/**
 * The system's icon of each file or app as a PNG data URL, by its path. Only macOS draws them; elsewhere there are
 * none and the window shows its own.
 */
export async function systemIcons(
  paths: readonly string[],
  size = ICON_PIXELS,
  platform: NodeJS.Platform = process.platform,
  runner: Run = runProgram
): Promise<Record<string, string>> {
  if (platform !== 'darwin' || !paths.length) return {}
  const drawn = JSON.parse(await runner('osascript', ['-l', 'JavaScript', '-e', MAC_ICONS, String(size), ...paths])) as Record<string, unknown>
  return Object.fromEntries(
    Object.entries(drawn).flatMap(([path, png]) => (typeof png === 'string' && png ? [[path, `data:image/png;base64,${png}`]] : []))
  )
}
