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
    expect(withUiTitle({ main: '', sub: '' }, song)).toEqual({ main: 'Jehovah Is Love', sub: 'พระเจ้าเป็นความรัก' })
    expect(withUiTitle({ main: '', sub: 'Jehovah Is Love' }, song)).toEqual({ main: 'Jehovah Is Love', sub: 'พระเจ้าเป็นความรัก' })
    expect(withUiTitle({ main: '', sub: '' }, thaiOnly)).toEqual({ main: '', sub: '' })
  })
})
