import { describe, it, expect, afterEach } from 'vitest'
import { setUiLang } from './i18n.js'
import { zhScript } from '../store.js'
import { _setT2S } from './zhScript.js'
import { shownTitle, withUiTitle } from './songTitle.js'

const song = { title_th: 'พระเจ้าเป็นความรัก', title_en: 'Jehovah Is Love', content: { titles: { zh: '神是愛' } } }
const thaiOnly = { title_th: 'ของขวัญ', content: {} }

describe('song titles in the screen language (พี่เอม 13 ธ.ค. 2569)', () => {
  afterEach(() => { setUiLang('th'); zhScript.value = 'trad'; _setT2S(null) })
  it('Thai screen keeps the Thai title', () => {
    expect(shownTitle(song)).toBe('พระเจ้าเป็นความรัก')
  })
  it('English and Chinese screens show that title when the song has one, else Thai', () => {
    setUiLang('en')
    expect(shownTitle(song)).toBe('Jehovah Is Love')
    expect(shownTitle(thaiOnly)).toBe('ของขวัญ')
    setUiLang('zh')
    expect(shownTitle(song)).toBe('神是愛')
  })
  it('Chinese follows the reader’s 繁/简 choice', () => {
    _setT2S([['愛', '爱']])
    zhScript.value = 'simp'
    setUiLang('zh')
    expect(shownTitle(song)).toBe('神是爱')
  })
  it('song page head: the screen-language title first, the Thai one under it', () => {
    setUiLang('en')
    expect(withUiTitle({ main: '', sub: '' }, song)).toEqual({ main: 'Jehovah Is Love', sub: 'พระเจ้าเป็นความรัก', ours: false })
    expect(withUiTitle({ main: '', sub: 'Jehovah Is Love' }, song)).toEqual({ main: 'Jehovah Is Love', sub: 'พระเจ้าเป็นความรัก', ours: false })
    expect(withUiTitle({ main: '', sub: '' }, thaiOnly)).toEqual({ main: '', sub: '', ours: false })
  })
})

describe('titles the site translated itself', () => {
  afterEach(() => setUiLang('th'))
  const ours = { s1: { en: 'Strong in the Lord', zh: '在主里刚强' } }
  const song = { id: 's1', title_th: 'ในพระเจ้าเข้มแข็ง', content: {} }
  const real = { id: 's1', title_th: 'ในพระเจ้าเข้มแข็ง', title_en: 'Be Strong in God', content: {} }
  it('show in [ ] so nobody takes them for the hymnal title', () => {
    setUiLang('en')
    expect(shownTitle(song, ours)).toBe('[Strong in the Lord]')
    expect(withUiTitle({ main: '', sub: '' }, song, ours)).toEqual({ main: '[Strong in the Lord]', sub: 'ในพระเจ้าเข้มแข็ง', ours: true })
  })
  it('a real title the team entered always wins', () => {
    setUiLang('en')
    expect(shownTitle(real, ours)).toBe('Be Strong in God')
    expect(withUiTitle({ main: '', sub: '' }, real, ours).ours).toBe(false)
  })
  it('Thai screen never shows them', () => {
    expect(shownTitle(song, ours)).toBe('ในพระเจ้าเข้มแข็ง')
  })
})

describe('"Thai only" on a song card (N + G · พี่เอม 13 ธ.ค. 2569)', () => {
  afterEach(() => setUiLang('th'))
  it('shows only on an English / Chinese screen, only for a song without lyrics in that language', async () => {
    const { lacksUiLang } = await import('./songLangNames.js')
    const th = { content: { lines: [[{ type: 'segment', note: '1', lyric: 'ก' }]] } }
    expect(lacksUiLang(th)).toBe(false)
    setUiLang('en')
    expect(lacksUiLang(th)).toBe(true)
  })
})
