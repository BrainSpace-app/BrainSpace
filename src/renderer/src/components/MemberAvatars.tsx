import type { SharedSpaceMember } from '../../../shared/sharedSpaces'
import styles from '../css/MemberAvatars.module.css'

const SHOWN = 4
const TONES = 6

export type AvatarMember = Pick<SharedSpaceMember, 'name' | 'here' | 'state' | 'me'>

const toneOf = (name: string): number => [...name].reduce((sum, letter) => (sum * 31 + letter.codePointAt(0)!) % 9973, 7) % TONES

const initials = (name: string): string => {
  const [first = '', second = ''] = name.split(/[\s._@-]+/).filter(Boolean)
  return `${[...first][0] ?? '?'}${[...second][0] ?? ''}`.toUpperCase()
}

export function MemberAvatar({ member }: { member: AvatarMember }) {
  return (
    <span aria-hidden className={`${styles.avatar} ${styles[`tone-${toneOf(member.name)}`]} ${member.state === 'invited' ? styles.invited : ''}`}>
      {initials(member.name)}
      {member.here && !member.me && <span className={styles.here} />}
    </span>
  )
}

export function MemberAvatars({ members }: { members: readonly AvatarMember[] }) {
  const present = members
    .filter((member) => member.state === 'member')
    .sort((a, b) => Number(a.me) - Number(b.me) || Number(b.here) - Number(a.here))
  const shown = present.length > SHOWN ? present.slice(0, SHOWN - 1) : present
  const more = present.length - shown.length
  return (
    <span className={styles.stack}>
      {shown.map((member) => (
        <MemberAvatar key={member.name} member={member} />
      ))}
      {more > 0 && (
        <span aria-hidden className={styles.avatar}>
          +{more}
        </span>
      )}
    </span>
  )
}
