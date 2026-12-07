// Save the public song catalog as dist/catalog.json, so readers get it from GitHub Pages instead of
// the database (Supabase free plan quota — see src/lib/catalogSource.js for the whole story).
//
//   node tools/build-catalog.mjs [outDir=dist]   → write the file (the last part of `npm run build`)
//   node tools/build-catalog.mjs --check         → only say whether the live file is behind the database
//                                                  (deploy.yml, every 10 minutes; prints needed=true|false)
//
// HOW THE FILE IS MADE (พี่เอม 7 ธ.ค. 2569, after asking N and G): from the LIVE file on GitHub Pages plus
// only the songs changed after it — not the whole book from Supabase (~6 MB a build; with a check every
// 10 minutes that would be the new leak). A song that left the list (trashed, un-checked) is found by
// comparing counts, and only then is the list of ids read (~40 KB). The whole book is read only when
// there is no usable live file, or the pieces do not add up.
//
// A stale live file (GitHub's cache, a failed deploy) loses nothing: its `at` is older too, so the
// "changed after" question simply brings back more songs.
//
// Uses the site's own publishable key, so it sees exactly what a visitor who is not signed in sees:
// checked songs only. It NEVER fails the build: without the file the pages read the database as before.
import { writeFileSync, readFileSync, appendFileSync } from 'node:fs'
import { join } from 'node:path'

const CHECK = process.argv.includes('--check')
const outDir = process.argv.slice(2).find((a) => !a.startsWith('--')) || 'dist'
// The same URL + key the app uses (src/supabase.js) — read from there so they never drift apart.
const src = readFileSync(new URL('../src/supabase.js', import.meta.url), 'utf8')
const URL_ = src.match(/SUPABASE_URL\s*=\s*'([^']+)'/)?.[1]
const KEY = src.match(/SUPABASE_KEY\s*=\s*'([^']+)'/)?.[1]
const COLS = readFileSync(new URL('../src/lib/offlineSongs.js', import.meta.url), 'utf8')
  .match(/CATALOG_COLUMNS\s*=\s*\n?\s*'([^']+)'/)?.[1]
const LIVE = process.env.PLENG_LIVE_CATALOG || 'https://pleng.phrakham.life/catalog.json'
const MIN_SONGS = 100
// what a reader may see: not trashed, and not marked unchecked (blank counts as checked, like the app)
const PUBLIC = 'deleted_at=is.null&verified=not.is.false'
const headers = (extra = {}) => ({ apikey: KEY, Authorization: `Bearer ${KEY}`, ...extra })

async function liveFile() {
  try {
    // ?t= skips GitHub's 10-minute cache, so we compare against what is really there now
    const res = await fetch(`${LIVE}?t=${Date.now()}`, { cache: 'no-store' })
    if (!res.ok) return null
    const file = await res.json()
    if (!file || !Array.isArray(file.rows) || file.rows.length < MIN_SONGS || !file.at) return null
    return file
  } catch { return null }
}

async function readAll(select, filter, order = 'number.asc,id.asc') {
  const PAGE = 1000
  const rows = []
  for (let from = 0; ; from += PAGE) {
    const q = `${URL_}/rest/v1/songs?select=${encodeURIComponent(select)}&${filter}&order=${order}`
    const res = await fetch(q, { headers: headers({ Range: `${from}-${from + PAGE - 1}` }) })
    if (!res.ok) throw new Error(`songs read failed: ${res.status} ${await res.text()}`)
    const page = await res.json()
    rows.push(...page)
    if (page.length < PAGE) return rows
  }
}

// How many songs a reader may see, and the newest change among them — two tiny answers.
async function dbState() {
  const head = await fetch(`${URL_}/rest/v1/songs?select=id&${PUBLIC}`, {
    method: 'HEAD', headers: headers({ Prefer: 'count=exact', Range: '0-0' }),
  })
  if (!head.ok) throw new Error(`count failed: ${head.status}`)
  const count = Number((head.headers.get('content-range') || '').split('/')[1])
  if (!Number.isFinite(count)) throw new Error('no count in the answer')
  const res = await fetch(`${URL_}/rest/v1/songs?select=updated_at&${PUBLIC}&order=updated_at.desc&limit=1`, { headers: headers() })
  if (!res.ok) throw new Error(`newest failed: ${res.status}`)
  const newest = (await res.json())[0]?.updated_at || ''
  return { count, newest }
}

