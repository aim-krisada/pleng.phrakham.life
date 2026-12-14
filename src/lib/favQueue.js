import { shownTitle } from './songTitle.js'
// ▶ เล่นเพลงที่ชอบต่อกันเป็นรายการ — และเล่นต่อได้ตอนปิดจอ (พี่เอม 13 ธ.ค. 2569, มือถือ Android:
// "ถึงแม้ปิด app แล้วก็ยังเล่นเพลงได้ ... ติ๊กเลือกว่าเล่นเพลงไหนบ้าง แล้วก็เลือกวนเล่นได้").
//
// WHY A FILE, NOT THE LIVE PLAYER: the song page plays by scheduling notes on a live AudioContext.
// A phone stops that the moment the screen goes off or another app comes in front. What a phone DOES
// keep playing is an <audio> element — and it gives it the lock-screen / notification controls
// (Media Session). So each song is rendered once into a sound file in the browser (the same
// renderSongToBuffer the MP3 download uses — same notes, same instrument), handed to ONE <audio>
// element, and the next song is rendered while this one plays. WAV, not MP3: no encoding step, so the
// next song is ready sooner; it only lives in memory for this listening.
//
// Nothing leaves the device. Which favorites are ticked, the repeat mode and shuffle stay in localStorage.
import { ref, computed, shallowRef } from 'vue'
import { storeKey, getStored, putStored, isStored, limitBytes, storedBytes } from './favAudioStore.js'
import { t } from './i18n.js'
import { oneVerseContent } from './oneVerse.js'

export const PICK_KEY = 'pleng.favQueue.skip' // the favorites NOT ticked (so a new ★ starts ticked)
export const MODE_KEY = 'pleng.favQueue.mode'
export const SHUFFLE_KEY = 'pleng.favQueue.shuffle'
export const AHEAD_KEY = 'pleng.favQueue.ahead'
export const LENGTH_KEY = 'pleng.favQueue.length'

// ปุ่มวน — pressed in this order
export const REPEAT_MODES = ['all', 'one', 'off']
export const REPEAT_LABEL = { all: 'วนทั้งรายการ', one: 'วนเพลงเดียว', off: 'เล่นจบแล้วหยุด' }
export function nextRepeatMode(m) {
  const i = REPEAT_MODES.indexOf(m)
  return REPEAT_MODES[(i + 1) % REPEAT_MODES.length]
}

// What plays after song i of n when it ends by itself. null = stop.
export function nextAfterEnd(i, n, mode) {
  if (n <= 0) return null
  if (mode === 'one') return i
  if (i + 1 < n) return i + 1
  return mode === 'all' ? 0 : null
}
// ⏭ / ⏮ pressed by hand — always moves, wrapping round (even in 'off': pressing ⏭ on the last song
// starts the first again rather than doing nothing).
export const stepIndex = (i, n, d) => (n <= 0 ? 0 : (((i + d) % n) + n) % n)

// Fisher–Yates; `rand` is injectable for tests
export function shuffled(list, rand = Math.random) {
  const a = [...list]
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1))
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

// Float32 mono PCM → a 16-bit WAV file (what <audio> plays on every phone).
export function pcmToWav(samples, sampleRate) {
  const n = samples.length
  const buf = new ArrayBuffer(44 + n * 2)
  const v = new DataView(buf)
  const str = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)) }
  str(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); str(8, 'WAVE')
  str(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true)
  v.setUint32(24, sampleRate, true); v.setUint32(28, sampleRate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true)
  str(36, 'data'); v.setUint32(40, n * 2, true)
  for (let i = 0; i < n; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]))
    v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true)
  }
  return buf
}

function readJson(key, fallback) {
  try { const v = JSON.parse(localStorage.getItem(key)); return v ?? fallback } catch { return fallback }
}
function writeJson(key, v) {
  try { localStorage.setItem(key, JSON.stringify(v)) } catch { /* storage blocked — works for this visit */ }
}

// ---- ติ๊กเลือก ----
export const skipped = ref(new Set((readJson(PICK_KEY, []) || []).map(String)))
export function isPicked(id) { return !skipped.value.has(String(id)) }
export function setPicked(id, on) {
  const next = new Set(skipped.value)
  if (on) next.delete(String(id)); else next.add(String(id))
  skipped.value = next
  writeJson(PICK_KEY, [...next])
}
export function setAllPicked(ids, on) {
  const next = new Set(skipped.value)
  for (const id of ids) { if (on) next.delete(String(id)); else next.add(String(id)) }
  skipped.value = next
  writeJson(PICK_KEY, [...next])
}

