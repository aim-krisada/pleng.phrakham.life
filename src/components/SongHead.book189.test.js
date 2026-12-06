// ใบ v3/pleng#189 — the song page names its เล่ม beside คีย์ · จังหวะ (screen only).
import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import SongHead from './SongHead.vue'

describe('SongHead book pill (ใบ 189)', () => {
  it('shows the เล่ม after key and meter, marked screen-only', () => {
    const w = mount(SongHead, { props: { info: { key: 'G', meter: '4/4', refs: '' }, book: 'เล่มใหญ่' } })
    const b = w.find('[data-test="head-book"]')
    expect(b.text()).toBe('เล่มใหญ่')
    expect(b.classes()).toContain('no-print')
    expect(w.find('.sheet-head').text()).toMatch(/คีย์ G.*จังหวะ 4\/4.*เล่มใหญ่/)
  })
  it('a song with no เล่ม shows no pill', () => {
    const w = mount(SongHead, { props: { info: { key: 'G', meter: '', refs: '' } } })
    expect(w.find('[data-test="head-book"]').exists()).toBe(false)
  })
})

describe('SongHead second-language title (ใบ 190)', () => {
  it('shows the subtitle under the title', () => {
    const w = mount(SongHead, { props: { title: '339. พระองค์ได้ข้าชั่วชีวิต', subtitle: 'Take My Life, and Let It Be', screenTitle: true, info: { key: 'C', meter: '', refs: '' } } })
    expect(w.find('[data-test="title-alt"]').text()).toBe('Take My Life, and Let It Be')
  })
  it('no subtitle, no line', () => {
    const w = mount(SongHead, { props: { title: 'x', info: { key: 'C', meter: '', refs: '' } } })
    expect(w.find('[data-test="title-alt"]').exists()).toBe(false)
  })
})
