// Stands in for Node's modules in the mobile app's bundle (vite.mobile.config.ts). The worker runs the desktop's
// Store and Service, whose modules also hold what only the desktop uses: opening a database file (main/sqlite.ts),
// deck files (main/deckFile.ts) and the media folder (main/media.ts). Those parts are never called in the mobile
// app; if they were, they fail here with a clear message.

const unavailable =
  (name: string) =>
  (..._args: unknown[]): never => {
    throw new Error(`${name} is not available in the mobile app`)
  }

// node:crypto
export const createHash = unavailable('createHash')
// node:fs
export const existsSync = unavailable('existsSync')
export const mkdirSync = unavailable('mkdirSync')
export const readFileSync = unavailable('readFileSync')
export const writeFileSync = unavailable('writeFileSync')
export const rmSync = unavailable('rmSync')
// node:module; main/sqlite.ts makes its `require` when it loads, and only uses it to open a database file
export const createRequire = (_url: string) => unavailable('require')
// node:path
export const join = unavailable('join')
export const extname = unavailable('extname')