// ---- ติ๊กเลือกในเล่ม (พี่เปา · พี่เอม 13 ธ.ค. 2569) ----
// หน้าแรกติ๊กเลือกเล่ม · ในเล่มติ๊กเลือกเพลง — แบบเดียวกับเพลงที่ชอบ: เริ่มติ๊กไว้ทุกอัน จำเฉพาะอันที่เอาติ๊กออก
// แยกกล่องจากเพลงที่ชอบ ⇒ เอาติ๊กออกในเล่มไม่ไปกระทบหน้าเพลงที่ชอบ
export function pickSet(key) {
  const off = ref(new Set((readJson(key, []) || []).map(String)))
  const save = (next) => { off.value = next; writeJson(key, [...next]) }
  return {
    off,
    isPicked: (id) => !off.value.has(String(id)),
    setPicked(id, on) {
      const next = new Set(off.value)
      if (on) next.delete(String(id)); else next.add(String(id))
      save(next)
    },
    setAllPicked(ids, on) {
      const next = new Set(off.value)
      for (const id of ids) { if (on) next.delete(String(id)); else next.add(String(id)) }
      save(next)
    },
  }
}
export const bookSongPicks = pickSet('pleng.bookQueue.skip')
export const bookPicks = pickSet('pleng.bookQueue.skipBooks')

// ---- โหมดวน / สลับ ----
export const repeatMode = ref(REPEAT_MODES.includes(readJson(MODE_KEY, 'all')) ? readJson(MODE_KEY, 'all') : 'all')
export function cycleRepeat() {
  repeatMode.value = nextRepeatMode(repeatMode.value)
  writeJson(MODE_KEY, repeatMode.value)
  if (audio) audio.loop = repeatMode.value === 'one'
}
export const shuffleOn = ref(readJson(SHUFFLE_KEY, false) === true)
export function toggleShuffle() {
  shuffleOn.value = !shuffleOn.value
  writeJson(SHUFFLE_KEY, shuffleOn.value)
  // while a list is playing, it takes effect at once: the song now playing stays, the ones still to come
  // are shuffled (on) or put back in the page's order (off)
  if (!queue.value.length || !original.length) return
  const cur = queue.value[index.value]
  if (shuffleOn.value) {
    // เทียบด้วยเลขเพลง: ของในรายการที่กำลังเล่นถูกห่อไว้ ไม่ใช่ชิ้นเดียวกับ original (เดิมเพลงนี้จึงซ้ำ 2 ครั้ง)
    const rest = original.filter((s) => String(s.id) !== String(cur?.id))
    queue.value = [cur, ...shuffled(rest)]
    index.value = 0
  } else {
    queue.value = [...original]
    index.value = Math.max(0, original.findIndex((s) => String(s.id) === String(cur?.id)))
  }
  trimCacheSoon()
}

// ---- ตัวเล่น ----
export const queue = ref([]) // song objects, in play order
let original = [] // the list as the page gave it (to undo a shuffle)
// The favorites page hands the bar what ▶ should start before anything plays (components/QueueBar.vue):
// { picked, total, play } — or null on every other page.
export const launcher = shallowRef(null)
export function setLauncher(v) { launcher.value = v }
export const index = ref(0)
export const status = ref('idle') // 'idle' | 'preparing' | 'playing' | 'paused'
export const errorText = ref('')
export const position = ref(0) // seconds
export const duration = ref(0)
export const current = computed(() => queue.value[index.value] || null)
// กำลังเตรียมเพลงไปกี่ % (พี่เอม 13 ธ.ค. 2569 "กด play แล้วควรมี feedback ว่ากำลังทำเพลงอยู่ กี่เปอร์เซ็นต์")
// song id → 0..1. The samples are ~the first 30%, the render the rest.
export const prep = ref({})
export const prepPct = computed(() => Math.round(((current.value && prep.value[String(current.value.id)]) || 0) * 100))
function setPrep(id, f) { prep.value = { ...prep.value, [String(id)]: Math.max(0, Math.min(1, f)) } }
export const stageFraction = ({ stage, fraction }) => (stage === 'load' ? 0.3 * fraction : 0.3 + 0.7 * fraction)
export const active = computed(() => status.value !== 'idle' && queue.value.length > 0)

let audio = null
let gen = 0 // bumps on every new start/stop, so a slow render for an old song never plays
const cache = new Map() // sound key → object URL (current + next only)
const inflight = new Map() // sound key → Promise<AudioBuffer> being made right now (so one song is never made twice at once)
let silentUrl = null
// เว้น 2 วินาทีก่อนเพลงถัดไป (พี่เอม 13 ธ.ค. 2569 "ก่อนจะเริ่มเพลงใหม่อยากให้มีดีเลย์ … สัก 2 วินาที").
// Music apps play straight on (Spotify / Apple Music: no gap by default — their setting is a crossfade for
// songs that run into each other). Hymns are separate songs: a short silence between them sounds like a
// person starting the next one. Fixed, not a setting (KISS — nobody needs to tune it).
// It is a 2-second SILENT FILE played on the same <audio>, not a timer: with the screen off a phone keeps
// an <audio> going but may hold back a page's timers, and the lock screen controls stay alive.
export const GAP_SECONDS = 2
let gapUrl = null
let inGap = false
let gapNext = -1
let soundFor = () => ({}) // (song) → render options; set by the page (the listener's instrument etc.)

