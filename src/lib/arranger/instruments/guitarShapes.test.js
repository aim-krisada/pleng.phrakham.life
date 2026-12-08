// กีตาร์เสียงทอง ขั้น 1 — the search must find, by itself, the shapes every guitarist already knows.
// If these come out right from the rules alone (six strings, one hand, open strings ring), the chords
// nobody wrote down here follow the same rules.
import { describe, it, expect } from 'vitest'
import { chordInfo, bestShape, chooseCapo, tab, OPEN } from './guitarShapes.js'
import { guitar } from './guitar.js'

const shape = (c, capo = 0) => tab(bestShape(chordInfo(c), capo).frets)

describe('guitar shapes = the ones guitarists play', () => {
  it.each([
    ['G', '320003'], ['C', 'x32010'], ['D', 'xx0232'], ['Em', '022000'], ['Am', 'x02210'],
    ['E', '022100'], ['A', 'x02220'], ['Dm', 'xx0231'], ['G7', '320001'], ['D7', 'xx0212'],
    ['A7', 'x02020'], ['E7', '020100'], ['Am7', 'x02010'], ['Cmaj7', 'x32000'], ['F', '133211'],
    ['B', 'x24442'], ['F#m', '244222'], ['Bm', 'x24432'], ['D/F#', '200232'], ['G/B', 'x20003'], ['C/G', '332010'],
  ])('%s → %s', (c, t) => expect(shape(c)).toBe(t))

  it('every chord sounds its own notes, lowest string = the bass the sheet names', () => {
    for (const c of ['G', 'Em', 'D/F#', 'Bb', 'Eb', 'C#m', 'Ab', 'F7', 'Gm', 'Bm', 'Asus4']) {
      const info = chordInfo(c)
      const s = bestShape(info, 0)
      const sounding = s.midi.filter((m) => m != null)
      expect(sounding.length).toBeGreaterThanOrEqual(4)
      expect(sounding[0] % 12).toBe(info.bass)
      for (const m of sounding) expect(info.pcs).toContain(m % 12)
      // one note per string, inside a guitar's range
      s.frets.forEach((f, i) => { if (f >= 0) expect(s.midi[i]).toBe(OPEN[i] + f) })
    }
  })

  it('a capo only when the key is awkward', () => {
    expect(chooseCapo(['G', 'C', 'D7', 'Em', 'Am'])).toBe(0)
    expect(chooseCapo(['D', 'G', 'A', 'Bm', 'Em', 'A7'])).toBe(0)
    expect(chooseCapo(['F', 'Bb', 'C', 'Dm', 'Gm', 'C7'])).toBeGreaterThan(0)
    expect(chooseCapo(['Eb', 'Ab', 'Bb', 'Cm', 'Fm', 'Bb7'])).toBeGreaterThan(0)
    // อนุชน 18 (A): a capo low on the neck, never a thin capo 7 (it chose 7 before this rule)
    expect(chooseCapo(['A', 'Bm', 'E', 'D'])).toBeLessThanOrEqual(2)
    // อนุชน 1 (E, full of barre chords): capo 2, as in the clips พี่เอม liked
    expect(chooseCapo(['E', 'C#m', 'F#m', 'B', 'G#m', 'A', 'F#'])).toBe(2)
    // เล่มใหญ่ 758 (C): a passing Gm / D9 must not drag the whole song to capo 3
    const c758 = [['C', 40], ['F', 16], ['G', 16], ['Am', 8], ['Dm', 8], ['G7', 8], ['C7', 4], ['Cmaj7', 2], ['Gm', 2], ['D9', 2]]
      .map(([chord, beats]) => ({ chord, beats }))
    expect(chooseCapo(c758)).toBe(0)
    // the real เล่มใหญ่ 758 ที่เบธาเนีย (C, 8 ธ.ค. 2569): the cost search alone says capo 3 — a C song stays open
    const real758 = [['Am', 28], ['C', 406], ['C7', 14], ['Cmaj7', 14], ['D9', 28], ['Dm', 35], ['F', 196], ['G', 112], ['G7', 84], ['Gm', 35]]
      .map(([chord, beats]) => ({ chord, beats }))
    expect(chooseCapo(real758, 60)).toBe(0)
    // อนุชน 1 in E keeps the capo 2 พี่เอม liked; a flat key may still go higher
    expect(chooseCapo(['E', 'C#m', 'F#m', 'B', 'G#m', 'A', 'F#'], 64)).toBe(2)
    expect(chooseCapo(['Eb', 'Ab', 'Bb', 'Cm', 'Fm', 'Bb7'], 63)).toBeGreaterThan(0)
  })

  it('with a capo the chord still SOUNDS the written pitch classes', () => {
    const capo = chooseCapo(['Eb', 'Ab', 'Bb'])
    const s = bestShape(chordInfo('Eb'), capo)
    expect(s.midi.filter((m) => m != null).every((m) => [3, 7, 10].includes(m % 12))).toBe(true)
  })
})

