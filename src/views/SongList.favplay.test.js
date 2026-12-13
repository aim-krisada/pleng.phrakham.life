// ▶ เล่นเพลงที่ชอบต่อกัน (พี่เอม 13 ธ.ค. 2569) — ติ๊กเลือก · ปุ่มวน · ปุ่มเล่น บนหน้าเพลงที่ชอบ, mounted.
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { nextTick } from 'vue'

const h = vi.hoisted(() => ({ rows: [], replaced: [], pushed: [] }))

vi.mock('vue-router', () => ({
  useRouter: () => ({ push(to) { h.pushed.push(to) }, replace(to) { h.replaced.push(to) } }),
  useRoute: () => ({ params: {}, query: {} }),
}))
const q = vi.hoisted(() => ({ started: [] }))
vi.mock('../lib/favQueue.js', async (orig) => {
  const real = await orig()
  return { ...real, startQueue: (songs) => q.started.push(songs.map((s) => s.id)) }
})
vi.mock('../supabase.js', () => ({
  supabase: {
    from: () => {
      const q = {}
      q.select = () => q
      q.is = () => q
      q.order = () => q
      q.range = () => q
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
import { _reloadFavorites, toggleFavorite } from '../lib/favorites.js'

const RouterLink = { name: 'RouterLink', props: ['to'], template: '<a :href="to"><slot /></a>' }
const song = (id, number, title) => ({
  id, number, title_th: title, verified: true, category: 'ก',
  content: { version: 2, key: 'C', stanzas: [], arrangement: [] },
})

async function mountList() {
  const w = mount(SongList, { global: { stubs: { RouterLink, 'router-link': RouterLink } } })
  await flushPromises()
  await nextTick()
  return w
}

beforeEach(() => {
  localStorage.clear()
  _reloadFavorites()
  h.replaced = []; h.pushed = []; q.started = []
  h.rows = [song('s1', 1, 'กางเขน'), song('s2', 2, 'พระเจ้าทรงดี'), song('s3', 3, 'สรรเสริญ')]
})

async function openFav() {
  toggleFavorite('s1'); toggleFavorite('s2'); toggleFavorite('s3')
  const w = await mountList()
  await w.find('[data-test="fav-open"]').trigger('click')
  return w
}

describe('เพลงที่ชอบ — เล่นต่อกัน', () => {
  it('every favorite has a tick box, all ticked at first, and ▶ plays them in list order', async () => {
    const w = await openFav()
    const ticks = w.findAll('[data-test="fq-tick"]')
    expect(ticks).toHaveLength(3)
    expect(ticks.every((t) => t.element.checked)).toBe(true)
    expect(w.find('[data-test="fq-play"]').text()).toContain('เล่นที่เลือก 3 เพลง')
    await w.find('[data-test="fq-play"]').trigger('click')
    expect(q.started).toEqual([['s1', 's2', 's3']])
  })

  it('un-ticking a song leaves it out of the play, and is remembered', async () => {
    const w = await openFav()
    const ticks = w.findAll('[data-test="fq-tick"]')
    ticks[1].element.checked = false
    await ticks[1].trigger('change')
    expect(w.find('[data-test="fq-play"]').text()).toContain('เล่นที่เลือก 2 เพลง')
    await w.find('[data-test="fq-play"]').trigger('click')
    expect(q.started).toEqual([['s1', 's3']])
    expect(JSON.parse(localStorage.getItem('pleng.favQueue.skip'))).toEqual(['s2'])
  })

  it('ไม่เลือก empties the pick and the play button says to tick first; เลือกทั้งหมด brings all back', async () => {
    const w = await openFav()
    await w.find('[data-test="fq-none"]').trigger('click')
    const play = w.find('[data-test="fq-play"]')
    expect(play.text()).toContain('ติ๊กเพลงที่อยากเล่นก่อน')
    expect(play.attributes('disabled')).toBeDefined()
    await w.find('[data-test="fq-all"]').trigger('click')
    expect(w.find('[data-test="fq-play"]').text()).toContain('เล่นที่เลือก 3 เพลง')
  })

  it('the repeat button steps through the three modes', async () => {
    const w = await openFav()
    const rep = () => w.find('[data-test="fq-repeat"]').text()
    expect(rep()).toContain('วนทั้งรายการ')
    await w.find('[data-test="fq-repeat"]').trigger('click')
    expect(rep()).toContain('วนเพลงเดียว')
    await w.find('[data-test="fq-repeat"]').trigger('click')
    expect(rep()).toContain('เล่นจบแล้วหยุด')
    await w.find('[data-test="fq-repeat"]').trigger('click')
    expect(rep()).toContain('วนทั้งรายการ')
  })

  it('no favorites → no play bar', async () => {
    const w = await mountList()
    await w.find('[data-test="fav-open"]').trigger('click')
    expect(w.find('[data-test="fq-bar"]').exists()).toBe(false)
  })
})
