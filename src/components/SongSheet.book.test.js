// พี่เอม 27 ธ.ค. 2569 "ทำไมไม่มีชื่อเล่ม" — แผ่นเพลง names its เล่ม in the head, like ฝึกร้อง (screen only).
import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import { resolveContent } from '../lib/songModel.js'
import SongSheet from './SongSheet.vue'

const content = () => {
  const c = {
    version: 2, key: 'D', timeSignature: '4/4',
    stanzas: [{ id: 'A', lines: [[{ type: 'segment', note: '1 2 3 4' }]] }],
    arrangement: [{ stanza: 'A', label: 'ข้อ 1', syllables: ['โปรด', 'ให้', 'ข้า', 'ยืน'] }],
  }
  return { ...c, lines: resolveContent(c) }
}

describe('แผ่นเพลง head shows the เล่ม', () => {
  it('with a book: the pill follows key and meter, screen only', () => {
    const w = mount(SongSheet, { props: { content: content(), mode: 'full', songHead: true, book: 'อนุชน' } })
    const b = w.find('[data-test="head-book"]')
    expect(b.text()).toBe('อนุชน')
    expect(b.classes()).toContain('no-print')
    expect(w.find('.sheet-head').text()).toMatch(/คีย์ D.*จังหวะ 4\/4.*อนุชน/)
  })
  it('no book: no pill', () => {
    const w = mount(SongSheet, { props: { content: content(), mode: 'full', songHead: true } })
    expect(w.find('[data-test="head-book"]').exists()).toBe(false)
  })
})
