// พี่เอม 20 ธ.ค. 2569 — a song played on its own page is kept on the device too (lib/favQueue.keepSong)
import { describe, it, expect, vi, beforeEach } from 'vitest'

const render = vi.fn(async () => ({ getChannelData: () => new Float32Array(4), sampleRate: 44100 }))
const put = vi.fn(async () => true)
let kept = new Set()
vi.mock('./audioExport.js', () => ({ renderSongToBuffer: (...a) => render(...a) }))
vi.mock('./mp3OffThread.js', () => ({ encodeMp3: async () => new Blob(['x']) }))
vi.mock('./favAudioStore.js', async (orig) => {
  const real = await orig()
  return { ...real, isStored: (k) => kept.has(k), putStored: (k, ...rest) => { kept.add(k); return put(k, ...rest) }, getStored: async () => null }
})

const song = { id: 's1', number: 1, title_th: 'เพลง', content: { key: 'C', arrangement: [] } }

describe('keepSong — the song page keeps what it played', () => {
  beforeEach(() => { render.mockClear(); put.mockClear(); kept = new Set() })
  it('makes the same file the list player would play, and keeps it', async () => {
    const q = await import('./favQueue.js')
    expect(await q.keepSong(song)).toBe(true)
    expect(render).toHaveBeenCalledTimes(1)
    expect(put).toHaveBeenCalledTimes(1)
    expect(put.mock.calls[0][0]).toBe(q.keyFor(song))
  })
  it('does nothing when that file is already kept', async () => {
    const q = await import('./favQueue.js')
    kept.add(q.keyFor(song))
    expect(await q.keepSong(song)).toBe(false)
    expect(render).not.toHaveBeenCalled()
  })
  it('does nothing for a song with no words or notes yet', async () => {
    const q = await import('./favQueue.js')
    expect(await q.keepSong({ id: 'x' })).toBe(false)
    expect(await q.keepSong(null)).toBe(false)
  })
})
