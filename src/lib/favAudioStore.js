// เก็บเพลงที่ทำเป็นเสียงแล้วไว้ในเครื่อง (พี่เอม 13 ธ.ค. 2569: "ถ้าทำเพลงนั้นไปแล้ว เก็บไว้ใน storage ของเครื่อง
// ได้ไหม จะได้ไม่ต้องทำใหม่บ่อย ๆ" · "ควรแสดงสถานะว่าเพลงไหนเก็บอยู่ … ควรมีอีกหน้าสำหรับจัดการ … ถ้าเครื่อง storage
// ไม่เยอะ ควรมีสิทธิ์จัดการได้"). Making a song into sound takes a while on a phone (samples + a whole offline
// render), so once made it is kept as a small MP3 in the browser's Cache Storage and played from there next
// time — at once, and without the internet.
//
// One file per (song, instrument): switching เปียโน → กีตาร์ keeps the piano one, so switching back is instant.
// The key also carries a fingerprint of the song AND of how it is played (key, speed, style …): an edited
// song or a changed key is a different file, and the old one for that song+instrument is dropped.
//
// A small list in localStorage (INDEX_KEY) says what is kept: song, instrument, size, when last played.
// The storage page (views/Storage.vue) and the ✓ on the rows read it — no need to open every file.
// The total is kept under a limit the listener picks (100 MB / 300 MB / 1 GB); when full, the song
// not played for the longest time goes first.
//
// The cache name does NOT start with "pleng-": the service worker (public/sw.js) deletes every
// "pleng-…" cache it does not know when it updates, and these files must survive a new version.
import { ref, computed } from 'vue'
import { songOctave } from './midi.js'

export const AUDIO_CACHE = 'fav-audio-v2'
const OLD_CACHES = ['fav-audio-v1'] // v1 kept one file per song (no instrument) — dropped once
export const INDEX_KEY = 'pleng.favAudio.index'
export const LIMIT_KEY = 'pleng.favAudio.limit'
export const MB = 1024 * 1024
// 2 GB / 4 GB: เตรียมเสียงทั้งเล่มใหญ่ได้ (ประมาณ 1.5 GB ต่อเครื่องดนตรี · พี่เอม 13 ธ.ค. 2569)
export const LIMITS = [100 * MB, 300 * MB, 1024 * MB, 2048 * MB, 4096 * MB]
export const DEFAULT_LIMIT = 300 * MB

// "0.8 MB" · "35 MB" · "1 GB" — sizes the way the storage page says them
export function fmtSize(b) {
  // "MB" / "GB" as Android's own Thai settings write them (G; N wanted them spelt out — too long for a button)
  if (!(b > 0)) return '0 MB'
  const mb = b / MB
  if (mb >= 1024) return `${(mb / 1024).toFixed(1).replace(/\.0$/, '')} GB`
  return mb < 10 ? `${mb.toFixed(1).replace(/\.0$/, '')} MB` : `${Math.round(mb)} MB`
}

// djb2 → 8 hex digits. Not for security — only "is this the same song played the same way".
export function fingerprint(value) {
  const str = typeof value === 'string' ? value : JSON.stringify(value)
  let h = 5381
  for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) >>> 0
  return h.toString(16).padStart(8, '0')
}

export function storeKey(song, opts) {
  const { songId, onProgress, ...how } = opts || {} // eslint-disable-line no-unused-vars
  const base = (typeof location !== 'undefined' ? location.origin : 'http://localhost') + (import.meta.env?.BASE_URL || '/')
  // ท่อน 1 + ท่อนรับ เก็บแยกช่องจากทั้งเพลง ไม่ทับกัน (part = 'v1' · lib/oneVerse.js)
  const inst = encodeURIComponent(String(how.instrument || 'grand')) + (how.part ? '~' + encodeURIComponent(String(how.part)) : '')
  // แก้เสียงสูงต่ำ 17 ธ.ค. 2569 — a song now played an octave up/down is a different file; a song whose
  // height did not change keeps its file (the field is there only when the octave moved)
  const o = songOctave(song.content)
  return `${base}fav-audio/${encodeURIComponent(String(song.id))}/${inst}/${fingerprint(o ? { c: song.content, how, o } : { c: song.content, how })}.mp3`
}
// everything before the fingerprint: one song on one instrument
const slot = (key) => key.slice(0, key.lastIndexOf('/') + 1)

function readJson(key, fallback) {
  try { const v = JSON.parse(localStorage.getItem(key)); return v ?? fallback } catch { return fallback }
}
function writeJson(key, v) {
  try { localStorage.setItem(key, JSON.stringify(v)) } catch { /* storage blocked */ }
}

// key → { id, inst, number, title, size, at }
export const stored = ref(readJson(INDEX_KEY, {}) || {})
function saveIndex(next) { stored.value = next; writeJson(INDEX_KEY, next) }
export const storedBytes = computed(() => Object.values(stored.value).reduce((a, e) => a + (e.size || 0), 0))
export const isStored = (key) => !!stored.value[key]

