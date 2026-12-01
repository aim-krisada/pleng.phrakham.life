// ใบ v3/pleng#160 — ฝึกร้อง | แผ่นเพลง pixel fix (พี่เอม 1 ธ.ค. 2569: "จอเล็ก android ไม่ pixel perfect เช่นเดียวกับ ipad").
// jsdom has no layout, so these guard the three causes in the stylesheet itself. The pixels were measured in
// Chrome at 360/412/700/820/1024px: the words sat 5px low before, within half a pixel after.
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const read = (f) => fs.readFileSync(path.resolve(__dirname, f), 'utf8')
const st = read('SingTransport.vue')
const css = st.split('<style scoped>')[1]
const dock = read('DockKey.vue').split('<style scoped>')[1]
const rule = (sel) => {
  const i = css.indexOf(sel + ' {')
  return i < 0 ? '' : css.slice(i, css.indexOf('}', i))
}

describe('ฝึกร้อง | แผ่นเพลง — the halves are exactly the pill', () => {
  it('both halves opt out of the bar\'s 48px floor, and the bar honours that', () => {
    expect(st.match(/class="st-vmbtn dk-ownsize"/g)).toHaveLength(2)
    expect(dock).toMatch(/:deep\(button:not\(\.dk-ownsize\)\)/)
    expect(dock).toMatch(/:deep\(:not\(\.dk-pop\) > button:not\(\.dk-ownsize\)\)/)
  })

  it('a half is the pill height, with line-height 1 not undone by a later font shorthand', () => {
    const b = rule('.st-vmbtn')
    expect(b).toMatch(/height: var\(--vm-h\)/)
    expect(b).toMatch(/min-height: 0/)
    expect(b).toMatch(/line-height: 1/)
    expect(b).not.toMatch(/font:/)
  })

  it('each half draws its own border and round end (no clipping container), the second laid 1px over the first', () => {
    expect(rule('.st-vm')).not.toMatch(/overflow: hidden/)
    expect(rule('.st-vm')).not.toMatch(/border:/)
    expect(rule('.st-vmbtn')).toMatch(/border: 1px solid var\(--brand\)/)
    expect(rule('.st-vmbtn:last-child')).toMatch(/margin-left: -1px/)
  })

  it('40px to the eye, 48px to the finger (Material 3); 44px with no reach on a Fold opened flat', () => {
    expect(rule('.st-vm')).toMatch(/--vm-h: 40px; --vm-reach: 4px/)
    expect(rule('.st-vmbtn::before')).toMatch(/inset: calc\(-1px - var\(--vm-reach\)\) 0/)
    expect(css).toMatch(/max-width: 767px\) \{ \.st-vm \{ --vm-h: 44px; --vm-reach: 0px; \}/)
  })
})
