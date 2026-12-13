// เก็บเพลงที่ทำเป็นเสียงแล้วไว้ในเครื่อง (พี่เอม 13 ธ.ค. 2569: "ถ้าทำเพลงนั้นไปแล้ว เก็บไว้ใน storage ของเครื่อง
// ได้ไหม จะได้ไม่ต้องทำใหม่บ่อย ๆ"). Making a song into sound takes a while on a phone (samples + a whole
// offline render), so once made it is kept as a small MP3 in the browser's Cache Storage and played from
// there next time — at once, and without the internet.
//
// The key carries a fingerprint of the song AND of how it is played (instrument, key, speed, style …):
// an edited song or a changed instrument is a different key, so an old sound is never played by mistake.
// Kept to MAX_SONGS (oldest dropped first) — ~1 MB per minute of song at 96 kbps.
//
// The cache name does NOT start with "pleng-": the service worker (public/sw.js) deletes every
// "pleng-…" cache it does not know when it updates, and these files must survive a new version.
export const AUDIO_CACHE = 'fav-audio-v1'
export const MAX_SONGS = 60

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
  return `${base}fav-audio/${encodeURIComponent(String(song.id))}/${fingerprint({ c: song.content, how })}.mp3`
}

const hasCaches = () => typeof caches !== 'undefined' && typeof caches.open === 'function'

export async function getStored(key) {
  if (!hasCaches()) return null
  try {
    const c = await caches.open(AUDIO_CACHE)
    const res = await c.match(key)
    return res ? await res.blob() : null
  } catch { return null }
}

export async function putStored(key, blob) {
  if (!hasCaches()) return false
  try {
    const c = await caches.open(AUDIO_CACHE)
    // one sound per song: drop this song's older versions (an edit or another instrument)
    const prefix = key.slice(0, key.lastIndexOf('/') + 1)
    const keys = await c.keys()
    await Promise.all(keys.filter((r) => r.url.startsWith(prefix) && r.url !== key).map((r) => c.delete(r)))
    await c.put(key, new Response(blob, { headers: { 'Content-Type': 'audio/mpeg' } }))
    const all = await c.keys()
    for (const r of all.slice(0, Math.max(0, all.length - MAX_SONGS))) await c.delete(r)
    return true
  } catch { return false } // storage full / blocked — the song still plays, it is just made again next time
}
