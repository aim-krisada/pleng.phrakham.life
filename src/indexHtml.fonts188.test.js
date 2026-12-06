// ใบ v3/pleng#188 — an HTML <!-- --> note inside <style> is NOT skipped by CSS: it swallowed the
// regular มีหัว face, so มีหัว showed bold everywhere. Every face must survive.
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8')
const styles = [...html.matchAll(/<style>([\s\S]*?)<\/style>/g)].map((m) => m[1])

describe('index.html fonts', () => {
  it('no HTML comment inside a <style> block', () => {
    for (const css of styles) expect(css).not.toMatch(/<!--|-->/)
  })
  it('both weights of both Thai cuts are declared', () => {
    for (const fam of ['Noto Sans Thai', 'Noto Sans Thai Looped'])
      for (const wt of [400, 700]) expect(html).toContain(`font-family:'${fam}';font-style:normal;font-weight:${wt}`)
  })
})
