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
    expect(g.refrainPattern).toBe('hymnStrum')
    for (const k of Object.keys(p)) if (!['pattern', 'refrainPattern'].includes(k)) expect(g[k]).toEqual(p[k])
  })
  it('สงบ = กรีดนิ้ว, the rest as the calm piano', () => {
    const g = presetCfg('guitar-calm')
    expect(g.pattern).toBe('hymnStrum')
    expect(g.reverb).toBe(PRESETS['piano-calm'].cfg.reverb)
  })
})
