// Melody playback with the Web Audio API — no external library.
// Converts notation tokens (movable do) + key + BPM into scheduled oscillator notes.

import { parseNotes, groupNotes, DOT_FACTOR, noteBoxIndices, storedHold, suggestHoldForBar } from './notation.js'
import { meterRuns, runAt, shiftOf, mediumOf } from './meterRegions.js'
import { parseChord, chordToIntervals } from './chords.js'
import { getReadyInstrument, loadInstrument, isSampledInstrument } from './sampler.js'
import { arrange } from './arranger/index.js'
import { moduleForInstrument } from './arranger/instruments/index.js'
import { mulberry32, seedFor } from './arranger/rng.js'
import { resolveContent } from './songModel.js'
import { onLevels } from './volume.js'

// Playback root MIDI per key. Every tonic is kept inside ONE comfortable window (G3..F#4 = 55..66)
// so no key plays an octave higher than another (พี่เปา 14 ก.ค.: "คีย์ A สูงเกินไป · ขอโซน A4"). The
// high keys G,G#,A,A#,B used to sit at the TOP of octave 4 (A=69, B=71) → their melodies shot up into
// the A5/B5 zone; dropping them to octave 3 (A=57 → melody peaks around A4) fixes that. C..F# are
// unchanged (they were already comfortable). This is PLAYBACK pitch only — the sheet's numbers/octave
// dots are unaffected. keyTranspose + songToNotes + arrange all read this, so live + MP3 stay in sync.
export const KEY_MIDI = { C: 60, 'C#': 61, Db: 61, D: 62, 'D#': 63, Eb: 63, E: 64, F: 65,
  'F#': 66, Gb: 66, G: 55, 'G#': 56, Ab: 56, A: 57, 'A#': 58, Bb: 58, B: 59 }
const MAJOR_SCALE = [0, 2, 4, 5, 7, 9, 11] // semitone offsets for degrees 1-7

// แก้เสียงสูงต่ำ (ไฟล์เสียง 17 ธ.ค. 2569: "กดคีย์ F ติดสูง · กดคีย์ G ติดต่ำ"). KEY_MIDI above keeps every
// TONIC in G3..F#4, so a G song starts almost an octave under an F song, and moving F → G in the player
// went DOWN 10 instead of up 2. Measured on all 1,078 songs: G songs sat D3–D4 and A songs E3–E4, while
// C/D/E/F songs sat around C4–D5. So the octave is now chosen per SONG from its own melody: the one that
// keeps the tune inside the range a congregation sings comfortably (C4–D5, the usual hymnal range), the
// old one when it already fits. One rule for the whole page: songToNotes applies it, so live play, the
// MP3, the ensemble and the prepared files all move together.
export const SING_LOW = 60 // C4
export const SING_HIGH = 74 // D5
const overflowOf = (lo, hi) => Math.max(0, SING_LOW - lo) + Math.max(0, hi - SING_HIGH)
// Of `cands` (semitone shifts, the first = the preferred one), the shift that sends lo..hi furthest INTO
// the range; a tie keeps the earlier one.
function bestShift(lo, hi, cands) {
  let best = cands[0]
  let bestOver = overflowOf(lo + best, hi + best)
  for (const c of cands.slice(1)) {
    const o = overflowOf(lo + c, hi + c)
    if (o < bestOver) { best = c; bestOver = o }
  }
  return best
}
function pitchRange(notes) {
  let lo = Infinity
  let hi = -Infinity
  for (const n of notes || []) {
    if (n.midi == null) continue
    if (n.midi < lo) lo = n.midi
    if (n.midi > hi) hi = n.midi
  }
  return lo === Infinity ? null : { lo, hi }
}
// the octave (0 or ±12) songToNotes adds to this song so its tune sits in the singing range
export function octaveFit(notes) {
  const r = pitchRange(notes)
  return r ? bestShift(r.lo, r.hi, [0, 12, -12]) : 0
}

// Semitone offset to transpose a song from one key to another in the player: the NEAREST way (F → G is up
// 2, E → C down 4, a tritone goes down), so a higher key sounds higher. With the song's `content`, an
// octave is added or taken off only when the moved tune would go more than a major third past the
// singing range and the other octave fits better. Used for live key changes during playback.
const PC = { C: 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, F: 5, 'F#': 6, Gb: 6, G: 7, 'G#': 8, Ab: 8, A: 9, 'A#': 10, Bb: 10, B: 11 }
const KEY_MARGIN = 4 // semitones (a major third) past the range a key change may still go before the octave flips
export function keyTranspose(fromKey, toKey, content) {
  const a = PC[fromKey]
  const b = PC[toKey]
  if (a == null || b == null) return 0
  let d = (b - a + 12) % 12
  if (d >= 6) d -= 12 // -6..+5
  if (!d || !content) return d
  let r = null
  try { r = pitchRange(songToNotes(content.lines ? content : { ...content, lines: resolveContent(content) })) } catch { r = null }
  if (!r) return d
  // the near move wins unless it sends the tune more than KEY_MARGIN past the range (and past where the
  // song already was) — so a song already near the top still goes UP a step, as the ear expects
  if (overflowOf(r.lo + d, r.hi + d) <= Math.max(KEY_MARGIN, overflowOf(r.lo, r.hi))) return d
  return bestShift(r.lo, r.hi, [d, d + 12, d - 12])
}

// Standard Italian tempo markings with representative BPM values (ps3-viewer US V1).
export const TEMPO_MARKS = [
  { value: 40, label: 'Grave ♩=40 (ช้าหนักแน่น)' },
  { value: 50, label: 'Largo ♩=50 (ช้ามาก)' },
  { value: 60, label: 'Larghetto ♩=60 (ค่อนข้างช้า)' },
  { value: 70, label: 'Adagio ♩=70 (ช้า สง่างาม)' },
  { value: 92, label: 'Andante ♩=92 (เดินสบาย)' },
  { value: 110, label: 'Moderato ♩=110 (ปานกลาง)' },
  { value: 130, label: 'Allegro ♩=130 (เร็ว สดใส)' },
  { value: 150, label: 'Vivace ♩=150 (เร็ว มีชีวิตชีวา)' },
  { value: 180, label: 'Presto ♩=180 (เร็วมาก)' },
]

// ใบ v3/pleng#102 — the tempo is a FREE number now, not only the nine marks above. TEMPO_MARKS stays
// as the quick-pick list (every value it ever offered is still one tap away), but the ฝึกร้อง dock
// also lets the listener land on 84, 86, 107… anywhere in this window. The window is the usable
// singing/metronome range, widened so EVERY bpm already stored in the library stays reachable
// (checked 2026-10-10: the 610 songs that carry a bpm span 47…220 — a narrower clamp would have
// made a stored value impossible to return to, breaking "ของเดิมเหมือนเดิม"). Playback itself has no
// limit — this is the UI's clamp, kept here so the dock, the tap-tempo pad and any future แก้ไข
// field share ONE definition.
export const TEMPO_MIN = 40
export const TEMPO_MAX = 240
// one tap of −/+ moves this many bpm — 1, so any number can be hit exactly (ใบ v3/pleng#143, พี่เอม 1 พ.ย.
// 2569: "ให้การปรับความเร็วที่ละ 1 step ได้ ตอนนี้เหมือนขึ้นทีละ 2"). Big jumps: hold −/+, a chip, or the tap pad.
export const TEMPO_STEP = 1
export const clampTempo = (n) => Math.min(TEMPO_MAX, Math.max(TEMPO_MIN, Math.round(Number(n) || 0)))

let ctx = null
let stopFlag = { stopped: false }
// B107 step 9 — a monotonic play token. Every playSong/playEnsemble call takes the next token at
// the top; after any `await` (instrument load) it checks it's STILL the latest — if a newer play
// started meanwhile (the user switched instrument/การบรรเลง while samples were loading), the stale
// pass aborts BEFORE it schedules a single note, so two passes can never both start = no ซ้อน 2 ชั้น.
let playToken = 0
// Oscillators scheduled for the current playback, each with its start time, plus
// the transpose (semitones) currently applied. Lets setTranspose() re-tune every
// note that hasn't sounded yet when the user changes key mid-playback.
let liveOscs = []
let liveTranspose = 0
// The real-instrument sampler sounding this playback (B107), or null when on the synth. Held
// module-level so stopPlayback()/the in-loop stop can silence its voices (the synth is stopped
// via liveOscs; a sampler owns its own voices).
let activeSampler = null
// B107 step 9 — the ensemble (รวมวง) plays SEVERAL real instruments at once (piano + cello +
// violin), each its own wrapper; held here so stopPlayback() can silence every one.
let activeEnsemble = []

// Fermata hold (𝄐). The note is held an EDITABLE, absolute number of extra beats — stored per
// note-box in `seg.holds` (SA design), read by BOTH playback (here) and the editor. A fermata note
// sounds `written + hold` beats: written = its normal length (digit + any '-' boxes), hold = the
// stored value or, when none is stored (old songs / just-added ^), the default HOLD_DEFAULT (a
// constant 2 beats, P'Aim's choice; still per-note editable). This REPLACES the old fixed 1.75
// factor. The hold is added to the note's DURATION only; bar counting (beatCount) is untouched, so
// bars still sum to the time signature (the fix for "the next bar drifts").
function tokenBeats(t, tripletFactor) {
  let d = 1 / 2 ** t.underlines
  d *= DOT_FACTOR[t.dots] ?? 1 // . ×1.5 · .. ×1.75
  return d * tripletFactor // fermata hold is added at the note level (see songToNotes), not here
}

// Precompute the default hold for every fermata note-box that has NO stored hold. Keyed by the
// segment object -> { [boxIdx]: addBeats }. The default is the constant HOLD_DEFAULT (via
// suggestHoldForBar); the walk just locates the fermata boxes.
function buildFermataHolds(lines, timeSignature) {
  const resolve = new Map()
  for (const line of lines || []) {
    let barSegs = []
    const bars = []
    const flush = () => { if (barSegs.length) bars.push(barSegs); barSegs = [] }
    for (const it of line) {
      if (it.type === 'bar' || it.type === 'repeat-start') flush()
      if (it.type === 'segment') barSegs.push(it)
    }
    flush()
    for (const segs of bars) {
      const flatBoxes = []
      const locs = [] // {item, segBoxIdx, flatIdx}
      for (const it of segs) {
        const boxes = (it.note || '').trim() ? it.note.trim().split(/\s+/) : []
        boxes.forEach((str, segBoxIdx) => { locs.push({ item: it, segBoxIdx, flatIdx: flatBoxes.length }); flatBoxes.push(str) })
      }
      for (const loc of locs) {
        if (parseNotes(flatBoxes[loc.flatIdx]).some((t) => t.type === 'note' && t.fermata)) {
          const add = suggestHoldForBar(flatBoxes, loc.flatIdx, timeSignature)
          if (!resolve.has(loc.item)) resolve.set(loc.item, {})
          resolve.get(loc.item)[loc.segBoxIdx] = add
        }
      }
    }
  }
  return resolve
}

