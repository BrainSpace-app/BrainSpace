import type { SharedSpaceLink } from '../../shared/sharedSpaces'

const DOWNLOAD = 'https://github.com/BrainSpace-app/BrainSpace/releases/latest'

export type UsableLink = SharedSpaceLink & { url: string }

export const isUsable = (link: SharedSpaceLink): link is UsableLink => link.url !== null

export const serverOf = (url: string): string => url.replace(/\/join\/[^/]*$/, '')

export const invitationText = (space: string, url: string): string =>
  [
    `Join my space “${space}” in BrainSpace.`,
    '',
    url,
    '',
    `1. Install BrainSpace: ${DOWNLOAD}`,
    '2. Copy the link above. In BrainSpace, click New › Join a shared space….',
    `3. Sign in to ${serverOf(url)} and click Join space.`,
    '',
    'Whoever has the link can join, so keep it private.'
  ].join('\n')
