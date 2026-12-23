import { ExternalLink, Globe, PlayCircle } from 'lucide-react'
import { useEffect, useState } from 'react'
import { youTubePlayerUrl } from '../../../shared/api'
import { linkEmbed, linkLabel, linkOfFile, videoEmbed, webAddress, youTubeVideo } from '../../../shared/links'
import styles from '../css/LinkBlock.module.css'
import { Button } from './shadcn/button'
import { Input } from './shadcn/input'
import { Switch } from './shadcn/switch'

export interface LinkPatch {
  url?: string
  title?: string
  embed?: boolean
}

function frameSource(url: string): string | null {
  const youTube = youTubeVideo(url)
  return youTube ? youTubePlayerUrl(youTube) : linkEmbed(url)
}

export function LinkBlock({ url, title, embed, editing, onChange }: { url: string; title: string; embed: boolean; editing: boolean; onChange: (patch: LinkPatch) => void }) {
  const address = webAddress(url)
  const video = videoEmbed(url)
  const shown = embed && !editing ? frameSource(url) : null
  const open = (): void => {
    if (address) void window.api.openExternal(address.href).catch(() => {})
  }

  return (
    <div className={styles.block}>
      {editing && (
        <div className={styles.form}>
          <Input value={url} placeholder="https://www.youtube.com/watch?v=…" aria-label="Web address" autoFocus onChange={(e) => onChange({ url: e.target.value })} />
          <Input value={title} placeholder="Title (optional)" aria-label="Title" onChange={(e) => onChange({ title: e.target.value })} />
          <label className={styles.toggle}>
            <Switch checked={embed} onCheckedChange={(checked) => onChange({ embed: checked })} />
            Show it in the space
          </label>
          {url.trim() !== '' && !address && <p className={styles.problem}>This is not a web address.</p>}
        </div>
      )}
      {shown ? (
        <>
          <iframe
            className={`${styles.frame} ${video ? styles.video : styles.page}`}
            src={shown}
            title={title || linkLabel(url)}
            allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
            allowFullScreen
            referrerPolicy="strict-origin-when-cross-origin"
            sandbox="allow-scripts allow-same-origin allow-presentation allow-popups allow-forms"
          />
          <div className={styles.caption}>
            <span className={styles.title}>{title || linkLabel(url)}</span>
            <Button variant="ghost" size="xs" onClick={open}>
              <ExternalLink /> Open
            </Button>
          </div>
        </>
      ) : address ? (
        <button type="button" className={styles.card} onClick={open} title={address.href}>
          {video ? <PlayCircle /> : <Globe />}
          <span className={styles.text}>
            <span className={styles.title}>{title || linkLabel(url)}</span>
            <span className={styles.site}>{linkLabel(url)}</span>
          </span>
          <ExternalLink className={styles.out} />
        </button>
      ) : (
        !editing && <p className={styles.empty}>No link yet. Choose Edit link in the widget’s menu.</p>
      )}
    </div>
  )
}

export function useLinkOfFile(path: string): string | null {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    let current = true
    window.api.readNote(path).then(
      (text) => current && setUrl(linkOfFile(text)),
      () => current && setUrl(null)
    )
    return () => {
      current = false
    }
  }, [path])
  return url
}

export function LinkFileBlock({ path, title }: { path: string; title: string }) {
  const url = useLinkOfFile(path)
  return url ? <LinkBlock url={url} title={title} embed editing={false} onChange={() => {}} /> : null
}

export function openLinkFile(path: string): void {
  void window.api
    .readNote(path)
    .then((text) => {
      const url = linkOfFile(text)
      if (url) return window.api.openExternal(url)
    })
    .catch(() => {})
}
