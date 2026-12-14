// B107 — real recorded instruments in the browser. Swaps the triangle oscillator (midi.js) for
// recorded samples so playback sounds like an instrument, while still being driven by the SAME
// note events — so transpose and live editing keep working (a sampler just plays a different MIDI
// number; nothing is pre-rendered). Thin wrapper over `smplr`.
//
// STEP 9 (5-instrument solo): P1 shipped Grand only. Step 9 adds felt (filtered grand), nylon,
// violin, cello, plus steel + string-ensemble accompaniment voices — ALL self-hosted under
// `/samples/` (same-origin, PWA-offline safe · no runtime CDN). See docs/reports/cc-instrument-
// samples.md for the sourcing/licence/mirror plan and public/samples/manifest.json for the layout.
//
// SELF-HOST (offline PWA): `SAMPLE_HOSTS.base` is the ONE knob for where samples come from — the
// same-origin mirror `/samples/`. The P1 CDN default is gone: every instrument (Grand included)
// loads from our own host so the service worker can precache it and playback works offline.
// smplr's own `CacheStorage` persists fetched files across sessions; the SW precache covers the
// FIRST offline launch (never-played). Changing the host = editing SAMPLE_HOSTS only.
//
// SIZE: each instrument loads LAZILY (only when first played) + a single velocity layer / trimmed
// range, so a real session downloads only the 2–4 voices it uses (~2–3 MB each), not the whole
// ~21 MB catalog (the SW precaches only the playable ones — piano, ~12.9 MB · ใบ v1#166). If the samples aren't loaded (offline / slow / first press) the caller falls
// back to the synth INSTANTLY — the sampler is never on the critical path of "press play → hear".
//
// `smplr` is imported DYNAMICALLY (inside loadInstrument) so it's a lazy chunk, not in the initial
// page bundle — a viewer who never presses play downloads neither smplr nor samples.

// The same-origin mirror root (served from public/samples/ → /samples/ in dev + prod). `grand`
// is kept as an explicit entry so the legacy host-agnostic contract (and its test) still holds;
// production mirrors samples by editing this object only.
export const SAMPLE_HOSTS = {
  base: '/samples/',
  grand: '/samples/splendid-grand/samples',
}

// ---- Instrument registry (step 9) --------------------------------------------------------------
// One entry per registry name → how smplr builds it from the mirror. `kind` picks the loader:
//   'grand'    — SplendidGrandPiano (velocity-layered · felt = same + a low-pass filter node)
//   'soundfont'— smplr Soundfont from a FluidR3_GM per-note mp3.js (steel / string ensemble)
//   'sampler'  — smplr Sampler from a hosted SmplrPreset (per-note ogg · the CC0 leads)
// `makeup` lifts each instrument to a comparable level (Grand's PP layer is soft → ×2.3; the GM /
// CC0 samples are recorded near full level → a gentler lift). Tuned against the OfflineAudioContext
// peak measurement (docs/spikes/instrument-self-host-demo.html) so none is silent or clipping.
const REGISTRY = {
  grand: { kind: 'grand', makeup: 2.3 },
  // felt = the Grand samples through a low-pass (~2 kHz) → soft/intimate. No files of its own.
  // (The per-region lpfCutoffHz preset field is layer-scoped, so we insert a BiquadFilter node on
  // the output instead — the authoritative approach from the cc-samples report §felt.)
  felt: { kind: 'grand', makeup: 2.3, lpfCutoffHz: 2000 },
  nylon: { kind: 'sampler', preset: 'CC0/nylon/preset.json', baseUrl: 'CC0/nylon', makeup: 4.2 }, // Meta Nylon Guitar (8 ธ.ค. 2569): 9.6 dB quieter than FreePats at 1.4 → ×3
  cello: { kind: 'sampler', preset: 'CC0/cello/preset.json', baseUrl: 'CC0/cello', makeup: 1.3 },
  violin: { kind: 'sampler', preset: 'CC0/violin/preset.json', baseUrl: 'CC0/violin', makeup: 0.8 },
  // Accompaniment voices (blended, GM is fine) — kept for the future เต็มวง path + offline precache.
  steel: { kind: 'soundfont', instrumentUrl: 'FluidR3_GM/acoustic_guitar_steel-mp3.js', makeup: 1.3 },
  string: { kind: 'soundfont', instrumentUrl: 'FluidR3_GM/string_ensemble_1-mp3.js', makeup: 1.5 },
}
export const SAMPLED_INSTRUMENTS = Object.keys(REGISTRY)

