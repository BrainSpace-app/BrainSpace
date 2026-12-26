import type { Store } from '../../src/main/db'
import type { Service } from '../../src/main/service'
import type { Handlers } from '../../src/main/serviceHandlers'
import { SHARED_SPACES_SETTING, type MemberRole, type SharedSpaceLinkInput } from '../../src/shared/sharedSpaces'
import type { LiveStep } from '../../src/shared/liveNotes'
import type { ActivityQuery } from '../../src/shared/spaceActivity'
import type { SyncCardVersion, SyncConnect, SyncPlace, SyncRole, SyncTarget } from '../../src/shared/sync'
import { SYNC_SETTING, SyncCore, type SyncPlatform } from '../../src/sync/controller'
import { FileExists, type Files } from '../../src/sync/files'
import type { SyncMedia } from '../../src/sync/transport'
import { EXISTS, type FilesOp, type WindowHost } from './dispatch'
import type { MediaHost } from './fileHandlers'
import { childFolder } from './folderPath'

// The sync in the mobile app's database worker: the controller (sync/controller.ts), with the target's files, the
// folder checks and the secrets answered by the window (syncHost.ts).

/** The target's files, through the window. */
function filesThrough(host: WindowHost, target: SyncTarget): Files {
  const call = (op: FilesOp, ...args: unknown[]): Promise<unknown> => host.call('sync:files', [target, op, args])
  return {
    list: (dir) => call('list', dir) as Promise<string[]>,
    read: (path) => call('read', path) as Promise<Uint8Array | null>,
    write: async (path, data, options) => {
      try {
        await call('write', path, data, options)
      } catch (e) {
        if (e instanceof Error && e.message === `${EXISTS}${path}`) throw new FileExists(path)
        throw e
      }
    },
    remove: (path) => call('remove', path) as Promise<void>
  }
}

/** The media folder, which the worker reaches through the window: the names are read again before each sync. */
function mediaThrough(media: MediaHost): SyncMedia {
  let names = new Set<string>()
  return {
    has: (name) => names.has(name),
    read: async (name) => (await media.read([name])).get(name) ?? null,
    write: async (name, data) => {
      await media.write(new Map([[name, data]]))
      names.add(name)
    },
    refresh: async () => {
      names = new Set((await media.list()).keys())
    }
  }
}

export function mobilePlatform(host: WindowHost, media: MediaHost): SyncPlatform {
  return {
    files: (target) => filesThrough(host, target),
    folder: {
      exists: (path) => host.call('sync:folderExists', [path]) as Promise<boolean>,
      isEmpty: async (path) => ((await host.call('sync:folderNames', [path])) as string[]).length === 0,
      child: childFolder,
      make: (path) => host.call('sync:makeFolder', [path]) as Promise<void>
    },
    media: mediaThrough(media),
    secrets: {
      get: (name) => host.call('secrets:get', [name]) as Promise<string | null>,
      set: (name, value) => host.call('secrets:set', [name, value]) as Promise<void>,
      delete: (name) => host.call('secrets:delete', [name]) as Promise<void>
    }
  }
}

export function createSync({ store, service, host, media }: { store: Store; service: Service; host: WindowHost; media: MediaHost }): SyncCore {
  return new SyncCore({
    store,
    service,
    platform: mobilePlatform(host, media),
    emit: (status) => host.emit('sync:status', status),
    changed: (change) => host.emit('data:changed', change),
    onPresence: (presence) => host.emit('sync:presence', presence),
    onSharedSpaces: (spaces) => host.emit('sharedSpaces:changed', spaces),
    onSpaceActivity: (space) => host.emit('spaceActivity:changed', space),
    onLiveNote: (session) => host.emit('sharedSpaces:liveChanged', session)
  })
}

/**
 * The worker's `sync:` channels, and the settings channels without the sync's setting, which holds its state and is
 * changed only through the sync (as handlers.ts does on the desktop).
 */
