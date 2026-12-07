// พี่เอม 7 ธ.ค. 2569 — the language row sits flush left on the song page; the sheet view centres it.
import { describe, it, expect, vi } from 'vitest'
import { readFileSync } from 'node:fs'

vi.mock('../supabase.js', () => ({ supabase: { auth: {}, from: () => ({}) } }))
import { mount } from '@vue/test-utils'
import LangToggle from './LangToggle.vue'

describe('language row alignment', () => {
  it('flush left by default', () => {
    const w = mount(LangToggle, { props: { has: ['th', 'en'] } })
    expect(w.find('.lang-row').classes()).not.toContain('center')
    const css = readFileSync('src/components/LangToggle.vue', 'utf8')
    expect(css).toMatch(/\.lang-row \{[^}]*align-items: flex-start/)
    expect(css).toMatch(/\.lang-btns \{[^}]*justify-content: flex-start/)
  })
  it('centred when asked (the sheet view asks)', () => {
    const w = mount(LangToggle, { props: { has: ['th', 'en'], center: true } })
    expect(w.find('.lang-row').classes()).toContain('center')
    expect(readFileSync('src/views/Studio.vue', 'utf8')).toMatch(/<LangToggle :has="sheetLangList"[^>]* center \/>/)
  })
})
