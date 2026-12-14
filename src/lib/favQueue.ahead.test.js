// เตรียมล่วงหน้า (พี่เอม 13 ธ.ค. 2569 · แบบที่อนุมัติ): every ticked song is made and kept while the list plays;
// 'next' only the next; 'off' none; it stops by itself on Data Saver / low battery; a sound change keeps the old files.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const made = []
const parts = []
const withProgress = []
vi.mock('./audioExport.js', () => ({
  renderSongToBuffer: async (content, opts) => {
    made.push(`${opts.songId}:${opts.instrument}`)
    withProgress.push(!!opts.onProgress)
    parts.push((content.arrangement || []).length)
    opts.onProgress?.({ stage: 'render', fraction: 1 })
    return { sampleRate: 8000, getChannelData: () => new Float32Array(8) }
  },
  floatToInt16: (f) => new Int16Array(f.length),
  exportPlayNotes: () => [],
  notesDurationSec: () => 100,
  encodePcmToMp3: async () => new Blob([new Uint8Array(1000)]),
}))

function fakeCaches() {
  const m = new Map()
  const c = {
    async match(k) { const r = m.get(typeof k === 'string' ? k : k.url); return r ? r.clone() : undefined },
    async put(k, res) { m.set(k, res) },
    async delete(k) { return m.delete(typeof k === 'string' ? k : k.url) },
    async keys() { return [...m.keys()].map((url) => ({ url })) },
  }
  return { async open() { return c }, async delete() { return true } }
}
class FakeAudio extends EventTarget {
  constructor() { super(); globalThis.__lastAudio = this; this.paused = true; this.currentTime = 0; this.duration = 60; this.readyState = 4; this.src = '' }
  play() { this.paused = false; this.dispatchEvent(new Event('play')); return Promise.resolve() }
  pause() { this.paused = true }
  load() {}
  removeAttribute() { this.src = '' }
}

const songs = ['a', 'b', 'c', 'd'].map((id, i) => ({ id, number: i + 1, title_th: 'เพลง ' + id, content: { id } }))
let Q, S, inst
const settle = async () => { for (let i = 0; i < 40; i++) await new Promise((r) => setTimeout(r, 0)) }

beforeEach(async () => {
  vi.resetModules()
  made.length = 0
  withProgress.length = 0
  localStorage.clear()
  globalThis.caches = fakeCaches()
  globalThis.Audio = FakeAudio
  globalThis.URL.createObjectURL = () => 'blob:' + Math.random()
  globalThis.URL.revokeObjectURL = () => {}
  Q = await import('./favQueue.js')
  S = await import('./favAudioStore.js')
  inst = 'grand'
  Q.setSoundOptions(() => ({ instrument: inst }))
  Q.setAheadDelayForTest(0)
})
afterEach(() => { Q.stop(); delete navigator.connection })

describe('เตรียมล่วงหน้า', () => {
  it('ค่าเริ่มต้นคือเตรียมแค่เพลงถัดไป (พี่เอม 13 ธ.ค. 2569 — เล่นทั้งเล่มได้แล้ว)', () => {
    expect(Q.aheadMode.value).toBe('next')
  })

  it('ทุกเพลงในรายการ: every ticked song is made once and kept', async () => {
    Q.setAheadMode('all')
    Q.startQueue(songs)
    await settle()
    expect(made.sort()).toEqual(['a:grand', 'b:grand', 'c:grand', 'd:grand'])
    expect(Object.values(S.stored.value).map((e) => e.id).sort()).toEqual(['a', 'b', 'c', 'd'])
    expect(Object.values(S.stored.value).find((e) => e.id === 'c')).toMatchObject({ inst: 'grand', number: 3, title: 'เพลง c' })
  })

  it('แค่เพลงถัดไป: only the playing song and the next', async () => {
    Q.setAheadMode('next')
    Q.startQueue(songs)
    await settle()
    expect(made.sort()).toEqual(['a:grand', 'b:grand'])
  })

  it('ไม่เตรียม: only the song being played', async () => {
    Q.setAheadMode('off')
    Q.startQueue(songs)
    await settle()
    expect(made).toEqual(['a:grand'])
  })

  it('stops by itself when Data Saver is on, and says why', async () => {
    Object.defineProperty(navigator, 'connection', { value: { saveData: true }, configurable: true })
    Q.setAheadMode('all')
    Q.startQueue(songs)
    await settle()
    expect(made.sort()).toEqual(['a:grand', 'b:grand']) // the next one still, so the list does not stall
    expect(Q.aheadPaused.value).toBe('เปิดโหมดประหยัดเน็ตอยู่')
  })

  it('low battery and not charging → stops; charging → goes on', async () => {
    expect(await Q.spareReason({ getBattery: async () => ({ charging: false, level: 0.2 }) })).toBe('แบตเหลือน้อยและไม่ได้ชาร์จ')
    expect(await Q.spareReason({ getBattery: async () => ({ charging: true, level: 0.2 }) })).toBe('')
    expect(Q.lowSpec({ deviceMemory: 2 })).toBe(true)
    expect(Q.lowSpec({ deviceMemory: 4 })).toBe(false)
    expect(Q.lowSpec({})).toBe(false)
  })

  it('a kept song is not made again', async () => {
    Q.startQueue(songs)
    await settle()
    made.length = 0
    Q.stop()
    Q.startQueue(songs)
    await settle()
    expect(made).toEqual([])
  })

  it('switching instrument mid-song: the new sound is made, the piano files stay', async () => {
    Q.setAheadMode('all')
    Q.startQueue(songs)
    await settle()
    made.length = 0
    inst = 'nylon'
    await Q.soundChanged()
    await settle()
    expect(made.sort()).toEqual(['a:nylon', 'b:nylon', 'c:nylon', 'd:nylon'])
    expect(S.byInstrument.value).toMatchObject({ grand: { count: 4 }, nylon: { count: 4 } })
    expect(Q.status.value).toBe('playing')
  })
})

