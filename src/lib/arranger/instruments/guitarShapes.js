// กีตาร์เสียงทอง ขั้น 1 (พี่เปาขอ 7 ธ.ค. 2569) — a chord as a real guitarist holds it: six strings in
// standard tuning, at most one note per string, open strings ringing where they can, a hand that spans
// four frets. The piano-style voicing the guitar used before stacked the chord like a keyboard, which is
// why it never sounded like a guitar.
//
// Nothing here is tuned by ear: the rules are the instrument's own (which strings exist, how far a hand
// stretches). The test file checks that the search finds the shapes every guitarist knows (G 320003,
// C x32010, D xx0232 …) — if it finds those by itself, the rest of the chords follow the same rules.
//
// A capo is chosen once per song so awkward keys (E♭, B♭, F …) still use open shapes, the way church
// guitarists play them. The sounding pitch never changes — only which strings and frets make it.

import { parseChord, chordToIntervals } from '../../chords.js'

export const OPEN = [40, 45, 50, 55, 59, 64] // E2 A2 D3 G3 B3 E4 — low string first
const SPAN = 3 // highest fretted − lowest fretted ≤ 3 (four frets under one hand)
const MAX_POS = 9 // search hand positions up to the 9th fret
const CAPO_MARGIN = 1.0

// chord symbol → { root, pcs (all chord pitch classes), need (must sound), bass (lowest pitch class) }
export function chordInfo(symbol) {
  const p = parseChord(symbol)
  if (!p) return null
  const root = p.rootIndex % 12
  const iv = chordToIntervals(p.suffix)
  const pcs = [...new Set(iv.map((i) => (root + i) % 12))]
  // the 5th may be left out of a 4-note chord (every 7th-chord shape does); everything else must sound
  const need = iv.length >= 4 ? pcs.filter((pc) => pc !== (root + 7) % 12) : pcs
  const bass = p.bassIndex >= 0 ? p.bassIndex % 12 : root
  const all = bass === root || pcs.includes(bass) ? pcs : [...pcs, bass]
  return { root, pcs: all, need, bass }
}

// every playable way to hold the chord at this capo, with a cost (lower = what a guitarist would pick)
export function shapesFor(info, capo = 0) {
  if (!info) return []
  const out = []
  for (let pos = 1; pos <= MAX_POS; pos++) {
    // per string: muted (-1), open (0), or a fret inside the hand's window that gives a chord tone
    const opts = OPEN.map((o) => {
      const list = [-1]
      for (let f = 0; f <= pos + SPAN; f++) {
        if (f !== 0 && f < pos) continue
        if (info.pcs.includes((o + capo + f) % 12)) list.push(f)
      }
      return list
    })
    const frets = new Array(6)
    const walk = (s) => {
      if (s === 6) { const c = cost(frets, info, capo); if (c != null) out.push({ frets: frets.slice(), cost: c, pos }); return }
      for (const f of opts[s]) { frets[s] = f; walk(s + 1) }
    }
    walk(0)
  }
  // the same shape is found from several hand positions — keep one
  const seen = new Map()
  for (const s of out) {
    const k = s.frets.join(',')
    if (!seen.has(k) || seen.get(k).cost > s.cost) seen.set(k, s)
  }
  return [...seen.values()].sort((a, b) => a.cost - b.cost)
}

function cost(frets, info, capo) {
  const first = frets.findIndex((f) => f >= 0)
  if (first < 0) return null
  // muted strings only below the bass (a strummed chord can't skip a string in the middle)
  for (let s = first; s < 6; s++) if (frets[s] < 0) return null
  const sounding = 6 - first
  if (sounding < 4) return null
  const midi = frets.map((f, s) => (f < 0 ? null : OPEN[s] + capo + f))
  if (midi[first] % 12 !== info.bass) return null
  const pcs = new Set(midi.filter((m) => m != null).map((m) => m % 12))
  if (!info.need.every((pc) => pcs.has(pc))) return null
  const fretted = frets.filter((f) => f > 0)
  if (fretted.length && Math.max(...fretted) - Math.min(...fretted) > SPAN) return null
  // fingers: four at most; a barre (one finger across the lowest fret, no open string under it) counts once
  let fingers = fretted.length
  let barre = false
  if (fingers > 4) {
    const low = Math.min(...fretted)
    const opens = frets.some((f) => f === 0)
    const atLow = fretted.filter((f) => f === low).length
    if (opens || atLow < 2) return null
    fingers = 1 + fretted.filter((f) => f > low).length
    if (fingers > 4) return null
    barre = true
  }
  const opens = frets.filter((f) => f === 0).length
  const avg = fretted.length ? fretted.reduce((a, b) => a + b, 0) / fretted.length : 0
  // the bass string rings best when it is the root on string 6 or 5
  const rootDoubled = midi.filter((m) => m != null && m % 12 === info.root).length
  const span = fretted.length ? Math.max(...fretted) - Math.min(...fretted) : 0
  // a wide stretch is hard; an open string next to a fret high up the neck is an unusual hand
  const highWithOpen = opens && fretted.some((f) => f >= 5) ? 1.6 : 0
  // an open string squeezed between fingers that sit 2+ frets apart (x20402) is a hand nobody uses
  let squeezed = 0
  for (let i = first + 1; i < 5; i++) {
    if (frets[i] !== 0) continue
    const lo = frets.slice(first, i).reverse().find((f) => f > 0)
    const hi = frets.slice(i + 1).find((f) => f > 0)
    if (lo && hi && Math.abs(lo - hi) >= 2 && Math.max(lo, hi) >= 4) squeezed += 1
  }
  return 0.55 * fingers + 0.35 * avg - 0.45 * opens - 0.5 * sounding + (barre ? 1.0 : 0)
    - 0.15 * Math.min(rootDoubled, 2) + (first >= 2 ? 0.4 : 0) + 0.3 * span + (span >= 3 ? 1.4 : 0) + highWithOpen + 2.0 * squeezed
}