export function setSoundOptions(fn) { soundFor = fn }
// ความยาวการเล่น (พี่เปา · พี่เอม 13 ธ.ค. 2569 · N + G): 'full' ทั้งเพลง (ค่าเริ่มต้น) · 'v1' ท่อน 1 + ท่อนรับ (lib/oneVerse.js)
// ใช้กับแถบเล่นรายการเท่านั้น หน้าเพลงเล่นทั้งเพลงเสมอ · ไฟล์ที่เก็บไว้แยกกันตามแบบ (part อยู่ในชื่อไฟล์)
export const LENGTHS = ['full', 'v1']
export const playLength = ref(LENGTHS.includes(readJson(LENGTH_KEY, 'full')) ? readJson(LENGTH_KEY, 'full') : 'full')
const optsFor = (song) => ({ sampleRate: 44100, songId: song.id, ...soundFor(song), ...(playLength.value === 'v1' ? { part: 'v1' } : {}) })
const contentFor = (song, opts) => (opts.part === 'v1' ? oneVerseContent(song.content) : song.content)
// เปลี่ยนแล้วเพลงที่เล่นอยู่เล่นต่อจนจบ เพลงถัดไปเป็นแบบใหม่ (เปลี่ยนกลางเพลงจะกระโดด เพราะความยาวไม่เท่ากัน)
export function setPlayLength(v) {
  if (!LENGTHS.includes(v) || v === playLength.value) return
  playLength.value = v
  writeJson(LENGTH_KEY, v)
  aheadGen++
  if (active.value && status.value !== 'preparing') { trimCache(); readyNext(); prepareAhead() }
}
// which kept file this song would play from, with the sound chosen now (instrument, key, speed …)
export const keyFor = (song) => storeKey(song, optsFor(song))
const metaOf = (song, opts) => ({ id: song.id, inst: opts.instrument || 'grand', number: song.number ?? '', title: song.title_th || '' })

// ---- เตรียมล่วงหน้า (พี่เอม 13 ธ.ค. 2569 "ระหว่างที่เล่นเพลงนึงก็เตรียมเพลงอื่นไปด้วย" · แบบที่พี่เอมอนุมัติ) ----
// 'all' = every ticked song, one after another, each kept on the device · 'next' = only the next song ·
// 'off' = none (each song is made when it is reached). Default 'next' (was 'all' until 13 ธ.ค. 2569).
// It stops by itself — never on the listener's word only — when the phone should be spared (G + N review):
// Data Saver on, or the battery under 30% and not charging. A phone with ≤ 2 GB memory does 'next' only.
export const AHEAD_MODES = ['all', 'next', 'off']
// ค่าตั้งต้น = เตรียมแค่เพลงถัดไป (พี่เอม 13 ธ.ค. 2569 — เล่นทั้งเล่มได้แล้ว เตรียมทุกเพลงจะเยอะเกิน) · คนที่เลือกเองไว้ได้ตามที่เลือก
export const aheadMode = ref(AHEAD_MODES.includes(readJson(AHEAD_KEY, 'next')) ? readJson(AHEAD_KEY, 'next') : 'next')
export function setAheadMode(m) {
  if (!AHEAD_MODES.includes(m)) return
  aheadMode.value = m
  writeJson(AHEAD_KEY, m)
  aheadGen++
  if (active.value && status.value !== 'preparing') { readyNext(); prepareAhead() }
}
export const aheadPaused = ref('') // why preparing ahead stopped by itself ('' = it did not)
export function lowSpec(nav = typeof navigator !== 'undefined' ? navigator : {}) {
  return Number(nav.deviceMemory) > 0 && Number(nav.deviceMemory) <= 2
}
export async function spareReason(nav = typeof navigator !== 'undefined' ? navigator : {}) {
  if (nav.connection?.saveData) return 'เปิดโหมดประหยัดเน็ตอยู่'
  try {
    if (typeof nav.getBattery === 'function') {
      const b = await nav.getBattery()
      if (!b.charging && b.level < 0.3) return 'แบตเหลือน้อยและไม่ได้ชาร์จ'
    }
  } catch { /* no battery info */ }
  return ''
}

// ช่วงรอเพลงถัดไป ให้เครื่องเล่นเปิดเสียงเงียบวนไว้ ไม่หยุดนิ่ง — มือถือปิดจอ ถ้าหน้าเว็บเงียบไปแม้ครู่เดียว
// ระบบจะชะลอหรือพักหน้าเว็บไว้ เพลงถัดไปจึงเริ่มไม่ได้หรือเริ่มแล้วสะดุด (พี่เอม 13 ธ.ค. 2569)
let filler = false
let userPaused = false
let autoResumes = 0
let songStartedAt = 0
const isHidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden'
function silenceUrl() {
  if (!gapUrl) gapUrl = URL.createObjectURL(new Blob([pcmToWav(new Float32Array(8000 * GAP_SECONDS), 8000)], { type: 'audio/wav' }))
  return gapUrl
}

