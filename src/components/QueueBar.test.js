// แถบเล่นล่างจอ — ที่เดียวที่มีปุ่มเล่น สลับ วน (พี่เอม 13 ธ.ค. 2569)
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'

vi.mock('vue-router', () => ({ useRouter: () => ({ push() {} }) }))
import QueueBar from './QueueBar.vue'
import { setLauncher, repeatMode, shuffleOn } from '../lib/favQueue.js'

beforeEach(() => { localStorage.clear(); setLauncher(null); repeatMode.value = 'all'; shuffleOn.value = false })

describe('แถบเล่นล่างจอ', () => {
  it('hidden when nothing plays and the favorites page is not open', () => {
    const w = mount(QueueBar)
    expect(w.find('[data-test="fq-mini"]').exists()).toBe(false)
  })

  it('on the favorites page before playing: buttons only (the page already says how many), ▶ starts the ticked songs', async () => {
    const started = []
    setLauncher({ picked: 2, total: 5, play: () => started.push(1) })
    const w = mount(QueueBar)
    await nextTick()
    // phone (พี่เอม 18 ธ.ค. 2569): one row — the instrument choice sits at the end of the button row,
    // no title row, no count (nothing to repeat)
    expect(w.find('.fq-top').exists()).toBe(false)
    expect(w.find('.fq-ctrls [data-test="fq-inst"]').exists()).toBe(true)
    expect(w.find('.fq-prog').exists()).toBe(false)
    const main = w.find('[data-test="fq-toggle"]')
    expect(main.attributes('aria-label')).toBe('เล่น 2 เพลง')
    await main.trigger('click')
    expect(started).toHaveLength(1)
    expect(w.find('[data-test="fq-prev"]').attributes('disabled')).toBeDefined()
    expect(w.find('[data-test="fq-next"]').attributes('disabled')).toBeDefined()
    expect(w.find('[data-test="fq-close"]').exists()).toBe(false)
  })

  it('nothing ticked → ▶ is off', async () => {
    setLauncher({ picked: 0, total: 5, play: () => {} })
    const w = mount(QueueBar)
    await nextTick()
    expect(w.find('[data-test="fq-toggle"]').attributes('disabled')).toBeDefined()
  })

  it('controls in music-app order: shuffle · prev · play · next · repeat (+ instrument at the end on a phone)', async () => {
    setLauncher({ picked: 1, total: 1, play: () => {} })
    const w = mount(QueueBar)
    await nextTick()
    const order = w.findAll('.fq-ctrls button').map((b) => b.attributes('data-test'))
    expect(order).toEqual(['fq-shuffle', 'fq-prev', 'fq-toggle', 'fq-next', 'fq-repeat', 'fq-inst'])
  })

  it('repeat steps through the three modes; shuffle turns on and off', async () => {
    setLauncher({ picked: 1, total: 1, play: () => {} })
    const w = mount(QueueBar)
    await nextTick()
    const rep = () => w.find('[data-test="fq-repeat"]').attributes('aria-label')
    expect(rep()).toContain('วนทั้งรายการ')
    await w.find('[data-test="fq-repeat"]').trigger('click')
    expect(rep()).toContain('วนเพลงเดียว')
    await w.find('[data-test="fq-repeat"]').trigger('click')
    expect(rep()).toContain('เล่นจบแล้วหยุด')
    await w.find('[data-test="fq-repeat"]').trigger('click')
    expect(rep()).toContain('วนทั้งรายการ')
    await w.find('[data-test="fq-shuffle"]').trigger('click')
    expect(w.find('[data-test="fq-shuffle"]').attributes('aria-pressed')).toBe('true')
    await w.find('[data-test="fq-shuffle"]').trigger('click')
    expect(w.find('[data-test="fq-shuffle"]').attributes('aria-pressed')).toBe('false')
  })

  it('hidden on a song page even with the favorites ▶ handed over', async () => {
    setLauncher({ picked: 1, total: 1, play: () => {} })
    const w = mount(QueueBar, { props: { hidden: true } })
    await nextTick()
    expect(w.find('[data-test="fq-mini"]').exists()).toBe(false)
  })
})

describe('ไอคอนวนบอกโหมดเอง (พี่เอม 13 ธ.ค. 2569 — ไม่ใช้จุด)', () => {
  it('A = วนทั้งรายการ · 1 = วนเพลงเดียว · ไอคอนธรรมดา = เล่นจบแล้วหยุด', async () => {
    setLauncher({ picked: 1, total: 1, play: () => {} })
    const w = mount(QueueBar, { global: { stubs: { Icon: { props: ['name'], template: '<i :data-icon="name" />' } } } })
    await nextTick()
    const icon = () => w.find('[data-test="fq-repeat"] i').attributes('data-icon')
    expect(icon()).toBe('repeat-a')
    await w.find('[data-test="fq-repeat"]').trigger('click')
    expect(icon()).toBe('repeat-1')
    await w.find('[data-test="fq-repeat"]').trigger('click')
    expect(icon()).toBe('repeat')
  })
})

describe('เลือกเครื่องดนตรีในแถบเล่น (พี่เอม 13 ธ.ค. 2569)', () => {
  it('the chip shows the instrument; the sheet changes the shared setting and closes', async () => {
    const { leadInstrument } = await import('../store.js')
    leadInstrument.value = 'grand'
    setLauncher({ picked: 1, total: 1, play: () => {} })
    const w = mount(QueueBar, { attachTo: document.body })
    await nextTick()
    const chip = w.find('[data-test="fq-inst"]')
    expect(chip.attributes('aria-label')).toContain('เปียโน')
    await chip.trigger('click')
    await nextTick()
    const sheet = document.querySelector('[data-test="fq-inst-sheet"]')
    expect(sheet.getAttribute('role')).toBe('dialog')
    expect(sheet.textContent).toContain('จัดการพื้นที่ในเครื่อง')
    const guitar = document.querySelector('[data-test="fq-inst-nylon"] input')
    guitar.checked = true
    guitar.dispatchEvent(new Event('change'))
    await nextTick()
    expect(leadInstrument.value).toBe('nylon')
    expect(document.querySelector('[data-test="fq-inst-sheet"]')).toBeNull()
    expect(w.find('[data-test="fq-inst"]').attributes('aria-label')).toContain('กีตาร์')
    leadInstrument.value = 'grand'
    w.unmount()
  })

  it('the sheet has a ✕ that closes it without changing anything (พี่เอม 18 ธ.ค. 2569)', async () => {
    const { leadInstrument } = await import('../store.js')
    leadInstrument.value = 'grand'
    setLauncher({ picked: 1, total: 1, play: () => {} })
    const w = mount(QueueBar, { attachTo: document.body })
    await nextTick()
    await w.find('[data-test="fq-inst"]').trigger('click')
    await nextTick()
    const x = document.querySelector('[data-test="fq-inst-close"]')
    expect(x.getAttribute('aria-label')).toBe('ปิด')
    x.click()
    await nextTick()
    expect(document.querySelector('[data-test="fq-inst-sheet"]')).toBeNull()
    expect(leadInstrument.value).toBe('grand')
    w.unmount()
  })
})
