// B107 step 9 · §4B — the nylon-guitar InstrumentModule (LAUNCH instrument #2 · P'Aim approved).
//
// A guitar is NOT a piano: its idiom is the STRUM (a raked chord — strings sound one after another,
// low→high on a downstroke, high→low on an upstroke) and the FINGERPICK, not a block or an arpeggio
// of single notes. This module ports the P'Aim-approved patterns from docs/spikes/guitar-solo-demo.html
// (branch b107-p2-design): strum D-DU-UDU · Travis PIMA roll · rasgueado flick · a melody slide-in
// grace · a directional strum stagger you can HEAR. The real nylon CC0 sample plays it (sampler.js).
//
// ARCHITECTURE: unlike keyboard (which lets the core render the bass separately), the guitar module
// OWNS its whole voicing — every pattern emits its own bass string(s) — so the core bass is disabled
// for guitar (all bassModes → []). That keeps the rake self-contained and can't double a preset's
// bass. Plain mode ("ตรงโน้ต") uses `sustained` = a full held block (bass+up) so note-check still
// hears every printed chord tone.

import { chordInfo, bestShape, chooseCapo } from './guitarShapes.js'

// PerfEvent factory (same shape the scheduler consumes). role 'bass' for the low string, 'inner'
// for the raked upper strings; both fire on the one selected instrument (the nylon sampler).
function gev(role, midi, startBeat, beats, gain, attack, timeShift) {
  return { role, inst: 'chord', midi, startBeat, beats, gain, attack, decayTo: null, timeShift: timeShift || 0 }
}
const CHORD_G = (cfg) => cfg.chordGain ?? 0.055

// A raked strum: fire `notes` one after another with a per-string stagger (gapSec) you can hear —
// the essence of "รูด". `dir` +1 = downstroke low→high (fuller, includes the bass), −1 = upstroke
// high→low (lighter). Each later string a touch softer (1 − j·0.08), like a real pick sweep.
function rake(notes, startBeat, gapSec, baseG, dir, out) {
  const seq = dir < 0 ? notes.slice().reverse() : notes
  seq.forEach((m, j) => out.push(gev(j === 0 && dir > 0 ? 'bass' : 'inner', m, startBeat,
    1.8, baseG * (1 - j * 0.08), 0.006, j * gapSec)))
}

// strum — the recognizable worship groove D _ D U _ U D U across the bar (positions in beats).
// Downstroke = [bass, ...up] low→high; upstroke = up high→low, no bass. THE default guitar sound.
function strum(chordEvent, up, bpb, rng, cfg) {
  if (chordEvent.bass == null && !up.length) return []
  const g = CHORD_G(cfg)
  const full = [chordEvent.bass, ...up].filter((m) => m != null)
  const nb = Math.max(1, Math.round(chordEvent.beats))
  const PAT = { 0: 'D', 1: 'D', 1.5: 'U', 2.5: 'U', 3: 'D', 3.5: 'U' } // within a 4-beat bar
  const out = []
  for (let p = 0; p < nb; p += 0.5) {
    const bp = (((chordEvent.startBeat + p) % bpb) + bpb) % bpb
    const key = Object.keys(PAT).find((k) => Math.abs(+k - bp) < 0.01)
    if (!key) continue
    // พี่เอม 7 ธ.ค. 2569 (ฟังกีตาร์ของ hymnal.net): "เสียงตีคอร์ดไม่ได้ดังมาก" · พี่เปา: คลิปตีคอร์ด "ไม่เพราะ" —
    // a church strum sits UNDER the singing: downstrokes softer, upstrokes only brush the top 3 strings
    if (PAT[key] === 'D') rake(full, chordEvent.startBeat + p, 0.03, g * 0.95, +1, out) // down: +bass
    else rake(up.slice(-3), chordEvent.startBeat + p, 0.022, g * 0.5, -1, out) // up: a light brush
  }
  return out
}