function el() {
  if (audio) return audio
  audio = new Audio()
  audio.preload = 'auto'
  audio.addEventListener('ended', onEnded)
  audio.addEventListener('timeupdate', () => {
    if (inGap || filler) return
    position.value = audio.currentTime || 0
    duration.value = Number.isFinite(audio.duration) ? audio.duration : 0
    updatePosition()
  })
  audio.addEventListener('play', () => { if (status.value !== 'preparing') status.value = 'playing'; setPlaybackState('playing') })
  // a song reaching its end fires 'pause' just before 'ended' — that is not the listener pausing
  audio.addEventListener('pause', () => {
    if (audio.ended || inGap || filler) return
    // พี่เอม 13 ธ.ค. 2569 (Android ปิดจอ): "จบเพลงจะขึ้นเพลงใหม่ เล่นไปนิดเดียวก็หยุด พอเปิดจอใหม่เล่นต่อได้"
    // ⇒ เพลงหยุดเองโดยคนฟังไม่ได้กด ในช่วงแรกของเพลง ขณะปิดจอ → สั่งเล่นต่อเอง (ไม่เกิน 2 ครั้งต่อเพลง)
    // ⛔ ไม่ทำเมื่อคนฟังกดหยุดเอง หรือเพลงเล่นมานานแล้ว (เช่นสายเข้ากลางเพลง ระบบหยุดให้ ต้องไม่ดังขึ้นมาเอง)
    if (!userPaused && status.value === 'playing' && isHidden() && autoResumes < 2 && Date.now() - songStartedAt < 30000) {
      autoResumes++
      const my = gen
      setTimeout(() => { if (my === gen && audio.paused && !userPaused) audio.play().catch(() => {}) }, 400)
      return
    }
    if (status.value === 'playing') status.value = 'paused'
    setPlaybackState('paused')
  })
  return audio
}

// make a song's sound (or join the making already under way); the progress goes to `prep`
// `quiet`: made in the background (prepared ahead, เตรียมเสียงทุกเพลง) — no progress: the progress pauses
// the render 20 times, and the pauses hold up the page for a moment (measured 14 ธ.ค. 2569)
function makeBuffer(song, key, opts, { quiet = false } = {}) {
  if (inflight.has(key)) return inflight.get(key)
  const id = String(song.id)
  const p = (async () => {
    setPrep(id, 0)
    const { renderSongToBuffer } = await import('./audioExport.js')
    const buf = await renderSongToBuffer(contentFor(song, opts), { ...opts, ...(quiet ? {} : { onProgress: (e) => setPrep(id, stageFraction(e)) }) })
    setPrep(id, 1)
    return buf
  })()
  inflight.set(key, p)
  p.finally(() => inflight.delete(key)).catch(() => {})
  return p
}

async function renderUrl(song) {
  const opts = optsFor(song)
  const key = storeKey(song, opts)
  if (cache.has(key)) return cache.get(key)
  const p = (async () => {
    // made before on this device → play the kept file at once
    const kept = await getStored(key)
    if (kept) { setPrep(song.id, 1); return URL.createObjectURL(kept) }
    const fresh = !inflight.has(key) // already being made ahead → that one keeps it
    const buf = await makeBuffer(song, key, opts)
    if (fresh) keepOnDevice(key, buf, metaOf(song, opts))
    return URL.createObjectURL(new Blob([pcmToWav(buf.getChannelData(0), buf.sampleRate)], { type: 'audio/wav' }))
  })()
  cache.set(key, p)
  try { return await p } catch (e) { cache.delete(key); throw e }
}

// Shrink a just-made song to MP3 and keep it (lib/favAudioStore.js) — one at a time, after the song has
// started, so it never holds up the sound. A failure only means it is made again next time.
let keepChain = Promise.resolve(true)
function keepOnDevice(key, buf, meta, how = {}) {
  keepChain = keepChain.then(async () => {
    const { encodeMp3 } = await import('./mp3OffThread.js')
    const blob = await encodeMp3(buf.getChannelData(0), { sampleRate: buf.sampleRate, kbps: 96 }) // beside the page, so taps stay quick
    return putStored(key, blob, meta, { protect: playingKeys(), ...how })
  }).catch(() => false)
  return keepChain
}
// the file playing now keeps its key even after a sound choice changed (its blob must not be dropped mid-song)
let playingKey = ''
const playingKeys = () => [playingKey, ...[current.value, queue.value[peekNext()]].filter(Boolean).map(keyFor)].filter(Boolean)

// the next song, ready in memory, so it starts the moment this one ends
function readyNext() {
  if (aheadMode.value === 'off') return
  const nx = queue.value[peekNext()]
  if (nx && nx !== current.value) renderUrl(nx).catch(() => {})
}

// the songs still to come, in play order (round to the start when the list repeats)
function upcoming() {
  const n = queue.value.length
  const out = []
  for (let d = 1; d < n; d++) {
    const i = index.value + d
    if (i >= n && repeatMode.value === 'off') break
    out.push(queue.value[i % n])
  }
  return out
}

