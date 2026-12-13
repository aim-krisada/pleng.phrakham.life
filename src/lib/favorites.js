// ★ เพลงที่ชอบ — m1.wpa.24.fav.01 (ใบ v3/pleng#152)
//
// One list per device, like a bookmark (พี่เอม 5 พ.ย. 2569: "มองว่าเป็น bookmark ... รายการเดียว").
// No account, no server, no personal data: a favorite is just a song id kept in localStorage on this
// device. Nothing leaves the browser. Revived from the July "สาย 2" trial (commit 252b2ba5), which
// never reached the live site.
//
// One shared reactive Set, so every ★ on the page and the "เพลงที่ชอบ" row on the home page show the
// same state the moment it changes. Ids are kept as STRINGS: the catalog uses uuids, the sample data
// uses numbers, and the route param is always a string — one form means `has()` never misses.
import { ref } from 'vue'

export const FAV_KEY = 'pleng.favorites'

// Can this device remember anything? Some browsers block storage outright (blocked site data,
// some private modes) — then the stars still work for this visit but are gone on reload, and the
// favorites page says so (AC 8) instead of silently forgetting.
function probeStorage() {
  try {
    const k = FAV_KEY + '.probe'
    localStorage.setItem(k, '1')
    localStorage.removeItem(k)
    return true
  } catch {
    return false
  }
}

function load() {
  try {
    const raw = JSON.parse(localStorage.getItem(FAV_KEY))
    if (Array.isArray(raw)) return new Set(raw.filter((x) => x != null && x !== '').map(String))
  } catch { /* corrupt / no storage — start empty */ }
  return new Set()
}

export const storageOk = ref(probeStorage())

// The single source of truth. Every change REPLACES the Set so Vue sees it (Sets aren't deeply reactive).
export const favorites = ref(load())

function persist() {
  try {
    localStorage.setItem(FAV_KEY, JSON.stringify([...favorites.value]))
  } catch {
    storageOk.value = false // quota / blocked — the in-memory Set still works this visit
  }
}

export function isFavorite(id) {
  return id != null && favorites.value.has(String(id))
}

// Add or remove one song; returns the new state (true = now a favorite).
export function toggleFavorite(id) {
  if (id == null || id === '') return false
  const key = String(id)
  const next = new Set(favorites.value)
  const nowOn = !next.has(key)
  if (nowOn) next.add(key)
  else next.delete(key)
  favorites.value = next
  persist()
  return nowOn
}

// ใบ v3/pleng#153 — take in a list sent as a link: ADD to what this device already has, never replace
// (a wrong link must not wipe anyone's stars). Returns how many were new.
export function addFavorites(ids) {
  const next = new Set(favorites.value)
  let added = 0
  for (const id of ids || []) {
    if (id == null || id === '') continue
    const key = String(id)
    if (!next.has(key)) { next.add(key); added++ }
  }
  if (added) {
    favorites.value = next
    persist()
  }
  return added
}

// ↕ จัดลำดับเพลงที่ชอบ (พี่เอม 13 ธ.ค. 2569 "อยากให้สามารถสลับตำแหน่งเพลงขึ้นลงได้ด้วย").
// The reader's own order, kept apart from the stars themselves: until they move a song the list stays
// sorted by Thai title as before. A song starred after that goes to the end (newest last).
export const FAV_ORDER_KEY = 'pleng.favorites.order'
function loadOrder() {
  try {
    const raw = JSON.parse(localStorage.getItem(FAV_ORDER_KEY))
    if (Array.isArray(raw)) return raw.filter((x) => x != null && x !== '').map(String)
  } catch { /* corrupt / no storage */ }
  return []
}
export const favOrder = ref(loadOrder())
export function setFavOrder(ids) {
  favOrder.value = (ids || []).map(String)
  try { localStorage.setItem(FAV_ORDER_KEY, JSON.stringify(favOrder.value)) } catch { storageOk.value = false }
}
// Move the song at `index` of the list shown (`ids`, in its current order) one place up (-1) or down (+1).
// Saves the whole shown order, so from then on the list keeps exactly this order. Returns the new index.
export function moveFavorite(ids, index, delta) {
  const to = index + delta
  if (index < 0 || index >= ids.length || to < 0 || to >= ids.length) return index
  const next = ids.map(String)
  ;[next[index], next[to]] = [next[to], next[index]]
  setFavOrder(next)
  return to
}

// The favorite songs that still exist in `songs` (the catalog this reader can see), in the reader's
// own order (above) — songs not placed yet by Thai title after them, so an untouched list is sorted by
// title and easy to scan. A song that was removed from the site — or that this reader may not see —
// simply isn't listed (AC 7): no blank row, no "unknown song".
export function favoriteSongs(songs, favs = favorites.value, order = favOrder.value) {
  const pos = new Map((order || []).map((id, i) => [String(id), i]))
  const byTitle = (a, b) => String(a.title_th || '').localeCompare(String(b.title_th || ''), 'th')
  return (songs || [])
    .filter((s) => s && favs.has(String(s.id)))
    .sort((a, b) => {
      const pa = pos.get(String(a.id))
      const pb = pos.get(String(b.id))
      if (pa != null && pb != null) return pa - pb
      if (pa != null) return -1
      if (pb != null) return 1
      return byTitle(a, b)
    })
}

// Keep this tab in sync when another tab toggles a star. Guarded for non-DOM hosts (unit tests).
if (typeof window !== 'undefined' && window.addEventListener) {
  window.addEventListener('storage', (e) => {
    if (e.key === FAV_KEY) favorites.value = load()
    if (e.key === FAV_ORDER_KEY) favOrder.value = loadOrder()
  })
}

// test hook — re-read storage as if the page had just loaded
export function _reloadFavorites() {
  storageOk.value = probeStorage()
  favorites.value = load()
  favOrder.value = loadOrder()
}