// travis — a fingerpicked pattern: an alternating thumb bass (root, then the 5th) on each beat,
// plus a clear ascending i-m-a roll of the upper strings across the beat (the picked "gallop").
function travis(chordEvent, up, bpb, rng, cfg) {
  if (chordEvent.bass == null) return strum(chordEvent, up, bpb, rng, cfg)
  const g = CHORD_G(cfg)
  const nb = Math.max(1, Math.round(chordEvent.beats))
  const out = []
  // a real shape (6 strings): the thumb alternates the bass string with a string two higher (6↔4, 5↔4…),
  // and i-m-a pick the top three strings. The old piano-style voicing fell back to root ↔ 5th.
  const shaped = up.length >= 3
  const alt = shaped ? (up.length >= 5 ? up[1] : up[0]) : chordEvent.bass + 7
  const top = shaped ? up.slice(-3) : up
  for (let k = 0; k < nb; k++) {
    const thumb = k % 2 === 0 ? chordEvent.bass : alt
    out.push(gev('bass', thumb, chordEvent.startBeat + k, 2.0, g * 1.5, 0.006, 0))
    const ima = [top[0], top[1] ?? top[0], top[2] ?? top[1] ?? top[0]].filter((m) => m != null)
    ima.forEach((m, j) => out.push(gev('inner', m, chordEvent.startBeat + k + 0.25 + j * 0.22, 1.5, g * 0.9, 0.006, 0)))
  }
  return out
}

// rasgueado — a rapid flamenco finger-flick flourish at each chord start (4 fast cascading rakes,
// growing), then a lighter strum body over the rest of the bar. Spanish-guitar flavour.
function rasgueado(chordEvent, up, bpb, rng, cfg) {
  const g = CHORD_G(cfg)
  const full = [chordEvent.bass, ...up].filter((m) => m != null)
  const nb = Math.max(1, Math.round(chordEvent.beats))
  const out = []
  for (let f = 0; f < 4; f++) rake(full, chordEvent.startBeat, 0.012, g * (0.9 + f * 0.35), +1, out)
  const PAT = { 1: 'D', 2: 'D', 2.5: 'U', 3: 'U', 3.5: 'D' }
  for (let p = 1; p < nb; p += 0.5) {
    const bp = (((chordEvent.startBeat + p) % bpb) + bpb) % bpb
    const key = Object.keys(PAT).find((k) => Math.abs(+k - bp) < 0.01)
    if (!key) continue
    if (PAT[key] === 'D') rake(full, chordEvent.startBeat + p, 0.022, g * 1.1, +1, out)
    else rake(up, chordEvent.startBeat + p, 0.020, g * 0.9, -1, out)
  }
  return out
}

// กีตาร์เสียงทอง รอบ 2 (พี่เอม 7 ธ.ค. 2569: ทำนอง+คลอ "ชัดขึ้น ใสขึ้น แต่มันเร็วไป ไม่ใช่อารมณ์เพลง") — a hymn
// is not a folk gallop. hymnPick = one string per beat, low to high, every note left to ring (the strings
// themselves stop one another — see finalize): bass on 1, then the 3rd, 2nd, 1st string. In 3/4: bass,
// 3rd, then 2nd+1st together. The Travis roll put 4 notes in every beat; this puts 1.
// the chord's own start, then every whole beat of the bar after it (a chord may change off the beat)
function beatsOf(chordEvent) {
  const out = [chordEvent.startBeat]
  const end = chordEvent.startBeat + chordEvent.beats
  for (let b = Math.floor(chordEvent.startBeat + 1e-6) + 1; b < end - 1e-6; b++) out.push(b)
  return out
}

// the thumb's second note (พี่เอม 7 ธ.ค. 2569: "มือซ้ายเล่น beat ดีกว่านี้หน่อย มีจังหวะขึ้นลง"): a guitarist
// alternates the root with the 5th — down a string when there is one below (C: C → low G), else the 5th
// (or the next string) inside the shape. Root on 1, 5th on 3: the bass walks down-up, down-up.
function altBass(chordEvent, up) {
  const b = chordEvent.bass
  if (b - 5 >= 40) return b - 5 // the 5th below, on the next lower string
  const fifth = up.find((m) => m < 57 && (m - b) % 12 === 7)
  if (fifth != null) return fifth
  return up[0] != null && up[0] < 57 ? up[0] : b
}

// a long bar (8/4, 6/4) is two short ones for the hand — เล่มใหญ่ 758 is written in 8/4
const handBar = (bpb) => (bpb === 8 ? 4 : bpb === 6 ? 3 : bpb)

