import { describe, it, expect } from 'vitest'
import { oneVerseContent } from './oneVerse.js'

const e = (label, more = {}) => ({ label, stanza: 'A', syllables: ['ก'], ...more })
describe('ท่อน 1 + ท่อนรับ (พี่เปา · พี่เอม 13 ธ.ค. 2569)', () => {
  it('refrain after every verse → verse 1 + the refrain once', () => {
    const c = { arrangement: [e(undefined), e('รับ', { afterEachVerse: true }), e('ข้อ2'), e('ข้อ3')] }
    const out = oneVerseContent(c).arrangement
    expect(out.map((x) => x.label)).toEqual([undefined, 'รับ'])
    expect(out[1].afterEachVerse).toBeUndefined()
  })
  it('refrain only at the end → verse 1 + that refrain', () => {
    const c = { arrangement: [e(undefined), e('ข้อ2'), e('ข้อ3'), e('รับ')] }
    expect(oneVerseContent(c).arrangement.map((x) => x.label)).toEqual([undefined, 'รับ'])
  })
  it('no refrain → verse 1 only', () => {
    const c = { arrangement: [e(undefined), e('ข้อ2'), e('ข้อ3')] }
    expect(oneVerseContent(c).arrangement.map((x) => x.label)).toEqual([undefined])
  })
  it('one part, old songs and language sets play whole', () => {
    const one = { arrangement: [e(undefined)] }
    expect(oneVerseContent(one)).toBe(one)
    const old = { lines: [] }
    expect(oneVerseContent(old)).toBe(old)
    const sets = { arrangement: [e(undefined, { set: 'th' }), e('ข้อ2', { set: 'th' })] }
    expect(oneVerseContent(sets)).toBe(sets)
  })
})