export function syncChannels(sync: SyncCore, service: Service): Handlers {
  return {
    'sync:status': () => sync.status(),
    'sync:inspect': (target: SyncTarget) => sync.inspect(target),
    'sync:connect': (input: SyncConnect) => sync.connect(input),
    'sync:now': () => sync.now(),
    'sync:setFiles': (on: boolean) => sync.setFiles(on),
    'sync:sendHeldBack': () => sync.sendHeldBack(),
    'sync:changePassword': (place: SyncPlace, password: string) => sync.changePassword(place, password),
    'sync:unlock': (place: SyncPlace, input: { password: string | null; webdavPassword: string | null }) => sync.unlock(place, input),
    'sync:disconnect': (place: SyncPlace) => sync.disconnect(place),
    'sync:serverInfo': (address: string) => sync.serverInfo(address),
    'sync:signIn': (address: string, how: 'window' | 'browser') => sync.signIn(address, how),
    'sync:signInAgain': (how: 'window' | 'browser') => sync.signInAgain(how),
    'sync:stopSignIn': () => sync.stopSignIn(),
    'sync:shareInfo': (deckId: number) => sync.shareInfo(deckId),
    'sync:deckSharedAlone': (deckId: number) => sync.deckSharedAlone(deckId),
    'sync:sharePerson': (name: string) => sync.sharePerson(name),
    'sync:share': (deckId: number, name: string, role: Exclude<SyncRole, 'owner'>, confirmed: string, invite?: boolean) => sync.share(deckId, name, role, confirmed, invite),
    'sync:verifyMember': (deckId: number, name: string, verified: boolean, shown: string | null) => sync.verifyMember(deckId, name, verified, shown),
    'sync:cardVersions': (cardId: number) => sync.cardVersions(cardId),
    'sync:cardConflict': (cardId: number) => sync.cardConflict(cardId),
    'sync:restoreCardVersion': (cardId: number, version: SyncCardVersion) => sync.restoreCardVersion(cardId, version),
    'sync:presence': (cardId: number) => sync.sendPresence(cardId),
    'sync:deleteUpdate': (deckId: number, seq: number) => sync.deleteUpdate(deckId, seq),
    'sync:offerOwnership': (deckId: number, name: string) => sync.offerOwnership(deckId, name),
    'sync:invitations': () => sync.serverInvitations(),
    'sync:acceptInvitation': (owner: string, doc: string) => sync.acceptServerInvitation(owner, doc),
    'sync:declineInvitation': (owner: string, doc: string) => sync.declineServerInvitation(owner, doc),
    'sync:blockUser': (name: string) => sync.blockServerUser(name),
    'sync:unblockUser': (name: string) => sync.unblockServerUser(name),
    'sync:blocked': () => sync.serverBlocked(),
    'sync:unshare': (deckId: number, name: string) => sync.unshare(deckId, name),
    'sync:retryRekey': (deckId: number) => sync.retryRekey(deckId),
    'sync:sessions': () => sync.serverSessions(),
    'sync:endSession': (id: string) => sync.endServerSession(id),
    'sync:signOutEverywhere': () => sync.signOutEverywhere(),
    'sync:identities': () => sync.serverIdentities(),
    'sync:linkIdentity': (provider: string) => sync.serverLinkIdentity(provider),
    'sync:unlinkIdentity': (id: string) => sync.serverUnlinkIdentity(id),
    'sync:changeAccountPassword': (current: string, password: string) => sync.serverChangePassword(current, password),
    'sync:passwordLink': () => sync.serverPasswordLink(),
    'sync:storage': () => sync.serverStorage(),
    'sharedSpaces:list': () => sync.sharedSpaces(),
    'sharedSpaces:info': (path: string, maySync?: boolean) => sync.sharedSpaceInfo(path, maySync),
    'sharedSpaces:share': (path: string) => sync.shareSpace(path),
    'sharedSpaces:person': (name: string) => sync.sharePerson(name),
    'sharedSpaces:add': (path: string, name: string, role: MemberRole, confirmed: string) => sync.sharedSpaceAdd(path, name, role, confirmed),
    'sharedSpaces:setRole': (path: string, name: string, role: MemberRole) => sync.sharedSpaceSetRole(path, name, role),
    'sharedSpaces:verify': (path: string, name: string, verified: boolean, shown: string | null) => sync.sharedSpaceVerify(path, name, verified, shown),
    'sharedSpaces:remove': (path: string, name: string) => sync.sharedSpaceRemove(path, name),
    'sharedSpaces:createLink': (path: string, input: SharedSpaceLinkInput) => sync.sharedSpaceCreateLink(path, input),
    'sharedSpaces:revokeLink': (path: string, id: string) => sync.sharedSpaceRevokeLink(path, id),
    'sharedSpaces:openLink': (url: string) => sync.sharedSpaceOpenLink(url),
    'sharedSpaces:join': (url: string) => sync.sharedSpaceJoin(url),
    'sharedSpaces:lost': () => sync.sharedSpacesLost(),
    'sharedSpaces:takeBack': (doc: string) => sync.sharedSpaceTakeBack(doc),
    'sharedSpaces:leave': (path: string) => sync.sharedSpaceLeave(path),
    'sharedSpaces:here': (path: string) => sync.sharedSpaceHere(path),
    'sharedSpaces:open': (path: string | null, beside?: string | null) => sync.sharedSpaceOpen(path, beside),
    'spaceActivity:list': (space: string, query: ActivityQuery) => sync.spaceActivity(space, query),
    'spaceActivity:seen': (space: string) => sync.spaceActivitySeen(space),
    'spaceActivity:unseen': () => sync.spaceActivityUnseen(),
    'spaceActivity:workingOn': (space: string, item: { path: string } | { deckId: number } | null) => sync.spaceWorkingOn(space, item),
    'spaceActivity:workers': (space: string) => sync.spaceWorkers(space),
    'sharedSpaces:liveJoin': (path: string, text: string, base: string) => sync.liveNoteJoin(path, text, base),
    'sharedSpaces:liveSync': (session: string, step: LiveStep) => sync.liveNoteSync(session, step),
    'sharedSpaces:liveLeave': (session: string) => sync.liveNoteLeave(session),
    'sharedSpaces:clipboardLink': () => null,
    'settings:get': () => {
      const settings = service.settings()
      delete settings[SYNC_SETTING]
      return settings
    },
    'settings:set': (key: string, value: unknown) => {
      if (key === SYNC_SETTING || key === SHARED_SPACES_SETTING) throw new Error('This setting cannot be changed from the window')
      service.setSetting(key, value)
    }
  }
}
