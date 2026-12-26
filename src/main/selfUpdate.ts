interface AvailableUpdate {
  version: string
  updateAvailable: boolean
  updateReady: boolean
  error: string
}

export interface SelfUpdater {
  getLocalInfo(): Promise<{ baseUrl: string; updateAuthority?: string }>
  checkForUpdate(): Promise<AvailableUpdate>
  downloadUpdate(): Promise<void>
  updateInfo(): AvailableUpdate
  applyUpdate(): Promise<void>
}

export async function prepareUpdate(updater: SelfUpdater, version: string): Promise<boolean> {
  try {
    const { baseUrl, updateAuthority } = await updater.getLocalInfo()
    if (!baseUrl || updateAuthority !== 'direct') return false
    const found = await updater.checkForUpdate()
    if (found.error) throw new Error(found.error)
    if (!found.updateAvailable || found.version !== version) return false
    await updater.downloadUpdate()
    const downloaded = updater.updateInfo()
    if (downloaded.error) throw new Error(downloaded.error)
    return downloaded.updateReady
  } catch (error) {
    console.error('downloading the update failed', error)
    return false
  }
}

export async function applyUpdateAndQuit(updater: SelfUpdater, quit: () => void): Promise<void> {
  try {
    await updater.applyUpdate()
  } catch (error) {
    console.error('installing the update failed', error)
  } finally {
    quit()
  }
}