// the app's order (src/lib/catalogSource.js catalogOrder): number ascending, blanks last, then id
function order(a, b) {
  const an = a.number ?? null
  const bn = b.number ?? null
  if (an !== bn) {
    if (an === null) return 1
    if (bn === null) return -1
    return an < bn ? -1 : 1
  }
  return String(a.id) < String(b.id) ? -1 : String(a.id) > String(b.id) ? 1 : 0
}
const newestOf = (rows, start = '') => rows.reduce((m, r) => (r.updated_at > m ? r.updated_at : m), start)
// Timestamps are compared as text: the file's `at` came from the same column, so it has the same shape.
const later = (a, b) => (Date.parse(a) || 0) > (Date.parse(b) || 0)

async function fromLive(file) {
  const { count } = await dbState()
  const changed = await readAll(COLS + ',updated_at', `${PUBLIC}&updated_at=gt.${encodeURIComponent(file.at)}`)
  const byId = new Map(file.rows.map((r) => [r.id, r]))
  for (const { updated_at, ...r } of changed) byId.set(r.id, r)
  let rows = [...byId.values()]
  if (rows.length !== count) {
    const keep = new Set((await readAll('id', PUBLIC, 'id.asc')).map((r) => r.id))
    rows = rows.filter((r) => keep.has(r.id))
  }
  if (rows.length !== count) throw new Error(`live file + changes = ${rows.length}, database says ${count}`)
  console.log(`catalog.json: from the live file + ${changed.length} changed song(s)`)
  return { at: newestOf(changed, file.at), rows }
}

async function fromScratch() {
  const all = await readAll(COLS + ',updated_at', PUBLIC)
  console.log('catalog.json: read the whole book from the database')
  return { at: newestOf(all), rows: all.map(({ updated_at, ...r }) => r) }
}

if (CHECK) {
  // deploy.yml: build only when a reader would see something different. Unsure → build.
  let needed = true
  let why = ''
  try {
    if (!URL_ || !KEY) throw new Error('cannot read the Supabase URL/key')
    const [file, db] = await Promise.all([liveFile(), dbState()])
    if (!file) why = 'no usable live catalog.json'
    else if (later(db.newest, file.at)) why = `a song changed at ${db.newest} (file: ${file.at})`
    else if (db.count !== file.rows.length) why = `${db.count} songs in the database, ${file.rows.length} in the file`
    else { needed = false; why = `up to date — ${file.rows.length} songs, newest ${file.at}` }
  } catch (e) { why = 'check failed, building to be safe: ' + e.message }
  console.log(why)
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `needed=${needed}\n`)
  else console.log(`needed=${needed}`)
} else {
  try {
    if (!URL_ || !KEY || !COLS) throw new Error('cannot read the Supabase URL/key or CATALOG_COLUMNS')
    const file = await liveFile()
    let made = null
    if (file) {
      try { made = await fromLive(file) } catch (e) { console.warn('could not build from the live file:', e.message) }
    }
    if (!made) made = await fromScratch()
    if (made.rows.length < MIN_SONGS) throw new Error(`only ${made.rows.length} songs — refusing to publish a short catalog`)
    made.rows.sort(order)
    // `at` = the newest change in the file; the team asks the database only for songs changed after it.
    const body = JSON.stringify({ v: 1, at: made.at, count: made.rows.length, rows: made.rows })
    writeFileSync(join(outDir, 'catalog.json'), body)
    console.log(`catalog.json: ${made.rows.length} songs, newest change ${made.at}, ${(body.length / 1e6).toFixed(2)} MB`)
  } catch (e) {
    console.warn('catalog.json NOT written — pages will read the database instead:', e.message)
  }
}