// Effective hold (beats to ADD) for the fermata note at box `boxIdx` of segment `seg`: the stored
// value wins; otherwise the precomputed suggestion; 0 as a last resort.
function holdFor(seg, boxIdx, suggested) {
  const stored = storedHold(seg, boxIdx)
  if (stored != null) return stored
  const s = suggested && suggested.get(seg)
  return s && s[boxIdx] != null ? s[boxIdx] : 0
}

// Walk bars honouring repeat marks: play to a repeat-end ':‖', jump back to the last
// repeat-start '‖:' (or the song start), and play again — twice by default. With voltas,
// the 1st ending (volta 1) is played only on the 1st pass; on the 2nd pass its bars are
// skipped and the 2nd ending (volta 2) is played instead. Returns the bars in play order.
function expandRepeats(bars) {
  const out = []
  let i = 0
  let repStart = -1
  let pass = 1
  let guard = 0
  while (i < bars.length && guard++ < 100000) {
    const bar = bars[i]
    if (bar.repeatStart && i !== repStart) {
      repStart = i // entering a new repeated section from the front
      pass = 1
    }
    if (bar.volta && bar.volta !== pass) {
      i++ // this ending belongs to a different pass — skip it
      continue
    }
    out.push(bar)
    if (bar.repeatEnd && pass < 2) {
      pass++
      i = repStart >= 0 ? repStart : 0
      continue
    }
    i++
  }
  return out
}

// Flatten a song's content into [{ midi, beats, li, bi, si, syk }] (midi null = rest).
// li/bi = line and bar indices; si = segment index within the line (counts every
// segment item, matching SongSheet). syk = the syllable-slot index WITHIN the segment
// of the attack that sounds this note (undefined for rests / held-continuation notes)
// — this is what drives per-syllable follow-along highlight (B006). A slot counts every
// note box except brackets, so it lines up 1:1 with SongSheet's per-syllable spans and
// each NoteRow digit (a held '-' or a melisma keeps its slot but takes no new word).
// Repeat/volta marks are expanded so playback actually loops.
export function songToNotes(content) {
  const notes = songToNotesAt(content)
  // แก้เสียงสูงต่ำ — the octave that fits this song's tune in the singing range (see octaveFit above).
  // A part of a song (the editor's ฟังท่อน / ฟังบรรทัด) brings the WHOLE song's octave as `_octave`,
  // so a line never plays an octave away from how it sounds in the full song.
  const shift = typeof content._octave === 'number' ? content._octave : octaveFit(notes)
  if (shift) for (const n of notes) if (n.midi != null) n.midi += shift
  return notes
}
// the octave songToNotes gives this (whole, resolved) song — for playing a part of it at the same height
export function songOctave(content) {
  if (!content) return 0
  try { return octaveFit(songToNotesAt(content.lines ? content : { ...content, lines: resolveContent(content) })) } catch { return 0 }
}
function songToNotesAt(content) {
  const root = KEY_MIDI[content.key] ?? 60
  // Suggested holds for any fermata note without a stored value (old songs / freshly-added ^),
  // so playback still holds even before the note is opened in the editor (backward-compat).
  const holdResolve = buildFermataHolds(content.lines, content.timeSignature)
  // Chord symbol currently in force (B104): a lead-sheet chord holds until the next one,
  // so we carry the last non-empty segment.chord forward and stamp every note (rests too)
  // with it. Done HERE, before expandRepeats, so a repeated section replays with its chords
  // intact. Attached now → buildChordVoice can sound "exactly the chords the sheet shows".
  let curChord = ''
  // 1. group each line's notes into bars, tagging repeat/volta flags per bar
  const bars = []
  // ใบ v3/pleng#159 — raw melody lines (the editor's ฟังท่อน plays a stanza's own lines, not the resolved
  // song) may carry a { type: 'meter' } mark at a line start: from there on the notes count in that meter.
  // Resolved lines arrive already tagged `_ts` (and without the mark), so this only fills the gap.
  let markTs = ''
  ;(content.lines || []).forEach((line, li) => {
    for (const it of line) if (it && it.type === 'meter' && it.ts) markTs = String(it.ts).trim()
    // ใบ v3/pleng#95 — a ท่อน with its own key (resolveContent tags its lines `_key`) roots its
    // digits there: "1" of รับ 2 (A) sounds A while the rest of the C song keeps C. Its notes carry
    // `keyRoot` so the arranger's walking bass steps in THAT key too. Only a key that DIFFERS
    // from the song key is tagged: song 693 sets its ท่อน to A inside an A song, and tagging it
    // split (= re-struck) the chord at that ท่อน — an audible change for a key that changes
    // nothing. Untagged → no field at all → exactly the notes and chords it always produced.
    const ownRoot = line._key ? KEY_MIDI[line._key] : undefined
    const lineRoot = ownRoot ?? root
    const kr0 = ownRoot != null && ownRoot !== root ? { keyRoot: ownRoot } : null
    // ใบ v3/pleng#96 — a melody with its own meter (resolveContent tags `_ts`) stamps it on its notes
    // (`ts`), so the arranger can count ITS bars from where it starts. Untagged → no field at all.
    const lineTs = line._ts || (markTs && markTs !== content.timeSignature ? markTs : '')
    const kr = lineTs ? { ...kr0, ts: lineTs } : kr0
    let bi = 0
    let si = -1
    let bar = { notes: [], repeatStart: false, repeatEnd: false, volta: 0 }
    const flushBar = () => bars.push(bar)
    for (const item of line) {
      if (item.type === 'repeat-start') { bar.repeatStart = true; continue }
      if (item.type === 'repeat-end') { bar.repeatEnd = true; continue }
      if (item.type === 'volta') { bar.volta = item.num || 0; continue }
      if (item.type === 'bar') {
        flushBar()
        bi++
        bar = { notes: [], repeatStart: false, repeatEnd: false, volta: 0 }
        continue
      }
      if (item.type !== 'segment') continue
      si++
      if (item.chord) curChord = item.chord // carry-forward: chord holds until the next one
      if (!item.note) {
        // เนื้อล้วน (lyric-only · no notation): emit a SILENT slot so the karaoke follow-along still
        // ADVANCES through the words (P'Aim 14 ก.ค. "ตัว karaoke ไม่วิ่ง"). No pitch → no sound; its
        // length ≈ the line's word-count so the highlight paces readably, and li/si drive the per-line
        // highlight (onNote timeline walks every slot, midi-null included). Note-ful segments never hit
        // this branch, so normal songs are unchanged.
        // words live in `lyric` (v1) or the `syllables` array (v2); take whichever is present.
        const syls = Array.isArray(item.syllables) ? item.syllables : []
        const words = String(item.lyric || '').trim() || syls.join(' ').trim()
        if (words) {
          // pace ≈ syllable count when known (≈1 beat/syllable), else estimate from text length.
          const units = syls.length || Math.round((words.match(/[฀-๿a-zA-Z0-9]/g) || []).length / 3)
          bar.notes.push({ midi: null, beats: Math.max(2, Math.min(24, units || 2)), li, bi, si, chord: curChord, ...kr })
        }
        continue
      }
      const bn = bar.notes
      // syllable-slot index within this segment: every note box (a note, a rest, or a
      // '-' extension) advances it; brackets don't. This matches syllableSlots() so the
      // slot a played attack carries points at the same per-syllable span in SongSheet.
      let slot = -1
      // map each NOTE token back to its whitespace-box index so a fermata note reads the
      // hold the editor stored under that box (holds keys = box indices).
      const boxIdxByNote = noteBoxIndices(item.note)
      let noteOrd = -1
      for (const g of groupNotes(parseNotes(item.note))) {
        const f = g.group === 'triplet' ? 2 / 3 : 1
        let prevMidi = null // last pitched note in THIS group (for slur-over-same-pitch)
        for (const t of g.tokens) {
          if (t.type === 'note') {
            slot++
            noteOrd++
            // fermata hold (absolute beats), added ONCE to this note's duration (not per box)
            const hold = t.fermata ? holdFor(item, boxIdxByNote[noteOrd], holdResolve) : 0
            if (t.pitch === '0') {
              bn.push({ midi: null, beats: tokenBeats(t, f) + hold, fermata: !!t.fermata, li, bi, si, chord: curChord, ...kr }) // rest: no syllable, chord rings on
              prevMidi = null
            } else {
              let midi = lineRoot + MAJOR_SCALE[Number(t.pitch) - 1] + (t.high - t.low) * 12
              if (t.accidental === '#') midi += 1
              if (t.accidental === 'b') midi -= 1
              // natural (n) = no shift — the digit's diatonic pitch
              const last = bn[bn.length - 1]
              // A slur arc over two notes of the SAME pitch is a tie: hold the note,
              // do NOT re-attack the later one, but keep counting its beats. A slur
              // over DIFFERENT pitches (เอื้อน) still plays every note. (bug 015)
              // Explicit ~ ties are merged after flatten (mergeTies) so they work
              // ACROSS bar lines too, not just within one bar.
              const slurTie = g.group === 'slur' && prevMidi === midi && last && last.midi === midi
              if (slurTie) {
                last.beats += tokenBeats(t, f) + hold // melisma: this slot holds no new word
              } else {
                // an attack: carry its slot so the highlight lands on this syllable
                bn.push({ midi, beats: tokenBeats(t, f) + hold, fermata: !!t.fermata, tieOpen: !!t.tieStart, tieEnd: !!t.tieEnd, li, bi, si, syk: slot, chord: curChord, ...kr })
              }
              prevMidi = midi
            }
          } else if (t.type === 'ext') {
            slot++ // a '-' box holds the previous syllable — its own (blank) slot
            // A '-' is part of the SAME note: it just adds its own written beat. The fermata
            // hold is added ONCE at the note (above), not scaled per box — so `1^ -` = written 2
            // + hold, and the hold no longer weakens as the note runs longer.
            const last = bn[bn.length - 1]
            if (last) {
              // ใบ v3/pleng#157 — a chord written over a '-' (e.g. Em on "2", A7 on "- -") changes the
              // harmony while the tune note just rings on. The note stays ONE melody attack; it only
              // remembers WHERE inside itself the chord changes, so buildChordVoice can start A7 there.
              if (curChord && curChord !== chordAtEnd(last)) addChordStep(last, last.beats, curChord)
              last.beats += 1 * f
            }
          }
        }
      }
    }
    flushBar()
  })
  // 2. expand repeats into play order, 3. flatten to a note list, 4. merge ties
  const notes = []
  for (const bar of expandRepeats(bars)) for (const n of bar.notes) notes.push(n)
  return mergeTies(notes)
}

