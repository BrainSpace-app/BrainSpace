// The AppImage's update information (https://github.com/AppImage/AppImageSpec/blob/master/draft.md#update-information),
// apart from scripts/package.mjs so that the tests can import it.

const REPOSITORY = ['BrainSpace-app', 'BrainSpace']

/**
 * Where AppImageUpdate and similar tools look for a newer AppImage: the .zsync file of the same architecture in the
 * latest GitHub release, which skips prereleases. A prerelease gets none, so that nothing offers it an older stable
 * release as an update. The version in the file name changes with each release, hence the `*`.
 */
export function appImageUpdateInformation(version, arch) {
  if (version.includes('-')) return null
  return ['gh-releases-zsync', ...REPOSITORY, 'latest', `BrainSpace-*-linux-${arch}.AppImage.zsync`].join('|')
}
