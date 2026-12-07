// 026 — the only change from 024 is the publish limit (3000 → 10000 per 24 hours) — ใบ v3/pleng#190
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const HERE = dirname(fileURLToPath(import.meta.url))
const fnOf = (file) => {
  const s = readFileSync(join(HERE, file), 'utf8')
  const a = s.indexOf('create or replace function public.import_publish_langs(')
  return s.slice(a, s.indexOf('end $$;', a) + 'end $$;'.length)
}

describe('026 raises the publish limit and changes nothing else', () => {
  it('limit is 10000 songs per 24 hours', () => {
    const f = fnOf('026-import-publish-langs-limit-10000.sql')
    expect(f).toContain('v_recent >= 10000')
    expect(f).toContain("'publish limit reached: 10000 songs in 24 hours'")
  })
  it('every other line is the same as 024', () => {
    const f26 = fnOf('026-import-publish-langs-limit-10000.sql')
    const f24 = fnOf('024-import-publish-langs-limit-3000.sql')
    expect(f26.replaceAll('10000', '3000')).toBe(f24)
  })
  it('the whole file is 024 with the new number, apart from the header', () => {
    const body = (f) => { const s = readFileSync(join(HERE, f), 'utf8'); return s.slice(s.indexOf('begin;')) }
    expect(body('026-import-publish-langs-limit-10000.sql').replaceAll('10000', '3000')).toBe(body('024-import-publish-langs-limit-3000.sql'))
  })
})
