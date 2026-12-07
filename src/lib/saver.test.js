// โหมดประหยัด (พี่เอม 7 ธ.ค. 2569 — a spare switch for the Supabase quota): with SAVER on, a reader
// never asks Supabase; the team still does. The switch itself ships OFF.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { readFileSync } from 'node:fs'

const calls = []
function builder() {
  const b = {
    select() { return this }, is() { return this }, order() { return this }, limit() { return this },
    gt() { return this }, not() { return this }, range() { return this },
    then(res, rej) { calls.push('db'); return Promise.resolve({ data: [], count: 2, error: null }).then(res, rej) },
  }
  return b
}
vi.mock('../supabase.js', () => ({ supabase: { from: () => builder() } }))
vi.mock('../saver.js', () => ({ SAVER: true }))

const { fetchCatalog, _forgetCatalogFile } = await import('./catalogSource.js')
const song = (id, number) => ({ id, number, title_th: 't' + id, verified: true, content: { v: 2 } })
const file = { v: 1, at: '2026-12-07T00:00:00Z', count: 2, rows: [song('a', 1), song('b', 2)] }

beforeEach(() => {
  calls.length = 0
  _forgetCatalogFile()
  globalThis.fetch = vi.fn(async () => ({ ok: true, json: async () => file }))
})
afterEach(() => { delete globalThis.fetch })

describe('โหมดประหยัด', () => {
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
  it('ships OFF, in the shape the build tool reads', () => {
    const src = readFileSync('src/saver.js', 'utf8')
    expect(src).toMatch(/^export const SAVER = false$/m)
  })
})