describe('เว้น 2 วินาทีก่อนเพลงถัดไป', () => {
  it('a song ends → 2 s of silence on the same player → the next song', async () => {
    Q.setAheadMode('off')
    Q.startQueue(songs)
    await settle()
    expect(Q.GAP_SECONDS).toBe(2)
    const a = globalThis.__lastAudio
    const songSrc = a.src
    a.dispatchEvent(new Event('ended'))
    await settle()
    expect(Q.index.value).toBe(0) // still on the first song during the silence
    expect(a.src).not.toBe(songSrc) // the silent clip
    expect(Q.status.value).toBe('playing')
    a.dispatchEvent(new Event('ended')) // the silence ends
    await settle()
    expect(Q.index.value).toBe(1)
  })
  it('⏭ during the silence goes straight on', async () => {
    Q.setAheadMode('off')
    Q.startQueue(songs)
    await settle()
    const a = globalThis.__lastAudio
    a.dispatchEvent(new Event('ended'))
    await settle()
    Q.next()
    await settle()
    expect(Q.index.value).toBe(1)
    a.dispatchEvent(new Event('ended')) // that song ends: a silence again, not a skip
    await settle()
    expect(Q.index.value).toBe(1)
  })
})

describe('⏮ ย้อนไปเพลงที่เล่นก่อนหน้า (พี่เปา 13 ธ.ค. 2569)', () => {
  it('goes back through the songs actually played, again and again', async () => {
    Q.setAheadMode('off')
    Q.startQueue(songs)
    await settle()
    Q.next(); await settle()
    Q.next(); await settle()
    expect(Q.current.value.id).toBe('c')
    Q.prev(); await settle()
    expect(Q.current.value.id).toBe('b')
    Q.prev(); await settle()
    expect(Q.current.value.id).toBe('a')
    Q.prev(); await settle() // nothing before the first song: it starts again, stays on a
    expect(Q.current.value.id).toBe('a')
  })
  it('after shuffle is switched on, ⏮ still returns to the song heard before', async () => {
    Q.setAheadMode('off')
    Q.startQueue(songs)
    await settle()
    Q.next(); await settle()
    const heard = Q.current.value.id
    Q.toggleShuffle()
    Q.next(); await settle()
    expect(Q.queue.value.map((x) => x.id).sort()).toEqual(['a', 'b', 'c', 'd']) // no song twice
    Q.prev(); await settle()
    expect(Q.current.value.id).toBe(heard)
    Q.toggleShuffle()
  })
})

describe('ปิดจอแล้วเพลงถัดไปต้องเล่นต่อ (พี่เอม 13 ธ.ค. 2569)', () => {
  const hide = (h) => Object.defineProperty(document, 'visibilityState', { value: h ? 'hidden' : 'visible', configurable: true })
  afterEach(() => hide(false))
  it('while the next song is being made, silence keeps playing — the player is never still', async () => {
    Q.setAheadMode('off')
    Q.startQueue(songs)
    const a = globalThis.__lastAudio
    expect(a.paused).toBe(false) // silence, before the song is ready
    expect(a.loop).toBe(true)
    await settle()
    expect(a.loop).toBe(false)
    expect(Q.status.value).toBe('playing')
  })
  it('a song that stops by itself early, screen off, plays on by itself', async () => {
    Q.setAheadMode('off')
    Q.startQueue(songs)
    await settle()
    hide(true)
    const a = globalThis.__lastAudio
    a.paused = true; a.dispatchEvent(new Event('pause'))
    await new Promise((r) => setTimeout(r, 450))
    expect(a.paused).toBe(false)
    expect(Q.status.value).toBe('playing')
  })
  it('a pause the listener pressed stays paused', async () => {
    Q.setAheadMode('off')
    Q.startQueue(songs)
    await settle()
    hide(true)
    const a = globalThis.__lastAudio
    a.pause = function () { this.paused = true; this.dispatchEvent(new Event('pause')) }
    Q.togglePause()
    await new Promise((r) => setTimeout(r, 450))
    expect(a.paused).toBe(true)
    expect(Q.status.value).toBe('paused')
  })
})

