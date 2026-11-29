// ใบ v3/pleng#184 — the shelf's book list is data: applyBookList fills it in place, the team sees empty books
import { describe, it, expect, afterEach } from 'vitest'
import { computed } from 'vue'
import {
  DEFAULT_BOOKS, CATEGORY_ORDER, CATEGORY_NAMES, applyBookList, bookList, orderedBooks, categoryName,
} from './bookshelf.js'

afterEach(() => applyBookList(DEFAULT_BOOKS))

describe('applyBookList', () => {
  it('replaces order and names in place', () => {
    expect(applyBookList([{ code: 'dek-lek', name: 'เพลงเด็ก' }, { code: 'b-1', name: ' คริสต์มาส ' }])).toBe(true)
    expect([...CATEGORY_ORDER]).toEqual(['dek-lek', 'b-1'])
    expect(CATEGORY_NAMES['b-1']).toBe('คริสต์มาส')
    expect(CATEGORY_NAMES['lem-yai']).toBeUndefined()
    expect(categoryName('dek-lek')).toBe('เพลงเด็ก')
    expect(bookList()).toEqual([{ code: 'dek-lek', name: 'เพลงเด็ก' }, { code: 'b-1', name: 'คริสต์มาส' }])
  })

  it('an empty or broken list changes nothing', () => {
    expect(applyBookList([])).toBe(false)
    expect(applyBookList(null)).toBe(false)
    expect(applyBookList([{ code: '', name: 'x' }, { code: 'y' }])).toBe(false)
    expect([...CATEGORY_ORDER]).toEqual(['lem-yai', 'anuchon', 'dek-lek'])
  })

  it('a computed that reads the list follows a change (reactive)', () => {
    const names = computed(() => bookList().map((b) => b.name).join(','))
    expect(names.value).toBe('เล่มใหญ่,อนุชน,เด็กเล็ก')
    applyBookList([{ code: 'b-1', name: 'ใหม่' }])
    expect(names.value).toBe('ใหม่')
  })
})

describe('orderedBooks includeEmpty', () => {
  const songs = [{ id: 1, category: 'anuchon', verified: true }]
  it('public: only books with songs', () => {
    expect(orderedBooks(songs).map((b) => b.code)).toEqual(['anuchon'])
  })
  it('team: every book in the list, empty ones with count 0', () => {
    applyBookList([...DEFAULT_BOOKS, { code: 'b-1', name: 'เล่มใหม่' }])
    const shelf = orderedBooks(songs, { includeEmpty: true })
    expect(shelf.map((b) => b.code)).toEqual(['lem-yai', 'anuchon', 'dek-lek', 'b-1'])
    expect(shelf.find((b) => b.code === 'b-1')).toMatchObject({ name: 'เล่มใหม่', count: 0, unfinished: 0 })
  })
})
