// Fix Thai SPELLING of an existing song straight on the site (db/029, พี่เอม 10 ธ.ค. 2569).
//
//   node tools/fix-thai.mjs <song.json>
//
// song.json — { "song_id": "<uuid>", "content": { …the whole song content… },
//               "note": "นํ้า → น้ำ", "title_th": "…" (optional) }
// The database refuses unless the content differs from the live song ONLY in Thai letters inside
// syllables it already has (same syllable count, same empty slots, notes, English / Chinese),
// at most 20 syllables, each at most 3 letters longer or shorter. Anything bigger — new words,
// notes, a new song — goes through tools/import-draft.mjs and review instead.
// The key comes ONLY from PLENG_IMPORT_KEY and is never printed.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
import { siteEndpoint } from './import-draft.mjs'

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function validateFix(d) {
  const errors = []
  if (!isObj(d)) return ['file must hold a JSON object']
  const unknown = Object.keys(d).filter((k) => !['song_id', 'content', 'note', 'title_th'].includes(k))
  if (unknown.length) errors.push(`unknown field(s): ${unknown.sort().join(', ')}`)
  if (!(typeof d.song_id === 'string' && UUID.test(d.song_id))) errors.push('song_id must be a song id')
  if (!isObj(d.content)) errors.push('content must be a JSON object')
  if (!(typeof d.note === 'string' && [...d.note.trim()].length >= 5 && [...d.note].length <= 500)) errors.push('note must say what was fixed (5–500 characters)')
  if (d.title_th != null && !(typeof d.title_th === 'string' && [...d.title_th].length <= 200)) errors.push('title_th must be text of at most 200 characters')
  return errors
}

export async function fixThai(d, importKey, { fetchImpl = fetch } = {}) {
  const { url, key } = siteEndpoint()
  const res = await fetchImpl(`${url}/rest/v1/rpc/import_fix_thai`, {
    method: 'POST',
    headers: { apikey: key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_key: importKey, p_song_id: d.song_id, p_content: d.content, p_note: d.note, p_title_th: d.title_th ?? null }),
  })
  const text = await res.text()
  let body
  try { body = JSON.parse(text) } catch { body = text }
  if (!res.ok) {
    const msg = (isObj(body) && (body.message || body.hint)) || `HTTP ${res.status}`
    throw new Error(String(msg).split(importKey).join('***'))
  }
  return body
}

async function main(argv) {
  const files = argv.slice(2)
  if (files.length !== 1 || files[0].startsWith('-')) {
    console.error('usage: node tools/fix-thai.mjs <song.json>\n(the key is read from PLENG_IMPORT_KEY)')
    return 2
  }
  let d
  try {
    d = JSON.parse(readFileSync(resolve(files[0]), 'utf8').replace(/^﻿/, ''))
  } catch (e) {
    console.error(`cannot read ${files[0]}: ${e.message}`)
    return 2
  }
  const errors = validateFix(d)
  if (errors.length) {
    console.error(`not sent — fix these first:\n- ${errors.join('\n- ')}`)
    return 1
  }
  const importKey = (process.env.PLENG_IMPORT_KEY || '').trim()
  if (!importKey) {
    console.error('PLENG_IMPORT_KEY is not set — nothing sent.')
    return 2
  }
  try {
    console.log(await fixThai(d, importKey))
    return 0
  } catch (e) {
    console.error(`not fixed: ${e.message}`)
    return 1
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv).then((code) => process.exit(code))
}
