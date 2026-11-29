// ใบ v3/pleng#184 — หน้าจัดการเล่ม: who sees it, and what each button does
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'

const H = vi.hoisted(() => ({ catalog: [], add: [], rename: [], move: [], del: [], result: null, installed: true }))

vi.mock('../lib/catalogSource.js', () => ({
  fetchFullCatalog: () => Promise.resolve({ data: H.catalog, error: null }),
}))
vi.mock('../lib/books.js', async () => {
  const { ref } = await import('vue')
  const booksInstalled = ref(true)
  return {
    MAX_BOOK_NAME: 60,
    booksInstalled,
    loadBooks: () => { booksInstalled.value = H.installed; return Promise.resolve() },
    addBook: (n) => { H.add.push(n); return Promise.resolve(H.result) },
    renameBook: (c, n) => { H.rename.push([c, n]); return Promise.resolve(H.result) },
    moveBook: (c, d) => { H.move.push([c, d]); return Promise.resolve(null) },
    deleteBook: (c) => { H.del.push(c); return Promise.resolve({ error: null, moved: 2 }) },
  }
})
vi.mock('../supabase.js', () => ({
  supabase: { auth: { onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) } },
}))

import BookManage from './BookManage.vue'
import { session, profile } from '../store.js'

let w = null
const mountIt = async () => { w = mount(BookManage); await flushPromises(); return w }
const asApprover = () => { session.value = { user: { id: 'u' } }; profile.value = { role: 'approver' } }

beforeEach(() => {
  if (w) w.unmount()
  w = null
  Object.assign(H, { add: [], rename: [], move: [], del: [], result: null, installed: true })
  H.catalog = [
    { id: 1, category: 'dek-lek' }, { id: 2, category: 'dek-lek' }, { id: 3, category: 'anuchon' },
  ]
  session.value = null
  profile.value = null
  vi.restoreAllMocks()
})

describe('who sees the page', () => {
  it('logged out → asks to log in', async () => {
    const p = await mountIt()
    expect(p.find('[data-test="bm-login"]').exists()).toBe(true)
    expect(p.find('[data-test="bm-list"]').exists()).toBe(false)
  })
  it('editor → approvers only', async () => {
    session.value = { user: { id: 'u' } }; profile.value = { role: 'editor' }
    const p = await mountIt()
    expect(p.find('[data-test="bm-approver"]').exists()).toBe(true)
    expect(p.find('[data-test="bm-list"]').exists()).toBe(false)
  })
  it('approver → every book with its song count', async () => {
    asApprover()
    const p = await mountIt()
    const rows = p.findAll('[data-test="bm-row"]')
    expect(rows).toHaveLength(3)
    expect(rows[2].text()).toContain('2 เพลง')
    expect(rows.map((r) => r.find('input').element.value)).toEqual(['เล่มใหญ่', 'อนุชน', 'เด็กเล็ก'])
  })
  it('table not installed → says so and disables the buttons', async () => {
    asApprover(); H.installed = false
    const p = await mountIt()
    expect(p.find('[data-test="bm-no-table"]').exists()).toBe(true)
    expect(p.find('[data-test="bm-add"]').attributes('disabled')).toBeDefined()
  })
})

describe('buttons', () => {
  beforeEach(asApprover)

  it('add sends the typed name and clears the box', async () => {
    const p = await mountIt()
    await p.find('[data-test="bm-new"]').setValue('คริสต์มาส')
    await p.find('form').trigger('submit')
    await flushPromises()
    expect(H.add).toEqual(['คริสต์มาส'])
    expect(p.find('[data-test="bm-new"]').element.value).toBe('')
    expect(p.find('[data-test="bm-msg"]').text()).toContain('เพิ่มเล่ม')
  })
  it('a refused add keeps the name and says why', async () => {
    H.result = 'duplicate'
    const p = await mountIt()
    await p.find('[data-test="bm-new"]').setValue('อนุชน')
    await p.find('form').trigger('submit')
    await flushPromises()
    expect(p.find('[data-test="bm-new"]').element.value).toBe('อนุชน')
    expect(p.find('[data-test="bm-msg"]').text()).toContain('มีเล่มชื่อนี้อยู่แล้ว')
  })
  it('the save-name button shows only after the name changes', async () => {
    const p = await mountIt()
    expect(p.find('[data-test="bm-rename"]').exists()).toBe(false)
    await p.findAll('[data-test="bm-name"]')[2].setValue('เพลงเด็ก')
    await p.find('[data-test="bm-rename"]').trigger('click')
    await flushPromises()
    expect(H.rename).toEqual([['dek-lek', 'เพลงเด็ก']])
  })
  it('up is off for the first book, down for the last', async () => {
    const p = await mountIt()
    expect(p.findAll('[data-test="bm-up"]')[0].attributes('disabled')).toBeDefined()
    expect(p.findAll('[data-test="bm-down"]')[2].attributes('disabled')).toBeDefined()
    await p.findAll('[data-test="bm-up"]')[2].trigger('click')
    expect(H.move).toEqual([['dek-lek', -1]])
  })
  it('delete asks first, naming how many songs move to ยังไม่จัดเล่ม', async () => {
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false)
    const p = await mountIt()
    await p.findAll('[data-test="bm-delete"]')[2].trigger('click')
    expect(ask.mock.calls[0][0]).toContain('เพลง 2 เพลง')
    expect(ask.mock.calls[0][0]).toContain('ยังไม่จัดเล่ม')
    expect(H.del).toEqual([])
    ask.mockReturnValue(true)
    await p.findAll('[data-test="bm-delete"]')[2].trigger('click')
    await flushPromises()
    expect(H.del).toEqual(['dek-lek'])
    expect(p.find('[data-test="bm-msg"]').text()).toContain('ย้ายไปอยู่')
  })
})
