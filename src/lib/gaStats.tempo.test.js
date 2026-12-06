// ใบ v3/pleng#187 — the speed people play each song at, against the speed it is set to.
import { describe, it, expect } from 'vitest'
import { tempoUse, TEMPO_LOW } from './gaStats.js'

const song = (id, bpm, extra = {}) => [id, { id, number: 1, title_th: id, content: bpm ? { bpm } : {}, ...extra }]
const SONGS = new Map([song('s1', 92), song('s2', 72), song('s3'), song('gone', 100, { deleted_at: '2026-12-01' })])

describe('tempoUse', () => {
  it('needs the per-song report', () => {
    expect(tempoUse({ reports: {} }, SONGS)).toBeNull()
  })
  it('lists only songs whose most-played speed is not the set one, busiest first', () => {
    const b = { reports: { featureSongs: [
      [['bpm_80', 's1'], 6], [['bpm_92', 's1'], 3], // set 92, people play 80
      [['bpm_72', 's2'], 9], [['bpm_80', 's2'], 1], // set 72, people play 72 → not listed
      [['bpm_100', 's3'], 2], // no bpm set = 92, people play 100
      [['bpm_60', 'gone'], 50], // removed song
      [['bpm_70', '(not set)'], 9], [['star', 's1'], 4], [['bpm_x', 's1'], 4],
    ] } }
    expect(tempoUse(b, SONGS)).toMatchObject([
      { id: 's1', n: 9, setBpm: 92, topBpm: 80, topN: 6, low: false },
      { id: 's3', n: 2, setBpm: 92, topBpm: 100, topN: 2, low: true },
    ])
    expect(TEMPO_LOW).toBe(5)
  })
})