function hymnPick(chordEvent, up, bpb, rng, cfg, pulse) {
  bpb = handBar(bpb)
  if (chordEvent.bass == null) return guitarBlock(chordEvent, up, bpb, rng, cfg)
  const g = CHORD_G(cfg)
  const s1 = up[up.length - 1]
  const s2 = up[up.length - 2] ?? s1
  const s3 = up[up.length - 3] ?? s2
  const alt = cfg && cfg.altBass === false ? chordEvent.bass : altBass(chordEvent, up)
  const out = []
  const end = chordEvent.startBeat + chordEvent.beats
  if (pulse) {
    // compound meter (6/8 …): an eighth-note wave across each dotted-quarter pulse, the thumb alternating
    let k = 0
    for (let b = chordEvent.startBeat, i = 0; b < end - 1e-6; b += 0.5, i++) {
      if (i % 3 === 0) out.push(gev('bass', k++ % 2 ? alt : chordEvent.bass, b, 1.5, g * 1.35, 0.006, 0))
      else out.push(gev('inner', i % 3 === 1 ? s3 : s2, b, 1, g * 0.8, 0.006, 0))
    }
    return out
  }
  const pinch = (b, a, c, d, gain) => {
    out.push(gev('inner', a, b, d, gain, 0.006, 0))
    out.push(gev('inner', c, b, d, gain * 0.9, 0.006, 0.014))
  }
  let bar = 0
  for (const b of beatsOf(chordEvent)) {
    const pos = Math.round((((b % bpb) + bpb) % bpb) * 100) / 100
    if (pos === 0 || b === chordEvent.startBeat) {
      // 3/4: the thumb alternates bar by bar (root, 5th, root …); 4/4 alternates inside the bar (beat 3)
      const thumb = bpb === 3 && bar++ % 2 === 1 ? alt : chordEvent.bass
      out.push(gev('bass', thumb, b, bpb === 3 ? 3 : 2, g * 1.4, 0.006, 0))
    } else if (bpb === 3) {
      if (pos === 1) pinch(b, s3, s2, 1, g * 0.8)
      else pinch(b, s2, s1, 1, g * 0.72)
    } else if (bpb === 4 && pos === 2) {
      out.push(gev('bass', alt, b, 2, g * 1.25, 0.006, 0))
    } else {
      pinch(b, pos === 1 ? s3 : s2, pos === 1 ? s2 : s1, 1, g * (pos === 1 ? 0.8 : 0.72))
    }
  }
  return out
}

// hymnStrum — for a ท่อนรับ: an unhurried full downstroke on beat 1 — a finger "กรีด" (พี่เอม 7 ธ.ค.:
// "กีตาร์จะเพราะต้องมีการกรีดนิ้วด้วย"): the thumb rolls across the strings slowly enough that each string
// is heard (60 ms apart, a hand, not a pick), a lighter one on the middle of the bar (beat 3 in 4/4), nothing in between. 3/4: beat 1 only,
// with a soft brush of the top strings on beat 2 and 3.
function hymnStrum(chordEvent, up, bpb, rng, cfg) {
  if (chordEvent.bass == null && !up.length) return []
  const g = CHORD_G(cfg)
  const full = [chordEvent.bass, ...up].filter((m) => m != null)
  const top = up.slice(-3)
  const out = []
  const end = chordEvent.startBeat + chordEvent.beats
  for (const b of beatsOf(chordEvent)) {
    const pos = Math.round((((b % bpb) + bpb) % bpb) * 100) / 100
    if (pos === 0 || b === chordEvent.startBeat) rake(full, b, 0.06, g * 1.3, +1, out)
    else if (bpb === 4 && pos === 2) {
      out.push(gev('bass', cfg && cfg.altBass === false ? chordEvent.bass : altBass(chordEvent, up), b, 2, g * 1.2, 0.006, 0)) // the thumb's down-up
      rake(up.slice(-3), b, 0.03, g * 0.75, +1, out)
    }
    else if (bpb === 3) rake(top, b, 0.025, g * 0.6, +1, out)
  }
  return out
}

