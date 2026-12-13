import { describe, it, expect } from 'vitest'
import { nextAfterEnd, stepIndex, nextRepeatMode, REPEAT_MODES, REPEAT_LABEL, shuffled, pcmToWav } from './favQueue.js'

describe('เล่นเพลงที่ชอบต่อกัน — วน 3 แบบ', () => {
  it('ปุ่มวนกดวนไป: วนทั้งรายการ → วนเพลงเดียว → เล่นจบแล้วหยุด → วนทั้งรายการ', () => {
    expect(REPEAT_MODES.map((m) => REPEAT_LABEL[m])).toEqual(['วนทั้งรายการ', 'วนเพลงเดียว', 'เล่นจบแล้วหยุด'])
    expect(nextRepeatMode('all')).toBe('one')
    expect(nextRepeatMode('one')).toBe('off')
    expect(nextRepeatMode('off')).toBe('all')
  })
  it('จบเพลงเอง: วนทั้งรายการกลับไปเพลงแรก', () => {
    expect(nextAfterEnd(0, 3, 'all')).toBe(1)
    expect(nextAfterEnd(2, 3, 'all')).toBe(0)
  })
  it('จบเพลงเอง: วนเพลงเดียวเล่นเพลงเดิม', () => {
    expect(nextAfterEnd(1, 3, 'one')).toBe(1)
  })
  it('จบเพลงเอง: เล่นจบแล้วหยุด หยุดหลังเพลงสุดท้าย', () => {
    expect(nextAfterEnd(1, 3, 'off')).toBe(2)
    expect(nextAfterEnd(2, 3, 'off')).toBeNull()
  })
  it('รายการว่างไม่เล่นอะไร', () => {
    expect(nextAfterEnd(0, 0, 'all')).toBeNull()
  })
  it('กด ⏭ ⏮ วนรอบรายการเสมอ', () => {
    expect(stepIndex(2, 3, 1)).toBe(0)
    expect(stepIndex(0, 3, -1)).toBe(2)
    expect(stepIndex(1, 3, 1)).toBe(2)
  })
})

describe('สลับลำดับ', () => {
  it('ได้เพลงครบเท่าเดิม ไม่ซ้ำ ไม่หาย และไม่แก้รายการเดิม', () => {
    const list = [1, 2, 3, 4, 5, 6]
    let seed = 7
    const rand = () => ((seed = (seed * 9301 + 49297) % 233280) / 233280)
    const out = shuffled(list, rand)
    expect([...out].sort()).toEqual(list)
    expect(list).toEqual([1, 2, 3, 4, 5, 6])
  })
})

describe('ไฟล์เสียง WAV', () => {
  it('หัวไฟล์ถูก และความยาวตรงกับเสียง', () => {
    const buf = pcmToWav(new Float32Array([0, 1, -1, 0.5]), 44100)
    const v = new DataView(buf)
    const tag = (o) => String.fromCharCode(...new Uint8Array(buf, o, 4))
    expect(tag(0)).toBe('RIFF')
    expect(tag(8)).toBe('WAVE')
    expect(tag(36)).toBe('data')
    expect(v.getUint32(24, true)).toBe(44100)
    expect(v.getUint32(40, true)).toBe(8)
    expect(buf.byteLength).toBe(44 + 8)
    expect(v.getInt16(46, true)).toBe(32767)
    expect(v.getInt16(48, true)).toBe(-32768)
  })
})

import { stageFraction } from './favQueue.js'
import { renderWithProgress } from './audioExport.js'
describe('กำลังเตรียมเพลงกี่ %', () => {
  it('samples are the first 30%, the render the rest', () => {
    expect(stageFraction({ stage: 'load', fraction: 0 })).toBe(0)
    expect(stageFraction({ stage: 'load', fraction: 1 })).toBeCloseTo(0.3)
    expect(stageFraction({ stage: 'render', fraction: 0.5 })).toBeCloseTo(0.65)
    expect(stageFraction({ stage: 'render', fraction: 1 })).toBe(1)
  })
  it('the render reports 0 → 20 steps → 1, pausing the render at each step', async () => {
    const seen = []
    const suspends = []
    const ctx = {
      suspend: (t) => { const p = Promise.resolve(); suspends.push(t); return p },
      resume: () => {},
      startRendering: async () => { await Promise.resolve(); await Promise.resolve(); return 'BUF' },
    }
    const buf = await renderWithProgress(ctx, 44100 * 10, 44100, (e) => seen.push(e.fraction))
    expect(buf).toBe('BUF')
    expect(suspends).toHaveLength(19)
    expect(suspends[0]).toBeCloseTo(0.5)
    expect(seen[0]).toBe(0)
    expect(seen.at(-1)).toBe(1)
    expect(seen.length).toBeGreaterThan(10)
  })
})
