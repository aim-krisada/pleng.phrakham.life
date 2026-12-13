// ★ เพลงที่ชอบ — m1.wpa.24.fav.01 (ใบ v3/pleng#152): the store behind every star.
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { favorites, toggleFavorite, isFavorite, favoriteSongs, storageOk, FAV_KEY, _reloadFavorites } from './favorites.js'

beforeEach(() => {
  localStorage.clear()
  _reloadFavorites()
})

describe('favorites store', () => {
  it('AC 2 — a tap stars the song, a second tap takes it off again', () => {
    expect(isFavorite('a1')).toBe(false)
    expect(toggleFavorite('a1')).toBe(true)
    expect(isFavorite('a1')).toBe(true)
    expect(toggleFavorite('a1')).toBe(false)
    expect(isFavorite('a1')).toBe(false)
  })

  it('AC 4 — survives a reload on the same device (kept in this browser only)', () => {
    toggleFavorite('a1')
    toggleFavorite(7)
    expect(JSON.parse(localStorage.getItem(FAV_KEY))).toEqual(['a1', '7'])
    favorites.value = new Set() // forget the in-memory copy, as a fresh page would
    _reloadFavorites()
    expect(isFavorite('a1')).toBe(true)
    expect(isFavorite(7)).toBe(true)
  })

  it('a number id and the same id as text are one song (route params are always text)', () => {
    toggleFavorite(7)
    expect(isFavorite('7')).toBe(true)
  })

  it('a broken saved value starts an empty list instead of crashing', () => {
    localStorage.setItem(FAV_KEY, '{not json')
    _reloadFavorites()
    expect(favorites.value.size).toBe(0)
  })

  it('AC 7 — a starred song that is no longer in the catalog is simply not listed; the rest sort by Thai title', () => {
    toggleFavorite('b')
    toggleFavorite('gone')
    toggleFavorite('a')
    const songs = [
      { id: 'a', title_th: 'พระเจ้าทรงดี' },
      { id: 'b', title_th: 'กางเขน' },
      { id: 'c', title_th: 'ไม่ได้ติดดาว' },
    ]
    expect(favoriteSongs(songs).map((s) => s.id)).toEqual(['b', 'a'])
  })

  it('AC 8 — a device that blocks storage still toggles this visit, and the store says it cannot remember', () => {
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked') })
    _reloadFavorites()
    expect(storageOk.value).toBe(false)
    expect(toggleFavorite('x')).toBe(true)
    expect(isFavorite('x')).toBe(true)
    spy.mockRestore()
  })
})

// ↕ จัดลำดับเพลงที่ชอบ (พี่เอม 13 ธ.ค. 2569)
import { moveFavorite, setFavOrder, favOrder, FAV_ORDER_KEY } from './favorites.js'
describe('จัดลำดับเพลงที่ชอบ', () => {
  const S = (id, t) => ({ id, title_th: t })
  const songs = [S('a', 'ค'), S('b', 'ก'), S('c', 'ข')]
  const favs = new Set(['a', 'b', 'c'])
  it('never ordered → by Thai title, as before', () => {
    expect(favoriteSongs(songs, favs, []).map((s) => s.id)).toEqual(['b', 'c', 'a'])
  })
  it('moving a song saves the whole order, and the list keeps it', () => {
    localStorage.clear()
    const ids = favoriteSongs(songs, favs, []).map((s) => s.id) // b c a
    expect(moveFavorite(ids, 2, -1)).toBe(1) // a up
    expect(favOrder.value).toEqual(['b', 'a', 'c'])
    expect(JSON.parse(localStorage.getItem(FAV_ORDER_KEY))).toEqual(['b', 'a', 'c'])
    expect(favoriteSongs(songs, favs, favOrder.value).map((s) => s.id)).toEqual(['b', 'a', 'c'])
  })
  it('cannot move past the top or the bottom', () => {
    setFavOrder(['b', 'a', 'c'])
    expect(moveFavorite(['b', 'a', 'c'], 0, -1)).toBe(0)
    expect(moveFavorite(['b', 'a', 'c'], 2, 1)).toBe(2)
    expect(favOrder.value).toEqual(['b', 'a', 'c'])
  })
  it('a song starred later goes after the ordered ones', () => {
    const more = [...songs, S('d', 'ก ก')]
    expect(favoriteSongs(more, new Set(['a', 'b', 'c', 'd']), ['c', 'a', 'b']).map((s) => s.id)).toEqual(['c', 'a', 'b', 'd'])
  })
})
