// กีตาร์เสียงทอง · ปรับละเอียด (พี่เอม 8 ธ.ค. 2569): every guitar switch must change what you HEAR on a guitar —
// a switch that does nothing looks broken. And คอร์ดอย่างเดียว (ร้องตาม) still keeps clear of the sung tune.
import { describe, it, expect } from 'vitest'
import { arrange } from './index.js'
import { buildChordVoice } from '../midi.js'
import { guitar } from './instruments/guitar.js'
import { presetCfg } from './presets.js'
import { GUITAR_TECHNIQUES, buildArrangeCfg, readTechniques } from './techniques.js'

// a slow 4/4 tune over G C D G, long enough for walks, refrain-free verse, a soft ending
const bar = (chord, mids) => mids.map((m) => ({ midi: m, beats: 1, chord }))
const NOTES = [
  ...bar('G', [67, 71, 74, 71]), ...bar('C', [72, 76, 72, 67]), ...bar('D', [66, 69, 74, 72]), ...bar('G', [71, 67, 62, 67]),
  ...bar('Em', [64, 67, 71, 67]), ...bar('C', [72, 69, 67, 64]), ...bar('D', [66, 62, 66, 69]), ...bar('G', [67, 67, 67, 67]),
]
const CHORDS = buildChordVoice(NOTES)
const META = { songId: 't', timeSignature: '4/4', keyRoot: 67, bpm: 96, sections: [{ name: '1', fromBeat: 0, toBeat: 32, isRefrain: false }] }
const run = (overrides = {}, voices = 'both') => {
  const cfg = buildArrangeCfg(presetCfg('guitar-arrangement'), overrides, 'guitar')
  return arrange(NOTES, CHORDS, { ...cfg, arranger: true, voices, module: guitar }, META)
}
const sig = (perf) => JSON.stringify(perf.map((e) => [e.midi, +e.startBeat.toFixed(3), +e.beats.toFixed(3), +(e.gain || 0).toFixed(4), +(e.timeShift || 0).toFixed(3)]))

describe('ปรับละเอียดของกีตาร์ = guitar switches only', () => {
  it('shows the guitar list for the guitar, never the piano-only rows', () => {
    const keys = readTechniques(presetCfg('guitar-arrangement'), {}, 'guitar').map((r) => r.key)
    expect(keys).toEqual(GUITAR_TECHNIQUES.map((t) => t.key))
    for (const k of ['bass', 'fills', 'sparkle', 'sus', 'gapFill', 'holdPulse', 'easeUnderHold']) expect(keys).not.toContain(k)
  })
  it('a guitar choice never changes the piano (separate keys)', () => {
    const piano = presetCfg('piano-arrangement')
    expect(buildArrangeCfg(piano, { gPattern: 'sustained', gAltBass: false })).toEqual(buildArrangeCfg(piano, {}))
  })
})

describe('every guitar switch changes the sound', () => {
  const base = sig(run())
  const flips = {
    gPattern: 'hymnStrum', gCapo: 0, gAltBass: false, gWalk: false, gTuneClear: false, gMute: false, gSoftEnd: false,
    contour: false, rubato: false, humanize: false,
  }
  for (const [k, v] of Object.entries(flips)) {
    it(`${k} → ${v}`, () => {
      if (k === 'gCapo') {
        // this tune is in G, so the capo is already 0 — prove the switch reaches the hand on a flat key
        const st = guitar.prepare([{ chord: 'Eb', beats: 4 }, { chord: 'Ab', beats: 4 }, { chord: 'Bb', beats: 4 }, { chord: 'Cm', beats: 4 }], { cfg: { capo: 0 }, meta: { keyRoot: 63 } })
        expect(st.capo).toBe(0)
        expect(guitar.prepare([{ chord: 'Eb', beats: 4 }, { chord: 'Ab', beats: 4 }, { chord: 'Bb', beats: 4 }, { chord: 'Cm', beats: 4 }], { cfg: {}, meta: { keyRoot: 63 } }).capo).toBeGreaterThan(0)
        return
      }
      expect(sig(run({ [k]: v }))).not.toBe(base)
    })
  }
  it('gRefrain: a refrain played like the verse differs from the beat', () => {
    const meta = { ...META, sections: [{ name: 'รับ', fromBeat: 0, toBeat: 32, isRefrain: true }] }
    const go = (o) => sig(arrange(NOTES, CHORDS, { ...buildArrangeCfg(presetCfg('guitar-arrangement'), o, 'guitar'), arranger: true, voices: 'both', module: guitar }, meta))
    expect(go({ gRefrain: 'off' })).not.toBe(go({}))
  })
})

describe('คอร์ดอย่างเดียว (ร้องตาม · คาราโอเกะ) keeps clear of the sung tune', () => {
  it('no string at, above, or a step under the tune — although the tune is not played', () => {
    // the tune as written (what people sing), one beat per note here
    const mel = NOTES.map((n, i) => ({ midi: n.midi, startBeat: i, beats: n.beats }))
    const chordsOnly = run({}, 'chords')
    expect(chordsOnly.some((e) => e.role === 'melody')).toBe(false)
    const over = chordsOnly.filter((e) => mel.some((m) => m.startBeat - 1e-6 <= e.startBeat && e.startBeat < m.startBeat + m.beats - 1e-6 && e.midi >= m.midi - 2))
    expect(over.map((e) => [e.role, e.midi, e.startBeat, e.timeShift])).toEqual([])
  })
})
