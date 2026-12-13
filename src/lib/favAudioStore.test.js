import { describe, it, expect, beforeEach } from 'vitest'
import { fingerprint, storeKey, getStored, putStored, AUDIO_CACHE, MAX_SONGS } from './favAudioStore.js'

// a tiny in-memory Cache Storage (keys keep insertion order, like the real one)
function fakeCaches() {
  const stores = new Map()
  return {
    stores,
    async open(name) {
      if (!stores.has(name)) stores.set(name, new Map())
      const m = stores.get(name)
      return {
        async match(k) { return m.get(k) || undefined },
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
  beforeEach(() => { globalThis.caches = fakeCaches() })

  it('same song played the same way → same key; an edit or another instrument → a different key', () => {
    const k = storeKey(song, { ...how, songId: 's1', onProgress: () => {} })
    expect(storeKey(song, { ...how, songId: 'x' })).toBe(k) // songId / onProgress are not part of the sound
    expect(storeKey({ ...song, content: { bpm: 90, stanzas: [1, 3] } }, how)).not.toBe(k)
    expect(storeKey(song, { ...how, instrument: 'nylon' })).not.toBe(k)
    expect(storeKey(song, { ...how, transpose: 2 })).not.toBe(k)
    expect(k).toMatch(/fav-audio\/s1\/[0-9a-f]{8}\.mp3$/)
  })

  it('fingerprint is stable and short', () => {
    expect(fingerprint({ a: 1 })).toBe(fingerprint({ a: 1 }))
    expect(fingerprint('abc')).toHaveLength(8)
  })

  it('a kept song comes back; a new version of the same song replaces the old one', async () => {
    const k1 = storeKey(song, how)
    expect(await getStored(k1)).toBeNull()
    expect(await putStored(k1, new Blob(['one']))).toBe(true)
    expect(await getStored(k1)).not.toBeNull()
    const k2 = storeKey(song, { ...how, instrument: 'nylon' })
    await putStored(k2, new Blob(['two!']))
    expect(await getStored(k1)).toBeNull()
    expect(await getStored(k2)).not.toBeNull()
  })

  it(`keeps at most ${MAX_SONGS} songs, dropping the oldest`, async () => {
    for (let i = 0; i < MAX_SONGS + 3; i++) await putStored(storeKey({ id: 'n' + i, content: {} }, how), new Blob([String(i)]))
    const keys = [...globalThis.caches.stores.get(AUDIO_CACHE).keys()]
    expect(keys).toHaveLength(MAX_SONGS)
    expect(keys[0]).toContain('/n3/')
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
