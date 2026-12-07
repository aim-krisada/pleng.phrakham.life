// ใบ v3/pleng#190 — the Chinese title (content.titles.zh, db/025, พี่เอม 7 ธ.ค. 2569): shown under the Thai
// title, heads the page when only Chinese is on, found by search, and named in the history.
import { describe, it, expect } from 'vitest'
import { altTitle, altTitles, headTitles } from './songModel.js'
import { scoreSong, songHaystack } from './songSearch.js'
import { changeDetails, partsOf } from './changeLog.js'

const song = (extra = {}) => ({
  id: 'x', number: 39, title_th: 'พระบิดา', title_en: 'Father',
  content: { arrangement: [], titles: { zh: '讚美父神' } }, ...extra,
})

describe('altTitle / altTitles', () => {
  it('English from its column, Chinese from content.titles', () => {
    expect(altTitle(song(), 'en')).toBe('Father')
    expect(altTitle(song(), 'zh')).toBe('讚美父神')
    expect(altTitle(song({ content: {} }), 'zh')).toBe('')
    expect(altTitles(song())).toEqual([{ lang: 'en', title: 'Father' }, { lang: 'zh', title: '讚美父神' }])
    expect(altTitles(song({ title_en: null, content: { titles: { zh: ' ', th: 'x' } } }))).toEqual([])
  })
})

describe('headTitles — follows the language buttons', () => {
  it('Thai on ⇒ Thai title, the others under it', () => {
    expect(headTitles(song(), ['th', 'en', 'zh'])).toEqual({ main: '', sub: 'Father · 讚美父神' })
    expect(headTitles(song(), ['th', 'zh'])).toEqual({ main: '', sub: '讚美父神' })
    expect(headTitles(song(), ['th'])).toEqual({ main: '', sub: '' })
  })
  it('Thai off ⇒ the first shown language heads it', () => {
    expect(headTitles(song(), ['zh'])).toEqual({ main: '讚美父神', sub: '' })
    expect(headTitles(song(), ['en', 'zh'])).toEqual({ main: 'Father', sub: '讚美父神' })
  })
  it('no title in the shown language ⇒ the Thai title, as before', () => {
    expect(headTitles(song({ content: {} }), ['zh'])).toEqual({ main: '', sub: '' })
  })
})

describe('search', () => {
  it('typing part of the Chinese title finds the song, ranked as a title', () => {
    const s = song()
    expect(songHaystack(s)).toContain('讚美父神')
    expect(scoreSong(s, '讚美')).toBe(-2)
  })
})

describe('history', () => {
  it('a new Chinese title is one line, and counts as other-language work', () => {
    const a = song({ content: { arrangement: [] } })
    const b = song()
    expect(changeDetails(a, b)).toContain('ชื่อจีน: (ว่าง) → “讚美父神”')
    expect(partsOf(a).words).toBe(partsOf(b).words)
    expect(partsOf(a).langs).not.toBe(partsOf(b).langs)
  })
})