// hymnDrive — ท่อนรับ (พี่เปา 7 ธ.ค. 2569 ผ่านพี่เอม: "ท่อนรับต้องแก้ ให้เป็นจังหวะ · เล่นถี่กว่านี้ หรือ 4 ห้องเปลี่ยน"):
// eighth notes that keep the pulse — the thumb on 1 and 3 (root, then the 5th), two strings together on the
// back-beats 2 and 4 (a little stronger: that is what makes it feel like a beat), single strings in between.
// Every 4th bar the hand opens up instead: one slow finger roll (กรีด) left to ring — the phrase breathes,
// and the next 4 bars start fresh. Twice the notes of the verse, still soft (it sits under the singing).
function hymnDrive(chordEvent, up, bpb, rng, cfg, pulse) {
  bpb = handBar(bpb)
  if (chordEvent.bass == null || pulse || (bpb !== 3 && bpb !== 4)) return hymnPick(chordEvent, up, bpb, rng, cfg, pulse)
  const g = CHORD_G(cfg)
  const s1 = up[up.length - 1]
  const s2 = up[up.length - 2] ?? s1
  const s3 = up[up.length - 3] ?? s2
  const alt = cfg && cfg.altBass === false ? chordEvent.bass : altBass(chordEvent, up)
  const full = [chordEvent.bass, ...up].filter((m) => m != null)
  const out = []
  const end = chordEvent.startBeat + chordEvent.beats
  const one = (m, b, d, gain, role = 'inner', shift = 0) => out.push(gev(role, m, b, d, gain, 0.006, shift))
  // 4/4: B s3 [s2 s1] s3 | A s3 [s2 s1] s2 · 3/4: B s3 [s2 s1] s3 [s2 s1] s2
  const PAT = bpb === 4
    ? [['B'], ['3'], ['2', '1'], ['3'], ['A'], ['3'], ['2', '1'], ['2']]
    : [['B'], ['3'], ['2', '1'], ['3'], ['2', '1'], ['2']]
  const note = { B: chordEvent.bass, A: alt, 3: s3, 2: s2, 1: s1 }
  for (let b = chordEvent.startBeat; b < end - 1e-6; b += 0.5) {
    const inBar = ((b % bpb) + bpb) % bpb
    const barNo = Math.floor((b + 1e-6) / bpb)
    if (barNo % 4 === 3) {
      // the 4th bar: one roll on its downbeat, ringing to the bar line
      if (Math.abs(inBar) < 1e-6 || b === chordEvent.startBeat) rake(full, b, 0.06, g * 1.1, +1, out)
      continue
    }
    const step = PAT[Math.round(inBar * 2)]
    if (!step) continue
    const backbeat = step.length === 2
    step.forEach((k, j) => {
      const isThumb = k === 'B' || k === 'A'
      one(note[k], b, isThumb ? 1.5 : 1, g * (isThumb ? 1.3 : backbeat ? 0.95 : 0.62), isThumb ? 'bass' : 'inner', j * 0.014)
    })
  }
  return out
}

// sustained — a plain held block INCLUDING the bass, for "ตรงโน้ต" (note-check): every printed
// chord tone rings at once, no strum idiom. (The core forces this pattern when the arranger is off.)
function guitarBlock(chordEvent, up, bpb, rng, cfg) {
  const g = CHORD_G(cfg)
  const full = [chordEvent.bass, ...up].filter((m) => m != null)
  return full.map((m, j) => gev(j === 0 ? 'bass' : 'inner', m, chordEvent.startBeat, chordEvent.beats, g * (j === 0 ? 1.45 : 1), 0.01, 0))
}

