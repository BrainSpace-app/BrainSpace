import type { ServerResponse } from 'node:http'
import { isYouTubeId, youTubeEmbed } from '../shared/links'

const HEADERS = {
  'Content-Type': 'text/html; charset=utf-8',
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-src https://www.youtube-nocookie.com; base-uri 'none'; form-action 'none'",
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Content-Type-Options': 'nosniff',
  'Cache-Control': 'no-store'
}

const page = (source: string): string => `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>Video</title>
    <style>html, body, iframe { display: block; width: 100%; height: 100%; margin: 0; border: 0; overflow: hidden; }</style>
  </head>
  <body>
    <iframe src="${source}" title="Video" allow="autoplay; encrypted-media; fullscreen; picture-in-picture" allowfullscreen></iframe>
  </body>
</html>
`

export function sendYouTubePlayer(res: ServerResponse, id: string, query: URLSearchParams): void {
  const start = query.get('start') ?? '0'
  if (!isYouTubeId(id) || !/^\d{1,9}$/.test(start)) return void res.writeHead(404).end()
  res.writeHead(200, HEADERS).end(page(youTubeEmbed({ id, start: Number(start) })))
}