// every ticked song made and kept, one at a time, while the list plays
let aheadGen = 0
async function prepareAhead() {
  const my = ++aheadGen
  aheadPaused.value = ''
  if (aheadMode.value !== 'all' || lowSpec()) return
  const nextSong = queue.value[peekNext()]
  for (const song of upcoming()) {
    if (my !== aheadGen || !active.value) return
    if (song === nextSong) { try { await renderUrl(song) } catch { /* skipped when reached */ } continue }
    const opts = optsFor(song)
    const key = storeKey(song, opts)
    if (isStored(key)) continue
    const why = await spareReason()
    if (why) { if (my === aheadGen) aheadPaused.value = why; return }
    await keepChain // the last one is still being shrunk — one heavy job at a time
    if (my !== aheadGen || !active.value) return
    let buf
    try { buf = await makeBuffer(song, key, opts, { quiet: true }) } catch { continue }
    if (my !== aheadGen) return
    const ok = await keepOnDevice(key, buf, metaOf(song, opts), { room: false })
    if (!ok) { if (my === aheadGen) aheadPaused.value = 'ที่เก็บเต็มตามที่ตั้งไว้'; return }
  }
}

// The instrument (or another sound choice) changed while a list plays: the song now playing keeps
// playing, its new sound is made, then swapped in at the same moment of the song. The kept files of the
// old sound stay (switching back is instant). What is prepared ahead follows the new sound.
export const swapping = ref(false)
export async function soundChanged() {
  aheadGen++
  if (!active.value) return
  if (status.value === 'preparing') return playAt(index.value) // not playing yet — start again with the new sound
  const song = current.value
  const my = gen
  const keep = keyFor(song)
  for (const [k, p] of cache) if (k !== keep) { cache.delete(k); Promise.resolve(p).then((u) => { if (!audio || audio.src !== u) URL.revokeObjectURL(u) }).catch(() => {}) }
  swapping.value = true
  let url
  try { url = await renderUrl(song) } catch { swapping.value = false; return }
  swapping.value = false
  if (my !== gen || current.value !== song) return
  const a = el()
  const old = a.src
  const t = a.currentTime
  const wasPlaying = !a.paused
  if (old !== url) {
    a.src = url
    a.loop = repeatMode.value === 'one'
    const seek = () => { try { a.currentTime = Math.min(t, Math.max(0, (a.duration || t) - 0.2)) } catch { /* ignore */ } }
    if (a.readyState >= 1) seek(); else a.addEventListener('loadedmetadata', seek, { once: true })
    if (wasPlaying) a.play().catch(() => {})
    if (old && old.startsWith('blob:')) URL.revokeObjectURL(old)
  }
  readyNext()
  prepareAhead()
}

// keep only the current song's file and the next one — a song is a few MB
function trimCache() {
  const keep = new Set(playingKeys())
  for (const [k, p] of cache) {
    if (!keep.has(k)) { cache.delete(k); Promise.resolve(p).then((u) => URL.revokeObjectURL(u)).catch(() => {}) }
  }
}
// the songs after this one changed (shuffle) — drop a "next" that is no longer next, ready the new one
function trimCacheSoon() {
  trimCache()
  if (status.value !== 'preparing') { readyNext(); prepareAhead() }
}
function peekNext() {
  const n = nextAfterEnd(index.value, queue.value.length, repeatMode.value === 'one' ? 'all' : repeatMode.value)
  return n == null ? -1 : n
}

// เพลงที่เล่นผ่านมาแล้ว เรียงตามที่ได้ฟังจริง — ⏮ ย้อนไล่ไปได้เรื่อย ๆ แม้สลับเพลงอยู่ (พี่เปา 13 ธ.ค. 2569)
let history = []
async function playAt(i, back = false) {
  const my = ++gen
  inGap = false
  // the song that was taken out of the ticks has finished — it leaves the list now
  if (dropAfter && String(queue.value[index.value]?.id) === dropAfter && String(queue.value[i]?.id) !== dropAfter) {
    const gone = index.value
    queue.value = queue.value.filter((_, k) => k !== gone)
    if (i > gone) i--
    index.value = Math.min(gone, queue.value.length - 1)
    dropAfter = ''
    if (!queue.value.length) return stop()
  }
  const was = queue.value[index.value]
  if (!back && status.value !== 'idle' && was && String(was.id) !== String(queue.value[i]?.id)) {
    history.push(String(was.id))
    if (history.length > 500) history.shift()
  }
  index.value = i
  const song = queue.value[i]
  if (!song) return stop()
  status.value = 'preparing'
  errorText.value = ''
  position.value = 0
  duration.value = 0
  setMetadata(song)
  const a = el()
  userPaused = false
  autoResumes = 0
  // the old song stops; silence plays on while this one is made (never a still player — see filler)
  filler = true
  a.loop = true
  a.src = silenceUrl()
  a.play().catch(() => {})
  let url
  try { url = await renderUrl(song) } catch {
    if (my !== gen) return
    filler = false
    errorText.value = t('เตรียมเพลง {title} ไม่สำเร็จ — ข้ามไปเพลงถัดไป', { title: shownTitle(song) })
    const n = nextAfterEnd(i, queue.value.length, repeatMode.value === 'one' ? 'all' : repeatMode.value)
    return n == null || n === i ? stop() : playAt(n)
  }
  if (my !== gen) return
  filler = false
  playingKey = keyFor(song)
  a.src = url
  a.loop = repeatMode.value === 'one'
  songStartedAt = Date.now()
  try { await a.play(); status.value = 'playing' } catch { status.value = 'paused' }
  trimCache()
  // get the next song ready while this one plays — a few seconds in, so the heavy making of the next
  // sound does not land on the moment this one starts (the phone is slowest then, with the screen off)
  setTimeout(() => { if (my === gen) { readyNext(); prepareAhead() } }, AHEAD_DELAY_MS)
}

