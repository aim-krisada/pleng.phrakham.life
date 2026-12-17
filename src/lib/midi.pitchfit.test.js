// แก้เสียงสูงต่ำ (ไฟล์เสียง 17 ธ.ค. 2569: "กดคีย์ F ติดสูง · กดคีย์ G ติดต่ำ") — each song plays in the
// octave that keeps its tune in the singing range C4–D5, and a key change in the player moves the
// nearest way, so a higher key sounds higher.
import { describe, it, expect } from 'vitest'
import { songToNotes, keyTranspose, octaveFit, songOctave, SING_LOW, SING_HIGH } from './midi.js'

const seg = (note) => ({ type: 'segment', chord: '', note })
const song = (key, notes) => ({ key, timeSignature: '4/4', lines: [[seg(notes)]] })
const pitches = (c) => songToNotes(c).filter((n) => n.midi != null).map((n) => n.midi)
const HIGH_C = "5 1' 2'" // G4 C5 D5 in C
const range = (c) => { const p = pitches(c); return [Math.min(...p), Math.max(...p)] }

describe('octave per song', () => {
  it('a typical G song (5̣ … 5) is lifted from D3–D4 to D4–D5', () => {
    const g = song('G', '.5 1 3 5')
    expect(range(g)).toEqual([62, 74]) // D4..D5
  })
  it('a typical F song (5̣ … 6) stays where it was, C4–D5', () => {
    expect(range(song('F', '.5 1 3 6'))).toEqual([60, 74])
  })
  it('the same tune in G now sounds HIGHER than in F (the complaint)', () => {
    const tune = '1 2 3 5'
    expect(pitches(song('G', tune))[0]).toBeGreaterThan(pitches(song('F', tune))[0])
  })
  it('a tune that fits already is never moved', () => {
    expect(octaveFit([{ midi: 62 }, { midi: 72 }])).toBe(0)
  })
  it('a wide tune keeps the octave that leaves the range least', () => {
    expect(octaveFit([{ midi: 55 }, { midi: 76 }])).toBe(0) // 5 under + 2 over beats 17 over
  })
  it('songOctave reads a v2 song (stanzas) too, and nothing at all is 0', () => {
    const v2 = { key: 'G', timeSignature: '4/4', stanzas: [{ id: 'A', lines: [[seg('.5 1 3 5')]] }], arrangement: [{ stanza: 'A', label: '', syllables: [] }] }
    expect(songOctave(v2)).toBe(12)
    expect(songOctave(null)).toBe(0)
  })
  it('a part of a song plays at the whole song’s height when told (_octave)', () => {
    const part = { ...song('G', '1 2'), _octave: 12 }
    expect(pitches(part)).toEqual([67, 69])
    expect(pitches({ ...part, _octave: 0 })).toEqual([55, 57])
  })
  it('the range is C4–D5', () => {
    expect([SING_LOW, SING_HIGH]).toEqual([60, 74])
  })
})

describe('key change in the player moves the nearest way', () => {
  it('without the song: F → G up 2, E → C down 4, C → F# down 6', () => {
    expect(keyTranspose('F', 'G')).toBe(2)
    expect(keyTranspose('E', 'C')).toBe(-4)
    expect(keyTranspose('C', 'Gb')).toBe(-6)
    expect(keyTranspose('C', 'C')).toBe(0)
    expect(keyTranspose('C', 'H')).toBe(0)
  })
  it('with the song: F → G stays up 2 for a tune that still fits', () => {
    expect(keyTranspose('F', 'G', song('F', '1 3 5'))).toBe(2)
  })
  it('with the song: a move that would leave the range far behind takes the other octave', () => {
    // a C song already at the top (G4..D5): F the near way is up 5 = C5..G5, 5 over the range;
    // down 7 = C4..G4 fits, so the player goes down
    expect(keyTranspose('C', 'F', song('C', HIGH_C))).toBe(-7)
  })
})

describe('a song near the top still goes UP a step (no octave flip for a small move)', () => {
  it('C song at A4..E5, up to D (+2) stays +2 — only 4 past the range', () => {
    // 6 7 1' 2' 3' in C = A4 B4 C5 D5 E5 (2 over the range already)
    expect(keyTranspose('C', 'D', song('C', "6 7 1' 2' 3'"))).toBe(2)
  })
})
