// Supabase quota (23 พ.ย. 2569 · 7 ธ.ค. 2569): readers read the catalog file from GitHub and nothing
// else; the team asks the database only for what changed since. These pin the merge and the "when to fall back to the full list".
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const calls = []
let answers = {}
function builder(kind) {
  const b = {
    kind, filters: [],
    select(cols, opts) { this.cols = cols; this.opts = opts; if (opts?.head) this.kind = 'count'; else if (cols === 'id') this.kind = 'ids'; return this },
    is() { return this }, order() { return this }, limit() { return this },
    gt(col, v) { this.kind = 'changed'; this.since = v; return this },
    not(col, op, v) { this.kind = 'unchecked'; this.not = [col, op, v]; return this },
    range() { return this },
    in(col, v) { this.kind = 'closedRows'; this.ids = v; return this },
    then(res, rej) {
      calls.push(this.kind)
      const a = answers[this.kind] ?? (this.kind === 'closed' || this.kind === 'closedRows' ? { data: [], error: null } : undefined)
      return Promise.resolve(a).then(res, rej)
    },
  }
  return b
}
vi.mock('../supabase.js', () => ({ supabase: { from: () => builder('full'), rpc: (fn) => builder(fn === 'closed_songs_for_me' ? 'closed' : fn) } }))

const { fetchCatalog, mergeCatalog, catalogOrder, _forgetCatalogFile, peekCatalog } = await import('./catalogSource.js')

const song = (id, number, extra = {}) => ({ id, number, title_th: 't' + id, verified: true, ...extra })
const T = { signedIn: true }
const none = { data: [], error: null }
const file = { v: 1, at: '2026-11-22T00:00:00Z', count: 3, rows: [song('a', 1), song('b', 2), song('c', null)] }

beforeEach(() => {
  calls.length = 0
  localStorage.clear()
  _forgetCatalogFile()
  answers = {}
  globalThis.fetch = vi.fn(async () => ({ ok: true, json: async () => file }))
})
afterEach(() => { delete globalThis.fetch })

describe('mergeCatalog', () => {
  it('replaces changed rows, adds new ones, keeps the order, drops the query-only stamp', () => {
    const out = mergeCatalog(file.rows, [song('b', 2, { title_th: 'new', updated_at: 'x' }), song('d', 0)])
    expect(out.map((r) => r.id)).toEqual(['d', 'a', 'b', 'c'])
    expect(out[2]).toEqual(song('b', 2, { title_th: 'new' }))
  })
  it('drops songs no longer in the id list, and never keeps an unchecked one', () => {
    expect(mergeCatalog(file.rows, [song('a', 1, { verified: false })], ['a', 'c']).map((r) => r.id)).toEqual(['c'])
  })
  it('orders blank numbers last, then by id', () => {
    expect([song('z', null), song('y', null), song('x', 5)].sort(catalogOrder).map((r) => r.id)).toEqual(['x', 'y', 'z'])
  })
})

