import { describe, it, expect, beforeEach } from 'vitest'
import { nextTick } from 'vue'
import { t, uiLang, setUiLang, UI_LANGS } from './i18n.js'
import en from '../i18n/en.js'
import zh from '../i18n/zh.js'

describe('screen language (พี่เอม 13 ธ.ค. 2569)', () => {
  beforeEach(() => setUiLang('th'))

  it('starts in Thai and gives the Thai words back unchanged', () => {
    expect(uiLang.value).toBe('th')
    expect(t('รายการเพลง')).toBe('รายการเพลง')
  })

  it('fills {names} in every language', () => {
    expect(t('{n} เพลง', { n: 3 })).toBe('3 เพลง')
  })

  it('falls back to Thai for a word with no translation yet', () => {
    setUiLang('en')
    expect(t('คำที่ยังไม่มีคำแปล')).toBe('คำที่ยังไม่มีคำแปล')
  })

  it('remembers the choice and sets <html lang>', async () => {
    setUiLang('zh')
    await nextTick()
    expect(localStorage.getItem('pleng.uiLang')).toBe('zh')
    expect(document.documentElement.lang).toBe('zh-Hans')
    setUiLang('xx')
    expect(uiLang.value).toBe('zh')
  })

  it('every translation keeps the same {names} as its Thai key', () => {
    const names = (s) => (s.match(/\{\w+\}/g) || []).sort().join()
    for (const d of [en, zh]) {
      for (const [k, v] of Object.entries(d)) expect([k, names(v)]).toEqual([k, names(k)])
    }
  })

  it('English and Chinese cover the same words', () => {
    expect(Object.keys(zh).sort()).toEqual(Object.keys(en).sort())
    expect(UI_LANGS).toEqual(['th', 'en', 'zh'])
  })
})

describe('section names typed in songs', () => {
  it('shows ข้อ / รับ / ร้อง in the chosen language, anything else as typed', async () => {
    const { sectionName } = await import('./i18n.js')
    setUiLang('th')
    expect(sectionName('ข้อ1')).toBe('ข้อ1')
    setUiLang('en')
    expect(sectionName('ข้อ1')).toBe('Verse 1')
    expect(sectionName('ข้อ 2')).toBe('Verse 2')
    expect(sectionName('รับ')).toBe('Refrain')
    expect(sectionName('ร้อง 3')).toBe('Stanza 3')
    expect(sectionName('ท่อนจบ')).toBe('ท่อนจบ')
    setUiLang('zh')
    expect(sectionName('ข้อ1')).toBe('第 1 节')
    setUiLang('th')
  })
})
