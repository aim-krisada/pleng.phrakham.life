import { describe, it, expect, beforeEach, vi } from 'vitest'

describe('currentBook (ใบ 189)', () => {
  beforeEach(() => { localStorage.clear(); vi.resetModules() })
  it('remembers the last book on this device', async () => {
    const m = await import('./currentBook.js')
    expect(m.currentBook.value).toBe(null)
    m.noteBook('lem-yai')
    expect(m.currentBook.value).toBe('lem-yai')
    vi.resetModules()
    const m2 = await import('./currentBook.js')
    expect(m2.currentBook.value).toBe('lem-yai')
  })
  it('ignores a song with no book', async () => {
    const m = await import('./currentBook.js')
    m.noteBook('dek-lek'); m.noteBook(null); m.noteBook('')
    expect(m.currentBook.value).toBe('dek-lek')
  })
})