// ใบ v3/pleng#157 — chord changes INSIDE one held melody note. `chordSteps` = [{ at, chord }],
// `at` = beats from the note's start. Only notes that hold across a chord change carry it, so every
// other song's note list is exactly what it was.
function chordAtEnd(n) {
  const st = n.chordSteps
  return st && st.length ? st[st.length - 1].chord : n.chord
}
function addChordStep(n, at, chord) {
  if (at <= 0) { n.chord = chord; return }
  ;(n.chordSteps ||= []).push({ at, chord })
}

// Merge explicit ties (~) in final play order: a note flagged tieEnd whose pitch
// matches the immediately-preceding note left open (tieOpen) is a HELD continuation —
// fold its beats into that note and drop it, so the pitch rings on instead of being
// re-attacked. Works across bar lines and repeats (fixes tie replaying its own note).
function mergeTies(notes) {
  const out = []
  for (const n of notes) {
    const prev = out[out.length - 1]
    if (n.tieEnd && prev && prev.midi != null && prev.midi === n.midi && prev.tieOpen) {
      // ใบ#157 — keep the chord changes of the tied-on note (shifted to where it starts inside prev)
      if (n.chord && n.chord !== chordAtEnd(prev)) addChordStep(prev, prev.beats, n.chord)
      for (const st of n.chordSteps || []) addChordStep(prev, prev.beats + st.at, st.chord)
      prev.beats += n.beats
      prev.tieOpen = n.tieOpen // let a chain of ties keep extending
    } else {
      out.push(n)
    }
  }
  return out
}

export function stopPlayback() {
  stopFlag.stopped = true
  liveOscs = []
  if (activeSampler) { activeSampler.releaseAll(); activeSampler = null }
  if (activeEnsemble.length) { activeEnsemble.forEach((w) => { try { w?.releaseAll() } catch { /* already stopped */ } }); activeEnsemble = [] }
}

// Schedule ONE melody note (triangle oscillator + attack/hold/release gain envelope)
// on any Web Audio context — realtime (playSong) OR OfflineAudioContext (MP3 export).
// Extracted so the downloaded file uses the exact same synth as the "ฟัง" button and
// therefore sounds identical; changing this changes both at once (that's the point).
//   context     : AudioContext | OfflineAudioContext
//   destination : node to connect into (usually context.destination)
//   midi        : MIDI note number (base pitch, before transpose)
//   startT      : context-time (seconds) when the note begins
//   soundDur    : audible length in seconds (already trimmed by the caller)
//   detuneCents : live transpose, 100 cents = 1 semitone (rides on detune so a
//                 realtime key change re-tunes without rescheduling)
//   peak        : envelope peak gain — melody = 0.35 (default); the chord pad passes a
//                 smaller value (0.12) so it stays under the melody (B104 §Voicing)
//   attack      : ramp-up seconds — the chord pad uses a longer attack so it "คลอ"
//                 (swells softly) instead of "ตอก" (strikes)
// Returns the oscillator so the realtime caller can track it (stop / re-tune).
export function scheduleNote(context, destination, midi, startT, soundDur, detuneCents = 0, peak = 0.35, attack = 0.015, decayTo = null) {
  const osc = context.createOscillator()
  const gain = context.createGain()
  osc.type = 'triangle'
  osc.frequency.value = 440 * 2 ** ((midi - 69) / 12)
  osc.detune.value = detuneCents
  // Envelope: 0 → peak (attack) → [decay to peak·decayTo] → hold → 0 (release). decayTo
  // (B107 §4a) lets a chord "ยุบ" slightly after the swell so the melody sits on top instead
  // of a flat wall of sound. The release always ramps from the REAL sustain level (never a
  // hard jump to 0) so there's no click — the same anti-pop shape B104 shipped.
  const REL = 0.05
  const relStart = Math.max(startT + attack, startT + soundDur - REL)
  let sustain = peak
  gain.gain.setValueAtTime(0, startT)
  gain.gain.linearRampToValueAtTime(peak, startT + attack)
  if (decayTo != null) {
    sustain = peak * decayTo
    gain.gain.linearRampToValueAtTime(sustain, Math.min(relStart, startT + attack + 0.25))
  }
  gain.gain.setValueAtTime(sustain, relStart)
  gain.gain.linearRampToValueAtTime(0, startT + soundDur)
  osc.connect(gain).connect(destination)
  osc.start(startT)
  osc.stop(startT + soundDur + 0.01)
  return osc
}

// ---------- B104/B107: chord accompaniment (the "left hand") ----------
// Voice-leading window for the upper voices (B107 §4b). Upper chord tones live in C3..G4
// (MIDI 48-67): low enough to sit UNDER a typical melody, high enough to sound like a hand
// rather than mud. The bass root sits below, in its own low register.
const UP_LO = 48
const UP_HI = 67

// Place a pitch-class into the upper window at the octave NEAREST a target pitch — the core
// of voice-leading: the next chord's tones move as little as possible from the last chord's,
// so the pad glides (common tones held, others step) instead of the whole block jumping.
function nearestOctave(pc, target) {
  let best = UP_LO + (((pc - UP_LO) % 12) + 12) % 12
  for (let x = best; x <= UP_HI; x += 12) if (Math.abs(x - target) < Math.abs(best - target)) best = x
  return best
}

// Voice ONE chord symbol with VOICE-LEADING (B107 §2, replaces B104's fixed block triad):
//   - bass  = the root in a low register (E2..D#3), a clear foundation of its own
//   - up[]  = the 3rd/5th(/7th…) — NO doubled root (the bass already owns it, so the pad is
//             thinner and clearer) — each placed at the octave nearest the PREVIOUS chord's
//             upper voices (prevUp). This keeps the accompaniment out of the melody's range
//             and moving smoothly, the two things that made B104's block voicing sound "muddy
//             / too loud / jumping" (proven by ear in the B106 demo).
//   → { bass, up:[…] }  ·  { bass:null, up:[] } for a blank/unparseable chord (→ silence)
// prevUp = the previous chord's up[] (null on the first chord → anchor mid-window).
export function chordVoicing(chordStr, prevUp = null) {
  const p = parseChord(chordStr || '')
  if (!p) return { bass: null, up: [] }
  // upper pitch-classes = the chord tones ABOVE the root (drop interval 0); trim to 3 so a
  // 9th/7th chord stays a light 3-voice pad on top of the bass (≤ 4 notes total).
  const pcs = chordToIntervals(p.suffix).slice(1, 4).map((iv) => (p.rootIndex + iv) % 12)
  const anchor = prevUp && prevUp.length ? prevUp.reduce((a, b) => a + b, 0) / prevUp.length : 58
  const up = pcs.map((pc) => nearestOctave(pc, anchor)).sort((a, b) => a - b)
  // bass = the chord ROOT in its low register E2..D#3 (40-51). Slash chord ("G/B") also exposes
  // `slashBass` (the printed bass note, e.g. B): P'Aim 14 ก.ค. wants the ROOT struck FIRST when the
  // chord changes, THEN the bass moves to the slash note — so the bass mode plays root → slashBass,
  // not the slash note the whole time. Only the printed bass note is used → safe (what the sheet says).
  const lowReg = (pc) => 40 + (((pc - 4) % 12) + 12) % 12
  const bass = lowReg(p.rootIndex)
  const slashBass = p.bassIndex >= 0 && p.bassIndex !== p.rootIndex ? lowReg(p.bassIndex) : null
  return { bass, up, slashBass }
}

// The one rule for the 3 sound modes (B104), shared by live play and MP3 export so they
// can never disagree: 'melody' = tune only, 'chords' = pad only, 'both' = together.
//   → { melody:boolean, chords:boolean }
export function voiceFlags(voices) {
  return { melody: voices !== 'chords', chords: voices === 'chords' || voices === 'both' }
}

// Collapse a note list (from songToNotes/buildPlayNotes, each carrying its `chord`) into
// chord EVENTS timed to the melody: a run of consecutive notes under the same chord becomes
// one held block. startBeat/beats are cumulative beats over the SAME list playSong walks, so
// a chord changes exactly where its symbol changes on the sheet and stays in sync with the
// melody (and, since it runs on the post-expandRepeats list, repeats replay their chords).
//   → [{ midiSet:[…], startBeat, beats }]  (events with an empty voicing are dropped)
export function buildChordVoice(notes) {
  const events = []
  let beat = 0
  let cur = null // { chord, startBeat, beats } — the chord currently sounding
  for (const n of notes || []) {
    // ใบ#157 — a held note that crosses a chord change is walked in pieces, one per chord
    const pieces = n.chordSteps?.length ? splitByChord(n) : [n]
    for (const p of pieces) {
      const c = p.chord || ''
      // ใบ v3/pleng#95 — a ท่อน in its own key starts a fresh chord event even when the symbol
      // carries over, so the walking bass switches key exactly at the ท่อน. Songs with no ท่อน key
      // have no `keyRoot` anywhere (undefined === undefined) → events split exactly as before.
      // ใบ#96 — likewise a change of melody meter (`ts`) starts a fresh event, so a chord never straddles
      // two meters (each event is phased in its own bars by the arranger)
      if (c && (!cur || cur.chord !== c || cur.keyRoot !== p.keyRoot || cur.ts !== p.ts)) {
        if (cur) events.push(cur)
        cur = { chord: c, startBeat: beat, beats: 0 } // a new chord starts here
        if (p.keyRoot != null) cur.keyRoot = p.keyRoot
        if (p.ts) cur.ts = p.ts
      }
      if (cur) cur.beats += p.beats // extend the held chord across this note (incl. blank-chord notes)
      beat += p.beats
    }
  }
  if (cur) events.push(cur)
  // Voice-lead across events (B107): carry each chord's upper voices into the next so the pad
  // glides. midiSet = [bass, ...up] keeps the scheduler's interface unchanged; bass/up are also
  // exposed so a caller can gain them separately (bass a touch louder = a firmer foundation).
  const out = []
  let prevUp = null
  for (const e of events) {
    const v = chordVoicing(e.chord, prevUp)
    if (v.bass == null) continue // blank/unparseable chord → no block (and don't reset prevUp)
    prevUp = v.up
    // carry the chord SYMBOL too (root/quality) so the arranger's harmony-aware passes (sus resolve,
    // richer fills) can reason about it — the voiced pitches alone don't say "this is a plain triad".
    const ev = { chord: e.chord, bass: v.bass, up: v.up, slashBass: v.slashBass, midiSet: [v.bass, ...v.up], startBeat: e.startBeat, beats: e.beats }
    if (e.keyRoot != null) ev.keyRoot = e.keyRoot // ใบ#95 — this ท่อน's own key, for the walking bass
    if (e.ts) ev.ts = e.ts // ใบ#96 — this melody's own meter, for the bar-locked comp/bass
    out.push(ev)
  }
  return out
}

