import { describe, it, expect } from 'vitest'

import { moveSongChords, songHasChords } from './chords.js'
describe('moveSongChords — เปลี่ยนคีย์แล้วคอร์ดย้ายตาม', () => {
  const st = () => [{ id: 'A', lines: [{ bars: [{ segments: [{ chord: 'C' }, { chord: '' }, { chord: 'F/A' }, { chord: '???' }] }] }] }]
  it('moves every chord and ท่อน key by the key distance; unreadable chords stay', () => {
    const s = st()
    const arr = [{ key: '' }, { key: 'G' }]
    expect(moveSongChords(s, arr, 'C', 'G')).toBe(2)
    expect(s[0].lines[0].bars[0].segments.map((x) => x.chord)).toEqual(['G', '', 'C/E', '???'])
    expect(arr.map((r) => r.key)).toEqual(['', 'D'])
  })
  it('same key or an unknown key moves nothing', () => {
    const s = st()
    expect(moveSongChords(s, [], 'C', 'C')).toBe(0)
    expect(moveSongChords(s, [], 'C', 'H')).toBe(0)
    expect(s[0].lines[0].bars[0].segments[0].chord).toBe('C')
  })
  it('songHasChords', () => {
    expect(songHasChords(st())).toBe(true)
    expect(songHasChords([{ lines: [{ bars: [{ segments: [{ chord: '' }] }] }] }])).toBe(false)
    expect(songHasChords([])).toBe(false)
  })
})
