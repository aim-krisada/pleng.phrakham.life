// 024 — the only change from 023 is the publish limit (2000 → 3000 per 24 hours) — ใบ v3/pleng#190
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

describe('024 raises the publish limit and changes nothing else', () => {
  it('limit is 3000 songs per 24 hours', () => {
    const f = fnOf('024-import-publish-langs-limit-3000.sql')
    expect(f).toContain('v_recent >= 3000')
    expect(f).toContain("'publish limit reached: 3000 songs in 24 hours'")
  })
  it('every other line is the same as 023', () => {
    const f24 = fnOf('024-import-publish-langs-limit-3000.sql')
    const f23 = fnOf('023-import-publish-langs-limit-2000.sql')
    expect(f24.replaceAll('3000', '2000')).toBe(f23)
  })
})
