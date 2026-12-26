// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SMOKE_MODE_FLAG } from '../../shared/smoke'
import { PluginView } from './plugins/PluginBoundary'

const { api, page } = vi.hoisted(() => ({
  api: { mediaBase: vi.fn(), ownTitleBar: vi.fn(), settings: vi.fn(), pluginUiReport: vi.fn() },
  page: { render: (): React.ReactNode => null }
}))
vi.mock('./bridge', () => ({ api, call: () => () => Promise.resolve() }))
vi.mock('./App', () => ({ App: () => page.render() }))

const fail = (message: string) => (): never => {
  throw new Error(message)
}

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  document.body.innerHTML = '<div id="root"></div>'
  api.mediaBase.mockResolvedValue('http://127.0.0.1:1/')
  api.ownTitleBar.mockResolvedValue(false)
  api.settings.mockResolvedValue({})
  api.pluginUiReport.mockResolvedValue(undefined)
  page.render = () => <p>Dashboard</p>
  Object.assign(window, { [SMOKE_MODE_FLAG]: true })
  vi.resetModules()
})

afterEach(() => vi.restoreAllMocks())

async function start(shown: string): Promise<string[]> {
  await import('./main')
  await vi.waitFor(() => expect(document.body.textContent).toContain(shown))
  return (await import('./smokeCapture')).smokeErrors
}

describe('the start of the window', () => {
  it('shows the app when everything loads', async () => {
    const smokeErrors = await start('Dashboard')
    expect(document.querySelector('[role="alert"]')).toBeNull()
    expect(smokeErrors).toEqual([])
  })

  it.each(['mediaBase', 'ownTitleBar', 'settings'] as const)('shows the error when %s fails, and the start check sees it', async (request) => {
    api[request].mockRejectedValue(new Error(`${request} is broken`))
    const smokeErrors = await start(`${request} is broken`)
    expect(document.body.textContent).toContain('Something went wrong')
    expect(document.body.textContent).not.toContain('Dashboard')
    expect(smokeErrors.join()).toContain(`${request} is broken`)
  })

  it('shows the error when a component throws, and the start check sees it', async () => {
    page.render = fail('the page is broken')
    const smokeErrors = await start('the page is broken')
    expect(document.body.textContent).toContain('Something went wrong')
    expect(smokeErrors.join()).toContain('the page is broken')
  })

  it('reloads the window on request', async () => {
    const reload = vi.spyOn(window.location, 'reload').mockImplementation(() => {})
    page.render = fail('the page is broken')
    await start('the page is broken')
    document.querySelector('button')!.click()
    expect(reload).toHaveBeenCalledOnce()
  })

  it('leaves a plug-in part that throws to the plug-in boundary', async () => {
    page.render = () => (
      <>
        <p>Dashboard</p>
        <PluginView pluginId="bad" render={fail('the part is broken')} props={{}} />
      </>
    )
    await start('bad failed')
    expect(document.body.textContent).toContain('Dashboard')
    expect(document.body.textContent).not.toContain('Something went wrong')
  })
})