// เบสเดินไปหาคอร์ดถัดไป (พี่เอม 7 ธ.ค. 2569: "ทำลูกเล่นที่คุณแนะนำเลย" · KISS) — the one move every church
// guitarist uses: when the bass has a 3rd or a 4th to travel to the next chord (G → C: G … A B → C), the thumb
// walks the scale tones in between on the last beat(s) instead of jumping. Only then — a step is already
// smooth, a bigger leap is not a walk — and only when the chord lasts a full bar, so it stays occasional.
function walkBass(events, st) {
  const key = ((st.keyRoot ?? 60) % 12 + 12) % 12
  const scale = [0, 2, 4, 5, 7, 9, 11].map((x) => (key + x) % 12)
  const out = events.slice()
  for (let i = 0; i + 1 < st.spans.length; i++) {
    const cur = st.spans[i]
    const nxt = st.spans[i + 1]
    if (nxt.start - cur.start < 3 - 1e-6) continue
    const b = cur.midi.find((m) => m != null)
    let n = nxt.midi.find((m) => m != null)
    if (b == null || n == null) continue
    while (n - b > 6) n -= 12
    while (b - n > 6) n += 12
    const dist = n - b
    if (Math.abs(dist) < 3 || Math.abs(dist) > 5) continue
    const dir = Math.sign(dist)
    const walk = []
    for (let m = b + dir; m !== n; m += dir) if (scale.includes(((m % 12) + 12) % 12)) walk.push(m)
    if (!walk.length || walk.length > 2) continue
    const from = nxt.start - walk.length
    const ref = out.find((e) => e.role === 'bass' && e.startBeat >= cur.start - 1e-6 && e.startBeat < nxt.start)
    const gain = ref ? ref.gain * 0.85 : 0.06
    // the thumb's own notes in that space give way to the walk; the fingers on the top strings keep going
    for (let k = out.length - 1; k >= 0; k--) {
      const e = out[k]
      if (e.role === 'bass' && e.startBeat >= from - 1e-6 && e.startBeat < nxt.start - 1e-6) out.splice(k, 1)
    }
    walk.forEach((m, j) => out.push(gev('bass', m, from + j, 1, gain, 0.006, 0)))
  }
  return out
}

// at or below this tempo a song counts as slow and gets the soft ending (อนุชน 1 = 102 · อนุชน 74 = 110, fine as is)
const SLOW_BPM = 104

const NONE = () => [] // guitar owns its own bass in every pattern → the core adds none

