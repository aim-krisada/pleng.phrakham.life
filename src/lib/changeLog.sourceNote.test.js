// พี่เอม 27 ธ.ค. 2569 — ที่มาของเพลง (content.sourceNote) has its own name in ประวัติการแก้, apart from หมายเหตุท้ายเพลง
import { describe, it, expect } from 'vitest'
import { changeDetails, changedParts, editGroup } from './changeLog.js'

const row = (content) => ({ title_th: 'x', content: { version: 2, key: 'D', stanzas: [], arrangement: [], ...content } })

describe('ที่มาของเพลง in the change log', () => {
  it('names the change, not as หมายเหตุท้ายเพลง', () => {
    const d = changeDetails(row({ footnote: 'ก' }), row({ sourceNote: 'ลก.7:36-50' })).join('\n')
    expect(d).toContain('ที่มาของเพลง: (ว่าง) → “ลก.7:36-50”')
    expect(d).toContain('ลบหมายเหตุท้ายเพลง')
    expect(d).not.toContain('แก้ส่วน sourceNote')
  })
  it('a source-only edit is a detail edit, not a notes/words edit', () => {
    expect(editGroup(changedParts(row({}), row({ sourceNote: 'x' })))).toBe('minor')
  })
})
