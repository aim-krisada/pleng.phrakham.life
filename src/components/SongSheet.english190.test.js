// ใบ v3/pleng#190 — พี่เอม 6 ธ.ค. 2569: "เลือกทำนองครั้งเดียว แต่แสดงทั้งเพลง" and "เนื้อภาษาอังกฤษจำเป็นต้องมีเครื่องหมายไหม".
// With English on, the songbook still prints each melody once; verses sung again are paragraphs (Thai, then
// English), and words drawn without notes carry no syllable hyphens and no "‿".
import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import { resolveContent, displayLangTokens, plainLangTokens } from '../lib/songModel.js'
import SongSheet from './SongSheet.vue'

const song = () => {
  const c = {
    version: 2,
    key: 'C',
    timeSignature: '4/4',
    stanzas: [{ id: 'A', lines: [[{ type: 'segment', note: '1 2 3 4' }]] }],
    arrangement: [
      { stanza: 'A', label: 'ข้อ 1', syllables: ['ของ', 'ขวัญ', 'ที่', 'รอ'], lyrics: { en: ['trea', '-sure', 'and‿low', 'you'] } },
      { stanza: 'A', label: 'ข้อ 2', syllables: ['พระ', 'คุณ', 'ล้น', 'เหลือ'], lyrics: { en: ['self-', '-ex', '-ist', 'ing'] } },
    ],
  }
  return { ...c, lines: resolveContent(c) }
}
const norm = (t) => t.replace(/\s+/g, ' ').trim()

describe('English on the songbook sheet (ใบ v3/pleng#190)', () => {
  it('ทำนองครั้งเดียว with English: notes print once, verse 2 is words only', () => {
    const w = mount(SongSheet, { props: { content: song(), langs: ['th', 'en'], songbook: true } })
    expect(w.findAll('.note').length).toBe(1)
    const under = w.findAll('.lyric-alt[data-lang="en"] .syl').map((s) => s.text())
    expect(under).toEqual(['trea-', 'sure', 'and‿low', 'you'])
    const para = w.find('.alt-para[data-lang="en"]')
    expect(para.exists()).toBe(true)
    expect(norm(para.text())).toBe('self-exist ing')
  })

  it('verse 2 prints its Thai first, then its English as a paragraph below', () => {
    const w = mount(SongSheet, { props: { content: song(), langs: ['th', 'en'], songbook: true } })
    const html = w.html()
    expect(html.indexOf('เหลือ')).toBeLessThan(html.indexOf('alt-para'))
  })

  it('เต็ม (โน้ตทุกเที่ยว) keeps notes on every verse', () => {
    const w = mount(SongSheet, { props: { content: song(), langs: ['th', 'en'], songbook: false } })
    expect(w.findAll('.note').length).toBe(2)
    expect(w.find('.alt-para').exists()).toBe(false)
  })

  it('words only: no hyphen and no "‿"', () => {
    const w = mount(SongSheet, { props: { content: song(), langs: ['th', 'en'], mode: 'lyrics' } })
    const paras = w.findAll('.alt-para[data-lang="en"]').map((p) => norm(p.text()))
    expect(paras).toEqual(['treasure and low you', 'self-exist ing'])
  })

  it('a word with its own hyphen gets one hyphen under the notes, not two', () => {
    expect(displayLangTokens(['self-', '-ex', '-ist', 'ing'])).toEqual(['self-', 'ex-', 'ist', 'ing'])
    expect(plainLangTokens(['trea', '-sure', 'a‿b'])).toEqual([{ w: 'trea', join: true }, { w: 'sure', join: false }, { w: 'a b', join: false }])
  })

  it('Thai only: the songbook folds and stacks exactly as before (no paragraphs of English)', () => {
    const w = mount(SongSheet, { props: { content: song(), langs: ['th'], songbook: true } })
    expect(w.findAll('.note').length).toBe(1)
    expect(w.find('.alt-para').exists()).toBe(false)
  })
})