export const guitar = {
  id: 'nylon',
  role: 'both',
  register: { lo: 40, hi: 76 }, // guitar sounding range (E2–E5)
  // กีตาร์เสียงทอง ขั้น 1 (7 ธ.ค. 2569): the chord as a guitarist's hand holds it (guitarShapes.js) — six
  // strings, one note each, open strings ringing — not the keyboard voicing the core builds.
  ownShape: true,
  prepare(list, ctx) {
    const bpm = ctx && ctx.meta && ctx.meta.bpm
    const keyRoot = ctx && ctx.meta && ctx.meta.keyRoot
    const cfg = (ctx && ctx.cfg) || {}
    // ปรับละเอียด "คาโป้: ไม่ใช้" (cfg.capo === 0) → open shapes only, whatever the key
    const capo = cfg.capo === 0 ? 0 : chooseCapo(list.map((e) => ({ chord: e.chord, beats: e.beats })), keyRoot)
    return { capo, prev: null, spans: [], bpm, keyRoot, cfg }
  },
  voicing(chordEvent, prevUp, ctx) {
    const st = ctx && ctx.state
    const shape = st ? bestShape(chordInfo(chordEvent.chord), st.capo, st.prev) : null
    if (!shape) return { bass: chordEvent.bass, up: chordEvent.up }
    st.prev = shape.midi
    st.spans.push({ start: chordEvent.startBeat, end: chordEvent.startBeat + chordEvent.beats, midi: shape.midi, frets: shape.frets })
    const sounding = shape.midi.filter((m) => m != null)
    return { bass: sounding[0], up: sounding.slice(1), frets: shape.frets }
  },
  // a string rings until it is plucked again; a fretted note also stops when the hand leaves the shape
  // (the chord changes) — an open string keeps ringing through the change, as on a real guitar.
  finalize(events, st) {
    const off = (k) => !!(st && st.cfg && st.cfg[k] === false) // a ปรับละเอียด switch turned off
    if (st && st.spans.length > 1 && !off('walkBass')) events = walkBass(events, st)
    // a slow song ends softly (พี่เอม 7 ธ.ค. 2569: "ตอนจบให้นุ่มนวลกว่านี้ สำหรับเพลงช้า" · a fast song's ending
    // was fine as it is): the last chord is not the running pattern but one bass note and one slow finger roll,
    // quieter, left to ring out.
    if (st && st.spans.length && st.bpm && st.bpm <= SLOW_BPM && !off('softEnd')) {
      const last = st.spans[st.spans.length - 1]
      const comp = events.filter((e) => (e.role === 'bass' || e.role === 'inner') && e.startBeat >= last.start - 1e-6)
      const ref = comp.length ? comp.reduce((a, e) => a + e.gain, 0) / comp.length : 0.06
      events = events.filter((e) => !comp.includes(e))
      const ring = Math.max(4, last.end - last.start + 2)
      const strings = last.midi.filter((m) => m != null)
      events.push(gev('bass', strings[0], last.start, ring, ref * 1.1, 0.006, 0))
      strings.slice(1).forEach((m, j) => events.push(gev('inner', m, last.start + 0.5, ring - 0.5, ref * (0.85 - j * 0.07), 0.01, j * 0.09)))
    }
    // เปียโนเสียงทอง rule ② for a guitar (พี่เอม 7 ธ.ค. 2569: "คอร์ดมันตีกับเมโลดี้" · "ทำน้อยแต่ได้มากดีกว่า"):
    // a pianist moves the left hand down an octave; a guitarist simply doesn't pick the string that would
    // reach the tune. Any accompaniment note at, above, or a step under the tune sounding at that moment
    // is left out — fewer strings, a clear melody.
    // คอร์ดอย่างเดียว: the tune is sung, not played — keep clear of it all the same (st.tune, from the sheet)
    const mel = (st && st.tune) || events.filter((e) => e.role === 'melody' && e.midi != null)
    if (mel.length && !off('tuneClear')) {
      const melAt = (b) => mel.find((m) => m.startBeat - 1e-6 <= b && b < m.startBeat + m.beats - 1e-6)
      events = events.filter((e) => {
        if (e.role !== 'bass' && e.role !== 'inner') return true
        const m = melAt(e.startBeat)
        return !m || e.midi < m.midi - 2
      })
    }
    if (!st || !st.spans.length || off('stringMute')) return events
    const spanAt = (b) => st.spans.find((s) => s.start - 1e-6 <= b && b < s.end - 1e-6)
    const byString = new Map()
    for (const e of events) {
      if (e.role !== 'bass' && e.role !== 'inner') continue
      const sp = spanAt(e.startBeat)
      if (!sp) continue
      const s = sp.midi.indexOf(e.midi)
      if (s < 0) continue
      if (sp.frets[s] > 0) e.beats = Math.min(e.beats, sp.end - e.startBeat + 0.05)
      if (!byString.has(s)) byString.set(s, [])
      byString.get(s).push(e)
    }
    for (const list of byString.values()) {
      list.sort((a, b) => a.startBeat - b.startBeat)
      for (let i = 0; i + 1 < list.length; i++) {
        const gap = list[i + 1].startBeat - list[i].startBeat
        if (gap > 0 && list[i].beats > gap) list[i].beats = gap + 0.02
      }
    }
    return events
  },
  patterns: { strum, travis, rasgueado, hymnPick, hymnStrum, hymnDrive, sustained: guitarBlock },
  defaultPattern: 'hymnPick',
  // Every bass mode → empty: the guitar's patterns pluck their own bass string, so the core must
  // NOT add a separate bass (which a piano preset's bass:'root'/'pedal' would otherwise do).
  bassModes: { root: NONE, pedal: NONE, walking: NONE, none: NONE },
  defaultBass: 'none',
  // strum stagger is baked into the patterns (the rake gaps); humanize adds only a small extra
  // jitter on top so repeated strums aren't identical.
  humanizeFeel: { velJitter: 0.07, timing: { type: 'strum', sigma: 0.01 } },
  // a melody ornament (§demo "slide-in"): ~22% of longer notes get a quick grace a step below that
  // slides up into the target — a guitar hammer/slide, seeded so it's deterministic (MP3 == live).
  melodyGrace(e, rng) {
    if (e.beats < 1 || rng() >= 0.22) return null
    return { role: 'melody', inst: 'melody', midi: e.midi - 2, startBeat: e.startBeat, beats: 0.18, gain: e.gain * 0.62, attack: 0.006, decayTo: null, timeShift: -0.055 }
  },
}
