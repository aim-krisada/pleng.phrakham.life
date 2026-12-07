// กีตาร์เสียงทอง — the guitar gets the golden piano's two recipes, with its own hand
import { describe, it, expect } from 'vitest'
import { presetCfg, presetIdFor, PRESETS } from './presets.js'

describe('guitar recipes = golden piano recipes + the guitar hand', () => {
  it('each style picks the guitar recipe for the guitar, the piano recipe for everything else', () => {
    expect(presetIdFor('arrangement', 'nylon')).toBe('guitar-arrangement')
    expect(presetIdFor('calm', 'nylon')).toBe('guitar-calm')
    expect(presetIdFor('arrangement', 'grand')).toBe('piano-arrangement')
    expect(presetIdFor('calm', 'felt')).toBe('piano-calm')
  })
  it('บรรเลง = เกาช้า + กรีดท่อนรับ (พี่เปาชอบ) and every other golden-piano setting unchanged', () => {
    const g = presetCfg('guitar-arrangement')
    const p = presetCfg('piano-arrangement')
    expect(g.pattern).toBe('hymnPick')
    expect(g.refrainPattern).toBe('hymnDrive')
    for (const k of Object.keys(p)) if (!['pattern', 'refrainPattern'].includes(k)) expect(g[k]).toEqual(p[k])
  })
  it('สงบ = กรีดนิ้ว, the rest as the calm piano', () => {
    const g = presetCfg('guitar-calm')
    expect(g.pattern).toBe('hymnStrum')
    expect(g.reverb).toBe(PRESETS['piano-calm'].cfg.reverb)
  })
})

import { guitar } from './instruments/guitar.js'
describe('ท่อนรับ = a beat (พี่เปา)', () => {
  it('twice the notes of the verse, thumb on 1 and 3, a pinch on 2 and 4; every 4th bar one roll', () => {
    const up = [47, 50, 55, 59, 67]
    const ev = { startBeat: 0, beats: 16, bass: 43 }
    const drive = guitar.patterns.hymnDrive(ev, up, 4, () => 0.5, {})
    const verse = guitar.patterns.hymnPick(ev, up, 4, () => 0.5, {})
    const bar1 = drive.filter((e) => e.startBeat < 4)
    expect(bar1.length).toBeGreaterThanOrEqual(2 * verse.filter((e) => e.startBeat < 4).length - 2)
    expect(bar1.filter((e) => e.role === 'bass').map((e) => e.startBeat)).toEqual([0, 2])
    const bar4 = drive.filter((e) => e.startBeat >= 12)
    expect(new Set(bar4.map((e) => e.startBeat))).toEqual(new Set([12])) // one roll, left to ring
  })
})