describe('fetchCatalog', () => {
  it('a reader: the file alone — not one question to the database (พี่เอม 7 ธ.ค. 2569)', async () => {
    answers = { changed: { data: [song('b', 2, { title_th: 'แก้แล้ว' })], error: null }, count: { count: 9, error: null } }
    const { data } = await fetchCatalog()
    expect(data.map((r) => r.id)).toEqual(['a', 'b', 'c'])
    expect(data.find((r) => r.id === 'b').title_th).toBe('tb')
    expect(calls).toEqual([])
  })
  it('the team asks only for songs changed after the file was made', async () => {
    answers = { changed: { data: [song('b', 2, { title_th: 'แก้แล้ว' })], error: null }, count: { count: 3, error: null }, unchecked: none }
    const { data } = await fetchCatalog(T)
    expect(data.find((r) => r.id === 'b').title_th).toBe('แก้แล้ว')
  })
  it('the team: a song left the list: reads the ids and drops it', async () => {
    answers = { changed: { data: [], error: null }, count: { count: 2, error: null }, unchecked: none, ids: { data: [{ id: 'a' }, { id: 'c' }], error: null } }
    const { data } = await fetchCatalog(T)
    expect(data.map((r) => r.id)).toEqual(['a', 'c'])
    expect(calls).not.toContain('full')
  })
  it('the team, the database is down: the file alone', async () => {
    answers = { changed: { data: null, error: { message: 'x' } }, count: { count: null, error: { message: 'x' } }, unchecked: none }
    const { data, error } = await fetchCatalog(T)
    expect(error).toBeNull()
    expect(data).toHaveLength(3)
  })
  it('no file (not deployed yet / offline GitHub): the full list from the database, as before', async () => {
    globalThis.fetch = vi.fn(async () => ({ ok: false }))
    answers = { full: { data: [song('a', 1)], error: null } }
    const { data } = await fetchCatalog()
    expect(calls).toEqual(['full'])
    expect(data).toHaveLength(1)
  })
  // พี่เปา 7 ธ.ค. 2569 "เว็บช้า" — the team no longer pulls the whole list from the database at every visit
  it('the team (signed in): the file + changed songs + the unchecked ones, no full read', async () => {
    answers = {
      changed: { data: [], error: null },
      count: { count: 4, error: null },
      unchecked: { data: [song('u', 9, { verified: false, updated_at: 'y' })], error: null },
    }
    const { data } = await fetchCatalog({ signedIn: true })
    expect(calls.sort()).toEqual(['changed', 'closed', 'count', 'unchecked'])
    expect(data.map((r) => r.id)).toEqual(['a', 'b', 'u', 'c'])
    expect(data.find((r) => r.id === 'u').updated_at).toBeUndefined()
  })
  // db/030 — a song closed to most people: never in the file, asked for by the team only
  it('the team also gets the closed songs it may see, marked closed', async () => {
    answers = {
      changed: { data: [song('p', 5, { updated_at: 'z' })], error: null },
      count: { count: 4, error: null }, unchecked: none,
      closed: { data: [{ id: 'p', updated_at: 'z' }], error: null },
      closedRows: { data: [song('p', 5, { updated_at: 'z' })], error: null },
    }
    const { data } = await fetchCatalog(T)
    expect(data.find((r) => r.id === 'p').closed).toBe(true)
    expect(data.find((r) => r.id === 'a').closed).toBeUndefined()
  })
  // Supabase quota — the words of a closed song are read once per change, not at every visit
  it('a closed song kept on the device at the same stamp is not read again', async () => {
    const base = { changed: none, count: { count: 4, error: null }, unchecked: none, closed: { data: [{ id: 'p', updated_at: 'z' }], error: null } }
    answers = { ...base, closedRows: { data: [song('p', 5, { updated_at: 'z' })], error: null } }
    await fetchCatalog(T)
    expect(calls).toContain('closedRows')
    calls.length = 0
    _forgetCatalogFile()
    answers = { ...base }
    const { data } = await fetchCatalog(T)
    expect(calls).not.toContain('closedRows')
    expect(data.find((r) => r.id === 'p').closed).toBe(true)
    expect(calls).not.toContain('full')
  })
  it('closed songs cannot be read: never falls back to the whole list', async () => {
    answers = { changed: none, count: { count: 9, error: null }, unchecked: none, closed: { data: null, error: { message: 'timeout' } } }
    const { data } = await fetchCatalog(T)
    expect(calls).not.toContain('full')
    expect(calls).not.toContain('ids')
    expect(data).toHaveLength(3)
  })
  it('the words of closed songs cannot be read: never falls back to the whole list', async () => {
    answers = { changed: none, count: { count: 4, error: null }, unchecked: none, closed: { data: [{ id: 'q', updated_at: 'y' }], error: null }, closedRows: { data: null, error: { message: 'x' } } }
    await fetchCatalog(T)
    expect(calls).not.toContain('full')
  })
  it('a database without db/030 yet (the closed call fails) changes nothing for the team', async () => {
    answers = {
      changed: { data: [], error: null }, count: { count: 4, error: null },
      unchecked: { data: [song('u', 9, { verified: false })], error: null },
      closed: { data: null, error: { message: 'Could not find the function public.closed_songs_for_me' } },
    }
    const { data, error } = await fetchCatalog(T)
    expect(error).toBeNull()
    expect(data.map((r) => r.id)).toEqual(['a', 'b', 'u', 'c'])
  })
  it('a reader never asks for closed songs', async () => {
    answers = { changed: { data: [], error: null }, count: { count: 3, error: null } }
    await fetchCatalog()
    expect(calls).not.toContain('closed')
  })
  it('a reader never asks for unchecked songs', async () => {
    answers = { changed: { data: [], error: null }, count: { count: 3, error: null } }
    await fetchCatalog()
    expect(calls).not.toContain('unchecked')
  })
  it('the file is read once and reused (not again at every page)', async () => {
    answers = { changed: { data: [], error: null }, count: { count: 3, error: null } }
    await fetchCatalog()
    await fetchCatalog()
    expect(globalThis.fetch).toHaveBeenCalledTimes(1)
  })
  it('nothing changed ⇒ the same array as last time, and peekCatalog hands it back', async () => {
    answers = { changed: { data: [], error: null }, count: { count: 3, error: null } }
    const a = (await fetchCatalog()).data
    const b = (await fetchCatalog()).data
    expect(b).toBe(a)
    expect(peekCatalog(false)).toBe(a)
    expect(peekCatalog(true)).toBeNull()
  })
  it('a song changed ⇒ a new array (the team)', async () => {
    answers = { changed: { data: [], error: null }, count: { count: 3, error: null }, unchecked: none }
    const a = (await fetchCatalog(T)).data
    answers.changed = { data: [song('b', 2, { title_th: 'ใหม่', updated_at: 'z' })], error: null }
    const b = (await fetchCatalog(T)).data
    expect(b).not.toBe(a)
    expect(b.find((r) => r.id === 'b').title_th).toBe('ใหม่')
  })
})
