// ใบ v3/pleng#185 — หน้าจัดการเล่ม › ย้ายเพลง: tick many songs, pick a book, move them in one go
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'

const H = vi.hoisted(() => ({ catalog: [], moves: [], result: null, installed: true, loads: 0 }))

vi.mock('../lib/catalogSource.js', () => ({
  fetchFullCatalog: () => { H.loads++; return Promise.resolve({ data: H.catalog.map((s) => ({ ...s })), error: null }) },
}))
vi.mock('../lib/books.js', async () => {
  const { ref } = await import('vue')
  const booksInstalled = ref(true)
  return {
    MAX_BOOK_NAME: 60,
    booksInstalled,
    loadBooks: () => { booksInstalled.value = H.installed; return Promise.resolve() },
    addBook: () => Promise.resolve(null),
    renameBook: () => Promise.resolve(null),
    moveBook: () => Promise.resolve(null),
    deleteBook: () => Promise.resolve({ error: null, moved: 0 }),
    moveSongs: (ids, code) => {
      H.moves.push([ids, code])
      if (H.result) return Promise.resolve({ error: H.result })
      for (const s of H.catalog) if (ids.includes(s.id)) s.category = code
      return Promise.resolve({ error: null, moved: ids.length })
    },
  }
})
vi.mock('../supabase.js', () => ({
  supabase: { auth: { onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) } },
}))

import BookManage from './BookManage.vue'
import { session, profile } from '../store.js'

let w = null
const mountIt = async () => { w = mount(BookManage); await flushPromises(); return w }
const q = (p, t) => p.find(`[data-test="${t}"]`)
const qa = (p, t) => p.findAll(`[data-test="${t}"]`)
const titles = (p) => qa(p, 'bm-song').map((c) => [...c.element.closest('label').querySelectorAll('span')].map((s) => s.textContent.trim()).join(' '))

beforeEach(() => {
  if (w) w.unmount()
  w = null
  Object.assign(H, { moves: [], result: null, installed: true, loads: 0 })
  H.catalog = [
    { id: 'a', number: 12, title_th: 'พระเจ้าทรงรัก', category: 'lem-yai' },
    { id: 'b', number: 3, title_th: 'สรรเสริญ', category: 'lem-yai' },
    { id: 'c', number: 40, title_th: 'ขอบพระคุณ', category: 'lem-yai' },
    { id: 'd', number: null, title_th: 'เพลงใหม่', category: null },
    { id: 'e', number: 1, title_th: 'อนุชนร้อง', category: 'anuchon' },
  ]
  session.value = { user: { id: 'u' } }
  profile.value = { role: 'approver' }
  vi.restoreAllMocks()
})