export let AHEAD_DELAY_MS = 4000
export function setAheadDelayForTest(ms) { AHEAD_DELAY_MS = ms }
function onEnded() {
  if (filler) return
  if (inGap) { inGap = false; return playAt(gapNext) } // the silence is over
  if (status.value !== 'playing') return // the silent unlock clip, or a song still being prepared
  const n = nextAfterEnd(index.value, queue.value.length, repeatMode.value)
  if (n == null) { status.value = 'paused'; position.value = 0; setPlaybackState('paused'); return }
  inGap = true
  gapNext = n
  const a = el()
  a.loop = false
  a.src = silenceUrl()
  a.play().catch(() => { inGap = false; playAt(n) })
}

// Start a list. Called from the button press itself, so the phone allows the sound.
let album = ''
// which list is playing: 'fav' · 'book:<code>' · 'shelf' — so ticks on that same screen can change it
export const queueSource = ref('')
export function startQueue(songs, albumName = '', source = '') {
  album = albumName
  queueSource.value = source
  if (!songs?.length) return
  window.dispatchEvent(new CustomEvent('pleng:queue-start')) // the song page stops its own playing
  const a = el()
  // unlock <audio> inside the tap: play a silent instant now, the real file follows after rendering
  if (!silentUrl) silentUrl = URL.createObjectURL(new Blob([pcmToWav(new Float32Array(2205), 22050)], { type: 'audio/wav' }))
  a.loop = false
  a.src = silentUrl
  a.play().catch(() => {})
  for (const p of cache.values()) Promise.resolve(p).then((u) => URL.revokeObjectURL(u)).catch(() => {})
  cache.clear()
  original = [...songs]
  history = []
  dropAfter = ''
  queue.value = shuffleOn.value ? shuffled(songs) : [...songs]
  installMediaSession()
  playAt(0, true) // รายการใหม่ ⇒ ไม่มีเพลงก่อนหน้า
}
// พี่เปา · พี่เอม 13 ธ.ค. 2569: "เลือกเอาเล่มใหญ่ออกแล้ว ยังกดเล่นเพลงเล่มใหญ่ได้อยู่"
// ⇒ ติ๊กเปลี่ยนระหว่างเล่น รายการที่กำลังเล่นเปลี่ยนตาม · เพลงที่เล่นอยู่เล่นต่อจนจบ (ไม่ตัดกลางเพลง)
// แล้วไปเพลงถัดไปที่ยังติ๊กอยู่ · เปิดสลับเพลงอยู่ ลำดับสลับเดิมของเพลงที่ยังอยู่ไม่เปลี่ยน
export function updateQueue(songs) {
  if (!queue.value.length) return
  const id = (s) => String(s?.id)
  const cur = queue.value[index.value]
  const want = new Set(songs.map(id))
  original = [...songs]
  if (shuffleOn.value) {
    const kept = queue.value.filter((s, i) => i > index.value && want.has(id(s)))
    const had = new Set([id(cur), ...queue.value.map(id)])
    const added = songs.filter((s) => !had.has(id(s)))
    const before = queue.value.filter((s, i) => i < index.value && want.has(id(s)))
    queue.value = [...before, cur, ...kept, ...shuffled(added)]
    index.value = before.length
  } else if (want.has(id(cur))) {
    queue.value = [...songs]
    index.value = songs.findIndex((s) => id(s) === id(cur))
  } else {
    // this song was taken out: it plays to its end, then the next ticked one after it in the old order
    const after = queue.value.slice(index.value + 1).find((s) => want.has(id(s)))
    const at = after ? songs.findIndex((s) => id(s) === id(after)) : songs.length
    queue.value = [...songs.slice(0, at), cur, ...songs.slice(at)]
    index.value = at
    dropAfter = id(cur) // taken out — not played again on the next round
  }
  trimCacheSoon()
}
let dropAfter = ''