// smplr's Splendid Grand has FIVE contiguous velocity layers. CRITICAL: smplr plays the layer picked
// by the note's velocity and does NOT fall back across layers — firing a velocity OUTSIDE every loaded
// layer plays SILENCE (the P1 "piano mute" bug). P1 loaded ONLY PP, so the comp floor jammed at vel 41
// and anything outside [41,67] went silent. Audio R2 STEP 0 loads ALL layers → their ranges tile
// [1,127] with NO gap, so EVERY MIDI velocity lands in a real recorded layer and the mute bug is
// structurally impossible. PPP reuses the PP files (+ a ~1 kHz low-pass smplr applies) → 0 extra
// download; MP/MF/FF are the new self-hosted files. Loading REAL layers (not one layer scaled by gain)
// is what gives round 2 a true per-velocity timbre to tune, and lets the left hand actually get softer
// (drop into PPP). Ranges mirror smplr src/splendid-grand-piano.ts (the load SSOT).
export const GRAND_VELOCITY_LAYERS = [
  { name: 'PPP', range: [1, 40] },   // reuses PP files + low-pass — 0 extra bytes
  { name: 'PP', range: [41, 67] },
  { name: 'MP', range: [68, 84] },
  { name: 'MF', range: [85, 100] },
  { name: 'FF', range: [101, 127] },
]
// The velocity range we ask smplr to LOAD. [1,127] → every layer whose range overlaps it = all five.
// Kept named GRAND_LAYER for the legacy contract/test; it now means the FULL loaded coverage (was the
// PP-only [41,67]). Because the layers tile [1,127] with no gap, this is also the loaded coverage.
export const GRAND_LAYER = [1, 127]
const GRAND_VEL_RANGE = GRAND_LAYER
// True iff velocity v falls inside one of the LOADED layers (a real sample will sound, not silence).
// With all five loaded this is just [1,127]; kept explicit + layer-aware so the mute invariant stays
// checkable and still holds if we ever load a SUBSET of layers (e.g. drop FF to shrink the cache).
export function velocityInLoadedLayer(v) {
  return GRAND_VELOCITY_LAYERS.some(({ range }) => v >= range[0] && v <= range[1])
}
// The gains playSong actually fires (midi.js): melody, chord bass (chordGain·1.45), chord inner
// (chordGain). Exported so a test can prove EVERY fired velocity lands in a loaded layer —
// the invariant whose absence let P1 ship silent. Keep in sync with midi.js if those change.
export const FIRED_GAINS = { melody: 0.31, chordBass: 0.09 * 1.45, chordInner: 0.09 }
// The gain window our callers pass: chord inner (softest) up to melody ≈ 0.31 (loudest).
// ROUND 2 (P'Aim "มือซ้ายเบามาก · เป็นระดับเดียว"): GAIN_MIN was 0.055 = exactly the comp's base gain,
// so every accent/contour/humanize step pushed the comp BELOW it and got clamped back up → the whole
// left hand collapsed onto ONE velocity (flat/dead). STEP 0's five contiguous layers cover [1,127], so
// the floor no longer has to be high to dodge silence (that was the P1 single-PP-layer constraint) —
// drop it to 0.03 so the left hand has real room to swell and ease (dynamic life), and lift the comp's
// working level above it (see chordGain in presets) so it sits in that range, not on the floor.
const GAIN_MIN = 0.03
const GAIN_MAX = 0.35
// The MIDI range to LOAD Grand samples for. Covers the common bass-root..melody span; notes
// outside it still play (smplr pitch-shifts from the nearest loaded sample), so this only trades a
// little edge fidelity for a smaller download. With the single velocity layer this pins the first
// load to ~2.4 MB (measured) instead of the ~17 MB full-keyboard default.
const GRAND_LO = 40 // E2 (lowest chord bass root)
const GRAND_HI = 84 // C6 (above all but the rare highest melody note)
function midiRange(lo, hi) { const a = []; for (let m = lo; m <= hi; m++) a.push(m); return a }