describe('strings', () => {
  it('a new note on a string stops the old one; a fretted note stops when the chord changes', () => {
    const st = guitar.prepare([{ chord: 'C' }, { chord: 'G' }])
    guitar.voicing({ chord: 'C', startBeat: 0, beats: 4, bass: 48, up: [] }, null, { state: st })
    guitar.voicing({ chord: 'G', startBeat: 4, beats: 4, bass: 43, up: [] }, null, { state: st })
    const ev = [
      { role: 'bass', midi: 48, startBeat: 0, beats: 3 }, // C on string 5 (fretted) …
      { role: 'bass', midi: 48, startBeat: 1, beats: 3 }, // … plucked again one beat later
      { role: 'inner', midi: 52, startBeat: 2, beats: 6 }, // E3 on string 4 (fretted) rings past the change
      { role: 'inner', midi: 55, startBeat: 2, beats: 6 }, // open G string — keeps ringing
    ]
    guitar.finalize(ev, st)
    expect(ev[0].beats).toBeCloseTo(1.02)
    expect(ev[2].beats).toBeLessThanOrEqual(2.05) // hand left the C shape at beat 4
    expect(ev[3].beats).toBe(6)
  })
})

describe('the tune stays clear (เปียโนเสียงทอง rule ②, guitar way)', () => {
  it('a string at, above, or a step under the sounding tune note is not picked', () => {
    const ev = [
      { role: 'melody', midi: 64, startBeat: 0, beats: 2 },
      { role: 'inner', midi: 67, startBeat: 0, beats: 1 }, // above the tune → out
      { role: 'inner', midi: 64, startBeat: 1, beats: 1 }, // same pitch → out
      { role: 'inner', midi: 62, startBeat: 1, beats: 1 }, // a step under → out
      { role: 'inner', midi: 60, startBeat: 1, beats: 1 }, // a third under → stays
      { role: 'bass', midi: 48, startBeat: 0, beats: 2 }, // bass → stays
      { role: 'inner', midi: 71, startBeat: 3, beats: 1 }, // no tune sounding → stays
    ]
    const out = guitar.finalize(ev, null)
    expect(out.filter((e) => e.role !== 'melody').map((e) => e.midi)).toEqual([60, 48, 71])
  })
})

describe('a slow song ends softly', () => {
  it('the last chord becomes one bass note and one slow roll (≤ 104 bpm); a faster song keeps its ending', () => {
    const run = (bpm) => {
      const st = guitar.prepare([{ chord: 'G', beats: 4 }], { meta: { bpm } })
      guitar.voicing({ chord: 'G', startBeat: 0, beats: 4, bass: 43, up: [] }, null, { state: st })
      const ev = [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5].map((b, i) => ({ role: i % 4 ? 'inner' : 'bass', midi: i % 4 ? 59 : 43, startBeat: b, beats: 0.5, gain: 0.08, timeShift: 0 }))
      return guitar.finalize(ev, st)
    }
    const slow = run(102)
    expect(new Set(slow.map((e) => e.startBeat))).toEqual(new Set([0, 0.5])) // bass, then the roll
    expect(slow.filter((e) => e.startBeat === 0.5).map((e) => e.timeShift)).toEqual([0, 0.09, 0.18, 0.27, 0.36])
    expect(run(110).length).toBe(8)
  })
})

describe('เบสเดินไปหาคอร์ดถัดไป (walk)', () => {
  const run = (chords, key = 67) => {
    const st = guitar.prepare(chords.map((c) => ({ chord: c, beats: 4 })), { meta: { keyRoot: key } })
    chords.forEach((c, i) => guitar.voicing({ chord: c, startBeat: i * 4, beats: 4, bass: 0, up: [] }, null, { state: st }))
    const ev = chords.flatMap((c, i) => [{ role: 'bass', midi: st.spans[i].midi.find((m) => m != null), startBeat: i * 4, beats: 2, gain: 0.08, timeShift: 0 },
      { role: 'bass', midi: 0, startBeat: i * 4 + 2, beats: 2, gain: 0.07, timeShift: 0 }])
    return guitar.finalize(ev, st).filter((e) => e.role === 'bass').sort((a, b) => a.startBeat - b.startBeat)
  }
  it('G → C: the thumb walks G … A B → C on beats 3 and 4', () => {
    const b = run(['G', 'C'])
    expect(b.map((e) => [e.startBeat, e.midi])).toEqual([[0, 43], [2, 45], [3, 47], [4, 48], [6, 0]])
  })
  it('a step (C → Dm) or the same bass is left alone', () => {
    expect(run(['C', 'Dm'], 60).map((e) => e.startBeat)).toEqual([0, 2, 4, 6])
  })
})
