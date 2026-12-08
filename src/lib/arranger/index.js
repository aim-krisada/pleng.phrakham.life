// B107 P2 — the auto-arranger. `arrange()` is a PURE function inserted between "the notes on
// the sheet" and "playing sound": it turns the sheet's melody + chord events into a flat list
// of PerfEvent (performance events) = plain data describing what to actually play. Because it's
// pure data (no AudioContext), it's headless-testable and shared by live playback AND the MP3
// export, so the two can never disagree (§1b).
//
//   notes[]        ← songToNotes(content)      "facts from the sheet" (SSOT)
//   chordEvents[]  ← buildChordVoice(notes)    voice-led chord blocks
//        │  arrange(notes, chordEvents, cfg, meta)
//        ▼
//   PerfEvent[]  { role, inst, midi, startBeat, beats, gain, attack, decayTo, timeShift }
//        │  scheduler (playSong / renderSongToBuffer) turns beats→seconds and fires
//        ▼
//   sampler.fire(...) | scheduleNote(...)
//
// Pipeline (§1a): LAYER 1 voicing → LAYER 3 pattern (comp + bass + embellish) → LAYER 2 dynamics.
// (Dynamics runs last because accent/contour/humanize act on the fully-expanded attacks.)
//
// GOLDEN RULE (§1a, from B104): the sheet is SSOT. The arranger seasons the PERFORMANCE
// (ordering / loudness / timing / timbre) but never changes the melody pitches and never adds
// notes outside the chord (except opt-in safe embellishments — chord tones / resolving approaches).

import { rngFor } from './rng.js'
import {
  humanizeVel, humanizeTime, metricAccent, melodicContour,
  sectionDynamics, crescendo, rubato, clampAll, easeUnderHold, lockDownbeats,
} from './dynamics.js'
import { applyVoicing } from './voicing.js'
import { embellishChord } from './embellish.js'
import { answerFills, applySusCadence } from './fills.js'
import { refereeNoClash, balanceFloor, legatoBass, leftHandCeiling, leftHandNoUnison } from './referee.js'
import { keyboard } from './instruments/keyboard.js'
import { meterRuns, runAt, shiftOf, mediumOf, pulseOf } from '../meterRegions.js'
import { expectedBeats } from '../notation.js'

/** @typedef {Object} PerfEvent
 *  role     : 'melody' | 'bass' | 'inner' | 'emb'
 *  inst     : 'melody' | 'chord'
 *  midi     : number      // pitch before transpose (scheduler adds transpose)
 *  startBeat: number      // beats from song start
 *  beats    : number      // musical length in beats
 *  gain     : number      // linear gain before mix (melody ~0.35, chord inner ~0.055)
 *  attack   : number      // ramp-up seconds (synth) / onset hint (sampler)
 *  decayTo  : number|null // post-swell sustain fraction (chord ~0.72), synth path
 *  timeShift: number      // onset shift in SECONDS (humanize/rubato), added by scheduler
 */

// True if `beat` falls inside a ท่อนรับ (refrain) section. sections come from sectionBeatRanges,
// which flags refrains (name รับ / *** or a recurring label). Used to break the chord more there.
function inRefrain(beat, sections) {
  if (!sections || !sections.length) return false
  return sections.some((s) => s.isRefrain && beat >= s.fromBeat && beat < s.toBeat)
}

// One bar in QUARTER-NOTE beats — the unit every startBeat is counted in (ใบ v3/pleng#98). It used to be
// the time signature's NUMERATOR, which is the same number only for x/4: a 6/8 bar is 3 quarter beats,
// not 6, so every bar-locked layer treated two bars as one (v3 found and fixed the same thing in its
// arranger/meter.js). x/4 meters get exactly the number they always did. A bare number = quarter beats.
// ใบ v3/pleng#106 — cut a chord that is held across a change between a COMPOUND meter (6/8 9/8 12/8) and
// another meter, so each part is played in its own bar's grouping and the switch lands exactly on the bar
// where the meter changes. buildChordVoice already starts a new chord at a melody-meter change, but a note
// with no chord symbol of its own carries the previous chord across it. Only called for songs that have a
// compound meter somewhere, so every other song keeps exactly its old chord list.
function cutAtCompoundChange(list, runs, songTs) {
  const tsOf = (r) => r.ts || songTs
  const cuts = []
  for (let i = 1; i < runs.length; i++) {
    const a = tsOf(runs[i - 1])
    const b = tsOf(runs[i])
    if (a !== b && (pulseOf(a) || pulseOf(b))) cuts.push(runs[i].from)
  }
  if (!cuts.length) return list
  const out = []
  for (const c of list) {
    let start = c.startBeat
    const end = c.startBeat + c.beats
    for (const x of cuts) {
      if (x > start + 1e-6 && x < end - 1e-6) {
        out.push({ ...c, startBeat: start, beats: x - start })
        start = x
      }
    }
    out.push(start === c.startBeat ? c : { ...c, startBeat: start, beats: end - start })
  }
  return out
}