// Map the arranger's gain window [chord inner ≈ 0.055 .. melody ≈ 0.35] onto a velocity band. STEP 0
// is a NON-REGRESSING foundation: it keeps the melody exactly where P1 had it (top of PP, vel 67 —
// same loudness/timbre) and only drops the softest comp DOWN into PPP (soft + dark low-pass), so the
// left hand can finally get quiet — the one thing the objective asked for. MP/MF/FF are loaded (see
// GRAND_VEL_RANGE) but the DEFAULT band doesn't reach them yet: they are the headroom ROUND 2 dials
// in (raise GRAND_VEL_HI toward MP/MF for a brighter, more present melody; FF for accents), tuning
// by ear with P'Aim. These two constants are round 2's primary per-role knobs. Output is clamped to
// [1,127] and, since the layers tile that range, always lands in a loaded layer (never silent).
// ROUND 2 · first pass (per-role mix — P'Aim feedback "comp เบากว่านี้"): the fix for "comp too loud"
// is mostly to make the MELODY sing, not to mute the comp. P1/STEP-0 kept melody at vel 67 (top of the
// soft PP layer) — it never really led. Raising HI into MP (the layer STEP 0 self-hosted for exactly
// this) makes the tune present + brighter, so the comp naturally sits BEHIND it; and nudging LO down
// takes the soft comp a little darker/quieter in PPP. Bass rides the same map but sits above the comp
// floor, so it keeps carrying. All by-ear from here — these two are the primary per-role knobs.
export const GRAND_VEL_LO = 20  // softest comp → low PPP (dark, quiet). was 24
// P'Aim 14 ก.ค. "โน้ตแต่ละตัวลงหนักก่อน เหมือนกระแทก · soft กว่านี้": the melody ceiling had climbed into
// MP (vel 80), the layer with a brighter/harder hammer attack — that was the กระแทก. Bring it back into
// PP (vel 66, warm + soft attack) so the tune stays present but no longer strikes. Raise again by ear if
// it feels buried, but softness wins for now (with accent off in the minimalist default it won't thump).
export const GRAND_VEL_HI = 66  // loudest melody → top of PP (warm, soft attack). was 80 (MP · too hard)
export function gainToVelocity(gain) {
  const g = Math.max(0.02, Math.min(0.5, gain || 0.3))
  const t = Math.max(0, Math.min(1, (g - GAIN_MIN) / (GAIN_MAX - GAIN_MIN)))
  const v = Math.round(GRAND_VEL_LO + t * (GRAND_VEL_HI - GRAND_VEL_LO))
  return Math.max(1, Math.min(127, v))
}

// Velocity mapping for the NON-layered instruments (Soundfont / Sampler). Those have ONE sample
// per note and scale loudness by velocity (no layer to fall out of), so we spread our gain window
// across a fuller, musical velocity band [FULL_VEL_LO, FULL_VEL_HI]. Same monotonic shape as the
// Grand map (louder gain → higher velocity), so the melody-over-chord balance is preserved; a
// per-instrument makeup gain node then matches the overall level to the Grand.
const FULL_VEL_LO = 46
const FULL_VEL_HI = 110
export function gainToVelocityFull(gain) {
  const g = Math.max(0.02, Math.min(0.5, gain || 0.3))
  const t = Math.max(0, Math.min(1, (g - GAIN_MIN) / (GAIN_MAX - GAIN_MIN)))
  return Math.round(FULL_VEL_LO + t * (FULL_VEL_HI - FULL_VEL_LO))
}

// The usable gain window [chord-inner floor .. melody ceiling]. Anything the arranger's dynamics
// layer (B107 P2 §R2.4) produces MUST be clamped into this before it's fired, so gainToVelocity()
// lands strictly inside the ONE loaded velocity layer (GRAND_LAYER). This is the "velocity-in-
// layer" invariant whose absence made P1 play silence.
export const GAIN_WINDOW = [GAIN_MIN, GAIN_MAX]
export function clampGainToLayer(gain) {
  return Math.max(GAIN_MIN, Math.min(GAIN_MAX, gain || GAIN_MIN))
}

// name -> { instrument, ready, loading:Promise } — one entry per (name, AudioContext).
// Keyed by context because an instrument's nodes belong to one context. The unpacked samples are NOT
// per context: every instrument shares one loader (sharedLoader below). Offline contexts are not kept.
const cache = new Map()
function cacheKey(name, context) {
  if (!cache._ctxIds) cache._ctxIds = new WeakMap()
  let id = cache._ctxIds.get(context)
  if (id == null) { id = cache._nextId = (cache._nextId || 0) + 1; cache._ctxIds.set(context, id) }
  return name + '@' + id
}

