// ใบ v3/pleng#185 — lib/books.js moveSongs: what it sends, and how each answer is reported
import { describe, it, expect, beforeEach, vi } from 'vitest'

const H = vi.hoisted(() => ({ calls: [], error: null, data: 0 }))

vi.mock('../supabase.js', () => ({
  supabase: {
    from: () => ({ select: () => ({ order: () => ({ order: () => Promise.resolve({ data: [], error: null }) }) }) }),
    rpc: (fn, args) => {
      H.calls.push({ fn, args })
      return Promise.resolve(H.error ? { data: null, error: H.error } : { data: H.data, error: null })
    },
  },
}))

import { moveSongs } from './books.js'

beforeEach(() => {
  H.calls = []
  H.error = null
  H.data = 0
})

describe('moveSongs', () => {
  it('sends the chosen ids and the book in one call, and reports how many moved', async () => {
    H.data = 3
    expect(await moveSongs(['a', 'b', 'c'], 'anuchon')).toEqual({ error: null, moved: 3 })
    expect(H.calls).toEqual([{ fn: 'move_songs_to_book', args: { p_ids: ['a', 'b', 'c'], p_code: 'anuchon' } }])
  })

  it('no book means ยังไม่จัดเล่ม (null)', async () => {
    await moveSongs(['a'], '')
    expect(H.calls[0].args.p_code).toBeNull()
  })

  it('drops blanks and repeats', async () => {
    await moveSongs(['a', 'a', null, 'b'], 'anuchon')
    expect(H.calls[0].args.p_ids).toEqual(['a', 'b'])
  })

  it('nothing chosen → no call at all', async () => {
    expect(await moveSongs([], 'anuchon')).toEqual({ error: null, moved: 0 })
    expect(H.calls).toHaveLength(0)
  })

  it('not an approver → refused', async () => {
    H.error = { code: '42501', message: 'only approvers can move songs' }
    expect(await moveSongs(['a'], 'anuchon')).toEqual({ error: 'refused' })
  })

  it('the book was deleted meanwhile → no-book', async () => {
    H.error = { code: 'P0002', message: 'no such book: gone' }
    expect(await moveSongs(['a'], 'gone')).toEqual({ error: 'no-book' })
  })

  it('db/020 not run yet → no-table', async () => {
    H.error = { code: 'PGRST202', message: 'Could not find the function' }
    expect(await moveSongs(['a'], 'anuchon')).toEqual({ error: 'no-table' })
  })
})