const savedLimit = Number(readJson(LIMIT_KEY, DEFAULT_LIMIT))
export const limitBytes = ref(LIMITS.includes(savedLimit) ? savedLimit : DEFAULT_LIMIT)
export async function setLimit(bytes, protect = []) {
  if (!LIMITS.includes(bytes)) return
  limitBytes.value = bytes
  writeJson(LIMIT_KEY, bytes)
  await trimTo(bytes, protect)
}

// per instrument: { grand: { count, bytes }, … }
export const byInstrument = computed(() => {
  const out = {}
  for (const e of Object.values(stored.value)) {
    const o = (out[e.inst] ||= { count: 0, bytes: 0 })
    o.count++; o.bytes += e.size || 0
  }
  return out
})

const hasCaches = () => typeof caches !== 'undefined' && typeof caches.open === 'function'
let cleaned = false
async function open() {
  if (!cleaned) {
    cleaned = true
    for (const n of OLD_CACHES) { try { await caches.delete(n) } catch { /* ignore */ } }
  }
  return caches.open(AUDIO_CACHE)
}

export async function getStored(key) {
  if (!hasCaches()) return null
  try {
    const c = await open()
    const res = await c.match(key)
    if (!res) {
      if (stored.value[key]) { const next = { ...stored.value }; delete next[key]; saveIndex(next) } // the browser dropped it
      return null
    }
    const blob = await res.blob()
    touch(key)
    return blob
  } catch { return null }
}
// played now → last to be dropped when space runs out
export function touch(key) {
  const e = stored.value[key]
  if (e) saveIndex({ ...stored.value, [key]: { ...e, at: Date.now() } })
}

// meta: { id, inst, number, title } · opts.room: false = do not push other songs out to make room
// (preparing ahead stops instead) · opts.protect: keys that must stay (the song playing now, the next)
export async function putStored(key, blob, meta = {}, { room = true, protect = [] } = {}) {
  if (!hasCaches()) return false
  try {
    const size = blob.size || 0
    const others = Object.entries(stored.value).filter(([k]) => slot(k) !== slot(key)).reduce((a, [, e]) => a + (e.size || 0), 0)
    if (!room && others + size > limitBytes.value) return false
    const c = await open()
    // one file per song+instrument: drop its older versions (an edited song, another key or speed)
    const keys = await c.keys()
    await Promise.all(keys.filter((r) => slot(r.url) === slot(key) && r.url !== key).map((r) => c.delete(r)))
    await c.put(key, new Response(blob, { headers: { 'Content-Type': 'audio/mpeg' } }))
    const next = {}
    for (const [k, e] of Object.entries(stored.value)) if (slot(k) !== slot(key)) next[k] = e
    next[key] = { id: String(meta.id ?? ''), inst: meta.inst || 'grand', number: meta.number ?? '', title: meta.title || '', size, at: Date.now() }
    saveIndex(next)
    await trimTo(limitBytes.value, [key, ...protect])
    return true
  } catch { return false } // storage full / blocked — the song still plays, it is just made again next time
}

// drop the songs not played for the longest time until the total fits
export async function trimTo(bytes, protect = []) {
  const keep = new Set(protect)
  const list = Object.entries(stored.value).sort((a, b) => (a[1].at || 0) - (b[1].at || 0))
  let total = storedBytes.value
  const drop = []
  for (const [k, e] of list) {
    if (total <= bytes) break
    if (keep.has(k)) continue
    drop.push(k); total -= e.size || 0
  }
  if (drop.length) await removeStored(drop)
}

export async function removeStored(keys) {
  const next = { ...stored.value }
  for (const k of keys) delete next[k]
  saveIndex(next)
  if (!hasCaches()) return
  try { const c = await open(); await Promise.all(keys.map((k) => c.delete(k))) } catch { /* ignore */ }
}
export const keysOfInstrument = (inst) => Object.keys(stored.value).filter((k) => stored.value[k].inst === inst)

// The list and the files can drift apart (the browser cleared the files, or an older version of the site
// kept files without the list). Called when the storage page opens: list = exactly what is really there.
export async function reconcile() {
  if (!hasCaches()) return
  try {
    const c = await open()
    const urls = new Set((await c.keys()).map((r) => r.url))
    const next = {}
    for (const [k, e] of Object.entries(stored.value)) if (urls.has(k)) next[k] = e
    for (const u of urls) {
      if (next[u]) continue
      const m = u.match(/fav-audio\/([^/]+)\/([^/]+)\/[0-9a-f]{8}\.mp3$/)
      if (!m) { await c.delete(u); continue }
      const res = await c.match(u)
      const size = res ? (await res.blob()).size : 0
      next[u] = { id: decodeURIComponent(m[1]), inst: decodeURIComponent(m[2]), number: '', title: '', size, at: 0 }
    }
    saveIndex(next)
  } catch { /* ignore */ }
}
