// ใบ v3/pleng#189 — exact number first, then the เล่ม the reader is singing from.
import { describe, it, expect, beforeEach } from 'vitest'
import { filterSongs } from './songSearch.js'

const song = (id, number, category, words = '') => ({
  id, number, category, title_th: 'เพลง ' + id,
  content: { lines: [[{ type: 'segment', note: '1', lyric: words }]] },
})
const S = [
  song('a20', 20, 'anuchon', 'ร้อง 45 รอบ'),
  song('a45', 45, 'anuchon'),
  song('d45', 45, 'dek-lek'),
  song('y45', 45, 'lem-yai'),
  song('y145', 145, 'lem-yai'),
]

describe('search ranks the open book first (ใบ 189)', () => {
  it('a song whose number IS the typed number beats one that only contains it', () => {
    const r = filterSongs(S, '45').map((s) => s.id)
    expect(r.slice(0, 3)).toEqual(['a45', 'd45', 'y45'])
    expect(r.indexOf('a20')).toBeGreaterThan(2)
  })
  it('the preferred เล่ม comes first among equal matches', () => {
    const r = filterSongs(S, '45', { preferBook: 'lem-yai' }).map((s) => s.id)
    expect(r[0]).toBe('y45')
    expect(r).toHaveLength(5) // other books still listed
  })
  it('a better match in another book still ranks above a weaker one in the preferred book', () => {
    const r = filterSongs(S, '45', { preferBook: 'lem-yai' }).map((s) => s.id)
    expect(r.indexOf('a45')).toBeLessThan(r.indexOf('y145'))
  })
  it('no preferred book keeps the old order', () => {
    expect(filterSongs(S, '45', {}).map((s) => s.id)).toEqual(filterSongs(S, '45').map((s) => s.id))
  })
})
