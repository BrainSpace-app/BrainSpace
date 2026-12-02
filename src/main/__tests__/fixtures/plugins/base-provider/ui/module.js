globalThis.BrainSpacePlugin = {
  activate() {
    const providers = []
    return { register: (provider) => providers.push(provider) }
  }
}