// ใบ#157 — cut one held note into { chord, beats, keyRoot, ts } pieces at its chord changes
function splitByChord(n) {
  const out = []
  let chord = n.chord
  let from = 0
  for (const st of n.chordSteps) {
    if (st.at > from) out.push({ chord, beats: st.at - from, keyRoot: n.keyRoot, ts: n.ts })
    chord = st.chord
    from = Math.max(from, st.at)
  }
  out.push({ chord, beats: n.beats - from, keyRoot: n.keyRoot, ts: n.ts })
  return out
}

// Chord accompaniment bus (B107 §1 — the "chords too loud" fix). All chord voices route
// through ONE gain → low-pass → compressor before the destination, instead of hitting it
// raw: the low-pass rolls off the triangle's harsh upper harmonics ("หึ่ง"), the compressor
// tames peaks when voices align, and the single gain is the master "chord level" knob. Net
// effect: the pad sits ~-9 dB under the melody and stops masking it. Returns the input gain
// node — connect every chord voice into it. Works on realtime AND OfflineAudioContext.
export function makeChordBus(context, destination, level = 1) {
  const g = context.createGain()
  g.gain.value = level
  const lp = context.createBiquadFilter()
  lp.type = 'lowpass'
  lp.frequency.value = 1900
  lp.Q.value = 0.7
  const comp = context.createDynamicsCompressor()
  comp.threshold.value = -20
  comp.knee.value = 14
  comp.ratio.value = 3
  comp.attack.value = 0.02
  comp.release.value = 0.18
  g.connect(lp).connect(comp).connect(destination)
  return g
}

// ---------- ใบ v3/pleng#135: the listener's two volume knobs + a limiter at the very end ----------
// Every voice of playSong now reaches the speaker through one of TWO gains — the melody's or the
// chords' — that the volume panel moves while the song plays (lib/volume.js: 100% = today's level).
// They sit BEFORE the reverb, so the room's tail grows and shrinks with the voice that feeds it.
// After everything, one limiter guards the output: before this change the melody went straight to the
// speaker with nothing in the way (the chord bus above already had its own compressor), and a louder
// melody with chords on top would clip.
// `mixLevels` is the current setting (gain multipliers); `mixNodes` the gains of the play now sounding.
let mixLevels = { melody: 1, chord: 1 }
let mixNodes = null
// The limiter is three steps, each measured on an OfflineAudioContext with a dense chord + melody hit:
//   1. a compressor that only works above -1.5 dBFS, hard (ratio 20) and fast (2 ms) — the loudness;
//   2. a trim that cancels the compressor's AUTOMATIC makeup gain. Web Audio adds (1/fullRangeGain)^0.6 to
//      everything (spec; measured 1.1034 = +0.86 dB here), which on its own made today's 100% louder;
//   3. a soft clipper for what the compressor's attack lets through: straight up to 0.9, then a smooth
//      bend that never passes 1.0 — a rounded top instead of the hard flat cut that sounds like แตก.
// Measured peaks: 100% = 0.915 before → 0.866 (only peaks above ~0.84 are touched); 200% = 1.83 with
// nothing (hard clipping) → 1.11 with the compressor alone → 0.976 with all three.
// ใบ v3/pleng#150 — louder. พี่เปา 4 พ.ย. 2569: with the speaker at the same volume this site played
// quieter than other websites. Measured on an OfflineAudioContext (3 published songs, piano บรรเลง,
// melody + chords, the graph below): peaks only 0.34–0.45 (−9 to −7 dBFS) and a gated RMS of −24 to −23
// dBFS, ~8 dB under what web music usually plays at. OUTPUT_LIFT is one fixed gain AHEAD of the limiter,
// so every voice and every play path through here (ฝึกร้อง · the editor · เดี่ยว · เต็มวง · each
// instrument) gets the same +6 dB; the limiter then catches the few peaks the lift pushes near full scale.
// After (with CHORD_LIFT): peaks 0.68–0.86, RMS −18 to −17 dBFS; both panel sliders at 200% still peak
// ≤ 0.97 — nothing past 1.0. The volume panel's 100% is this new level.
export const OUTPUT_LIFT = 2
const LIMIT_THRESHOLD_DB = -1.5
const LIMIT_RATIO = 20
const CLIP_KNEE = 0.9
let clipCurve = null
function softClipCurve() {
  if (clipCurve) return clipCurve
  const n = 4097
  clipCurve = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1
    const a = Math.abs(x)
    clipCurve[i] = a <= CLIP_KNEE ? x : Math.sign(x) * (CLIP_KNEE + (1 - CLIP_KNEE) * Math.tanh((a - CLIP_KNEE) / (1 - CLIP_KNEE)))
  }
  return clipCurve
}
// returns the stage's INPUT node (the lift); its output is connected to `destination`
export function makeOutputLimiter(context, destination) {
  const lift = context.createGain()
  lift.gain.value = OUTPUT_LIFT
  const lim = context.createDynamicsCompressor()
  lim.threshold.value = LIMIT_THRESHOLD_DB
  lim.knee.value = 0
  lim.ratio.value = LIMIT_RATIO
  lim.attack.value = 0.002
  lim.release.value = 0.12
  const fullRangeDb = LIMIT_THRESHOLD_DB - LIMIT_THRESHOLD_DB / LIMIT_RATIO // what a full-scale input comes out at
  const trim = context.createGain()
  trim.gain.value = Math.pow(Math.pow(10, fullRangeDb / 20), 0.6) // = 1 / the compressor's makeup gain
  const clip = context.createWaveShaper()
  clip.curve = softClipCurve()
  clip.oversample = '4x'
  lift.connect(lim)
  lim.connect(trim)
  trim.connect(clip)
  clip.connect(destination)
  return lift
}
// ใบ#150 — the left hand (chords + bass) a touch louder: +3 dB, on top of the chord knob so the panel's
// numbers keep their meaning. Measured the same way as OUTPUT_LIFT, the chords sat 9–10 dB under the
// melody (RMS −33 vs −24 dBFS; peaks 0.13–0.16 vs 0.30–0.38); after the lift they measure 5.5–6.5 dB under, so the
// tune always leads. Keep CHORD_LIFT well under that gap (a test holds it to ≤ +4 dB).
export const CHORD_LIFT = Math.SQRT2
function makeMixNodes(context, destination) {
  const melody = context.createGain()
  const chord = context.createGain()
  const chordLift = context.createGain()
  melody.gain.value = mixLevels.melody
  chord.gain.value = mixLevels.chord
  chordLift.gain.value = CHORD_LIFT
  melody.connect(destination)
  chord.connect(chordLift)
  chordLift.connect(destination)
  return { melody, chord }
}
// Set the two levels (gain multipliers, 1 = today). Takes effect at once on a song that is playing —
// a short glide, not a jump, so a slider being dragged never clicks — and on every later play.
export function setMixLevels({ melody, chord } = {}) {
  if (Number.isFinite(melody)) mixLevels = { ...mixLevels, melody }
  if (Number.isFinite(chord)) mixLevels = { ...mixLevels, chord }
  if (!mixNodes || !ctx) return
  const t = ctx.currentTime
  mixNodes.melody.gain.setTargetAtTime(mixLevels.melody, t, 0.03)
  mixNodes.chord.gain.setTargetAtTime(mixLevels.chord, t, 0.03)
}
export const getMixLevels = () => ({ ...mixLevels })
// follow the volume panel (lib/volume.js publishes whatever setting wins: the listener's, else the site's)
onLevels(setMixLevels)

// ---------- B107 P2 · LAYER 4: reverb (church space) ----------
// Reverb presets — the "how much room" knob P'Aim tunes by ear (§11.3). seconds = tail length,
// decay = how fast it fades, wet = how much reverb vs dry. Worship wants "in the room", not blur.
export const REVERB = {
  none: null,
  room: { seconds: 1.1, decay: 3.2, wet: 0.18 },
  church: { seconds: 2.4, decay: 2.2, wet: 0.28 },
  hall: { seconds: 3.2, decay: 1.8, wet: 0.34 },
}

// Build a stereo impulse response by SYNTHESIS (decaying noise) — no IR file to fetch, works
// identically on realtime and OfflineAudioContext. Seeded (mulberry32) so the MP3 export (P3)
// renders the exact same tail as live. Two lightly-decorrelated channels give a natural stereo
// bloom. duration/decay set the space size.
function synthIR(context, seconds, decay) {
  const rng = mulberry32(0x1e7 ^ Math.round(seconds * 1000))
  const len = Math.max(1, Math.floor(context.sampleRate * seconds))
  const buf = context.createBuffer(2, len, context.sampleRate)
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch)
    for (let i = 0; i < len; i++) d[i] = (rng() * 2 - 1) * Math.pow(1 - i / len, decay)
  }
  return buf
}

