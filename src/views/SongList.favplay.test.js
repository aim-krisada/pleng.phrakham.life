// ▶ เล่นเพลงที่ชอบต่อกัน (พี่เอม 13 ธ.ค. 2569) — ติ๊กเลือก · จัดลำดับ บนหน้าเพลงที่ชอบ, mounted. ▶ วน สลับ อยู่ที่แถบล่าง
// (components/QueueBar.vue · its own test) — here we press ▶ through what the page hands that bar: `launcher`.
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
import { launcher } from '../lib/favQueue.js'
const play = () => launcher.value.play()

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
    expect(launcher.value).toMatchObject({ picked: 3, total: 3 })
    // the top holds only ☑ ทั้งหมด and ↕ จัดลำดับ — play / repeat / shuffle are in the bottom bar
    expect(w.find('[data-test="fq-play"]').exists()).toBe(false)
    expect(w.find('[data-test="fq-repeat"]').exists()).toBe(false)
    expect(w.find('[data-test="fq-shuffle"]').exists()).toBe(false)
    expect(w.find('[data-test="fq-all"]').element.checked).toBe(true)
    play()
    expect(q.started).toEqual([['s1', 's2', 's3']])
  })

  it('un-ticking a song leaves it out of the play, and is remembered', async () => {
    const w = await openFav()
    const ticks = w.findAll('[data-test="fq-tick"]')
    ticks[1].element.checked = false
    await ticks[1].trigger('change')
    expect(launcher.value.picked).toBe(2)
    expect(w.find('[data-test="fq-all"]').element.indeterminate).toBe(true)
    play()
    expect(q.started).toEqual([['s1', 's3']])
    expect(JSON.parse(localStorage.getItem('pleng.favQueue.skip'))).toEqual(['s2'])
  })

  it('the ทั้งหมด box un-ticks every song (nothing to play) and ticks them all back', async () => {
    const w = await openFav()
    const all = w.find('[data-test="fq-all"]')
    all.element.checked = false
    await all.trigger('change')
    expect(launcher.value.picked).toBe(0)
    all.element.checked = true
    await all.trigger('change')
    expect(launcher.value.picked).toBe(3)
  })

  it('no favorites → no play bar', async () => {
    const w = await mountList()
    await w.find('[data-test="fav-open"]').trigger('click')
    expect(w.find('[data-test="fq-bar"]').exists()).toBe(false)
    expect(launcher.value).toBeNull()
  })

  it('leaving the page takes ▶ away from the bottom bar', async () => {
    const w = await openFav()
    expect(launcher.value).not.toBeNull()
    w.unmount()
    expect(launcher.value).toBeNull()
  })

  it('จัดลำดับ shows ▲ ▼ per song; ▼ on the first moves it down, and ▶ plays the new order', async () => {
    const w = await openFav()
    expect(w.find('[data-test="fq-up"]').exists()).toBe(false)
    expect(w.find('[data-test="fav-star"]').exists()).toBe(false) // no ★ on each row in this list
    await w.find('[data-test="fq-order"]').trigger('click')
    expect(w.find('[data-test="fq-order"]').text()).toBe('เสร็จ')
    expect(w.findAll('[data-test="fq-tick"]')).toHaveLength(0) // ticks rest while editing
    expect(w.findAll('[data-test="fq-remove"]')).toHaveLength(3)
    expect(w.findAll('[data-test="fq-up"]')[0].attributes('disabled')).toBeDefined()
    expect(w.findAll('[data-test="fq-down"]').at(-1).attributes('disabled')).toBeDefined()
    await w.findAll('[data-test="fq-down"]')[0].trigger('click')
    const titles = w.findAll('[data-test="fav-view"] .song-row .ttl').map((t) => t.text())
    expect(titles).toEqual(['พระเจ้าทรงดี', 'กางเขน', 'สรรเสริญ'])
    play()
    expect(q.started.at(-1)).toEqual(['s2', 's1', 's3'])
  })
})
