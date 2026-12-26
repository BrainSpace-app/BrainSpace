import Electrobun from 'electrobun/main'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

/**
 * A helper of the app: a native one built by native/build.mjs (macOS only), e.g. `helperPath('pdf', 'brainspace-pdf')`,
 * or the plug-ins' sandbox built by scripts/lib/pluginSandbox.mjs. The build
 * copies it into the app's resources (electrobun.config.ts), also for `pnpm dev`; BRAINSPACE_PROJECT_DIR, set by
 * the dev script, finds it in the project when it was built after the app. Null when it is not there.
 */
export function helperPath(folder: string, binary: string): string | null {
  const candidates = [
    join(Electrobun.PATHS.RESOURCES_FOLDER, 'app', folder, binary),
    ...(process.env.BRAINSPACE_PROJECT_DIR ? [join(process.env.BRAINSPACE_PROJECT_DIR, 'build', folder, binary)] : [])
  ]
  return candidates.find((file) => existsSync(file)) ?? null
}
