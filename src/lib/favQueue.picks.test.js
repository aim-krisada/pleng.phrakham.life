import { describe, it, expect, beforeEach, vi } from 'vitest'

describe('ticks inside a book and on the shelf (พี่เปา · พี่เอม 13 ธ.ค. 2569)', () => {
  let Q
  beforeEach(async () => { vi.resetModules(); localStorage.clear(); Q = await import('./favQueue.js') })
  it('everything starts ticked; an untick is remembered', async () => {
    expect(Q.bookSongPicks.isPicked('a')).toBe(true)
    Q.bookSongPicks.setPicked('a', false)
    expect(Q.bookSongPicks.isPicked('a')).toBe(false)
    vi.resetModules()
    const Q2 = await import('./favQueue.js')
    expect(Q2.bookSongPicks.isPicked('a')).toBe(false)
  })
  it('a book list and Favorites keep separate ticks', () => {
    Q.bookSongPicks.setPicked('a', false)
    expect(Q.isPicked('a')).toBe(true)
    Q.setPicked('b', false)
    expect(Q.bookSongPicks.isPicked('b')).toBe(true)
  })
  it('ทั้งหมด takes every song in or out at once', () => {
    Q.bookSongPicks.setAllPicked(['a', 'b', 'c'], false)
    expect(['a', 'b', 'c'].some((id) => Q.bookSongPicks.isPicked(id))).toBe(false)
    Q.bookSongPicks.setAllPicked(['a', 'b'], true)
    expect(Q.bookSongPicks.isPicked('a') && !Q.bookSongPicks.isPicked('c')).toBe(true)
  })
  it('books on the shelf have their own ticks', () => {
    Q.bookPicks.setPicked('lem-yai', false)
    expect(Q.bookPicks.isPicked('lem-yai')).toBe(false)
    expect(Q.bookSongPicks.isPicked('lem-yai')).toBe(true)
  })
})