function beatsPerBar(meta) {
  const ts = meta && meta.timeSignature
  if (typeof ts === 'number' && ts > 0) return ts
  return expectedBeats(ts) || 4
}

// Melody = the printed notes, one PerfEvent per sounding note (rests advance the beat clock but
// make no event). This is literal — the sheet's pitch/timing untouched; dynamics/humanize are a
// SEPARATE layer applied afterwards, and only when the arranger is on. When the arranger is on, an
// instrument MAY add an idiomatic ornament per note via `mod.melodyGrace` (e.g. a guitar slide-in) —
// opt-in, seeded, and only for a module that defines it (piano leaves the melody exactly as printed).
function melodyEvents(notes, mod, rng, cfg) {
  const out = []
  let beat = 0
  for (const n of notes || []) {
    if (n.midi != null) {
      const e = {
        // gain 0.31 (was 0.35, the layer ceiling) — a slightly softer touch so the piano doesn't
        // "กระแทก" on every note (P'Aim 14 ก.ค.). Still the loudest role, well above the comp floor.
        role: 'melody', inst: 'melody', midi: n.midi,
        startBeat: beat, beats: n.beats,
        gain: 0.31, attack: 0.015, decayTo: null, timeShift: 0,
      }
      const grace = mod && mod.melodyGrace ? mod.melodyGrace(e, rng, cfg) : null
      if (grace) out.push(grace)
      out.push(e)
    }
    beat += n.beats
  }
  return out
}

/**
 * @param {Array} notes        songToNotes(content) — melody + rests, cumulative beats
 * @param {Array} chordEvents  buildChordVoice(notes) — voice-led { bass, up[], startBeat, beats }
 * @param {Object} cfg   { arranger=true, voices='both', chordGain=0.055, module=keyboard,
 *                         pattern, bass, voicing, embellish, dynamics:{accent,contour,section,
 *                         sectionMap,cresc,rubato}, humanizeVel, humanizeTime }
 * @param {Object} meta  { songId, pass=0, timeSignature, keyRoot, sections }
 * @returns {PerfEvent[]}
 */
