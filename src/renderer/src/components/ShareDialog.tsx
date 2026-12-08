import { Shield, ShieldCheck } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { DeckInfo } from '../../../shared/api'
import type { SyncPerson, SyncRole, SyncShare } from '../../../shared/sync'
import styles from '../css/ShareDialog.module.css'
import { useRun } from '../hooks'
import type { Notify } from '../util'
import { Modal } from './Modal'
import { Alert, AlertDescription } from './shadcn/alert'
import { Button } from './shadcn/button'
import { Input } from './shadcn/input'
import { Spinner } from './shadcn/spinner'
import { Switch } from './shadcn/switch'
import { ToggleGroup, ToggleGroupItem } from './shadcn/toggle-group'

const ROLES: Record<SyncRole, string> = { owner: 'Owner', write: 'Can edit', read: 'Can read' }

/**
 * Shares a deck with other users of the sync server: they get the deck and what changes in it, each with their own
 * learning progress. Before sharing, the other user's key is shown as a short code to compare with them.
 */
export function ShareDialog({
  deck,
  notify,
  onClose,
  onExport
}: {
  deck: DeckInfo
  notify: Notify
  onClose: () => void
  /** Opens the dialog that saves the deck as a file instead. */
  onExport?: () => void
}) {
  const [info, setInfo] = useState<SyncShare | null>(null)
  const [name, setName] = useState('')
  const [role, setRole] = useState<Exclude<SyncRole, 'owner'>>('read')
  const [person, setPerson] = useState<SyncPerson | null>(null)
  const [invite, setInvite] = useState(false)
  const [seq, setSeq] = useState('')
  const [busy, setBusy] = useState(false)
  const run = useRun(notify)
  // the name the last lookup was for: an answer for a name that was changed since is dropped
  const lookingUp = useRef('')

  useEffect(() => {
    void run(async () => setInfo(await window.api.syncShareInfo(deck.id)))
  }, [deck.id, run])

  const work = (action: () => Promise<unknown>): void => {
    setBusy(true)
    void run(action).finally(() => setBusy(false))
  }

  const owner = info?.role === 'owner'
  return (
    <Modal title={`Share “${deck.name}”`} onClose={onClose} footer={<><span className="spacer" /><Button variant="outline" onClick={onClose}>Done</Button></>}>
      {!info ? (
        <p className="muted">Looking it up on the sync server…</p>
      ) : !info.available ? (
        <>
          <p className="muted">{info.reason}</p>
          {onExport && (
            <p className="muted small">
              To give someone a copy without a server,{' '}
              <Button variant="link" className={styles.link} onClick={onExport}>
                export the deck as a file
              </Button>
              .
            </p>
          )}
        </>
      ) : (
        <>
          <p className="muted">
            People you share with get this deck with its cards and images, and what changes in it. Everyone keeps their own
            learning progress. The sync server passes it on encrypted and cannot read it. Folders and spaces are not shared:
            they get the deck at the top level, without the notes and PDFs next to it.
          </p>
          {info.pendingRemovals.map((name) => (
            <Alert key={name}>
              <AlertDescription>
                Removal of {name} is not finished: the deck has not got its new key and snapshot yet, so they could still
                read what is added to it.{' '}
                <Button variant="link" className={styles.link} disabled={busy} onClick={() => work(async () => setInfo(await window.api.syncRetryRekey(deck.id)))}>
                  Finish it now
                </Button>
              </AlertDescription>
            </Alert>
          ))}
          <ul className={styles.members}>
            {info.members.map((member) => (
              <li key={member.name} className={styles.member}>
                <div className={styles.who}>
                  <span className={styles.name}>
                    {member.name}
                    {member.name === info.me && ' (you)'}
                  </span>
                  <span className={styles.role}>
                    {ROLES[member.role]}
                    {member.state === 'invited' && ' (invited, not answered yet)'}
                  </span>
                  {member.verified && (
                    <span className={styles.verified} title="You compared this key with them and marked it as verified">
                      <ShieldCheck size={14} /> verified
                    </span>
                  )}
                  {owner && member.role !== 'owner' && (
                    <Button
                      variant="outline"
                      size="xs"
                      disabled={busy || (!member.verified && !member.fingerprint)}
                      title={member.verified ? 'No longer mark their key as verified' : 'Mark their key as verified, after comparing the words with them'}
                      onClick={() => work(async () => setInfo(await window.api.syncVerifyMember(deck.id, member.name, !member.verified, member.fingerprint)))}
                    >
                      {member.verified ? <ShieldCheck size={14} /> : <Shield size={14} />}
                      {member.verified ? 'Verified' : 'Verify'}
                    </Button>
                  )}
                  {owner && member.role === 'write' && member.state !== 'invited' && (
                    <Button
                      variant="outline"
                      size="xs"
                      disabled={busy}
                      title={`Offer the deck to ${member.name}: they become its owner when they accept, under Settings › Sync server › Invitations`}
                      onClick={() =>
                        work(async () => {
                          setInfo(await window.api.syncOfferOwnership(deck.id, member.name))
                          notify(`Offered the deck to ${member.name}`)
                        })
                      }
                    >
                      Make owner
                    </Button>
                  )}
                  {member.role !== 'owner' && (owner || member.name === info.me) && (
                    <Button
                      variant="outline"
                      size="xs"
                      className={styles.remove}
                      disabled={busy}
                      title={member.name === info.me ? 'You keep what you have as your own copy' : 'They keep what they have; they get nothing new'}
                      onClick={() =>
                        work(async () => {
                          try {
                            setInfo(await window.api.syncUnshare(deck.id, member.name))
                            notify(member.name === info.me ? 'You left the deck' : `No longer shared with ${member.name}`)
                          } catch (e) {
                            // the removal is recorded as pending and retried on the next start or sync; show that now
                            setInfo(await window.api.syncShareInfo(deck.id))
                            throw e
                          }
                        })
                      }
                    >
                      {member.name === info.me ? 'Leave' : 'Remove'}
                    </Button>
                  )}
                </div>
                {member.fingerprintWords && <span className={`selectable ${styles.words}`}>{member.fingerprintWords}</span>}
                {member.keyChanged && <span className={styles.changed}>This is not the key you verified for {member.name}. Compare the words with them again before sharing more.</span>}
              </li>
            ))}
          </ul>

          {owner ? (
            <>
              <div className={styles.add}>
                <Input
                  className={styles.user}
                  value={name}
                  placeholder="User name on the sync server"
                  autoCapitalize="none"
                  onChange={(e) => {
                    setName(e.target.value)
                    setPerson(null)
                    lookingUp.current = ''
                  }}
                />
                <ToggleGroup
                  type="single"
                  value={role}
                  aria-label="What they can do"
                  onValueChange={(next) => {
                    // a click on the chosen one would choose none
                    if (next) setRole(next as typeof role)
                  }}
                >
                  <ToggleGroupItem value="read">Can read</ToggleGroupItem>
                  <ToggleGroupItem value="write">Can edit</ToggleGroupItem>
                </ToggleGroup>
                <Button variant="outline" size="sm" disabled={busy || !name.trim()} onClick={() =>
                    work(async () => {
                      lookingUp.current = name
                      const found = await window.api.syncSharePerson(name)
                      if (lookingUp.current === name) setPerson(found)
                    })
                  }>
                  Find
                </Button>
              </div>
              {person && (
                <div className={styles.person}>
                  <p>
                    <b>{person.name}</b> · key <span className={`selectable ${styles.code}`}>{person.fingerprint}</span>
                  </p>
                  <p className={`selectable ${styles.words}`}>{person.fingerprintWords}</p>
                  {info.meFingerprintWords && (
                    <p className="muted small">
                      The words {person.name} sees for you: <span className={`selectable ${styles.code}`}>{info.meFingerprintWords}</span>
                    </p>
                  )}
                  {person.previous && (
                    <Alert variant="destructive">
                      <AlertDescription>
                        {person.changed
                          ? `You verified the key of ${person.name}, but the server now gives another one (earlier: ${person.previousWords ?? person.previous}). It changes when they set up sync anew, but a server that cannot be trusted could also have swapped it.`
                          : `This is not the key this device knew for ${person.name} (${person.previous}). It changes when they set up sync anew, but a server that cannot be trusted could also have swapped it.`}{' '}
                        Share only after comparing the words with {person.name}.
                      </AlertDescription>
                    </Alert>
                  )}
                  <p className="muted small">
                    To be sure the deck goes to the right person, read the words to each other by phone or in person and compare
                    them. A server that cannot be trusted could put another key here.
                  </p>
                  <label className={styles.invite}>
                    <Switch checked={invite} onCheckedChange={setInvite} />
                    <span className="muted small">
                      Invite them first: they see the deck under Settings › Sync server › Invitations and get nothing until they
                      accept.
                    </span>
                  </label>
                  <div className={styles.actions}>
                    <Button
                      disabled={busy}
                      onClick={() =>
                        work(async () => {
                          setInfo(await window.api.syncShare(deck.id, person.name, role, person.fingerprint, invite))
                          notify(invite ? `Invited ${person.name}` : `Shared with ${person.name}`)
                          setPerson(null)
                          setName('')
                          setInvite(false)
                        })
                      }
                    >
                      {busy && <Spinner />}
                      {busy ? 'Sharing…' : invite ? `Invite ${person.name}` : `Share with ${person.name}`}
                    </Button>
                  </div>
                </div>
              )}
              <p className="muted small">
                Removing someone gives the deck a new key, so they cannot read what is added later. What they have already
                fetched stays with them — removing cannot take that back.
              </p>
              <div className={styles.add}>
                <Input
                  className={styles.user}
                  value={seq}
                  placeholder="Number of an update to delete, e.g. one a member cannot use"
                  inputMode="numeric"
                  onChange={(e) => setSeq(e.target.value.replace(/[^0-9]/g, ''))}
                />
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy || !seq}
                  title="Delete this update on the server: the members' apps are told the deck changed, and the server no longer hands it out"
                  onClick={() =>
                    work(async () => {
                      await window.api.syncDeleteUpdate(deck.id, Number(seq))
                      notify(`Update #${seq} deleted`)
                      setSeq('')
                    })
                  }
                >
                  Delete update
                </Button>
              </div>
            </>
          ) : (
            <p className="muted small">
              {info.role === 'read'
                ? 'This deck is shared with you for reading. Changes you make to it stay on this device.'
                : 'This deck is shared with you: what you change, the others get too, also deleting cards.'}
            </p>
          )}
        </>
      )}
    </Modal>
  )
}