// Persistent sample cache (B107). smplr's CacheStorage stores the fetched sample files in the
// browser Cache API, which SURVIVES page reloads / restarts / offline — unlike the plain HTTP
// cache (evictable) or localStorage (5 MB string cap, no binary). So each instrument downloads
// once and every later play (even offline) is instant. The Cache API needs a secure context
// (https or localhost); on a plain-http LAN test URL it's absent, so we fall back to the default
// HTTP storage (still works, just not persisted). Built lazily with smplr.
const CACHE_NAME = 'pleng-samples-v1'
function makeStorage(CacheStorage) {
  try {
    if (typeof caches !== 'undefined' && CacheStorage) return new CacheStorage(CACHE_NAME)
  } catch { /* Cache API blocked → fall through to smplr's default HTTP storage */ }
  return undefined
}

// One sample loader for every context (the player and each prepared song). It unpacks with a tiny
// context of its own that is never rendered, so it still works after a song's context has finished.
// AudioBuffers are not tied to the context that made them; any context plays them (resampled if needed).
let shared = null
function sharedLoader(SampleLoader, storage, context) {
  if (!shared) {
    const Ctx = typeof window !== 'undefined' ? (window.OfflineAudioContext || window.webkitOfflineAudioContext) : null
    let decodeCtx = context
    try { if (Ctx) decodeCtx = new Ctx(1, 1, 44100) } catch { /* use the first caller's own */ }
    shared = SampleLoader(decodeCtx, { storage })
  }
  return shared
}
// a 'sampler' instrument's map of notes → files, fetched once (not once per prepared song)
const presets = new Map()
function presetFor(name, base, entry) {
  if (!presets.has(name)) {
    const p = fetch(base + entry.preset).then((r) => r.json()).then((preset) => {
      preset.samples = preset.samples || {}
      preset.samples.baseUrl = base + entry.baseUrl
      return preset
    })
    p.catch(() => presets.delete(name))
    presets.set(name, p)
  }
  return presets.get(name)
}

