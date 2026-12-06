// ใบ v3/pleng#188 — the key and speed each reader picked for each song, kept on THIS device only
// (localStorage, no account, nothing personal — the same way favorites.js and sortPref.js keep theirs).
// Open the song again and it comes back the way you left it. A value equal to the song's own is not
// kept, so when the team fixes a song's set key or speed, readers who never changed it get the fix.
const KEY = 'pleng.songPrefs'
export const SONG_PREFS_MAX = 300 // oldest dropped first — a few KB at most

function readAll() {
  try {
    const v = JSON.parse(localStorage.getItem(KEY))
    if (v && typeof v === 'object' && !Array.isArray(v)) return v
  } catch { /* storage blocked or bad data */ }
  return {}
}
function writeAll(all) {
  const ids = Object.keys(all)
  if (ids.length > SONG_PREFS_MAX) {
    ids.sort((a, b) => (all[a].t || 0) - (all[b].t || 0))
    for (const id of ids.slice(0, ids.length - SONG_PREFS_MAX)) delete all[id]
  }
  try { localStorage.setItem(KEY, JSON.stringify(all)) } catch { /* private mode — this visit only */ }
}

export function songPref(id) {
  if (!id) return {}
  const p = readAll()[String(id)]
  return p && typeof p === 'object' ? p : {}
}

// field: 'key' | 'bpm'. Same as the song's own value (or empty) → forget it.
export function setSongPref(id, field, value, songValue) {
  if (!id) return
  const all = readAll()
  const p = { ...(all[String(id)] || {}) }
  if (value == null || value === '' || value === songValue) delete p[field]
  else p[field] = value
  delete p.t
  if (Object.keys(p).length) all[String(id)] = { ...p, t: Date.now() }
  else delete all[String(id)]
  writeAll(all)
}
