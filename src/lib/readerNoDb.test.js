// A reader never asks Supabase (พี่เอม 7 ธ.ค. 2569, after asking N and G): the song list and every song
// page come from catalog.json on GitHub. The team still reads the database.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const calls = []
function builder() {
  const b = {
    select() { return this }, is() { return this }, order() { return this }, limit() { return this },
    gt() { return this }, not() { return this }, range() { return this },
    then(res, rej) { calls.push('db'); return Promise.resolve({ data: [], count: 2, error: null }).then(res, rej) },
  }
  return b
}
vi.mock('../supabase.js', () => ({ supabase: { from: () => builder(), rpc: () => builder() } }))

const { fetchCatalog, _forgetCatalogFile } = await import('./catalogSource.js')
const song = (id, number) => ({ id, number, title_th: 't' + id, verified: true, content: { v: 2 } })
const file = { v: 1, at: '2026-12-07T00:00:00Z', count: 2, rows: [song('a', 1), song('b', 2)] }

beforeEach(() => {
  calls.length = 0
  _forgetCatalogFile()
  globalThis.fetch = vi.fn(async () => ({ ok: true, json: async () => file }))
})
afterEach(() => { delete globalThis.fetch })

describe('a reader never asks the database', () => {
  it('a reader: the song list from the file alone — no question to Supabase', async () => {
    const { data } = await fetchCatalog()
    expect(data.map((r) => r.id)).toEqual(['a', 'b'])
    expect(calls).toEqual([])
  })
  it('the team still asks the database', async () => {
    await fetchCatalog({ signedIn: true })
    expect(calls.length).toBeGreaterThan(0)
  })
  it('the list carries each song with its words — a song page needs nothing more', async () => {
    const { data } = await fetchCatalog()
    expect(data.find((r) => r.id === 'b').content).toEqual({ v: 2 })
  })
  it('no file at all → the database, as before (the site still works)', async () => {
    globalThis.fetch = vi.fn(async () => ({ ok: false }))
    await fetchCatalog()
    expect(calls.length).toBeGreaterThan(0)
  })
})
