import { describe, expect, it } from 'vitest'
import { outputFilter } from './buildOutput.mjs'

const actool = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>com.apple.actool.compilation-results</key>
	<dict>
		<key>output-files</key>
		<array>
			<string>/x/out/app/stable-macos-arm64/BrainSpace.app/Contents/Resources/Assets.car</string>
		</array>
	</dict>
</dict>
</plist>
`

/** Runs `text` through a filter in pieces of `size` characters. */
function run(text, size = text.length) {
  const filter = outputFilter()
  let out = ''
  for (let i = 0; i < text.length; i += size) out += filter.push(text.slice(i, i + size))
  return out + filter.end()
}

describe('the build output', () => {
  it('drops actool’s results and keeps the lines around them', () => {
    const text = `vite done\n${actool}compressing update bundle...\n${actool}electrobun build complete\n`
    expect(run(text)).toBe('vite done\ncompressing update bundle...\nelectrobun build complete\n')
  })

  it('does so also when the output comes in small pieces', () => {
    const text = `before\n${actool}after\n`
    for (const size of [1, 3, 17, 64]) expect(run(text, size)).toBe('before\nafter\n')
  })

  it('keeps other plists, also unfinished ones', () => {
    const other = '<?xml version="1.0"?>\n<plist version="1.0">\n<dict><key>error</key></dict>\n</plist>\n'
    expect(run(other)).toBe(other)
    expect(run('<?xml version="1.0"?>\n<plist>')).toBe('<?xml version="1.0"?>\n<plist>')
  })

  it('drops hdiutil’s deprecation warning and keeps its other messages', () => {
    const warning = "hdiutil: WARNING: 'hdiutil create -volname -format ...' is deprecated. Please use 'diskutil image create from/blank --volumeName --format ...' instead.\n"
    expect(run(`${warning}hdiutil: create failed - No space left on device\n`)).toBe('hdiutil: create failed - No space left on device\n')
  })

  it('keeps a last line without a line break', () => {
    expect(run('created: BrainSpace-stable.dmg')).toBe('created: BrainSpace-stable.dmg')
  })
})