// A wet/dry reverb bus: everything connected to `.input` reaches `destination` both dry and
// through a convolver (the wet tail). Returns { input } — route melody/chords/sampler into it.
// Works on realtime AND OfflineAudioContext (MP3), so live and download share the same space.
export function makeReverbBus(context, destination, { seconds, decay, wet }) {
  const input = context.createGain()
  const dry = context.createGain()
  const wetGain = context.createGain()
  wetGain.gain.value = wet
  dry.gain.value = 1 - wet * 0.5 // keep the direct sound present; wet only adds tail
  const conv = context.createConvolver()
  conv.buffer = synthIR(context, seconds, decay)
  input.connect(dry).connect(destination)
  input.connect(conv).connect(wetGain).connect(destination)
  return { input }
}

// Group section occurrences by label → the "selection tags" (B043 §1). The timeline
// has every occurrence (รับ twice); a tag is one entry per distinct label, carrying all
// its ranges. Selecting the tag "รับ" lights every range that shares that label.
//   sections : [{ name, fromLi, toLi }, …]  (one per occurrence, in song order)
//   → [{ name, ranges:[{fromLi,toLi}, …] }]  (grouped, first-seen order)
export function sectionTags(sections) {
  const by = new Map()
  for (const s of sections || []) {
    if (!by.has(s.name)) by.set(s.name, { name: s.name, ranges: [] })
    by.get(s.name).ranges.push({ fromLi: s.fromLi, toLi: s.toLi })
  }
  return [...by.values()]
}

// Build the play order from the section occurrences + the set of selected labels
// (B043 §3b · decision D = song order + seam collapse). Returns undefined when nothing
// is selected → the caller plays the whole song (behaviour identical to no order at all).
//   - keep every occurrence whose label is selected, in song order
//   - collapse a run of the SAME label back-to-back into one range
//   - collapse the loop seam: if the first and last kept ranges share a label, drop the
//     first so a loop reads {ร้อง2 → รับ} not {รับ → ร้อง2 → รับ}
export function effectiveOrder(sections, selectedNames) {
  if (!selectedNames || !selectedNames.size) return undefined
  const picked = (sections || []).filter((s) => selectedNames.has(s.name))
  const collapsed = picked.filter((s, i) => i === 0 || s.name !== picked[i - 1].name)
  if (collapsed.length > 1 && collapsed[0].name === collapsed[collapsed.length - 1].name) collapsed.shift()
  return collapsed.map((s) => ({ name: s.name, fromLi: s.fromLi, toLi: s.toLi }))
}

// The exact note list a play will use — the SSOT the viewer shares with playSong so the
// progress dot, markers, scrub and ⏮/⏭ all measure against the same sequence.
//   order : [{fromLi,toLi}, …] — concatenate each range's notes in order (B043 selection)
//   range : {fromLi,toLi}      — a single section (legacy play-by-section)
//   neither → the whole song
export function buildPlayNotes(content, { order, range } = {}) {
  const all = songToNotes(content)
  if (order && order.length) return order.flatMap((r) => all.filter((n) => n.li >= r.fromLi && n.li <= r.toLi))
  if (range) return all.filter((n) => n.li >= range.fromLi && n.li <= range.toLi)
  return all
}

// ใบ v3/pleng#98 (+#96) — the ensemble's metric accent on the song's OWN bars: its meter (it used to
// assume a 4-beat bar for every song, 3/4 included) and its own bar lines (a pickup or a stretched bar no
// longer shifts every later bar). `plain` is the old fixed-4 accent: a 4/4 song whose bars all sit on the
// beat-0 grid gets exactly it. Returns beat → gain factor (1 downbeat · 0.9 secondary · 0.8 beat · 0.72 off).
export function ensembleAccent(notes, songTs, plain) {
  const runs = meterRuns(notes, songTs)
  return (pb) => {
    const r = runAt(runs, pb)
    if (!r || (r.barBeats === 4 && !shiftOf(r) && !r.ts)) return plain(pb)
    const L = r.barBeats
    const mid = mediumOf(r.ts || songTs, L)
    const p = (((pb - shiftOf(r)) % L) + L) % L
    if (p < 0.01 || L - p < 0.01) return 1
    if (mid != null && Math.abs(p - mid) < 0.01) return 0.9
    return Math.abs(p - Math.round(p)) < 0.01 ? 0.8 : 0.72
  }
}

// Change the transpose live — e.g. when the user picks a new key while the melody
// is playing. Notes already sounding finish in the old key; every note not yet
// started is re-tuned to the new key exactly at its onset, so the switch is
// seamless. Semitones are applied via each oscillator's detune (100 cents = 1
// semitone), leaving the base pitch (original key) untouched.
export function setTranspose(semitones) {
  liveTranspose = semitones
  if (!ctx) return
  const cents = semitones * 100
  const now = ctx.currentTime
  for (const o of liveOscs) {
    if (o.startTime > now) {
      try {
        o.osc.detune.cancelScheduledValues(o.startTime)
        o.osc.detune.setValueAtTime(cents, o.startTime)
      } catch { /* osc already finished */ }
    }
  }
}

// ---------- karaoke follow-along: ONE clock, the sound's own (issue #10) ----------
// Every note is scheduled against the audio clock (ctx.currentTime), so the highlight reads that
// SAME clock — never the wall clock. Two clocks means two answers to "where are we now", and the
// listener hears one of them; a wall-clock walker therefore lights a word the sound isn't on.
// Reading ctx.currentTime also removes the hand-copied lead-in offset: we measure from `t0`, the
// very variable each note's start time is built from, so the lead-in cancels itself out.
//   notes  : this pass's note list (also the SSOT for the viewer's dot/scrub)
//   t0     : context-time of beat 0 · tEnd: context-time this pass ends · spb: seconds per beat
//   onTick : called with the note index that is sounding, only when it changes
//   → true = stopped early (the caller silences its voices) · false = the pass played out
async function followNotes(notes, { t0, tEnd, spb, shouldStop, onTick, onProgress }) {
  let cum = 0
  const noteEnds = notes.map((n) => (cum += n.beats * spb)) // seconds after t0, per note
  const total = Math.max(0, tEnd - t0)
  let noteIdx = -1
  while (ctx.currentTime < tEnd) {
    if (shouldStop()) return true
    const elapsed = ctx.currentTime - t0
    // A play is scheduled a moment AHEAD of now, so the first tick happens before beat 0. Nothing
    // is sounding yet, so nothing is lit yet — light the first word when it is actually sung.
    if (elapsed >= 0) {
      let idx = noteIdx < 0 ? 0 : noteIdx
      while (idx < notes.length - 1 && elapsed >= noteEnds[idx]) idx++
      if (idx !== noteIdx) {
        noteIdx = idx
        onTick(idx)
      }
    }
    onProgress?.(Math.min(Math.max(0, elapsed), total) * 1000, total * 1000)
    await nextHighlightStep()
  }
  return false
}

// One step of the follow-along: the next animation frame, or 100 ms — whichever lands first.
// The frame gives per-syllable precision while the page is on screen; the timer is the safety
// net for a hidden tab, where the browser stops delivering frames altogether and the pass would
// otherwise never reach its end (วนซ้ำ would stall). A late step is harmless now: followNotes
// re-reads the audio clock, so it resumes at the note that is sounding, not the next one in line.
function nextHighlightStep() {
  return new Promise((resolve) => {
    let done = false
    const fire = () => { if (!done) { done = true; resolve() } }
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(fire)
    setTimeout(fire, 100)
  })
}