describe('ติ๊กเปลี่ยนระหว่างเล่น รายการเปลี่ยนตาม (พี่เปา 13 ธ.ค. 2569)', () => {
  it('a song taken out is skipped; the one playing finishes first', async () => {
    Q.setAheadMode('off')
    Q.startQueue(songs, '', 'shelf')
    await settle()
    expect(Q.queueSource.value).toBe('shelf')
    Q.updateQueue(songs.filter((s) => s.id !== 'b'))
    expect(Q.current.value.id).toBe('a')
    Q.next(); await settle()
    expect(Q.current.value.id).toBe('c')
  })
  it('the song playing is taken out: it plays on, then leaves the list', async () => {
    Q.setAheadMode('off')
    Q.startQueue(songs)
    await settle()
    Q.updateQueue(songs.filter((s) => s.id !== 'a'))
    expect(Q.current.value.id).toBe('a')
    Q.next(); await settle()
    expect(Q.current.value.id).toBe('b')
    expect(Q.queue.value.map((s) => s.id)).toEqual(['b', 'c', 'd'])
  })
  it('a song ticked in joins the list', async () => {
    Q.setAheadMode('off')
    Q.startQueue(songs.slice(0, 2))
    await settle()
    Q.updateQueue(songs)
    expect(Q.queue.value.map((s) => s.id)).toEqual(['a', 'b', 'c', 'd'])
    expect(Q.current.value.id).toBe('a')
  })
})

describe('ความยาวการเล่น: ท่อน 1 + ท่อนรับ (พี่เปา · พี่เอม 13 ธ.ค. 2569)', () => {
  const long = [{ id: 'x', number: 9, title_th: 'ยาว', content: { arrangement: [{ stanza: 'A', syllables: [] }, { label: 'ข้อ2', stanza: 'A', syllables: [] }, { label: 'รับ', stanza: 'B', syllables: [] }] } }]
  it('starts as the full hymn; the short one is made from verse 1 + refrain and kept apart', async () => {
    expect(Q.playLength.value).toBe('full')
    Q.setAheadMode('off')
    const fullKey = Q.keyFor(long[0])
    Q.setPlayLength('v1')
    expect(Q.keyFor(long[0])).not.toBe(fullKey)
    parts.length = 0
    Q.startQueue(long)
    await settle()
    expect(parts).toEqual([2])
    expect(localStorage.getItem(Q.LENGTH_KEY)).toBe('"v1"')
  })
})

describe('เตรียมเสียงทุกเพลงทีเดียว (พี่เอม 13 ธ.ค. 2569)', () => {
  it('estimates only the songs not kept yet: count, size and making time', async () => {
    const e = await Q.estimateList(songs)
    expect(e.n).toBe(4)
    expect(e.bytes).toBe(4 * 101 * 12000)
    expect(e.makeSec).toBeGreaterThan(0)
  })
  it('makes every song once, keeps them, and the estimate then says all ready', async () => {
    await Q.prepareList(songs)
    await settle()
    expect(Q.bulk.value).toMatchObject({ done: 4, total: 4, finished: true })
    expect(made.sort()).toEqual(['a:grand', 'b:grand', 'c:grand', 'd:grand'])
    expect((await Q.estimateList(songs)).n).toBe(0)
  })
  it('เปียโนและกีตาร์ (พี่เอม 14 ธ.ค. 2569): every song on the chosen one first, then on the other — both kept', async () => {
    const e = await Q.estimateList(songs, 'full', ['grand', 'nylon'])
    expect(e.n).toBe(8)
    await Q.prepareList(songs, ['grand', 'nylon'])
    await settle()
    expect(Q.bulk.value).toMatchObject({ done: 8, total: 8, finished: true })
    expect(made).toEqual(['a:grand', 'b:grand', 'c:grand', 'd:grand', 'a:nylon', 'b:nylon', 'c:nylon', 'd:nylon'])
    expect(Object.values(S.stored.value).filter((x) => x.inst === 'nylon').length).toBe(4)
    expect((await Q.estimateList(songs, 'full', ['nylon'])).n).toBe(0)
    expect((await Q.estimateList(songs)).n).toBe(0) // the one chosen now (grand)
  })
  it('a song made in the background does not pause the render for progress (that held up the page)', async () => {
    await Q.prepareList(songs.slice(0, 1))
    await settle()
    expect(withProgress).toEqual([false])
  })
  it('the job is written down while it runs (to carry on if the page is closed) and cleared when done', async () => {
    const run = Q.prepareList(songs, ['grand', 'nylon'])
    expect(Q.pendingPrepare()).toEqual({ ids: songs.map((s) => String(s.id)), insts: ['grand', 'nylon'] })
    await run
    await settle()
    expect(Q.pendingPrepare()).toBe(null)
  })
  it('หยุด also forgets the job', async () => {
    const run = Q.prepareList(songs)
    Q.stopPrepare()
    await run
    expect(Q.pendingPrepare()).toBe(null)
  })
  it('หยุด stops before the next song', async () => {
    const run = Q.prepareList(songs)
    Q.stopPrepare()
    await run
    await settle()
    expect(Q.bulk.value).toBe(null)
    expect(made.length).toBeLessThan(4)
  })
})
