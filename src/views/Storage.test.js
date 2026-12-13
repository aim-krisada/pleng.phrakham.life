// หน้า "เก็บไว้ในเครื่อง" (พี่เอม 13 ธ.ค. 2569 · แบบที่อนุมัติ)
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { nextTick, reactive } from 'vue'

const route = reactive({ params: {} })
const pushed = []
vi.mock('vue-router', () => ({ useRoute: () => route, useRouter: () => ({ push: (p) => pushed.push(p), replace: (p) => pushed.push(p) }) }))
import Storage from './Storage.vue'
import { stored, MB, limitBytes } from '../lib/favAudioStore.js'
import { aheadMode } from '../lib/favQueue.js'

const RouterLink = { props: ['to'], template: '<a :href="to"><slot /></a>' }
const mk = () => mount(Storage, { attachTo: document.body, global: { stubs: { RouterLink } } })
const e = (id, inst, mb, at, number = id) => ({ id, inst, number, title: 'เพลง ' + id, size: mb * MB, at })

beforeEach(() => {
  delete globalThis.caches
  localStorage.clear()
  route.params = {}
  stored.value = {
    k1: e('1', 'grand', 2, Date.now()),
    k2: e('2', 'grand', 1.5, Date.now() - 86400000),
    k3: e('3', 'nylon', 1, 0),
  }
  limitBytes.value = 300 * MB
})

describe('พื้นที่ในเครื่อง', () => {
  it('overview: total, kept songs per instrument, settings', async () => {
    const w = mk()
    await flushPromises()
    expect(w.find('[data-test="st-summary"]').text()).toContain('ใช้พื้นที่ในเครื่องไป 4.5 เมกะไบต์')
    expect(w.find('[data-test="st-inst-grand"]').text()).toMatch(/เปียโน.*2 เพลง.*3\.5 เมกะไบต์/)
    expect(w.find('[data-test="st-inst-nylon"]').text()).toMatch(/กีตาร์.*1 เพลง.*1 เมกะไบต์/)
    const ahead = w.findAll('[data-test="st-ahead"] input')
    await ahead[1].setValue(true)
    expect(aheadMode.value).toBe('next')
    await ahead[0].setValue(true)
    w.unmount()
  })

  it('a smaller limit asks first, naming how many songs go', async () => {
    stored.value = { a: e('a', 'grand', 80, 1), b: e('b', 'grand', 80, 2) }
    const w = mk()
    await flushPromises()
    await w.findAll('[data-test="st-limit"] input')[0].trigger('click')
    await nextTick()
    const dlg = document.querySelector('[data-test="st-dialog"]')
    expect(dlg.textContent).toContain('1 เพลง')
    document.querySelector('[data-test="dlg-cancel"]').click()
    await nextTick()
    expect(limitBytes.value).toBe(300 * MB)
    await w.findAll('[data-test="st-limit"] input')[0].trigger('click')
    await nextTick()
    document.querySelector('[data-test="dlg-ok"]').click()
    await flushPromises()
    expect(limitBytes.value).toBe(100 * MB)
    expect(Object.keys(stored.value)).toEqual(['b']) // the one not played for longest went
    w.unmount()
  })

  it('one instrument: newest first, remove one, remove all with a confirm that says the space freed', async () => {
    route.params = { inst: 'grand' }
    const w = mk()
    await flushPromises()
    const rows = w.findAll('[data-test="st-items"] li')
    expect(rows).toHaveLength(2)
    expect(rows[0].text()).toContain('ฟังล่าสุด วันนี้')
    expect(rows[1].text()).toContain('ฟังล่าสุด เมื่อวาน')
    await w.findAll('[data-test="st-remove"]')[1].trigger('click')
    expect(Object.keys(stored.value).sort()).toEqual(['k1', 'k3'])
    await w.find('[data-test="st-remove-all"]').trigger('click')
    await nextTick()
    expect(document.querySelector('[data-test="st-dialog"]').textContent).toContain('จะได้รับพื้นที่ในเครื่องคืน 2 เมกะไบต์')
    document.querySelector('[data-test="dlg-ok"]').click()
    await flushPromises()
    expect(Object.keys(stored.value)).toEqual(['k3']) // the guitar one stays
    expect(pushed).toContain('/storage')
    w.unmount()
  })
})