// Play the melody; resolves when done or stopped. Returns false when the device
// blocks audio (e.g. iOS with the silent switch on / autoplay policy).
export async function playSong(content, { bpm = 80, loop = false, onProgress, onNote, range, order, transpose = 0, startIndex = 0, voices = 'melody', chordGain = 0.055, instrument = 'synth', onInstrumentPending, arranger = true, songId, arrangeCfg = {} } = {}) {
  ctx = ctx || new (window.AudioContext || window.webkitAudioContext)()
  // iOS unlock: play a 1-sample silent buffer synchronously inside the user gesture
  try {
    const b = ctx.createBuffer(1, 1, 22050)
    const src = ctx.createBufferSource()
    src.buffer = b
    src.connect(ctx.destination)
    src.start(0)
  } catch { /* not fatal */ }
  await ctx.resume()
  if (ctx.state !== 'running') return false
  stopFlag = { stopped: false }
  const myFlag = stopFlag
  const myToken = ++playToken // newer switch during our load → we're stale, abort before scheduling
  liveTranspose = transpose // starting key offset; setTranspose() updates it live
  // B107: choose the sound. A real instrument plays only once its samples are fully loaded
  // (P'Aim: wait-then-play with a progress bar, like the MP3 download — NOT a synth stand-in
  // during the wait). If it's not loaded yet, WAIT for the download here (reporting progress),
  // then play on the real instrument. The synth is used ONLY when the load FAILS, so playback
  // can never hard-fail. The ctx is already resumed (above) inside the user gesture, so
  // scheduling after this await still starts audio on iOS. A pause during the wait sets the
  // stop flag, which we honour right after the load resolves.
  // Play notes up front so a SILENT sheet can skip the heavy sampler load. A lyric-only song
  // (เนื้อล้วน) has no pitched notes → nothing to sound; fetching a ~12MB instrument just to play
  // silence wastes bandwidth and can stall on a slow decode, yet the karaoke follow-along still needs
  // to run. So we load an instrument ONLY when there's something to play; the highlight timeline
  // (below) walks these notes regardless. (buildPlayNotes = the SSOT the viewer's dot/scrub also use.)
  const fullNotes = buildPlayNotes(content, { order, range })
  if (!fullNotes.length) return true
  const hasPitched = fullNotes.some((n) => n.midi != null)
  let sampler = null
  if (isSampledInstrument(instrument) && hasPitched) {
    sampler = getReadyInstrument(instrument, ctx)
    if (!sampler) {
      onInstrumentPending?.({ loading: true, progress: 0 })
      try {
        sampler = await loadInstrument(instrument, ctx, { onProgress: (p) => onInstrumentPending?.({ loading: true, progress: p }) })
      } catch { sampler = null } // load failed → fall back to the synth (no hard-fail)
      onInstrumentPending?.({ loading: false, progress: 1 })
      // cancelled (พัก) OR a newer switch started while we loaded → abort before scheduling.
      if (myFlag.stopped || myToken !== playToken) return true
    } else {
      onInstrumentPending?.({ loading: false, progress: 1 })
    }
  }
  if (myToken !== playToken) return true // a newer play superseded us (even with no load wait)
  activeSampler = sampler // so stopPlayback() can silence the sampler's voices
  // fullNotes (computed above) is the FULL ordered LOOP UNIT (the "เลือกท่อน"/order — what วนซ้ำ repeats).
  // resume / seek (US-A01 "เล่นต่อ" · tap a word · scrub the bar): startIndex = where THIS play
  // begins. It offsets ONLY the first pass — so when วนซ้ำ is on, the loop returns to the order's
  // START (the defined ท่อน), never to the seek/resume point (fix: click = seek, not a new loop).
  const seekFrom = startIndex > 0 ? Math.min(startIndex, fullNotes.length - 1) : 0
  const spb = 60 / bpm // seconds per beat
  // B104: which voices sound. 'melody' = as before, 'chords' = pad only, 'both' = together.
  // The chord events time against the SAME per-pass notes, so the pad lines up with the melody
  // and the follow-along highlight still runs off those notes even in chords-only mode.
  const { melody: wantMelody, chords: wantChords } = voiceFlags(voices)
  // B107 P2 §5 LAYER 4 — reverb (church space): one wet/dry bus everything flows into. `busIn`
  // is the reverb input, or context.destination when reverb is off/none. Both the synth and the
  // sampler route through it, so live playback (and later the MP3) share the same room. Built
  // once per play; the sampler is re-pointed at it via setDestination.
  // ใบ#135 — the reverb now feeds the output limiter instead of the speaker directly, and each voice
  // enters through its own volume gain (melVol / chordVol) ahead of the reverb.
  const reverbCfg = REVERB[arrangeCfg.reverb]
  const out = makeOutputLimiter(ctx, ctx.destination)
  const fx = reverbCfg ? makeReverbBus(ctx, out, reverbCfg) : null
  const busIn = fx ? fx.input : out
  mixNodes = makeMixNodes(ctx, busIn)
  const { melody: melVol, chord: chordVol } = mixNodes
  const wantPan = !!arrangeCfg.pan
  // route the real instrument through reverb — its melody voice and its chord voice each through their own
  // volume (sampler.js plays the chords on a twin of the instrument so the two can be set apart)
  if (sampler) sampler.setDestinations(melVol, chordVol)
  // B107 §1: one bus (gain → low-pass → compressor) for all SYNTH chord voices so the pad sits
  // under the melody instead of masking it. Not needed for the sampler (recorded piano isn't
  // harsh, and per-note velocity already sets the balance). Built once; reused across passes.
  const chordBus = (wantChords && !sampler) ? makeChordBus(ctx, chordVol) : null

  let pass = 0 // loop pass index → humanize seed, so pass 0/1 differ but repeat (§R2.5)
  do {
    // pass 0 begins at the seek/resume point; every loop pass after it replays the WHOLE order
    // from note 0 — so วนซ้ำ loops the defined ท่อน, not the click/seek point.
    const from = pass === 0 ? seekFrom : 0
    const notes = from > 0 ? fullNotes.slice(from) : fullNotes
    const chordEvents = wantChords ? buildChordVoice(notes) : []
    const totalBeats = notes.reduce((s, n) => s + n.beats, 0)
    const t0 = ctx.currentTime + 0.08
    const t = t0 + totalBeats * spb // when the last note ends (for the wait loop below)
    const endTimes = []
    liveOscs = [] // reset per pass so a mid-play key change re-tunes this pass's notes
    // B107 P2: the arranger turns the sheet into a flat PerfEvent[] (melody + voiced chord
    // hits, with humanize gain/timeShift when on). One pure function feeds both live play and
    // MP3 export, so they can't drift. arranger:false = "ลูกเล่นปิด" → notes exactly as printed.
    // §4B: pick the idiomatic module from the chosen instrument (keyboard/bowed/plucked) unless a
    // preset already named one. So a solo violin uses bowed voicing+patterns, nylon uses plucked,
    // etc. — the same arranger core, an instrument-shaped surface.
    const module = arrangeCfg.module || moduleForInstrument(instrument)
    // Real ท่อน ranges (beats) so rubato/section/density work on the ACTUAL song (golden-piano §3).
    // resolveSections resolves v2 content when needed AND falls back to melody-shape phrases for the
    // ~400 unlabelled songs — so `sections` is never empty and rubato breathes per phrase, not just
    // at the song's final note.
    const sections = resolveSections(content, notes)
    const perf = arrange(notes, chordEvents, { arranger, voices, chordGain, ...arrangeCfg, module }, { songId, pass, timeSignature: content.timeSignature, keyRoot: KEY_MIDI[content.key] ?? 60, sections, bpm })
    for (const e of perf) {
      const isMel = e.role === 'melody'
      // onset = grid time + humanize shift; sound stops slightly early so repeated notes articulate
      const startT = t0 + e.startBeat * spb + (e.timeShift || 0)
      const rawDur = e.beats * spb
      const soundDur = isMel ? Math.max(0.08, rawDur - 0.07) : Math.max(0.1, rawDur - 0.05)
      if (sampler) {
        // Real instrument: transpose = play a different MIDI note (the sampler pitch-shifts).
        // A live key change reschedules (the viewer restarts) — sampler voices can't detune.
        sampler.fire(e.midi + liveTranspose, startT, soundDur, e.gain, isMel ? 'melody' : 'chord')
      } else {
        // Synth: base pitch is the ORIGINAL key; transpose rides on detune so it can be changed
        // live (100 cents = 1 semitone) without rescheduling. Melody hits the reverb bus centre;
        // chord voices route through the low-pass/compressor bus, optionally panned per-voice
        // (higher voices lean a touch right = a wider pad) before the bus (§5 stereo spread).
        let dest = isMel ? melVol : chordBus
        if (!isMel && wantPan && e.role !== 'bass') {
          const pan = ctx.createStereoPanner()
          pan.pan.value = Math.max(-0.4, Math.min(0.4, (e.midi - 58) / 28))
          pan.connect(chordBus)
          dest = pan
        }
        const osc = scheduleNote(ctx, dest, e.midi, startT, soundDur, liveTranspose * 100, e.gain, e.attack, e.decayTo)
        endTimes.push(osc)
        liveOscs.push({ osc, startTime: startT })
      }
    }
    pass++
    // wait until the scheduled end, checking the stop flag and reporting the note currently
    // sounding (for follow-along highlight) — on the audio clock, the one the notes ride on.
    // second arg of onNote = absolute index in the ordered list, so the viewer can remember where
    // a pause/seek happened and resume via startIndex. `from` = this pass's start offset.
    const stoppedEarly = await followNotes(notes, {
      t0,
      tEnd: t,
      spb,
      shouldStop: () => myFlag.stopped || myToken !== playToken,
      onTick: (idx) => onNote?.(notes[idx], from + idx),
      onProgress,
    })
    if (stoppedEarly) {
      endTimes.forEach((o) => { try { o.stop() } catch {} })
      // release the sampler ONLY if we're being stopped as the CURRENT pass — a newer pass now
      // owns the shared instrument, so a stale loop must NOT silence it (that would cut the new sound).
      if (sampler && myToken === playToken) sampler.releaseAll()
      return true
    }
  } while (loop && !myFlag.stopped)
  if (activeSampler === sampler) activeSampler = null // natural end: drop our handle (voices ring out)
  return true
}

// B107 step 9 · §6b.2 — the ENSEMBLE (รวมวง) player: THREE real instruments at once (piano +
// cello + violin), the "3 sonic layers" arrangement, near/far reverb depth, verse→chorus density.
// Ported from docs/spikes/ensemble-real-demo.html (P'Aim-approved · เสียงจริงทั้งวง, no GM). Kept
// separate from playSong because it drives MULTIPLE samplers through a per-role mix graph; it shares
// the module ctx / stop flag / note SSOT so stop/resume/transpose behave the same.
//   lead: 'piano' (default · เปียโนนำ) | 'violin' (ไวโอลินนำ) — which instrument sings the melody.
// A live transpose/key/tempo change reschedules (samplers can't detune) — the viewer restarts us.
// Derive the song's real sections as BEAT ranges + a level (§6b.2 · P'Aim: use real sections, not a
// %-of-song guess). Reads the resolved content's {type:'section'} labels (same as the viewer's
// markers), maps each label's line range → beats via the played notes' cumulative beats, and tags a
// label that RECURS (a refrain / รับ) as 'chorus' (fuller) vs 'verse' (sparser). No sections → [],
// and the caller then treats the whole song as 'chorus' (never breaks). Returns [{name,fromBeat,toBeat,level}].
export function sectionBeatRanges(content, notes) {
  const lines = content?.lines || []
  const secs = []
  lines.forEach((line, li) => {
    const s = Array.isArray(line) ? line.find((it) => it.type === 'section') : null
    if (s) secs.push({ name: s.name, fromLi: li, toLi: lines.length - 1 })
  })
  for (let i = 0; i < secs.length - 1; i++) secs[i].toLi = secs[i + 1].fromLi - 1
  if (!secs.length) return []
  const count = {}
  for (const s of secs) count[s.name] = (count[s.name] || 0) + 1
  // A "refrain" (chorus) = a label that RECURS (รับ ร้องหลายรอบ). resolveContent prints most
  // refrains ONCE, so recurrence is often absent — and then we default EVERY section to 'chorus'
  // (the FULLER sound), never leaving the whole song stuck at the sparse verse level (P'Aim: เต็มวง
  // อย่าจืด). Only when a refrain IS detectable do the non-refrain sections drop to 'verse' for the
  // verse→chorus swell. (SA can refine the detection with the arrangement's refrain flag later.)
  const hasRefrain = Object.values(count).some((c) => c > 1)
  const liStartBeat = {}
  let b = 0
  for (const n of notes) { if (liStartBeat[n.li] == null) liStartBeat[n.li] = b; b += n.beats }
  const totalBeats = b
  return secs.map((s) => {
    const fromBeat = liStartBeat[s.fromLi] ?? 0
    let toBeat = totalBeats
    for (let li = s.toLi + 1; li < lines.length; li++) { if (liStartBeat[li] != null) { toBeat = liStartBeat[li]; break } }
    // isRefrain (ท่อนรับ) — primary: the label says so (รับ / *** · B102 repeat symbols); secondary: it
    // recurs. Name-first so a labeled refrain printed ONCE is still caught, and verses never false-fire.
    const isRefrain = /รับ/.test(s.name || '') || /\*\*\*/.test(s.name || '') || count[s.name] > 1
    return { name: s.name, fromBeat, toBeat, level: !hasRefrain || count[s.name] > 1 ? 'chorus' : 'verse', isRefrain }
  })
}

