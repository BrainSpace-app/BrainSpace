export function refuseCredentials(url: URL): void {
  if (url.username || url.password) throw new Error('Leave the user name and password out of the address and enter them separately.')
}
