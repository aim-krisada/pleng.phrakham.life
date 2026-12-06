// 021 — the only change from 018 is the publish limit (300 → 1000 per 24 hours) — ใบ v3/pleng#190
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

describe('021 raises the publish limit and changes nothing else', () => {
  it('limit is 1000 songs per 24 hours', () => {
    const f = fnOf('021-import-publish-langs-limit.sql')
    expect(f).toContain('v_recent >= 1000')
    expect(f).toContain("'publish limit reached: 1000 songs in 24 hours'")
  })
  it('every other line is the same as 018', () => {
    const f18 = fnOf('018-import-publish-langs.sql')
    const f21 = fnOf('021-import-publish-langs-limit.sql')
    expect(f21.replaceAll('1000', '300')).toBe(f18)
  })
})