describe('ย้ายเพลง', () => {
  it('choosing a book lists its songs by number, each with a tick box', async () => {
    const p = await mountIt()
    expect(q(p, 'bm-songs').exists()).toBe(false)
    await q(p, 'bm-from').setValue('lem-yai')
    expect(titles(p)).toEqual(['3 สรรเสริญ', '12 พระเจ้าทรงรัก', '40 ขอบพระคุณ'])
  })

  it('ยังไม่จัดเล่ม is a source too', async () => {
    const p = await mountIt()
    await q(p, 'bm-from').setValue('__none__')
    expect(titles(p)).toEqual(['– เพลงใหม่'])
  })

  it('the book row button picks that book as the source', async () => {
    const p = await mountIt()
    await qa(p, 'bm-pick')[1].trigger('click')
    expect(q(p, 'bm-from').element.value).toBe('anuchon')
    expect(titles(p)).toEqual(['1 อนุชนร้อง'])
    expect(qa(p, 'bm-pick')[2].attributes('disabled')).toBeDefined() // เด็กเล็ก has no songs
  })

  it('search narrows the list by name or number; select-all takes only what is shown', async () => {
    const p = await mountIt()
    await q(p, 'bm-from').setValue('lem-yai')
    await q(p, 'bm-q').setValue('สรร')
    expect(titles(p)).toEqual(['3 สรรเสริญ'])
    await q(p, 'bm-all').trigger('click')
    await q(p, 'bm-q').setValue('40')
    expect(titles(p)).toEqual(['40 ขอบพระคุณ'])
    await q(p, 'bm-all').trigger('click')
    await q(p, 'bm-q').setValue('')
    expect(q(p, 'bm-picked').text()).toContain('เลือกไว้ 2 เพลง')
    expect(qa(p, 'bm-song').map((c) => c.element.checked)).toEqual([true, false, true])
  })

  it('move is off until songs are ticked and a target is chosen; the target list leaves out the source', async () => {
    const p = await mountIt()
    await q(p, 'bm-from').setValue('lem-yai')
    expect(q(p, 'bm-go').attributes('disabled')).toBeDefined()
    expect(q(p, 'bm-to').findAll('option').map((o) => o.text())).toEqual(['เลือกเล่มปลายทาง', 'อนุชน', 'เด็กเล็ก', 'ยังไม่จัดเล่ม'])
    await qa(p, 'bm-song')[0].setValue(true)
    expect(q(p, 'bm-go').attributes('disabled')).toBeDefined()
    await q(p, 'bm-to').setValue('dek-lek')
    expect(q(p, 'bm-go').attributes('disabled')).toBeUndefined()
  })

  it('asks first, then moves every ticked song in one call and updates the counts', async () => {
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(true)
    const p = await mountIt()
    await q(p, 'bm-from').setValue('lem-yai')
    await q(p, 'bm-all').trigger('click')
    await q(p, 'bm-to').setValue('dek-lek')
    await q(p, 'bm-go').trigger('click')
    await flushPromises()
    expect(ask.mock.calls[0][0]).toContain('ย้าย 3 เพลง จาก "เล่มใหญ่" ไป "เด็กเล็ก"')
    expect(H.moves).toEqual([[['b', 'a', 'c'], 'dek-lek']])
    expect(q(p, 'bm-msg').text()).toContain('ย้าย 3 เพลงไป "เด็กเล็ก" แล้ว')
    const rows = qa(p, 'bm-row')
    expect(rows[0].text()).toContain('0 เพลง')
    expect(rows[2].text()).toContain('3 เพลง')
    expect(q(p, 'bm-empty').exists()).toBe(true) // the source is now empty
  })

  it('moving to ยังไม่จัดเล่ม sends no book', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    const p = await mountIt()
    await q(p, 'bm-from').setValue('anuchon')
    await qa(p, 'bm-song')[0].setValue(true)
    await q(p, 'bm-to').setValue('__none__')
    await q(p, 'bm-go').trigger('click')
    await flushPromises()
    expect(H.moves).toEqual([[['e'], null]])
  })

  it('saying no to the question moves nothing', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(false)
    const p = await mountIt()
    await q(p, 'bm-from').setValue('lem-yai')
    await qa(p, 'bm-song')[0].setValue(true)
    await q(p, 'bm-to').setValue('anuchon')
    await q(p, 'bm-go').trigger('click')
    expect(H.moves).toEqual([])
  })

  it('the target book was deleted meanwhile → says so, keeps the ticks', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    H.result = 'no-book'
    const p = await mountIt()
    await q(p, 'bm-from').setValue('lem-yai')
    await qa(p, 'bm-song')[0].setValue(true)
    await q(p, 'bm-to').setValue('anuchon')
    await q(p, 'bm-go').trigger('click')
    await flushPromises()
    expect(q(p, 'bm-msg').text()).toContain('เล่มปลายทางถูกลบไปแล้ว')
    expect(q(p, 'bm-picked').text()).toContain('เลือกไว้ 1 เพลง')
    expect(q(p, 'bm-to').element.value).toBe('')
  })

  it('db/020 not run yet → says the system is not ready', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    H.result = 'no-table'
    const p = await mountIt()
    await q(p, 'bm-from').setValue('lem-yai')
    await qa(p, 'bm-song')[0].setValue(true)
    await q(p, 'bm-to').setValue('anuchon')
    await q(p, 'bm-go').trigger('click')
    await flushPromises()
    expect(q(p, 'bm-msg').text()).toContain('ระบบยังไม่พร้อม')
  })
})