// golden-piano §3b — FALLBACK phrase sections from melody shape, for songs with NO usable ท่อน labels
// (the common case for the ~400 v1-migrated songs, whose single arrangement entry is unlabelled →
// sectionBeatRanges returns []). Without boundaries, rubato can only ritard the very last note of the
// whole song; the music never "breathes" per phrase. We infer วรรค (phrase) boundaries the way a
// reader hears them: a phrase ENDS on a long held melody note (a resting point) or a rest (a breath).
// A boundary is placed AFTER such a note, so rubato stretches the phrase-ending note and breathes into
// the next — exactly its designed behaviour, now on every song. Pure (note math only), so live == MP3.
// Returns [{name,fromBeat,toBeat,level,isRefrain}] with ≥1 section (the whole song when no phrase end
// is found). `holdBeats` = how long a note must ring to count as a phrase end (default 3).
export function phraseSectionsFromMelody(notes, holdBeats = 3) {
  const list = notes || []
  // one pass: each note's start beat + the phrase segments (boundary AFTER a long note / a rest).
  const startBeat = new Array(list.length)
  const secs = []
  let beat = 0
  let segStart = 0
  for (let i = 0; i < list.length; i++) {
    const n = list[i]
    startBeat[i] = beat
    const end = beat + n.beats
    // a long sung note (วรรคจบ) or a real rest (a breath) ends a phrase — but only if notes follow,
    // so we never cut a trailing tail into its own empty section.
    const phraseEnd = (n.midi != null && n.beats >= holdBeats) || (n.midi == null && n.beats >= 1)
    if (phraseEnd && i < list.length - 1) { secs.push({ fromBeat: segStart, toBeat: end }); segStart = end }
    beat = end
  }
  if (segStart < beat - 1e-9) secs.push({ fromBeat: segStart, toBeat: beat })
  if (!secs.length) secs.push({ fromBeat: 0, toBeat: beat })
  // Density-adaptive tag (§3b): a phrase whose sung-notes-per-beat runs clearly above the song's
  // median is the more "active" material (a hook / รับ) → mark isRefrain so a preset with a fuller
  // refrain comp (refrainPattern) opens up there; sparse/held phrases stay calm (verse). Conservative
  // threshold so it fires only on genuinely busier phrases; the melody is never altered (§1a).
  const density = (s) => {
    const span = s.toBeat - s.fromBeat
    if (span <= 0) return 0
    let cnt = 0
    for (let i = 0; i < list.length; i++) {
      if (list[i].midi != null && startBeat[i] >= s.fromBeat - 1e-9 && startBeat[i] < s.toBeat - 1e-9) cnt++
    }
    return cnt / span
  }
  const ds = secs.map(density).filter((d) => d > 0).sort((a, b) => a - b)
  const median = ds.length ? ds[Math.floor(ds.length / 2)] : 0
  return secs.map((s, i) => {
    const active = median > 0 && density(s) >= median * 1.5
    return { name: `วรรค ${i + 1}`, fromBeat: s.fromBeat, toBeat: s.toBeat, level: active ? 'chorus' : 'verse', isRefrain: active }
  })
}

// golden-piano §3 — the ท่อน (section) beat-ranges arrange() should use, ROBUST for any content shape.
// (a) The label path only works on RESOLVED v1-shaped lines; a raw v2 song ({stanzas}/{arrangement},
//     no `lines`) makes sectionBeatRanges return [] — the trap that killed rubato/section on ~400
//     songs. So resolve first when `lines` is absent. (b) When the resolved labels still yield < 2
//     sections (unlabelled songs), fall back to melody-shape phrases so rubato always has real
//     boundaries. Pure → shared by live playback (playSong) and the MP3 export.
export function resolveSections(content, notes) {
  const resolved = Array.isArray(content?.lines) && content.lines.length
    ? content
    : { ...content, lines: resolveContent(content) }
  const labelled = sectionBeatRanges(resolved, notes)
  if (labelled.length >= 2) return labelled
  const phrases = phraseSectionsFromMelody(notes)
  return phrases.length > labelled.length ? phrases : labelled
}

