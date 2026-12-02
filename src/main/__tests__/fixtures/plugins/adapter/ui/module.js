globalThis.BrainSpacePlugin = {
  async activate(api) {
    const base = await api.require('base-provider')
    base.register({ id: 'adapter' })
  }
}
