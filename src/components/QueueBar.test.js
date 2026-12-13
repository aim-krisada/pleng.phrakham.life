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

  it('on the favorites page before playing: says how many are ticked, ▶ starts them, ⏮ ⏭ off, no ✕', async () => {
    const started = []
    setLauncher({ picked: 2, total: 5, play: () => started.push(1) })
    const w = mount(QueueBar)
    await nextTick()
    expect(w.find('[data-test="fq-sub"]').text()).toBe('เลือกไว้ 2 เพลง')
    expect(w.find('.fq-title').exists()).toBe(false) // no second "เพลงที่ชอบ" under the page heading
    const main = w.find('[data-test="fq-toggle"]')
    expect(main.attributes('aria-label')).toBe('เล่น 2 เพลง')
    await main.trigger('click')
    expect(started).toHaveLength(1)
    expect(w.find('[data-test="fq-prev"]').attributes('disabled')).toBeDefined()
    expect(w.find('[data-test="fq-next"]').attributes('disabled')).toBeDefined()
    expect(w.find('[data-test="fq-close"]').exists()).toBe(false)
  })

  it('nothing ticked → ▶ is off and the line says to tick', async () => {
    setLauncher({ picked: 0, total: 5, play: () => {} })
    const w = mount(QueueBar)
    await nextTick()
    expect(w.find('[data-test="fq-toggle"]').attributes('disabled')).toBeDefined()
    expect(w.find('[data-test="fq-sub"]').text()).toBe('ติ๊กเพลงที่อยากเล่น')
  })

  it('controls in music-app order: shuffle · prev · play · next · repeat', async () => {
    setLauncher({ picked: 1, total: 1, play: () => {} })
    const w = mount(QueueBar)
    await nextTick()
    const order = w.findAll('.fq-ctrls button').map((b) => b.attributes('data-test'))
    expect(order).toEqual(['fq-shuffle', 'fq-prev', 'fq-toggle', 'fq-next', 'fq-repeat'])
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
