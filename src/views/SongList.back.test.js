// กดกลับ (ปุ่ม back ของมือถือ/เบราว์เซอร์) กลับมาที่เดิม — พี่เปา ผ่านพี่เอม 7 ธ.ค. 2569
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { nextTick } from 'vue'

const h = vi.hoisted(() => ({ rows: [], query: {}, replaced: [], pushed: [] }))
vi.mock('vue-router', () => ({
  useRouter: () => ({ push(to) { h.pushed.push(to) }, replace(to) { h.replaced.push(to); h.query = to.query }, back() { h.pushed.push('BACK') } }),
  useRoute: () => ({ params: {}, get query() { return h.query } }),
}))
vi.mock('../supabase.js', () => ({
  supabase: {
    from: () => {
      const q = {}
      q.select = () => q; q.is = () => q; q.order = () => q; q.range = () => q
      q.then = (ok, bad) => Promise.resolve({ data: h.rows, error: null }).then(ok, bad)
      return q
    },
    auth: {
      getSession: () => Promise.resolve({ data: { session: null } }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
    },
  },
}))

import SongList from './SongList.vue'
import { waitForHeight } from '../lib/scrollRestore.js'

const RouterLink = { name: 'RouterLink', props: ['to'], template: '<a :href="to"><slot /></a>' }
const song = (id, number, title) => ({
  id, number, title_th: title, verified: true, category: 'ก',
  content: { version: 2, key: 'C', stanzas: [], arrangement: [] },
})
async function mountList() {
  const w = mount(SongList, { global: { stubs: { RouterLink, 'router-link': RouterLink } } })
  await flushPromises(); await nextTick()
  return w
}
afterEach(() => vi.useRealTimers())
beforeEach(() => {
  h.query = {}; h.replaced = []; h.pushed = []
  h.rows = [song('s1', 1, 'กางเขน'), song('s2', 2, 'พระเจ้าทรงดี')]
})

describe('the search text survives going back', () => {
  it('a page opened at #/?q=… shows that search already typed', async () => {
    h.query = { q: 'กางเขน' }
    const w = await mountList()
    expect(w.find('input[type="search"]').element.value).toBe('กางเขน')
    expect(w.text()).toContain('กางเขน')
    w.unmount()
  })
  it('typing puts the text in the address with REPLACE (no extra back-steps)', async () => {
    vi.useFakeTimers()
    const w = await mountList()
    await w.find('input[type="search"]').setValue('พระเจ้า')
    vi.advanceTimersByTime(400)
    expect(h.replaced.at(-1).query.q).toBe('พระเจ้า')
    expect(h.pushed).toEqual([])
    await w.find('input[type="search"]').setValue('')
    vi.advanceTimersByTime(400)
    expect(h.replaced.at(-1)).toEqual({ path: '/', query: {} })
    vi.useRealTimers()
    w.unmount()
  })
})

describe('the order stays the same after going back', () => {
  it('the book listed first is kept in the address with the search (pb)', async () => {
    vi.useFakeTimers()
    localStorage.setItem('pleng.lastBook', 'ก')
    const { currentBook } = await import('../lib/currentBook.js')
    currentBook.value = 'ก'
    const w = await mountList()
    await w.find('input[type="search"]').setValue('พระเจ้า')
    vi.advanceTimersByTime(400)
    expect(h.replaced.at(-1)).toEqual({ path: '/', query: { q: 'พระเจ้า', pb: 'ก' } })
    w.unmount()
  })
})

describe('scroll comes back to where the reader was', () => {
  it('resolves the saved spot once the page is tall enough, or after the timeout', async () => {
    const saved = { left: 0, top: 500 }
    await expect(waitForHeight(saved, { timeout: 30, step: 5 })).resolves.toEqual(saved)
  })
})
