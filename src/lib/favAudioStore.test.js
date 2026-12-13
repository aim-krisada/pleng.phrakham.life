import { describe, it, expect, beforeEach } from 'vitest'
import { fingerprint, storeKey, getStored, putStored, removeStored, setLimit, reconcile, stored, storedBytes, byInstrument, limitBytes, AUDIO_CACHE, INDEX_KEY, MB } from './favAudioStore.js'

// a tiny in-memory Cache Storage (keys keep insertion order, like the real one)
function fakeCaches() {
  const stores = new Map()
  return {
    stores,
    async open(name) {
      if (!stores.has(name)) stores.set(name, new Map())
      const m = stores.get(name)
      return {
        async match(k) { const r = m.get(typeof k === "string" ? k : k.url); return r ? r.clone() : undefined }, // a real cache hands back a fresh copy each time
        async put(k, res) { m.delete(k); m.set(k, res) },
        async delete(k) { return m.delete(typeof k === 'string' ? k : k.url) },
        async keys() { return [...m.keys()].map((url) => ({ url })) },
      }
    },
  }
}

const song = { id: 's1', content: { bpm: 90, stanzas: [1, 2] } }
const how = { instrument: 'grand', bpm: 90, transpose: 0, voices: 'both', arranger: true, arrangeCfg: { a: 1 } }

describe('เก็บเพลงที่ทำแล้วไว้ในเครื่อง', () => {
  beforeEach(async () => { globalThis.caches = fakeCaches(); stored.value = {}; localStorage.clear(); await setLimit(300 * MB) })

  it('same song played the same way → same key; an edit or another instrument → a different key', () => {
    const k = storeKey(song, { ...how, songId: 's1', onProgress: () => {} })
    expect(storeKey(song, { ...how, songId: 'x' })).toBe(k) // songId / onProgress are not part of the sound
    expect(storeKey({ ...song, content: { bpm: 90, stanzas: [1, 3] } }, how)).not.toBe(k)
    expect(storeKey(song, { ...how, instrument: 'nylon' })).not.toBe(k)
    expect(storeKey(song, { ...how, transpose: 2 })).not.toBe(k)
    expect(k).toMatch(/fav-audio\/s1\/grand\/[0-9a-f]{8}\.mp3$/)
  })

  it('fingerprint is stable and short', () => {
    expect(fingerprint({ a: 1 })).toBe(fingerprint({ a: 1 }))
    expect(fingerprint('abc')).toHaveLength(8)
  })

  it('a kept song comes back; an edit replaces the old file, another instrument is kept beside it', async () => {
    const k1 = storeKey(song, how)
    expect(await getStored(k1)).toBeNull()
    expect(await putStored(k1, new Blob(['one']), { id: 's1', inst: 'grand', number: 5, title: 'ก' })).toBe(true)
    expect(await getStored(k1)).not.toBeNull()
    expect(stored.value[k1]).toMatchObject({ id: 's1', inst: 'grand', number: 5, title: 'ก' })
    const kGuitar = storeKey(song, { ...how, instrument: 'nylon' })
    await putStored(kGuitar, new Blob(['two!']), { id: 's1', inst: 'nylon' })
    expect(await getStored(k1)).not.toBeNull() // switching back to piano is instant
    const kEdit = storeKey({ ...song, content: { bpm: 90, stanzas: [9] } }, how)
    await putStored(kEdit, new Blob(['three']), { id: 's1', inst: 'grand' })
    expect(await getStored(k1)).toBeNull()
    expect(Object.keys(stored.value).sort()).toEqual([kEdit, kGuitar].sort())
    expect(byInstrument.value.grand.count).toBe(1)
    expect(JSON.parse(localStorage.getItem(INDEX_KEY))[kGuitar].inst).toBe('nylon')
  })

  it('over the limit: the song not played for the longest time goes first, the protected ones stay', async () => {
    const big = (n) => new Blob([new Uint8Array(n)])
    await setLimit(100 * MB)
    const k = (i) => storeKey({ id: 'n' + i, content: {} }, how)
    await putStored(k(0), big(40 * MB), { id: 'n0' })
    await putStored(k(1), big(40 * MB), { id: 'n1' })
    stored.value = { ...stored.value, [k(0)]: { ...stored.value[k(0)], at: 1 }, [k(1)]: { ...stored.value[k(1)], at: 2 } }
    await putStored(k(2), big(40 * MB), { id: 'n2' }, { protect: [k(0)] })
    expect(Object.keys(stored.value).sort()).toEqual([k(0), k(2)].sort())
    expect(storedBytes.value).toBe(80 * MB)
  })

  it('preparing ahead (room: false) never pushes other songs out — it is refused instead', async () => {
    await setLimit(100 * MB)
    await putStored(storeKey({ id: 'a', content: {} }, how), new Blob([new Uint8Array(90 * MB)]), { id: 'a' })
    expect(await putStored(storeKey({ id: 'b', content: {} }, how), new Blob([new Uint8Array(20 * MB)]), { id: 'b' }, { room: false })).toBe(false)
    expect(Object.keys(stored.value)).toHaveLength(1)
  })

  it('a smaller limit trims at once; remove drops files and list together', async () => {
    const k1 = storeKey({ id: 'a', content: {} }, how)
    const k2 = storeKey({ id: 'b', content: {} }, how)
    await putStored(k1, new Blob([new Uint8Array(60 * MB)]), { id: 'a' })
    await putStored(k2, new Blob([new Uint8Array(60 * MB)]), { id: 'b' })
    await setLimit(100 * MB)
    expect(Object.keys(stored.value)).toHaveLength(1)
    expect(limitBytes.value).toBe(100 * MB)
    await removeStored(Object.keys(stored.value))
    expect(storedBytes.value).toBe(0)
    expect([...globalThis.caches.stores.get(AUDIO_CACHE).keys()]).toHaveLength(0)
  })

  it('reconcile: the list matches what is really kept', async () => {
    const k1 = storeKey({ id: 'a', content: {} }, how)
    await putStored(k1, new Blob(['xx']), { id: 'a' })
    stored.value = { ...stored.value, ghost: { id: 'g', inst: 'grand', size: 9 } }
    const c = await globalThis.caches.open(AUDIO_CACHE)
    const k2 = storeKey({ id: 'b', content: {} }, { ...how, instrument: 'nylon' })
    await c.put(k2, new Response(new Blob(['yyy'])))
    await reconcile()
    expect(Object.keys(stored.value).sort()).toEqual([k1, k2].sort())
    expect(stored.value[k2]).toMatchObject({ id: 'b', inst: 'nylon' })
  })

  it('the cache name does not start with "pleng-" (the service worker deletes those on update)', () => {
    expect(AUDIO_CACHE.startsWith('pleng-')).toBe(false)
  })

  it('no Cache Storage → nothing kept, nothing breaks', async () => {
    delete globalThis.caches
    expect(await getStored('x')).toBeNull()
    expect(await putStored('x', new Blob(['a']))).toBe(false)
  })
})
