// ใบ v3/pleng#184 — lib/books.js: reading the list, name checks, and what each write sends
import { describe, it, expect, beforeEach, vi } from 'vitest'

const H = vi.hoisted(() => ({ rows: [], calls: [], selectError: null, writeError: null, refuse: false, rpcData: 0 }))

vi.mock('../supabase.js', () => {
  const answer = (data) => Promise.resolve(H.writeError ? { data: null, error: H.writeError } : { data: H.refuse ? [] : data, error: null })
  return {
    supabase: {
      from: (table) => ({
        select: () => ({
          order: () => ({
            order: () => Promise.resolve(H.selectError ? { data: null, error: H.selectError } : { data: H.rows.map((r) => ({ ...r })).sort((a, b) => a.sort_order - b.sort_order), error: null }),
          }),
        }),
        insert: (row) => ({
          select: () => {
            H.calls.push({ op: 'insert', table, row })
            if (!H.writeError && !H.refuse) H.rows.push({ ...row })
            return answer([{ code: row.code }])
          },
        }),
        update: (row) => ({
          eq: (col, code) => ({
            select: () => {
              H.calls.push({ op: 'update', table, row, code })
              if (!H.writeError && !H.refuse) Object.assign(H.rows.find((r) => r.code === code) || {}, row)
              return answer([{ code }])
            },
          }),
        }),
      }),
      rpc: (fn, args) => {
        H.calls.push({ op: 'rpc', fn, args })
        if (H.writeError) return Promise.resolve({ data: null, error: H.writeError })
        H.rows = H.rows.filter((r) => r.code !== args.p_code)
        return Promise.resolve({ data: H.rpcData, error: null })
      },
    },
  }
})

import { DEFAULT_BOOKS, applyBookList, bookList } from './bookshelf.js'
import {
  loadBooks, addBook, renameBook, moveBook, deleteBook, booksInstalled, checkBookName, cleanBookName, newBookCode,
} from './books.js'

const SEED = () => [
  { code: 'lem-yai', name_th: 'เล่มใหญ่', sort_order: 10 },
  { code: 'anuchon', name_th: 'อนุชน', sort_order: 20 },
  { code: 'dek-lek', name_th: 'เด็กเล็ก', sort_order: 30 },
]

beforeEach(async () => {
  applyBookList(DEFAULT_BOOKS)
  H.rows = SEED()
  H.calls = []
  H.selectError = null
  H.writeError = null
  H.refuse = false
  booksInstalled.value = null
  await loadBooks({ force: true })
})

describe('names', () => {
  it('cleans spaces', () => expect(cleanBookName('  เพลง   คริสต์มาส ')).toBe('เพลง คริสต์มาส'))
  it('refuses blank, too long, and a name already used', () => {
    expect(checkBookName('   ')).toBe('blank')
    expect(checkBookName('ก'.repeat(61))).toBe('too-long')
    expect(checkBookName(' อนุชน ')).toBe('duplicate')
    expect(checkBookName('อนุชน', bookList(), 'anuchon')).toBe(null) // renaming to its own name
    expect(checkBookName('คริสต์มาส')).toBe(null)
  })
  it('new codes fit the table rule', () => {
    expect(newBookCode(1764400000000, 0.5)).toMatch(/^[a-z0-9-]{1,40}$/)
    expect(newBookCode(1, 0)).not.toBe(newBookCode(2, 0))
  })
})

describe('loadBooks', () => {
  it('fills the shelf list from the table', async () => {
    H.rows = [...SEED().slice(0, 2), { code: 'dek-lek', name_th: 'เพลงเด็ก', sort_order: 5 }]
    await loadBooks({ force: true })
    expect(booksInstalled.value).toBe(true)
    expect(bookList().map((b) => b.name)).toEqual(['เพลงเด็ก', 'เล่มใหญ่', 'อนุชน'])
  })
  it('no table yet → keeps the 3 built-in books and says so', async () => {
    applyBookList(DEFAULT_BOOKS)
    H.selectError = { code: 'PGRST205', message: 'not found' }
    await loadBooks({ force: true })
    expect(booksInstalled.value).toBe(false)
    expect(bookList().map((b) => b.code)).toEqual(['lem-yai', 'anuchon', 'dek-lek'])
  })
})

describe('writes', () => {
  it('addBook inserts a trimmed name at the end of the shelf', async () => {
    expect(await addBook('  คริสต์มาส ')).toBe(null)
    const ins = H.calls.find((c) => c.op === 'insert')
    expect(ins.row).toMatchObject({ name_th: 'คริสต์มาส', sort_order: 40 })
    expect(bookList().at(-1).name).toBe('คริสต์มาส')
  })
  it('addBook refuses a duplicate without asking the database', async () => {
    expect(await addBook('เด็กเล็ก')).toBe('duplicate')
    expect(H.calls).toHaveLength(0)
  })
  it('a quiet RLS refusal is a failure, not a success', async () => {
    H.refuse = true
    expect(await addBook('ใหม่')).toBe('refused')
    expect(await renameBook('anuchon', 'อนุชนใหม่')).toBe('refused')
  })
  it('the database duplicate error is named', async () => {
    H.writeError = { code: '23505', message: 'dup' }
    expect(await addBook('ใหม่')).toBe('duplicate')
  })
  it('renameBook updates only the name', async () => {
    expect(await renameBook('dek-lek', 'เพลงเด็ก')).toBe(null)
    expect(H.calls[0]).toMatchObject({ op: 'update', code: 'dek-lek', row: { name_th: 'เพลงเด็ก' } })
    expect(bookList().find((b) => b.code === 'dek-lek').name).toBe('เพลงเด็ก')
  })
  it('moveBook swaps two neighbours and touches only their rows', async () => {
    expect(await moveBook('dek-lek', -1)).toBe(null)
    expect(bookList().map((b) => b.code)).toEqual(['lem-yai', 'dek-lek', 'anuchon'])
    expect(H.calls.map((c) => c.code).sort()).toEqual(['anuchon', 'dek-lek'])
  })
  it('moveBook past the ends does nothing', async () => {
    expect(await moveBook('lem-yai', -1)).toBe(null)
    expect(await moveBook('dek-lek', 1)).toBe(null)
    expect(H.calls).toHaveLength(0)
  })
  it('deleteBook calls delete_book and reports how many songs moved', async () => {
    H.rpcData = 74
    expect(await deleteBook('dek-lek')).toEqual({ error: null, moved: 74 })
    expect(H.calls[0]).toEqual({ op: 'rpc', fn: 'delete_book', args: { p_code: 'dek-lek' } })
    expect(bookList().map((b) => b.code)).toEqual(['lem-yai', 'anuchon'])
  })
  it('deleteBook refused → error, list unchanged', async () => {
    H.writeError = { code: '42501', message: 'only approvers can delete a book' }
    expect(await deleteBook('dek-lek')).toEqual({ error: 'refused' })
    expect(bookList()).toHaveLength(3)
  })
})
