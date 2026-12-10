// @vitest-environment node
// tools/fix-thai.mjs: checks the file before sending, sends the RPC of db/029,
// and never lets the key show up in an error.
import { describe, it, expect } from 'vitest'
import { validateFix, fixThai } from './fix-thai.mjs'

const ID = '44444444-4444-4444-4444-444444444444'
const OK = { song_id: ID, content: { version: 2 }, note: 'นํ้า → น้ำ', title_th: 'พระเยซูทรงบังเกิด' }

describe('fix-thai', () => {
  it('accepts song_id + content + note (+ title_th)', () => {
    expect(validateFix(OK)).toEqual([])
    expect(validateFix({ song_id: ID, content: {}, note: 'แก้คำผิด' })).toEqual([])
  })

  it('refuses unknown fields, a bad id, missing content, a missing note', () => {
    expect(validateFix({ ...OK, number: 2 })).toEqual(['unknown field(s): number'])
    expect(validateFix({ ...OK, song_id: 'x' })).toEqual(['song_id must be a song id'])
    expect(validateFix({ song_id: ID, note: 'แก้คำผิด' })).toEqual(['content must be a JSON object'])
    expect(validateFix({ song_id: ID, content: {} })).toEqual(['note must say what was fixed (5–500 characters)'])
  })

  it('calls import_fix_thai with the key in the body, not the URL', async () => {
    let seen
    const fetchImpl = async (url, init) => {
      seen = { url, body: JSON.parse(init.body) }
      return { ok: true, text: async () => JSON.stringify(ID) }
    }
    expect(await fixThai(OK, 'k'.repeat(64), { fetchImpl })).toBe(ID)
    expect(seen.url).toMatch(/\/rest\/v1\/rpc\/import_fix_thai$/)
    expect(seen.body).toEqual({ p_key: 'k'.repeat(64), p_song_id: ID, p_content: { version: 2 }, p_note: 'นํ้า → น้ำ', p_title_th: 'พระเยซูทรงบังเกิด' })
  })

  it('an error never echoes the key', async () => {
    const key = 'k'.repeat(64)
    const fetchImpl = async () => ({ ok: false, status: 400, text: async () => JSON.stringify({ message: `bad ${key}` }) })
    await expect(fixThai(OK, key, { fetchImpl })).rejects.toThrow('bad ***')
  })
})
