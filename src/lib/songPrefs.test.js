// ใบ v3/pleng#188 — the key / speed a reader picked per song, kept on this device
import { describe, it, expect, beforeEach } from 'vitest'
import { songPref, setSongPref, SONG_PREFS_MAX } from './songPrefs.js'

describe('songPrefs', () => {
  beforeEach(() => localStorage.clear())
  it('remembers per song and forgets a value equal to the song’s own', () => {
    setSongPref('a', 'bpm', 80, 92)
    setSongPref('a', 'key', 'F', 'E')
    setSongPref('b', 'key', 'G', 'G')
    expect(songPref('a')).toMatchObject({ bpm: 80, key: 'F' })
    expect(songPref('b')).toEqual({})
    setSongPref('a', 'bpm', 92, 92)
    expect(songPref('a').bpm).toBeUndefined()
    setSongPref('a', 'key', null)
    expect(JSON.parse(localStorage.getItem('pleng.songPrefs'))).toEqual({})
  })
  it('no id → nothing kept', () => {
    setSongPref(undefined, 'bpm', 80, 92)
    expect(songPref(undefined)).toEqual({})
    expect(localStorage.getItem('pleng.songPrefs')).toBeNull()
  })
  it('keeps at most SONG_PREFS_MAX songs, dropping the oldest', () => {
    const all = {}
    for (let i = 0; i < SONG_PREFS_MAX; i++) all['s' + i] = { bpm: 70, t: i + 1 }
    localStorage.setItem('pleng.songPrefs', JSON.stringify(all))
    setSongPref('new', 'bpm', 60, 92)
    expect(songPref('s0')).toEqual({})
    expect(songPref('s1').bpm).toBe(70)
    expect(songPref('new').bpm).toBe(60)
  })
  it('bad stored data reads as empty', () => {
    localStorage.setItem('pleng.songPrefs', '[1,2]')
    expect(songPref('a')).toEqual({})
  })
})
