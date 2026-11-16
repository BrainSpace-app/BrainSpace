import { useEffect, useState } from 'react'
import type { DeckInfo } from '../../../shared/api'
import type { SyncPerson, SyncRole, SyncShare } from '../../../shared/sync'
import styles from '../css/ShareDialog.module.css'
import { useRun } from '../hooks'
import type { Notify } from '../util'
import { Modal } from './Modal'
import { Segmented } from './ui'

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
  const [busy, setBusy] = useState(false)
  const run = useRun(notify)

  useEffect(() => {
    void run(async () => setInfo(await window.api.syncShareInfo(deck.id)))
  }, [deck.id, run])

  const work = (action: () => Promise<unknown>): void => {
    setBusy(true)
    void run(action).finally(() => setBusy(false))
  }

  const owner = info?.role === 'owner'
  return (
    <Modal title={`Share “${deck.name}”`} onClose={onClose} footer={<><span className="spacer" /><button onClick={onClose}>Done</button></>}>
      {!info ? (
        <p className="muted">Looking it up on the sync server…</p>
      ) : !info.available ? (
        <>
          <p className="muted">{info.reason}</p>
          {onExport && (
            <p className="muted small">
              To give someone a copy without a server,{' '}
              <button className={`link ${styles.link}`} onClick={onExport}>
                export the deck as a file
              </button>
              .
            </p>
          )}
        </>
      ) : (
        <>
          <p className="muted">
            People you share with get this deck with its subdecks and images, and what changes in it. Everyone keeps their own
            learning progress. The sync server passes it on encrypted and cannot read it.
          </p>
          <ul className={styles.members}>
            {info.members.map((member) => (
              <li key={member.name} className={styles.member}>
                <span className={styles.name}>
                  {member.name}
                  {member.name === info.me && ' (you)'}
                </span>
                <span className={styles.role}>{ROLES[member.role]}</span>
                {member.role !== 'owner' && (owner || member.name === info.me) && (
                  <button
                    className="small-button danger"
                    disabled={busy}
                    title={member.name === info.me ? 'You keep what you have as your own copy' : 'They keep what they have; they get nothing new'}
                    onClick={() =>
                      work(async () => {
                        setInfo(await window.api.syncUnshare(deck.id, member.name))
                        notify(member.name === info.me ? 'You left the deck' : `No longer shared with ${member.name}`)
                      })
                    }
                  >
                    {member.name === info.me ? 'Leave' : 'Remove'}
                  </button>
                )}
              </li>
            ))}
          </ul>

          {owner ? (
            <>
              <div className={styles.add}>
                <input
                  value={name}
                  placeholder="User name on the sync server"
                  autoCapitalize="none"
                  onChange={(e) => {
                    setName(e.target.value)
                    setPerson(null)
                  }}
                />
                <Segmented
                  value={role}
                  options={[
                    ['read', 'Can read'],
                    ['write', 'Can edit']
                  ]}
                  onChange={setRole}
                />
                <button disabled={busy || !name.trim()} onClick={() => work(async () => setPerson(await window.api.syncSharePerson(name)))}>
                  Find
                </button>
              </div>
              {person && (
                <div className={styles.person}>
                  <p>
                    <b>{person.name}</b> · key <span className={`selectable ${styles.code}`}>{person.fingerprint}</span>
                  </p>
                  <p className="muted small">
                    To be sure the deck goes to the right person, compare this code with the one {person.name} sees for you
                    (Settings › Sync on their device shows theirs). A server that cannot be trusted could put another key here.
                  </p>
                  <div className={styles.actions}>
                    <button
                      className="primary"
                      disabled={busy}
                      onClick={() =>
                        work(async () => {
                          setInfo(await window.api.syncShare(deck.id, person.name, role))
                          notify(`Shared with ${person.name}`)
                          setPerson(null)
                          setName('')
                        })
                      }
                    >
                      {busy ? 'Sharing…' : `Share with ${person.name}`}
                    </button>
                  </div>
                </div>
              )}
              <p className="muted small">
                Removing someone gives the deck a new key, so they cannot read what is added later. What they already have stays
                with them.
              </p>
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