// Build the smplr instrument for a registry name (smplr loaded lazily). onProgress(0..1) fires as
// the samples download so the UI can show a bar (like MP3 export). Returns { instrument, output,
// velMap } — `output` is the makeup gain node (the instrument's single output, re-routed into the
// LAYER-4 mix); `velMap` is the gain→velocity function for this instrument's loader.
async function createInstrument(name, context, onProgress) {
  const entry = REGISTRY[name]
  if (!entry) return null
  const smplr = await import('smplr')
  const { SplendidGrandPiano, Soundfont, Sampler, CacheStorage, Scheduler, SampleLoader } = smplr
  const storage = makeStorage(CacheStorage)
  const base = SAMPLE_HOSTS.base
  const onLoadProgress = ({ loaded, total }) => { if (total) onProgress?.(loaded / total) }
  // OFFLINE (MP3 export) — smplr's default scheduler queues any note beyond a 200ms lookahead for a
  // setInterval tick that NEVER fires during OfflineAudioContext.startRendering() (offline renders in
  // one synchronous pass), so every note after the first ~200ms would be SILENT (verified). Inject a
  // scheduler with a huge lookahead so EVERY note dispatches its BufferSource immediately at schedule
  // time → the whole song is scheduled before startRendering. Realtime keeps the default (a huge
  // lookahead there would pre-create every voice up front and break stop/reschedule). Duck-typed:
  // only an OfflineAudioContext has startRendering().
  const isOffline = typeof context.startRendering === 'function'
  const offlineScheduler = isOffline && Scheduler ? Scheduler(context, { lookaheadMs: 1e7 }) : null

  // ใบ v3/pleng#135 — one sample cache for this instrument. Everything built below shares it, so the
  // TWIN (see makeTwin) reuses every sample already fetched and decoded: no second download, no second
  // copy in memory. smplr caches by sample URL inside the loader.
  // ONE loader for every context (14 ธ.ค. 2569): each prepared song is made in its own new offline
  // context, and a loader per context unpacked the whole piano again for EACH song — ~274 MB of sound
  // every time, kept forever — so a phone ran out of memory and froze while songs were prepared. Now
  // the samples are unpacked once and the player and every prepared song use the same copy.
  const loader = SampleLoader ? sharedLoader(SampleLoader, storage, context) : undefined

  // makeup gain: lift the instrument to a usable level (see REGISTRY.makeup). One gain for all
  // voices → the melody/chord balance (set by velocity) is preserved. Routed as the instrument's
  // destination → context.destination (the scheduler re-points it at the reverb bus, §5).
  // build(onLoadProgress) makes ONE instance with its own makeup output; the main instrument and its
  // twin are two calls of it.
  let build = null
  let velMap = null

  if (entry.kind === 'grand') {
    // makeup is always the single re-routable output → context.destination. felt = Grand + a
    // low-pass placed BEFORE the makeup (instrument → lpf → makeup), so the makeup node still is
    // the one output the scheduler re-points at the reverb bus.
    velMap = gainToVelocity
    build = (progress) => {
      const makeup = context.createGain()
      makeup.gain.value = entry.makeup ?? 1
      makeup.connect(context.destination)
      let dest = makeup
      if (entry.lpfCutoffHz) {
        const lpf = context.createBiquadFilter()
        lpf.type = 'lowpass'
        lpf.frequency.value = entry.lpfCutoffHz
        lpf.connect(makeup)
        dest = lpf
      }
      const opts = {
        baseUrl: SAMPLE_HOSTS.grand, // self-hosted (offline PWA) — same-origin mirror
        formats: ['ogg'],
        notesToLoad: { notes: midiRange(GRAND_LO, GRAND_HI), velocityRange: GRAND_VEL_RANGE },
        destination: dest,
        onLoadProgress: progress,
      }
      if (storage) opts.storage = storage
      if (loader) opts.loader = loader
      if (offlineScheduler) opts.scheduler = offlineScheduler // MP3: schedule the whole song up front
      return { instrument: new SplendidGrandPiano(context, opts), output: makeup }
    }
  } else if (entry.kind === 'soundfont') {
    velMap = gainToVelocityFull
    build = (progress) => {
      const makeup = context.createGain()
      makeup.gain.value = entry.makeup ?? 1
      makeup.connect(context.destination)
      const opts = { instrumentUrl: base + entry.instrumentUrl, destination: makeup, onLoadProgress: progress }
      if (storage) opts.storage = storage
      if (offlineScheduler) opts.scheduler = offlineScheduler
      return { instrument: new Soundfont(context, opts), output: makeup }
    }
  } else if (entry.kind === 'sampler') {
    // Fetch the hosted SmplrPreset (per-note ogg map) and point it at the mirror. smplr then loads
    // each region's ogg from `${base}${baseUrl}/<midi>.ogg` (same-origin → SW-precacheable).
    const preset = await presetFor(name, base, entry)
    velMap = gainToVelocityFull
    build = (progress) => {
      const makeup = context.createGain()
      makeup.gain.value = entry.makeup ?? 1
      makeup.connect(context.destination)
      const opts = { preset, destination: makeup, onLoadProgress: progress }
      if (storage) opts.storage = storage
      if (loader) opts.loader = loader
      if (offlineScheduler) opts.scheduler = offlineScheduler
      return { instrument: new Sampler(context, opts), output: makeup }
    }
  }
  if (!build) return null

  const main = build(onLoadProgress)
  // ใบ#135 — the chords' own copy of the instrument, so the melody and the chords can each have their
  // own volume while a song plays (one instrument has one output; a per-note velocity is not a volume —
  // it changes the piano's tone and clamps at the loaded layer). Built only AFTER the main instrument has
  // loaded, so every sample is already in the shared loader. Not for the MP3 export (offline renders the
  // file at the standard level, through one output, exactly as before), and not for the soundfont kind,
  // whose loader is not shared (a twin there would decode every sample a second time).
  const makeTwin = !isOffline && loader && entry.kind !== 'soundfont' ? () => build(undefined) : null
  return { instrument: main.instrument, output: main.output, velMap, makeTwin }
}