// ใบ v3/pleng#135 — the volume panel does not reach this player yet: it mixes three instruments through
// its own role buses, and เต็มวง is hidden while PIANO_ONLY is on (soundOptions.js). Wire melody → the lead's
// guide line and chords → the other roles when เต็มวง comes back.
export async function playEnsemble(content, { bpm = 72, loop = false, onNote, onProgress, order, range, transpose = 0, startIndex = 0, lead = 'piano', onInstrumentPending, songId } = {}) {
  ctx = ctx || new (window.AudioContext || window.webkitAudioContext)()
  try { const b = ctx.createBuffer(1, 1, 22050); const s = ctx.createBufferSource(); s.buffer = b; s.connect(ctx.destination); s.start(0) } catch { /* not fatal */ }
  await ctx.resume()
  if (ctx.state !== 'running') return false
  stopFlag = { stopped: false }
  const myFlag = stopFlag
  const myToken = ++playToken // newer switch during our (multi-instrument) load → we're stale, abort
  liveTranspose = transpose

  // Load the instruments this LEAD needs (§6b.1 recipe · lead-driven · P'Aim 13 ก.ค.): grand
  // (motion/arp) + cello (bass) always; the MELODY instrument = the chosen lead — เปียโนนำ→grand ·
  // กีตาร์นำ→nylon · ไวโอลินนำ→violin; violin also plays the chorus wash (unless it IS the lead).
  onInstrumentPending?.({ loading: true, progress: 0 })
  let gr = null, ce = null, vi = null, ny = null
  try {
    const loads = [
      loadInstrument('grand', ctx, { onProgress: (p) => onInstrumentPending?.({ loading: true, progress: p }) }),
      loadInstrument('cello', ctx),
      loadInstrument('violin', ctx),
    ]
    if (lead === 'guitar') loads.push(loadInstrument('nylon', ctx))
    const res = await Promise.all(loads)
    gr = res[0]; ce = res[1]; vi = res[2]; ny = res[3] || null
  } catch { /* a load failed → degrade below (skip the missing role), never hard-fail */ }
  onInstrumentPending?.({ loading: false, progress: 1 })
  // cancelled OR a newer switch (เครื่อง/การบรรเลง) started while our samples loaded → abort before
  // scheduling, so the superseded ensemble can never start playing under the new one (no ซ้อน 2 ชั้น).
  if (myFlag.stopped || myToken !== playToken) return true
  if (!gr && !ce && !vi) return false
  activeEnsemble = [gr, ce, vi, ny].filter(Boolean)

  // ---- LAYER-4 mix (§6b.2): dry role buses + near/far reverb depth (piano front · strings back) ----
  // ใบ#150 — the band now ends in the same lift + limiter as the solo player (it had its own gentler
  // compressor, which the +6 dB lift would have driven into a squash), so เต็มวง is as loud as เดี่ยว
  const master = ctx.createGain(); master.gain.value = 0.85
  master.connect(makeOutputLimiter(ctx, ctx.destination))
  const near = ctx.createConvolver(); near.buffer = synthIR(ctx, 1.1, 3.0)
  const nearG = ctx.createGain(); nearG.gain.value = 0.24; near.connect(nearG); nearG.connect(master)
  const far = ctx.createConvolver(); far.buffer = synthIR(ctx, 3.2, 1.9)
  const farG = ctx.createGain(); farG.gain.value = 0.30; far.connect(farG); farG.connect(master)
  const roleBus = (dry, sendNear, sendFar) => {
    const g = ctx.createGain(); g.gain.value = dry; g.connect(master)
    if (sendNear) { const s = ctx.createGain(); s.gain.value = sendNear; g.connect(s); s.connect(near) }
    if (sendFar) { const s = ctx.createGain(); s.gain.value = sendFar; g.connect(s); s.connect(far) }
    return g
  }
  // balance (§6b.2 target: piano −5.6 / cello −16.8 / violin −26.7 dB · ทำนองนำ · สายอยู่หลัง).
  // The CC strings are ONE-dynamic samples baked loud, so we fire them at a healthy velocity (a
  // clear tone — a low velocity would collapse to silence) and set the level HERE at the bus:
  // piano front + present, cello well under, violin furthest back. Tuned vs the OfflineAudioContext
  // per-role measurement; SA↔P'Aim keep tuning the taste from here.
  // §6b.2 Option 1 balance (measured target · piano −7.3 / violin −16.6 / cello −23.1 dB → violin
  // ~9 dB under the lead · cello ~16 dB under · a bowed answer punches above its number). SA tunes.
  const pianoBus = roleBus(1.0, 0.13, 0)
  const celloBus = roleBus(0.16, 0.05, 0.34)
  const violinBus = roleBus(0.62, 0.12, 0.4)
  const nylonBus = roleBus(0.9, 0.14, 0.05) // guitar lead — front, mostly dry (a fingerpicked lead)
  gr?.setDestination(pianoBus); ce?.setDestination(celloBus); vi?.setDestination(violinBus); ny?.setDestination(nylonBus)
  // the melody (guide) instrument = the chosen lead
  const melInst = lead === 'guitar' ? ny : lead === 'violin' ? vi : gr

  // notes SSOT (shared with the viewer dot/markers). The FULL ordered set = the LOOP UNIT (the
  // "เลือกท่อน"/order SSOT). A seek (tap a word · scrub) arrives as startIndex and offsets ONLY
  // the first pass — so วนซ้ำ returns to the order's START, never the seek point.
  const fullNotes = buildPlayNotes(content, { order, range })
  if (!fullNotes.length) return true
  const seekFrom = startIndex > 0 ? Math.min(startIndex, fullNotes.length - 1) : 0
  const spb = 60 / bpm
  const T = liveTranspose
  const seedBase = seedFor(songId, 0)

  // §6b.2 Option 1 — high-register chord tones (pure · same every pass).
  const tonesInRange = (e, lo, hi) => {
    const pcs = [...new Set([e.bass, ...(e.up || [])].filter((m) => m != null).map((m) => (((m % 12) + 12) % 12)))]
    const out = []
    for (const pc of pcs) for (let m = lo + (((pc - lo) % 12) + 12) % 12; m <= hi; m += 12) out.push(m)
    return [...new Set(out)].sort((a, b) => a - b)
  }

  // ★ tunable ensemble constants (STRUCTURE fixed · SA↔P'Aim จูนค่าด้วยหูตอนฟัง final · §6b.2 Option 1).
  const ENS = {
    sectionGain: { verse: 0.7, chorus: 1.0 }, // section dynamics (verse โปร่ง → chorus เต็ม)
    fill: 0.21, // violin gap-answer gain (a touch present — it fills an empty space)
    counter: 0.14, // violin chorus countermelody gain (ducks more — it overlaps the lead)
  }
  // idiomatic dynamics — metric accent (pure · same every pass).
  const accent = (pb) => { const p = ((pb % 4) + 4) % 4; if (p < 0.01) return 1; if (Math.abs(p - 2) < 0.01) return 0.9; if (Math.abs(p - 1) < 0.01 || Math.abs(p - 3) < 0.01) return 0.8; return 0.72 }

  let pass = 0
  do {
    // pass 0 starts at the seek/resume point; every loop pass after it replays the WHOLE order
    // from note 0 — so วนซ้ำ loops the defined ท่อน, not the seek point. Everything below is
    // rebuilt per pass from THIS pass's notes so pass 0 (sliced) and pass 1+ (full) stay consistent.
    const from = pass === 0 ? seekFrom : 0
    const notes = from > 0 ? fullNotes.slice(from) : fullNotes
    const chordEvents = buildChordVoice(notes)
    // ใบ v3/pleng#98 (+#96) — the ensemble accents the song's OWN bars: its meter (it used to assume a
    // 4-beat bar for every song, 3/4 included) and its own bar lines (a pickup no longer shifts every
    // later bar). A 4/4 song whose bars all sit on the beat-0 grid takes the old accent() untouched.
    const accentAt = ensembleAccent(notes, content.timeSignature, accent)
    const totalBeats = notes.reduce((s, n) => s + n.beats, 0)
    // §6b.2 REAL sections (verse โปร่ง → chorus เต็ม) — a beat→level lookup from the sheet's labels.
    // No sections → whole song = chorus (never breaks).
    const sections = sectionBeatRanges(content, notes)
    const levelAt = (beat) => { const s = sections.find((x) => beat >= x.fromBeat && beat < x.toBeat); return s ? s.level : 'chorus' }
    const secGain = (beat) => ENS.sectionGain[levelAt(beat)]
    // §6b.2 Option 1 — phrase-end GAPS (a long held/rest melody note ≥2.5 beats) where the violin
    // answers, + a beat→chord-event lookup. Rebuilt per pass so the fills line up with these notes.
    const eventAtBeat = (beat) => chordEvents.find((x) => beat >= x.startBeat - 0.01 && beat < x.startBeat + x.beats - 0.01) || chordEvents[chordEvents.length - 1]
    const gaps = []
    { let mb = 0; for (const n of notes) { if (n.midi != null && n.beats >= 2.5) gaps.push({ beat: mb, beats: n.beats, e: eventAtBeat(mb) }); mb += n.beats } }
    const gapBeats = new Set(gaps.map((g) => Math.round(g.beat)))
    // melodic contour (depends on this pass's notes).
    const contour = (i) => { const n = notes[i], pr = notes[i - 1], nx = notes[i + 1]; let c = 1
      if (pr && pr.midi != null && n.midi > pr.midi) c += 0.06
      if (pr && nx && pr.midi != null && nx.midi != null && n.midi > pr.midi && n.midi >= nx.midi) c += 0.06
      if (pr && pr.midi != null && n.midi < pr.midi) c -= 0.04
      if (n.beats >= 3) c -= 0.06
      return c }
    const rng = mulberry32((seedBase ^ (pass * 0x9e37)) >>> 0)
    const rnd = () => rng() * 2 - 1
    const t0 = ctx.currentTime + 0.25
    const tEnd = t0 + totalBeats * spb
    const TJ = 0.012, VJ = 0.06

    // GUIDE layer (ONE melody line) on the LEAD instrument, × section gain (verse quieter → chorus
    // full). piano swells long notes · violin sings long + slide-in · guitar fingerpicks + a
    // hammer-on grace. Only the lead plays the tune; the violin NEVER doubles it.
    let beat = 0
    for (let i = 0; i < notes.length; i++) {
      const n = notes[i]
      if (n.midi != null && melInst) {
        const gd = accentAt(beat) * contour(i) * (1 + VJ * rnd()) * secGain(beat)
        const t = t0 + beat * spb + TJ * rnd()
        const d = n.beats * spb
        if (lead === 'guitar') {
          if (n.beats >= 1 && rng() < 0.18) melInst.fire(n.midi - 2 + T, t - 0.05, 0.12, 0.42 * gd) // hammer/slide
          melInst.fire(n.midi + T, t, Math.max(0.6, d + 0.4), 0.56 * gd) // plucked, rings
        } else if (lead === 'violin') {
          if (n.beats >= 1 && rng() < 0.2) melInst.fire(n.midi - 2 + T, t - 0.06, 0.2, 0.28 * gd) // slide-in grace
          melInst.fire(n.midi + T, t, Math.max(0.9, d + 0.6), 0.42 * gd) // violin sings long
        } else {
          melInst.fire(n.midi + T, t, n.beats >= 3 ? d + 0.5 : Math.max(0.5, d + 0.3), 0.52 * gd)
        }
      }
      beat += n.beats
    }

    // COMP + BASS — grand arpeggio (front · movement) + cello bass (re-bow ~3 beats · one-shot §6b.1).
    // NO sustained string pad (§6b.2 Option 1). Both × section gain.
    for (const e of chordEvents) {
      if (e.bass == null) continue
      const up = e.up || []
      const bT = t0 + e.startBeat * spb
      const nb = Math.max(1, Math.round(e.beats))
      const sg = secGain(e.startBeat), a = accentAt(e.startBeat)
      // ใบ#150 — the left hand (cello bass + piano arpeggio) +3 dB, like the solo player's CHORD_LIFT
      if (ce) { const bg = 0.32 * CHORD_LIFT * sg; for (let b = 0; b < nb; b += 3) { const seg = Math.min(3, nb - b); ce.fire(e.bass + T, bT + b * spb, seg * spb + 0.4, bg * a) } }
      if (gr) {
        const ag = 0.13 * CHORD_LIFT * sg
        const seq = [up[0], up[1] ?? up[0], up[2] ?? up[0], up[1] ?? up[0]].filter((m) => m != null)
        for (let k = 0; k < nb && seq.length; k++) gr.fire(seq[k % seq.length] + T, bT + k * spb + TJ * rnd(), spb * 1.5, ag * accentAt(e.startBeat + k))
      }
    }

    // §6b.2 Option 1 — CALL-AND-RESPONSE violin (no pad · P'Aim approved). RESPONSE: the violin
    // answers in each phrase-end gap with a short 3-note turn (high register 71–86, never doubling
    // the tune, entering into the tail so the lead speaks first). COUNTERMELODY: chorus only, a
    // moving line above the tune (74–86, offbeat) on chords that DON'T host a fill. Bowed voices
    // punch above their peak → violin sits ~10–13 dB under the lead (fill 0.21 · counter 0.14).
    if (vi) {
      gaps.forEach((g, gi) => {
        const tones = tonesInRange(g.e, 71, 86)
        if (tones.length < 3) return
        const startBeat = g.beat + Math.max(0.75, g.beats - 2.0)
        const seq = gi % 2 === 0
          ? [{ p: tones[tones.length - 1], d: 0.5 }, { p: tones[tones.length - 2], d: 0.5 }, { p: tones[Math.max(0, tones.length - 3)], d: 1.0 }]
          : [{ p: tones[Math.max(0, tones.length - 3)], d: 0.5 }, { p: tones[Math.max(0, tones.length - 2)], d: 0.5 }, { p: tones[tones.length - 1], d: 1.0 }]
        let b = startBeat
        for (const s of seq) { vi.fire(s.p + T, t0 + b * spb, s.d * spb + 0.25, ENS.fill * secGain(g.beat) * (s.d >= 1 ? 1 : 0.9)); b += s.d }
      })
      for (const e of chordEvents) {
        if (levelAt(e.startBeat) !== 'chorus') continue
        let hostsFill = false
        for (let bb = e.startBeat; bb < e.startBeat + e.beats; bb++) if (gapBeats.has(Math.round(bb))) hostsFill = true
        if (hostsFill) continue
        const tones = tonesInRange(e, 74, 86)
        if (!tones.length) continue
        const enter = e.startBeat + 1.0, room = e.beats - 1.0
        if (room < 0.6) continue
        const pick = tones[Math.min(tones.length - 1, 1)]
        if (e.beats >= 3 && tones.length >= 2) {
          vi.fire(pick + T, t0 + enter * spb, 1.1 * spb + 0.2, ENS.counter)
          const nxt = tones[Math.min(tones.length - 1, 2)]
          vi.fire(nxt + T, t0 + (enter + 1.3) * spb, Math.min(room - 1.3, 1.4) * spb + 0.3, ENS.counter)
        } else {
          vi.fire(pick + T, t0 + enter * spb, Math.min(room, 1.6) * spb + 0.3, ENS.counter)
        }
      }
    }
    pass++

    // wait loop — the SAME follow-along walker as playSong (audio clock · stop flag · onNote),
    // so the band's highlight can't drift where the solo's doesn't.
    const stoppedEarly = await followNotes(notes, {
      t0,
      tEnd,
      spb,
      shouldStop: () => myFlag.stopped || myToken !== playToken,
      onTick: (idx) => onNote?.(notes[idx], from + idx),
      onProgress,
    })
    if (stoppedEarly) {
      // release only as the CURRENT pass — a newer pass now owns the shared instruments.
      if (myToken === playToken) activeEnsemble.forEach((w) => { try { w.releaseAll() } catch { /* stopped */ } })
      return true
    }
  } while (loop && !myFlag.stopped)
  activeEnsemble = []
  return true
}
