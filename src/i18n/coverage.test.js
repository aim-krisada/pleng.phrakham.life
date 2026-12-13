// Every reader word that goes through t('…') or the About page's seg('…') must have an English and a
// Chinese entry — otherwise that word stays Thai on an English or Chinese screen without anyone noticing.
// (13 ธ.ค. 2569: the first word list missed 46 such words; this test is the guard.)
import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import en from './en.js'
import zh from './zh.js'

const SRC = join(__dirname, '..')
function files(dir) {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n)
    if (statSync(p).isDirectory()) return files(p)
    return /\.(vue|js)$/.test(n) && !n.includes('.test.') ? [p] : []
  })
}
const TH = /[฀-๿]/
const CALL = /(?<![\w.])(?:t|seg)\(\s*'((?:[^'\\\n]|\\.)*)'/g
// the brand name is a proper name and stays as it is in every language
const KEEP = new Set(['เพลง.พระคำ.ชีวิต'])

describe('every screen word has English and Chinese', () => {
  const keys = new Set()
  for (const f of files(SRC)) {
    for (const m of readFileSync(f, 'utf8').matchAll(CALL)) if (TH.test(m[1]) && !KEEP.has(m[1])) keys.add(m[1].replace(/\\'/g, "'"))
  }
  it('finds the words', () => expect(keys.size).toBeGreaterThan(300))
  it('English', () => expect([...keys].filter((k) => !(k in en))).toEqual([]))
  it('Chinese', () => expect([...keys].filter((k) => !(k in zh))).toEqual([]))
})