// Wrap a loaded smplr instrument in the uniform interface midi.js schedules against.
//   fire(midi, startT, dur, gain) — schedule ONE note (sampler pitch-shifts for transpose)
//   releaseAll()                  — stop every sounding/scheduled voice (playback stop)
function wrap(name, inst, output, velMap, twin = null) {
  const toVel = velMap || gainToVelocity
  // Every smplr start() returns a per-VOICE StopFn. We keep them because inst.stop() on a smplr
  // `Sampler` (nylon/cello/violin) does NOT cancel notes scheduled in the FUTURE — so a mid-play
  // reschedule (change instrument/style) left the old pass's future notes ringing UNDER the new
  // pass = two songs at once (P'Aim's "เสียงซ้อน 2 ชั้น" bug). Calling each voice's StopFn cancels
  // its (future or sounding) BufferSource for real. SplendidGrandPiano.stop() already handles this;
  // doing both is harmless. Cleared on every releaseAll, and stopPlayback() runs before each new
  // play, so the list only ever holds the current play's voices.
  const stoppers = []
  return {
    name,
    output, // the makeup gain — the instrument's single output node (for the LAYER-4 mix)
    // `role` (ใบ#135): 'chord' plays on the twin when there is one, so it reaches the chords' volume;
    // anything else — the melody, or a caller that does not say (ensemble · MP3) — plays on the main one.
    fire(midi, startT, dur, gain, role) {
      const voice = role === 'chord' && twin ? twin.instrument : inst
      const stop = voice.start({ note: Math.round(midi), time: startT, duration: Math.max(0.12, dur), velocity: toVel(gain) })
      if (typeof stop === 'function') stoppers.push(stop)
    },
    releaseAll() {
      stoppers.splice(0).forEach((s) => { try { s() } catch { /* voice already gone */ } })
      try { inst.stop() } catch { /* already stopped */ }
      if (twin) { try { twin.instrument.stop() } catch { /* already stopped */ } }
    },
    // Re-route the whole instrument into `node` (reverb/pan bus) instead of context.destination.
    // Idempotent per play: disconnect any prior wiring first so repeated plays don't stack sends.
    setDestination(node) { this.setDestinations(node, node) },
    // ใบ#135 — the melody into one node, the chords (the twin) into another. Without a twin the chords
    // come out of the main instrument, so they follow the melody's node.
    setDestinations(melodyNode, chordNode) {
      try { output.disconnect() } catch { /* not connected */ }
      output.connect(melodyNode)
      if (twin) {
        try { twin.output.disconnect() } catch { /* not connected */ }
        twin.output.connect(chordNode)
      }
    },
  }
}

// Return the ready wrapper for (name, context) if its samples are already loaded, else null.
// Synchronous — the caller uses this to decide "sampler now" vs "synth now" without awaiting.
export function getReadyInstrument(name, context) {
  const e = cache.get(cacheKey(name, context))
  return e && e.ready ? e.wrapper : null
}

// Kick off loading (name, context) if not started; resolves to the ready wrapper (or null if
// the instrument is unknown / load failed → caller stays on the synth). Idempotent: repeated
// calls share one load. Preload with this on mount so the instrument is usually ready by first play.
export async function loadInstrument(name, context, { onProgress } = {}) {
  const key = cacheKey(name, context)
  const existing = cache.get(key)
  if (existing) return existing.loading
  const e = { instrument: null, ready: false, wrapper: null, loading: null }
  // an offline (MP3) context is used for one song only — keeping it here held every finished song's
  // context (and its sound) in memory for good
  if (typeof context.startRendering !== 'function') cache.set(key, e)
  e.loading = createInstrument(name, context, onProgress)
    .then((res) => {
      if (!res) { cache.delete(key); return null } // unknown name → no instrument
      e.instrument = res.instrument
      // smplr instruments expose a `load` promise (Soundfont/Sampler also `.loaded`); await
      // whichever is present so we only mark ready once the samples have actually decoded.
      const loaded = res.instrument.load ?? res.instrument.loaded ?? Promise.resolve()
      return Promise.resolve(loaded)
        .then(() => {
          // ใบ#135 — the chords' twin, from samples the loader already holds. If it cannot be made, the
          // instrument still plays: the chords then share the melody's output (one volume for both).
          if (!res.makeTwin) return null
          try {
            const twin = res.makeTwin()
            const twinLoaded = twin.instrument.load ?? twin.instrument.loaded ?? Promise.resolve()
            return Promise.resolve(twinLoaded).then(() => twin, () => null)
          } catch { return null }
        })
        .then((twin) => {
          e.ready = true
          e.wrapper = wrap(name, res.instrument, res.output, res.velMap, twin)
          return e.wrapper
        })
    })
    .catch((err) => { cache.delete(key); throw err }) // failed load → drop so a retry can re-load
  // swallow the rejection on the stored promise so an un-awaited preload can't crash the app;
  // callers that await get the real result/rejection.
  e.loading.catch(() => {})
  return e.loading
}

// True if the given instrument name is a real-sample instrument this module can load (vs the
// built-in 'synth'). Lets the viewer/scheduler treat 'synth' as the always-instant default.
export function isSampledInstrument(name) {
  return Object.prototype.hasOwnProperty.call(REGISTRY, name)
}
