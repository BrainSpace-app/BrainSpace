import { readFileSync, writeFileSync } from 'node:fs'
import { androidIdentityProperties } from './lib/mobileIdentity.ts'

const fromRoot = (path) => new URL(`../${path}`, import.meta.url)
const { repository, version } = JSON.parse(readFileSync(fromRoot('package.json'), 'utf8'))

writeFileSync(fromRoot('mobile/android/app/identity.properties'), androidIdentityProperties(repository, version))