export function togglePause() {
  if (!audio || !active.value) return
  if (status.value === 'preparing') return
  userPaused = !audio.paused
  if (audio.paused) {
    window.dispatchEvent(new CustomEvent('pleng:queue-start'))
    if (audio.ended || (status.value === 'paused' && position.value === 0 && audio.currentTime === 0)) audio.currentTime = 0
    audio.play().catch(() => {})
  } else audio.pause()
}
export function seekTo(sec) {
  if (audio && Number.isFinite(sec)) audio.currentTime = Math.max(0, sec)
}
export function pauseQueue() {
  if (audio && !audio.paused) { userPaused = true; audio.pause() }
}
export const next = () => active.value && playAt(stepIndex(index.value, queue.value.length, 1))
// ⏮ = กลับไปเพลงที่เล่นก่อนหน้านี้ กดซ้ำย้อนต่อไปได้เรื่อย ๆ (พี่เปา 13 ธ.ค. 2569 — เดิมเลยไป 3 วินาทีแล้วกดจะเริ่มเพลงเดิมใหม่
// ทำให้ดูเหมือนย้อนไม่ได้) · ยังไม่มีเพลงก่อนหน้า ⇒ เริ่มเพลงนี้ใหม่
export const prev = () => {
  if (!active.value) return
  while (history.length) {
    const id = history.pop()
    const i = queue.value.findIndex((s) => String(s.id) === id)
    if (i >= 0) return playAt(i, true)
  }
  if (audio) { audio.currentTime = 0; if (audio.paused && status.value !== 'preparing') audio.play().catch(() => {}) }
}
export function stop() {
  gen++
  inGap = false
  filler = false
  aheadGen++
  if (audio) { userPaused = true; audio.pause(); audio.removeAttribute('src'); audio.load() }
  for (const p of cache.values()) Promise.resolve(p).then((u) => URL.revokeObjectURL(u)).catch(() => {})
  cache.clear()
  queue.value = []
  original = []
  history = []
  index.value = 0
  status.value = 'idle'
  position.value = 0
  duration.value = 0
  setPlaybackState('none')
  if (typeof navigator !== 'undefined' && navigator.mediaSession) navigator.mediaSession.metadata = null
}

// ---- หน้าจอล็อก / แถบแจ้งเตือน (Media Session) ----
function ms() { return typeof navigator !== 'undefined' ? navigator.mediaSession : null }
let msInstalled = false
function installMediaSession() {
  const s = ms()
  if (!s || msInstalled) return
  msInstalled = true
  const on = (a, f) => { try { s.setActionHandler(a, f) } catch { /* action not supported here */ } }
  on('play', () => togglePause())
  on('pause', () => togglePause())
  on('previoustrack', () => prev())
  on('nexttrack', () => next())
  on('stop', () => stop())
  on('seekto', (d) => seekTo(d.seekTime))
}
function setMetadata(song) {
  const s = ms()
  if (!s || typeof window.MediaMetadata !== 'function') return
  const base = import.meta.env?.BASE_URL || '/'
  s.metadata = new window.MediaMetadata({
    title: [song.number, shownTitle(song)].filter((x) => x != null && x !== '').join(' '),
    artist: t('เพลง.พระคำ.ชีวิต'),
    album: album || t('เพลงที่ชอบ'),
    artwork: [
      { src: base + 'android-chrome-192x192.png', sizes: '192x192', type: 'image/png' },
      { src: base + 'android-chrome-512x512.png', sizes: '512x512', type: 'image/png' },
    ],
  })
}
function setPlaybackState(v) { const s = ms(); if (s) try { s.playbackState = v } catch { /* old browser */ } }
function updatePosition() {
  const s = ms()
  if (!s?.setPositionState || !audio || !(duration.value > 0)) return
  try { s.setPositionState({ duration: duration.value, position: Math.min(position.value, duration.value), playbackRate: 1 }) } catch { /* ignore */ }
}

// ---- เตรียมเสียงทุกเพลงในรายการ ทีเดียว (พี่เอม 13 ธ.ค. 2569 · แบบจาก N + G) ----
// "กว่าจะเริ่มเพลงใหม่มานาน" ⇒ ปุ่มเดียวเตรียมเสียงทุกเพลงที่ติ๊กไว้เก็บในเครื่อง แต่ก่อนเริ่มบอกขนาด เวลา
// พื้นที่ว่าง และที่จะเหลือ ให้คนใช้ตัดสินใจเอง (components/PrepareAll.vue) · ตามเครื่องดนตรีและความยาวที่เลือกไว้
// ⛔ ไม่ดันเพลงอื่นที่เก็บไว้ออก: เกินที่จำกัดก็หยุด (ถามขยายที่จำกัดก่อนเริ่ม)
const MP3_BYTES_PER_SEC = 96000 / 8 // kept files are 96 kbps MP3 (keepOnDevice)
const MAKE_KEY = 'pleng.favQueue.makeRate' // seconds of making per second of song, measured on THIS device
const DEFAULT_RATE = 0.15 // until this device has made a song: about 18 s for a 2-minute hymn (making + keeping)
function noteMakeTime(ms, songSec) {
  if (!(songSec > 5) || !(ms > 0)) return
  const r = ms / 1000 / songSec
  const old = Number(readJson(MAKE_KEY, 0)) || r
  writeJson(MAKE_KEY, old * 0.7 + r * 0.3)
}
// inst: another instrument than the one chosen now (เตรียมเสียงทุกเพลง can make เปียโน and กีตาร์ both)
const optsWith = (song, part, inst) => {
  const o = { sampleRate: 44100, songId: song.id, ...soundFor(song, inst), ...(part === 'v1' ? { part: 'v1' } : {}) }
  if (inst) o.instrument = inst
  return o
}

