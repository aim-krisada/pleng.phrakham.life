// พี่เอม 20 ธ.ค. 2569 — the ท่อน names under the seek bar
import { describe, it, expect } from 'vitest'
import { seekLabel, segPx, labelFits } from './seekLabels.js'

describe('seek bar ท่อน names', () => {
  it('a verse shows its number, however the book wrote it', () => {
    expect(['ข้อ 1', 'ข้อ2', 'ร้อง 3', 'ท่อน 4'].map(seekLabel)).toEqual(['1', '2', '3', '4'])
  })
  it('a refrain shows รับ (also รับ1 · รับ 2)', () => {
    expect(['รับ', 'รับ1', 'รับ 2'].map(seekLabel)).toEqual(['รับ', 'รับ', 'รับ'])
  })
  it('any other ท่อน keeps its own name; no name → nothing', () => {
    expect(seekLabel('ซ้ำต้น')).toBe('ซ้ำต้น')
    expect(seekLabel('')).toBe('')
  })
  it('a label shows only when it fits inside its own ท่อน', () => {
    // 8 ท่อน on a 305px phone rail → 32px each: "รับ" (~18px) fits; on a 14-ท่อน playing bar (~12px) nothing does
    expect(segPx(1 / 8, 305)).toBeCloseTo(31.6, 0)
    expect(labelFits(18, segPx(1 / 8, 305))).toBe(true)
    expect(labelFits(7, segPx(1 / 14, 200))).toBe(false)
    expect(labelFits(0, 50)).toBe(false)
  })
})