export function arrange(notes, chordEvents = [], cfg = {}, meta = {}) {
  const mod = cfg.module || keyboard
  const on = cfg.arranger !== false // false = "ลูกเล่นปิด" (note-check mode, §6c)
  const voices = cfg.voices || 'both'
  const wantMelody = voices !== 'chords'
  const wantChords = voices === 'chords' || voices === 'both'
  const bpb = beatsPerBar(meta)
  // ใบ v3/pleng#98 (+#96) — the song's OWN bar grid, read off its bar lines (meterRuns): a pickup, a bar
  // stretched by a hold, a melody in its own meter each start a new run. Every bar-locked step sees beats
  // shifted onto its run's grid, and its output is shifted back. A song whose bars all sit on the beat-0
  // grid is ONE run with shift 0 and its own bar length → every step runs exactly as before.
  const songMid = mediumOf(meta.timeSignature, bpb)
  // ใบ v3/pleng#106 — how the bar is grouped: pulses of 3 eighths in 6/8 9/8 12/8 (null for every other
  // meter, and then every bar-locked step below runs exactly its old code)
  const songPulse = pulseOf(meta.timeSignature)
  const runs = meterRuns(notes, meta.timeSignature)
  const plain = runs.length <= 1 && !shiftOf(runs[0]) && (!runs[0] || runs[0].barBeats === bpb) && !(runs[0] && runs[0].ts)
  const barOf = (r) => (r
    ? { bpb: r.barBeats, off: shiftOf(r), mid: mediumOf(r.ts || meta.timeSignature, r.barBeats), pulse: pulseOf(r.ts || meta.timeSignature) }
    : { bpb, off: 0, mid: songMid, pulse: songPulse })
  const barAt = (beat) => (plain ? { bpb, off: 0, mid: songMid, pulse: songPulse } : barOf(runAt(runs, beat)))
  const back = (off, evts) => { if (off) for (const e of evts) e.startBeat += off; return evts }
  // a whole-list pass (accent / ease / downbeat lock) run per bar-grid run
  const perBar = (evts, fn) => {
    if (plain) return fn(evts, bpb, songMid, songPulse)
    const order = new Map(evts.map((e, i) => [e, i]))
    const groups = new Map()
    for (const e of evts) {
      const r = runAt(runs, e.startBeat)
      if (!groups.has(r)) groups.set(r, [])
      groups.get(r).push(e)
    }
    const out = []
    for (const [r, list] of groups) {
      const b = barOf(r)
      for (const e of list) e.startBeat -= b.off
      const res = fn(list, b.bpb, b.mid, b.pulse)
      for (const e of list) e.startBeat += b.off
      out.push(...res)
    }
    return out.sort((a, c) => order.get(a) - order.get(c))
  }
  const rng = rngFor(meta.songId, meta.pass || 0)
  const dyn = cfg.dynamics || {}

  let events = []
  let modState = null
  const voicedChords = [] // {startBeat,beats,up,bass} per chord — the chord tones ลูกรับส่ง draws on
  // pass the module only when the arranger is ON, so "ตรงโน้ต" (off) never adds an ornament — the
  // melody stays exactly as printed (§6c), and piano (no melodyGrace) is unchanged either way.
  if (wantMelody) events.push(...melodyEvents(notes, on ? mod : null, rng, cfg))

  // LAYER 1 voicing + LAYER 3 pattern (comp up voices + bass foundation + embellishments). When
  // OFF ("ลูกเล่นปิด" / ตรวจโน้ต §6c), force the plain block pad — INSTRUMENT-AGNOSTIC: a hard
  // sustained block of the FULL printed chord + root bass, ignoring the module's idiom. This keeps
  // note-check honest on any instrument (e.g. a violin's double-stop reduction would DROP printed
  // chord notes, and its stringPad default would add a swell — neither is "notes exactly as
  // printed"). ON = the module's idiomatic voicing/pattern.
  if (wantChords) {
    const compName = on ? (cfg.pattern || mod.defaultPattern) : 'sustained'
    const comp = mod.patterns[compName] || mod.patterns[mod.defaultPattern] || mod.patterns.sustained
    // ท่อนรับ (refrain) may break the chord MORE than the verse (P'Aim) — cfg.refrainPattern names a
    // fuller comp used only inside refrain sections; falls back to the normal comp if absent/OFF.
    const refrainComp = (on && cfg.refrainPattern && mod.patterns[cfg.refrainPattern]) || comp
    const bassName = on ? (cfg.bass || mod.defaultBass) : 'root'
    const bassMode = (mod.bassModes && mod.bassModes[bassName]) || mod.bassModes.root
    let prevUp = null
    let list = chordEvents || []
    if (!plain && runs.some((r) => pulseOf(r.ts || meta.timeSignature))) list = cutAtCompoundChange(list, runs, meta.timeSignature)
    // กีตาร์เสียงทอง — a module that holds real shapes (guitar) looks at the whole song once first (its capo)
    if (on && mod.prepare) modState = mod.prepare(list, { cfg, meta })
    // คอร์ดอย่างเดียว (ร้องตาม · คาราโอเกะ): the tune is not played, but people sing it — a module that keeps
    // its accompaniment under the tune (guitar) still needs to know where the tune is (พี่เอม 8 ธ.ค. 2569)
    if (modState && !wantMelody) modState.tune = melodyEvents(notes, null, rng, cfg)
    for (let i = 0; i < list.length; i++) {
      const evc = list[i]
      // OFF → the raw voice-led chord (full up[]), no module reduction; ON → the module's voicing.
      let voiced = on ? mod.voicing(evc, prevUp, { cfg, meta, state: modState }) : { bass: evc.bass, up: evc.up }
      // drop-2 / open per preset — a piano idea; a guitar shape is already how the hand holds it
      if (on && !mod.ownShape) voiced = applyVoicing(voiced, cfg)
      prevUp = voiced.up
      voicedChords.push({ startBeat: evc.startBeat, beats: evc.beats, up: voiced.up, bass: voiced.bass })
      const useComp = inRefrain(evc.startBeat, meta.sections) ? refrainComp : comp
      // ใบ#96 — the bar this chord sits in: its melody's own meter, or the song's (off 0 = as before)
      const bar = barAt(evc.startBeat)
      // a guitar shape decides its own lowest string (the patterns pluck chordEvent.bass)
      const evs = on && mod.ownShape && voiced.bass != null ? { ...evc, bass: voiced.bass } : evc
      const ev = bar.off ? { ...evs, startBeat: evs.startBeat - bar.off } : evs
      // ใบ#106 — bar.pulse: the grouping of a compound bar (null otherwise = the pattern's old code)
      const compEvts = back(bar.off, useComp(ev, voiced.up, bar.bpb, rng, cfg, bar.pulse))
      // sus → คลี่คลาย at a cadence chord (harmony-aware; uses melody already in `events` for the
      // clash guard). Edits compEvts in place before they join the stream.
      if (on && cfg.susCadence) applySusCadence(compEvts, evc.chord, evc.startBeat, evc.beats, events, cfg, bar.pulse ? { pulseBeats: bar.pulse.pulseBeats, off: bar.off } : null)
      events.push(...compEvts)
      events.push(...back(bar.off, bassMode(ev, voiced.bass, {
        nextBass: list[i + 1] ? list[i + 1].bass : null,
        slashBass: evc.slashBass, // slash chord: root first, then move to this (P'Aim)
        // ใบ v3/pleng#95 — a chord inside a ท่อน that sets its own key walks in that key
        keyRoot: evc.keyRoot ?? meta.keyRoot ?? 40, beatsPerBar: bar.bpb, rng, cfg, meter: bar.pulse,
      })))
      if (on) events.push(...back(bar.off, embellishChord(ev, voiced, bar.bpb, rng, cfg, bar.pulse)))
    }
  }

  // LAYER 3 (ลูกรับส่ง) — the LEFT hand answers the melody in the space of a long held note, using
  // that moment's chord tones (voicedChords). Needs BOTH hands present (melody + chords), the
  // arranger ON, and cfg.fills. Added before dynamics so accent/humanize shade the answer too.
  if (on && cfg.fills && wantMelody && wantChords) {
    events.push(...answerFills(events, voicedChords, bpb, cfg))
  }

  // REFEREE §1 (วาทยกร · golden-piano) — no ลูกเล่น (embellishment / fill, all role 'emb') may sound
  // on top of a melody note. Drop any whose onset isn't in a real melodic gap. Runs BEFORE dynamics
  // so the shaping layer only touches survivors. INTRINSIC (P'Aim 15 ก.ค.: เปิดตลอด · ซ่อนปุ่ม) — it's
  // a discipline rule, not a taste, so it always runs; it's what lets the "เปิดหมด" default not turn
  // to mud. The melody + comp + bass are untouched — only the optional ลูกเล่น are policed.
  if (on) events = refereeNoClash(events, cfg)

  // LAYER 2 dynamics — only when the arranger is ON. When OFF ("ลูกเล่นปิด"): notes play exactly
  // as printed — constant gain, timeShift 0, no embellishment (§6c invariant). Order: shape the
  // gains (section → accent → contour → cresc), then time (rubato → humanize), clamp to layer.
  if (on) {
    // thin the comp under a held melody note first (fewer notes = real space), then shape gains.
    // cfg.holdPulse (default on) = the mid-bar pulse that keeps a long hold from going hollow.
    if (cfg.easeUnderHold !== false) events = perBar(events, (l, b, mid, pulse) => easeUnderHold(l, b, 2, cfg.holdPulse !== false, mid, pulse))
    if (dyn.section !== false) sectionDynamics(events, meta.sections, dyn.sectionMap)
    if (dyn.accent !== false) perBar(events, (l, b, mid, pulse) => metricAccent(l, b, mid, pulse) || l)
    if (dyn.contour !== false) melodicContour(events)
    if (dyn.cresc) crescendo(events, dyn.cresc)
    if (dyn.rubato !== false) rubato(events, meta.sections) // ท่อน-end breathe (§R2.8)
    // REFEREE §3 + §4 (พี่เปา 30 ก.ค. rules ② and ③) — the LEFT HAND stays under middle C and under
    // the tune, and never sounds a pitch the tune is still ringing.
    // ORDER MATTERS: these run AFTER rubato, because rubato LENGTHENS a ท่อน's last melody note by 12%
    // — so a tune note that looked finished a moment ago is in fact still sounding when the left hand
    // plays. Checking before the stretch missed exactly the case พี่เปา singled out ("จังหวะที่ถูกทิ้ง").
    // Safe to sit here: refereeNoClash above only ever filters 'emb', and these two only ever touch
    // 'inner'/'bass', so neither pass can change the other's decisions.
    // (พี่เปา's rules ② ③ are for a pianist's LEFT HAND; a guitar shape has its top strings above middle C
    //  by nature — pushing them down an octave is what made the old guitar sound like a piano)
    if (cfg.leftHandCeiling !== false && !mod.ownShape) leftHandCeiling(events, cfg)
    if (cfg.leftHandNoUnison !== false && !mod.ownShape) leftHandNoUnison(events, voicedChords, cfg)
    // humanize: cfg.humanize === false turns BOTH nudges off (jitter 0) so the menu can A/B it.
    const humOff = cfg.humanize === false
    humanizeVel(events, rng, humOff ? 0 : (cfg.humanizeVel ?? mod.humanizeFeel.velJitter))
    humanizeTime(events, rng, humOff ? 0 : (cfg.humanizeTime ?? mod.humanizeFeel.timing.sigma))
    // DOWNBEAT LOCK (พี่เปา 30 ก.ค. rule ①) — LAST timing pass, after humanize and rubato have both
    // had their say, so nothing downstream can pull the two hands apart again at beat 1 of a bar.
    // Timing only: every hand's WEIGHT is still shaped independently below (พี่เปา: "น้ำหนักต้องไม่เท่ากัน").
    // NOTE (การย้ายมาสาย v1): สาย v3 ส่ง barOffset มาด้วย เพราะที่นั่นมี meter.js ที่รู้จัก "ห้องนำ" (pickup)
    // สาย v1 ไม่มี meter.js และไม่มีแนวคิดห้องนำเลย — ทุกชั้นที่ล็อกกับห้องบนสายนี้นับห้องจากบีต 0 หมด
    // (ดู metricAccent(events, bpb) กับ easeUnderHold ข้างบน) จึงปล่อยให้ barOffset เป็นค่าเริ่มต้น 0
    // ให้ตรงกับเพื่อนบ้านบนสายเดียวกัน ⛔ ไม่ยกระบบห้องนำข้ามมา เพราะนั่นเป็นงานคนละใบ
    if (cfg.lockDownbeats !== false) perBar(events, (l, b) => lockDownbeats(l, b) || l)
    clampAll(events) // velocity-in-layer safety net (§7b)
    // REFEREE §2 (ยาม · golden-piano) — the FINAL word on balance: after every gain is settled, pin
    // each non-melody voice ≤ the melody actually sounding over it × 0.8 (right hand leads ≥20%) and
    // lift any voice the dynamics chain drove toward inaudible back to a soft floor. Last so nothing
    // downstream can reopen the balance. INTRINSIC (P'Aim 15 ก.ค.) — always runs when the arranger is on.
    balanceFloor(events, cfg)
    // REFEREE §1 LEGATO (golden-piano) — close the "ฟันหลอ" seam in the LEFT hand: stretch each bass
    // note to connect into the next so ลากอุ้ม/ลากเชื่อม rings continuously. Last, after humanize has
    // locked the bass onset on-grid (dynamics.humanizeTime skips role 'bass'). Beat-space, pure.
    if (!mod.ownShape) legatoBass(events, cfg)
  }
  // กีตาร์เสียงทอง — strings: a new note on a string stops the old one; a fretted note stops when the hand moves
  if (on && mod.finalize) events = mod.finalize(events, modState) || events

  return events
}
