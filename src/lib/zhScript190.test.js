// ใบ v3/pleng#190 — จีนเต็ม / จีนย่อ (พี่เอม 7 ธ.ค. 2569): the table, search across both forms, and the reading switch.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { loadT2S, toSimp, isTrad, simpContent, zhTextOf, hasHan, _setT2S } from './zhScript.js'
import { scoreSong } from './songSearch.js'
import { zhScript, songLangChoice } from '../store.js'
import LangToggle from '../components/LangToggle.vue'

beforeAll(async () => { await loadT2S() })
afterAll(() => { zhScript.value = 'trad' })

describe('the table (OpenCC, one character to one)', () => {
  it('turns traditional into simplified and leaves simplified, Thai and punctuation alone', () => {
    expect(toSimp('當人棄絕地的賄賂，')).toBe('当人弃绝地的贿赂，')
    expect(toSimp('当人弃绝地的贿赂')).toBe('当人弃绝地的贿赂')
    expect(toSimp('พระเจ้า')).toBe('พระเจ้า')
    expect(isTrad('萬有')).toBe(true)
    expect(isTrad('万有')).toBe(false)
    expect(hasHan('abc')).toBe(false)
  })
})

describe('search finds a song whichever form is typed', () => {
  const trad = { id: 't', title_th: 'ก', content: { titles: { zh: '當人棄絕地的賄賂' } } }
  const simp = { id: 's', title_th: 'ข', content: { titles: { zh: '主啊我照常于祢同在' } } }
  it('simplified typed → traditional song', () => { expect(scoreSong(trad, '当人弃绝')).not.toBeNull() })
  it('traditional typed → traditional song', () => { expect(scoreSong(trad, '當人棄絕')).not.toBeNull() })
  it('traditional typed → simplified song', () => { expect(scoreSong(simp, '主啊我照常於')).not.toBeNull() })
})

describe('simpContent — what 简 shows', () => {
  const c = { key: 'C', arrangement: [{ syllables: ['ก'], lyrics: { zh: ['萬', '有，', ''], en: ['all'] } }], titles: { zh: '萬有' } }
  it('converts the Chinese words and title only', () => {
    const out = simpContent(c)
    expect(out.arrangement[0].lyrics).toEqual({ zh: ['万', '有，', ''], en: ['all'] })
    expect(out.titles.zh).toBe('万有')
    expect(out.key).toBe('C')
    expect(c.arrangement[0].lyrics.zh[0]).toBe('萬') // the stored song is untouched
  })
  it('a simplified song comes back as the same object', () => {
    const s = { arrangement: [{ lyrics: { zh: ['万'] } }] }
    expect(simpContent(s)).toBe(s)
    expect(zhTextOf(c)).toBe('萬有，萬有')
  })
})

describe('the 简 button on the language row', () => {
  it('one button on the same row; shows only while 中文 is on and the song is traditional; taps flip the setting', async () => {
    songLangChoice.value = ['th', 'zh']
    const w = mount(LangToggle, { props: { has: ['th', 'zh'], zhTrad: true } })
    const b = w.find('.lang-btns [data-zh-simp]')
    expect(b.exists()).toBe(true)
    expect(w.findAll('.lang-row > *')).toHaveLength(1) // no second row
    expect(b.text()).toBe('简') // just the character — narrow (พี่เอม 7 ธ.ค. 2569)
    expect(b.attributes('aria-label')).toMatch(/^简 /) // name read aloud starts with what is seen (WCAG 2.5.3)
    await b.trigger('click')
    expect(zhScript.value).toBe('simp')
    expect(b.attributes('aria-pressed')).toBe('true')
    await b.trigger('click')
    expect(zhScript.value).toBe('trad')
    await b.trigger('click')
    await w.setProps({ zhTrad: false })
    expect(w.find('[data-zh-simp]').exists()).toBe(false)
    await w.setProps({ zhTrad: true })
    songLangChoice.value = ['th']
    await nextTick()
    expect(w.find('[data-zh-simp]').exists()).toBe(false)
  })
  it('never in the editor', () => {
    songLangChoice.value = ['th', 'zh']
    const w = mount(LangToggle, { props: { has: ['th', 'zh'], zhTrad: true, editor: true } })
    expect(w.find('[data-zh-simp]').exists()).toBe(false)
  })
})

describe('before the table arrives', () => {
  it('nothing changes (no error)', () => {
    _setT2S(null)
    expect(toSimp('萬')).toBe('萬')
    expect(isTrad('萬')).toBe(false)
  })
})