// how long a song plays — worked out once per song (1,000 songs took 0.3–0.8 s each time on a fast computer)
const secondsMemo = new WeakMap() // content → { full, v1 }
function songSeconds(A, content, part) {
  let m = secondsMemo.get(content)
  if (!m) secondsMemo.set(content, (m = {}))
  if (m[part] == null) {
    const c = part === 'v1' ? oneVerseContent(content) : content
    try { m[part] = A.notesDurationSec(A.exportPlayNotes(c), Number(content.bpm) || 92) } catch { m[part] = 120 }
  }
  return m[part]
}
// how much a list would take with this length ('full' | 'v1'): songs still to make · bytes · seconds of making
// insts: the instruments to make ([] or none = the one chosen now) · n counts a song once per instrument, songs once
export async function estimateList(songs, part = playLength.value, insts = null) {
  const A = await import('./audioExport.js')
  const rate = Number(readJson(MAKE_KEY, 0)) || DEFAULT_RATE
  let n = 0
  let sec = 0
  let ready = 0
  const ids = new Set() // songs with at least one sound still to make
  for (const inst of insts?.length ? insts : [undefined]) {
    for (const s of songs) {
      if (!s?.content) continue
      if (isStored(storeKey(s, optsWith(s, part, inst)))) { ready++; continue }
      const d = songSeconds(A, s.content, part)
      n++
      ids.add(String(s.id))
      sec += d + 1
    }
  }
  return { n, songs: ids.size, ready, bytes: Math.round(sec * MP3_BYTES_PER_SEC), makeSec: Math.round(sec * rate + n * 0.5) }
}
// room under the limit the listener set, and on the phone itself (rough — the browser's own estimate)
export async function roomNow() {
  let free = null
  try {
    const e = await navigator.storage?.estimate?.()
    if (e && e.quota) free = Math.max(0, e.quota - (e.usage || 0))
  } catch { /* unknown */ }
  return { free, underLimit: Math.max(0, limitBytes.value - storedBytes.value), limit: limitBytes.value }
}

export const bulk = ref(null) // { done, total, failed, full, finished } while (and just after) preparing a list
let bulkGen = 0
let wake = null
// insts: the instruments to make, in order (none = the one chosen now) — every song on the first, then the next
// The job is written down, so if the phone closes the page (another app needed the memory) it carries
// on by itself the next time the site is opened (PrepareAll) — the page need not stay open until it is
// done (พี่เอม 14 ธ.ค. 2569). A page that was only hidden simply continues when it is shown again.
const PENDING_KEY = 'pleng.prepare.pending'
function writePending(v) { try { if (v) localStorage.setItem(PENDING_KEY, JSON.stringify(v)); else localStorage.removeItem(PENDING_KEY) } catch { /* private mode */ } }
export function pendingPrepare() {
  try { const v = JSON.parse(localStorage.getItem(PENDING_KEY)); return v && Array.isArray(v.ids) ? v : null } catch { return null }
}
if (typeof document !== 'undefined') {
  // the screen lock is let go whenever the page is hidden — take it again on coming back
  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState !== 'visible' || !bulk.value || bulk.value.finished) return
    try { wake = await navigator.wakeLock?.request?.('screen') } catch { wake = null }
  })
}

export async function prepareList(songs, insts = null) {
  const my = ++bulkGen
  const part = playLength.value
  writePending({ ids: songs.map((s) => String(s.id)), insts })
  const todo = []
  for (const inst of insts?.length ? insts : [undefined]) {
    for (const s of songs) if (s?.content && !isStored(storeKey(s, optsWith(s, part, inst)))) todo.push([s, inst])
  }
  bulk.value = { done: 0, total: todo.length, failed: 0 }
  try { wake = await navigator.wakeLock?.request?.('screen') } catch { wake = null } // keep the screen on while making
  for (const [s, inst] of todo) {
    if (my !== bulkGen) return
    const opts = optsWith(s, part, inst)
    const key = storeKey(s, opts)
    if (!isStored(key)) {
      await keepChain
      if (my !== bulkGen) return
      const t0 = Date.now()
      let buf
      try { buf = await makeBuffer(s, key, opts, { quiet: true }) } catch { bulk.value = { ...bulk.value, done: bulk.value.done + 1, failed: bulk.value.failed + 1 }; continue }
      if (my !== bulkGen) return
      const ok = await keepOnDevice(key, buf, metaOf(s, opts), { room: false })
      noteMakeTime(Date.now() - t0, buf.duration) // the next estimate uses how fast THIS phone really is
      if (!ok && !isStored(key)) { bulk.value = { ...bulk.value, full: true, finished: true }; writePending(null); releaseWake(); return }
    }
    if (my !== bulkGen) return
    bulk.value = { ...bulk.value, done: bulk.value.done + 1 }
  }
  if (my === bulkGen) { bulk.value = { ...bulk.value, finished: true }; writePending(null); releaseWake() }
}
function releaseWake() { try { wake?.release?.() } catch { /* gone */ } wake = null }
export function stopPrepare() { bulkGen++; bulk.value = null; writePending(null); releaseWake() }