// pick a shape; `prev` = the previous chord's midi per string — a small move between chords wins ties
export function bestShape(info, capo = 0, prev = null) {
  const list = shapesFor(info, capo).slice(0, 12)
  if (!list.length) return null
  let best = null
  let bestC = Infinity
  for (const s of list) {
    let c = s.cost
    if (prev) {
      for (let i = 0; i < 6; i++) {
        const a = prev[i]
        const b = s.frets[i] < 0 ? null : OPEN[i] + capo + s.frets[i]
        if (a != null && b != null) c += 0.06 * Math.abs(a - b)
      }
    }
    if (c < bestC) { bestC = c; best = s }
  }
  return { frets: best.frets, midi: best.frets.map((f, i) => (f < 0 ? null : OPEN[i] + capo + f)), cost: best.cost }
}

// the capo for a whole song: the one whose chords are easiest to hold (a little penalty per fret of capo,
// so a song that is fine open stays open). Returns 0..7.
// `symbols` may repeat, or carry how long each chord lasts ({ chord, beats }): a chord the song lives on
// weighs more than one that passes by — เล่มใหญ่ 758 (C) got capo 3 because one Gm and one D9 counted as
// much as C, F and G.
// A key whose home chord is an open shape (C G D A E) needs at most a small capo: a church guitarist plays
// a C song open and holds F as a barre — เล่มใหญ่ 758 (C, F for 196 beats) got capo 3 from the cost search
// alone (C as an A shape, F as a D shape), which makes the whole song thin. `keyPc` = the key's pitch class.
const OPEN_KEYS = new Set([0, 2, 4, 7, 9])
const OPEN_KEY_MAX_CAPO = 2

export function chooseCapo(symbols, keyPc = null) {
  const weight = new Map()
  for (const x of symbols) {
    const name = typeof x === 'string' ? x : x && x.chord
    if (!name) continue
    weight.set(name, (weight.get(name) || 0) + (typeof x === 'string' ? 1 : Math.max(0.25, x.beats || 1)))
  }
  const list = [...weight].map(([name, w]) => ({ info: chordInfo(name), w })).filter((x) => x.info)
  if (!list.length) return 0
  const mean = list.reduce((a, x) => a + x.w, 0) / list.length
  let best = 0
  let bestC = Infinity
  let open = Infinity
  const maxCapo = keyPc != null && OPEN_KEYS.has(((keyPc % 12) + 12) % 12) ? OPEN_KEY_MAX_CAPO : 7
  for (let capo = 0; capo <= maxCapo; capo++) {
    // a capo high up the neck makes the guitar thin and bright — church guitarists rarely go past 5
    let c = capo * 0.5 + capo * capo * 0.15
    for (const { info, w } of list) {
      const sh = shapesFor(info, capo)[0]
      c += (sh ? sh.cost : 8) * (w / mean)
    }
    if (capo === 0) open = c
    if (c < bestC - 1e-9) { bestC = c; best = capo }
  }
  // no capo unless a capo makes the song CLEARLY easier (a C song with one Gm stays open; an E song full of
  // barre chords C#m F#m G#m takes capo 2)
  return open - bestC < CAPO_MARGIN ? 0 : best
}

// shape as a tab string, low string first — for tests and logs ("320003", "x32010")
export function tab(frets) {
  return frets.map((f) => (f < 0 ? 'x' : f > 9 ? `(${f})` : String(f))).join('')
}
