import { ref, computed, watch } from 'vue'
import { supabase } from './supabase.js'
import { ENABLED_ENSEMBLES, ENABLED_INSTRUMENTS } from './lib/soundOptions.js'
import { normalizeVolume, effectiveVolume, publishLevels } from './lib/volume.js'
import { orderLangs } from './lib/songModel.js'
import { forgetClosedSongs } from './lib/catalogSource.js'

// Song currently open in the viewer — drives the navbar download tool.
export const currentSong = ref(null)

// พี่เอม 5 พ.ย. 2569 — แชร์ ส่ง "หน้าที่อยู่" เสมอ. The home page (/) holds several views (shelf · a เล่ม ·
// เพลงที่ชอบ · a list someone sent) that the route path alone cannot tell apart, so SongList puts the
// view it is showing here as { url, title } and the top bar's แชร์ sends that. null = use the path.
export const pageShare = ref(null)

// ใบ v3/pleng#147 — "สร้างเพลงใหม่" lives in the shared top bar (desktop) / ☰ (phone). When the song surface
// (Studio) is already on screen, the bar does not navigate: it bumps this and Studio starts the new song
// itself — asking first if the editor holds unsaved work. Anywhere else the bar just opens /studio.
export const newSongRequest = ref(0)

// ---- text size — ONE value for the whole site (ใบ v3/pleng#142) ----
// Set from the one Aa button on the shared top bar (components/FontTool.vue), on every page.
// พี่เอม 2 พ.ย. 2569: one value everywhere — ฝึกร้อง, แผ่นเพลง, แก้ไข and the plain pages
// (รายการเพลง · คู่มือ · เกี่ยวกับเรา, scaled in App.vue) all follow it. This retires ใบ#101/#119's
// separate editor size: its stored key is cleared once below, and the ฝึกร้อง value (the page a
// song opens on) is the one that stays. Steps 0.8–2.2 (80%–220%), persisted across reloads.
const FS_KEY = 'pleng.readingFontScale'
const clampFs = (v) => Math.min(2.2, Math.max(0.8, Math.round(v * 10) / 10))
export const readingFontScale = ref((() => {
  try {
    const v = parseFloat(localStorage.getItem(FS_KEY))
    if (v >= 0.8 && v <= 2.2) return v
  } catch { /* ignore */ }
  return 1
})())
watch(readingFontScale, (v) => {
  try { localStorage.setItem(FS_KEY, String(v)) } catch { /* ignore */ }
})
try { localStorage.removeItem('pleng.editorFontScale') } catch { /* storage blocked — nothing to clear */ }
export function bumpFontScale(d) { readingFontScale.value = clampFs(readingFontScale.value + d) }
export function resetFontScale() { readingFontScale.value = 1 }
// ใบ v3/pleng#188 — a typed size in percent (กดที่ตัวเลขแล้วพิมพ์) keeps its exact percent, inside 80–220
export function setFontPct(pct) {
  const n = Number(pct)
  if (!Number.isFinite(n)) return
  readingFontScale.value = Math.min(2.2, Math.max(0.8, Math.round(n) / 100))
}

export function setFontScale(v) { readingFontScale.value = clampFs(v) }

// ---- ฝึกร้อง: what the sheet shows + how เนื้อล้วน is written (ใบ v3/pleng#100) ----
// พี่เอม 4 ต.ค. 2569: "เปิดเพลงใหม่ต้อง set ทุกครั้ง" — the แสดงผล choice (ครบ · เนื้อ+คอร์ด · เนื้อ+โน้ต · เนื้อล้วน ·
// โน้ตล้วน) and the เนื้อล้วน writing (split = แยกพยางค์ · join = ติดกันเป็นวรรค) are remembered on this device, no
// login, like the text size. An unknown stored value falls back to the default.
const DISPLAY_KEY = 'pleng.sheetDisplay'
export const SHEET_DISPLAYS = ['all', 'chord', 'note', 'lyric', 'noteonly']
export const sheetDisplay = ref((() => {
  try { const v = localStorage.getItem(DISPLAY_KEY); if (SHEET_DISPLAYS.includes(v)) return v } catch { /* ignore */ }
  return 'lyric' // พี่เอม 20 ธ.ค. 2569 — most readers do not use the numbered notes (was 'all')
})())
watch(sheetDisplay, (v) => { try { localStorage.setItem(DISPLAY_KEY, v) } catch { /* ignore */ } })
// พี่เอม 20 ธ.ค. 2569 — เนื้อล้วน on ฝึกร้อง: the words as big as they can be while the longest line still fits
// this screen, so the size follows each reader's own screen (SongViewer works it out). Aa ก− / ก+ there moves
// the words up or down FROM that fitted size (lyricFitAdjust) and leaves the other pages' size alone;
// "คืนค่าปกติ" puts it back to the plain fit.
const FIT_ADJ_KEY = 'pleng.lyricFitAdjust'
export const lyricFitAdjust = ref((() => {
  try { const v = parseFloat(localStorage.getItem(FIT_ADJ_KEY)); if (v >= -1.4 && v <= 1.4) return v } catch { /* ignore */ }
  return 0
})())
watch(lyricFitAdjust, (v) => { try { localStorage.setItem(FIT_ADJ_KEY, String(v)) } catch { /* ignore */ } })
// the size on screen while a เนื้อล้วน song is fitted (null otherwise) — Aa shows it as its %
export const lyricFitScale = ref(null)
export const fitTotal = (fit, adj) => Math.min(2.2, Math.max(0.8, Math.round((fit + adj) * 100) / 100))
export function stepFontScale(d) {
  if (lyricFitScale.value == null) return bumpFontScale(d)
  lyricFitAdjust.value = Math.round((lyricFitAdjust.value + d) * 100) / 100
}
export function typeFontPct(pct) {
  const n = Number(pct)
  if (lyricFitScale.value == null || !Number.isFinite(n)) return setFontPct(pct)
  const fit = lyricFitScale.value - lyricFitAdjust.value
  lyricFitAdjust.value = Math.round((Math.min(2.2, Math.max(0.8, n / 100)) - fit) * 100) / 100
}
export function resetFontAll() { readingFontScale.value = 1; lyricFitAdjust.value = 0 }
// ONE reset for everyone (พี่เอม 20 ธ.ค. 2569): every device opens songs once more on ฝึกร้อง · เนื้อล้วน with the
// fitted size, whatever it had before. The flag makes it once: a choice made after it stays.
const RESET_20DEC_KEY = 'pleng.reset20Dec2569'
try {
  if (localStorage.getItem(RESET_20DEC_KEY) !== '1') {
    sheetDisplay.value = 'lyric'
    lyricFitAdjust.value = 0
    localStorage.setItem('pleng.viewMode', 'sing') // lib/viewMode.js — ฝึกร้อง, not แผ่นเพลง
    localStorage.setItem(DISPLAY_KEY, 'lyric')
    localStorage.setItem(FIT_ADJ_KEY, '0')
    localStorage.setItem(RESET_20DEC_KEY, '1')
  }
} catch { /* a device that cannot save starts at the defaults anyway */ }
// ใบ v1#158 — which LANGUAGES of a song's words to show (ไทย · English · 中文, several at once). ONE choice for
// แผ่นเพลง, ฝึกร้อง and แก้ไข, kept across songs on this device. Stored as a JSON list; anything unreadable or
// empty falls back to Thai. What each song actually shows is worked out from this (songModel.shownLangs).
const SONG_LANGS_KEY = 'pleng.songLangs'
export function readSongLangs(raw) {
  try {
    const v = orderLangs(JSON.parse(raw))
    if (v.length) return v
  } catch { /* not a list — use the default */ }
  return ['th']
}
export const songLangChoice = ref((() => {
  try { return readSongLangs(localStorage.getItem(SONG_LANGS_KEY)) } catch { return ['th'] }
})())
watch(songLangChoice, (v) => { try { localStorage.setItem(SONG_LANGS_KEY, JSON.stringify(v)) } catch { /* ignore */ } })
export function setSongLangChoice(list) {
  const v = orderLangs(list)
  songLangChoice.value = v.length ? v : ['th']
}
// ใบ v3/pleng#190 — จีนเต็ม (trad) / จีนย่อ (simp): how traditional Chinese words are shown (lib/zhScript.js).
// One choice for every page, kept on this device. Default = as the book prints it (traditional).
const ZH_SCRIPT_KEY = 'pleng.zhScript'
export const ZH_SCRIPTS = ['trad', 'simp']
export const zhScript = ref((() => {
  try { const v = localStorage.getItem(ZH_SCRIPT_KEY); if (ZH_SCRIPTS.includes(v)) return v } catch { /* ignore */ }
  return 'trad'
})())
watch(zhScript, (v) => { try { localStorage.setItem(ZH_SCRIPT_KEY, v) } catch { /* ignore */ } })
const LYRIC_JOIN_KEY = 'pleng.lyricJoin'
// split = แยกพยางค์ · join = ติดกันเป็นวรรคตามทำนอง (ใบ#100) · book = ตามต้นฉบับ, the breaks the printed
// songbook drew (ใบ#105). ใบ v3/pleng#161 — the default (never picked, or an unknown stored value) is now 'join'
// (it was 'split'). A value the reader really picked is kept. The watch below writes only on a change, so a
// stored 'pleng.lyricJoin' always means the reader picked it on ฝึกร้อง.
export const LYRIC_JOINS = ['split', 'join', 'book']
export const LYRIC_JOIN_DEFAULT = 'join'
export const lyricJoin = ref((() => {
  try { const v = localStorage.getItem(LYRIC_JOIN_KEY); if (LYRIC_JOINS.includes(v)) return v } catch { /* ignore */ }
  return LYRIC_JOIN_DEFAULT
})())
watch(lyricJoin, (v) => { try { localStorage.setItem(LYRIC_JOIN_KEY, v) } catch { /* ignore */ } })
// ใบ v3/pleng#101 — แผ่นเพลง remembers its OWN way of writing the lyrics (พี่เอม 5 ต.ค. 2569: "แต่ละหน้าจำค่าของตัวเอง"):
// a pick on one page never changes the other. ฝึกร้อง keeps `lyricJoin` above (its key from ใบ#100, so what readers
// set there stays). The first time the sheet has no value of its own it starts from `lyricJoin` — what the sheet
// showed the reader while the two pages shared one value — and writes it down at once, so from then on the two
// live apart and a later pick on ฝึกร้อง no longer reaches the sheet.
// ใบ v3/pleng#161 — that seed used to write 'split' (the old default) on almost every device without the reader
// picking anything. So ONCE per device (flag 'pleng.lyricJoinDefaultV2'): a stored sheet 'split' while ฝึกร้อง has
// no stored pick came from that seed, not from the reader → treat it as unset (→ 'join'). After the flag is set a
// stored 'split' is a real pick and stays. Seeding still writes at once (keeps the two pages apart), but now it
// writes either the reader's real ฝึกร้อง pick or the new default 'join' — never a value nobody chose.
const SHEET_LYRIC_JOIN_KEY = 'pleng.sheetLyricJoin'
const LYRIC_JOIN_MIGRATED_KEY = 'pleng.lyricJoinDefaultV2'
export const sheetLyricJoin = ref((() => {
  try {
    let v = localStorage.getItem(SHEET_LYRIC_JOIN_KEY)
    if (localStorage.getItem(LYRIC_JOIN_MIGRATED_KEY) !== '1') {
      if (v === 'split' && localStorage.getItem(LYRIC_JOIN_KEY) === null) v = null // the old seed, not a pick
      localStorage.setItem(LYRIC_JOIN_MIGRATED_KEY, '1')
    }
    if (LYRIC_JOINS.includes(v)) return v
  } catch { /* ignore */ }
  const seed = lyricJoin.value // the reader's ฝึกร้อง pick, or LYRIC_JOIN_DEFAULT when there is none
  try { localStorage.setItem(SHEET_LYRIC_JOIN_KEY, seed) } catch { /* ignore */ }
  return seed
})())
watch(sheetLyricJoin, (v) => { try { localStorage.setItem(SHEET_LYRIC_JOIN_KEY, v) } catch { /* ignore */ } })

// ---- reader Thai typeface (per-user · site-wide · localStorage) ----
// A whole-site Thai typeface preference. 'default' = the loopless Noto Sans Thai the app
// ships with; 'looped' = Noto Sans Thai Looped (มีหัว). Per-user like readingFontScale —
// each browser keeps its own choice, nothing is shared, so there is no auth gate: a reader
// only ever changes their own view. Applied by toggling data-font on <html>; index.html
// sets the same attribute pre-paint (from the same key) so a reload never flashes the
// default cut. Latin + monospace notation are unaffected — CSS swaps only the Thai family.
const FONT_KEY = 'pleng.siteFont'
const FONTS = ['default', 'looped']
function applySiteFont(v) {
  try {
    const el = document.documentElement
    if (v === 'looped') el.setAttribute('data-font', 'looped')
    else el.removeAttribute('data-font')
  } catch { /* no DOM (unit tests / SSR) — the ref still holds the value */ }
}
export const siteFont = ref((() => {
  try {
    const v = localStorage.getItem(FONT_KEY)
    if (FONTS.includes(v)) return v
  } catch { /* ignore */ }
  return 'default'
})())
watch(siteFont, (v) => {
  try { localStorage.setItem(FONT_KEY, v) } catch { /* ignore */ }
  applySiteFont(v)
})
// ใบ v3/pleng#188 — ตัวหนา for the song's words, with either typeface. Default = ปกติ (พี่เอม 6 ธ.ค. 2569).
// data-bold on <html>, set pre-paint by index.html from the same key, styled in styles.css.
const BOLD_KEY = 'pleng.fontBold'
export const fontBold = ref((() => { try { return localStorage.getItem(BOLD_KEY) === '1' } catch { return false } })())
watch(fontBold, (v) => {
  try { localStorage.setItem(BOLD_KEY, v ? '1' : '0') } catch { /* ignore */ }
  try { if (v) document.documentElement.setAttribute('data-bold', '1'); else document.documentElement.removeAttribute('data-bold') } catch { /* no DOM */ }
})
// Reassert on module load so a host without the index.html bootstrap (tests, embeds) still
// reflects the saved choice; index.html already did this before paint in the real app.
applySiteFont(siteFont.value)
export function setSiteFont(v) { if (FONTS.includes(v)) siteFont.value = v }

// ---- sound mode for playback (B104 · which voices you HEAR) ----
// Separate from the visual "แสดงผล" layer (sound ≠ what's on screen). Three modes, mirroring
// the sheet: 'melody' (tune only — the long-standing behaviour), 'chords' (the chord pad
// only), 'both'. DEFAULT = 'melody' so existing users' playback doesn't change under them.
// Per-browser, persisted like readingFontScale/siteFont; every play path (ฟังท่อน · ฟังทั้ง
// เพลง · MP3) reads this so they always agree.
const SOUND_KEY = 'pleng.soundMode'
const SOUND_MODES = ['melody', 'chords', 'both']
export const soundMode = ref((() => {
  try {
    const v = localStorage.getItem(SOUND_KEY)
    if (SOUND_MODES.includes(v)) return v
  } catch { /* ignore */ }
  return 'both' // หน้าฝึกร้อง default = รวม (ทำนอง+คอร์ด · P'Aim 13 ก.ค.)
})())
watch(soundMode, (v) => {
  try { localStorage.setItem(SOUND_KEY, v) } catch { /* ignore */ }
})
export function setSoundMode(v) { if (SOUND_MODES.includes(v)) soundMode.value = v }

// ---- play style for the arranger (B107 P2 · HOW it's performed) ----
// Separate from soundMode (which VOICES) — this is how the piano plays them:
//   'plain'       — arranger OFF: notes exactly as printed, dead on the grid (ตรวจโน้ต / ฝึก).
//   'calm'        — เปียโนสงบ preset (held pad + pedal bass + gentle reverb).
//   'arrangement' — เปียโนบรรเลง preset (arpeggio + drop-2 + humanize + room). DEFAULT (เพราะสุดก่อน).
// Per-browser, persisted — so someone who prefers 'plain' for note-checking keeps it without
// fighting the default (§6a localStorage). Maps to an arranger cfg in the viewer.
const STYLE_KEY = 'pleng.playStyle'
const PLAY_STYLES = ['plain', 'calm', 'arrangement']
export const playStyle = ref((() => {
  try {
    const v = localStorage.getItem(STYLE_KEY)
    if (PLAY_STYLES.includes(v)) return v
  } catch { /* ignore */ }
  return 'arrangement'
})())
watch(playStyle, (v) => {
  try { localStorage.setItem(STYLE_KEY, v) } catch { /* ignore */ }
})
// ข้อ 1 (BPM auto · P'Aim 13 ก.ค.): until the listener explicitly picks a style, the viewer chooses
// บรรเลง/สงบ per the song's tempo (recommendRecipe) and highlights that button. `styleAuto` = "no
// explicit choice yet" (no stored key). The first setPlayStyle turns it off for good — the pick
// persists and auto never overrides it again.
export const styleAuto = ref((() => {
  try { return localStorage.getItem(STYLE_KEY) == null } catch { /* ignore */ }
  return true
})())
export function setPlayStyle(v) {
  if (!PLAY_STYLES.includes(v)) return
  styleAuto.value = false
  playStyle.value = v
}

// ---- sparkle level (B107 P2 · ข้อ 3) — loudness of the high "ประกาย" embellishment as a FRACTION
// of the melody (0.7 = 30% under). Only affects the บรรเลง preset. Tunable LIVE so P'Aim dials
// "ประกายพอดี" by ear; persisted per browser. Range 0.3–0.9 (never as loud as the melody).
const SPARKLE_KEY = 'pleng.sparkleLevel'
export const sparkleLevel = ref((() => {
  try { const v = parseFloat(localStorage.getItem(SPARKLE_KEY)); if (v >= 0.3 && v <= 0.9) return v } catch { /* ignore */ }
  return 0.7
})())
watch(sparkleLevel, (v) => { try { localStorage.setItem(SPARKLE_KEY, String(v)) } catch { /* ignore */ } })
export function setSparkleLevel(v) {
  const n = Math.max(0.3, Math.min(0.9, Number(v)))
  if (!Number.isNaN(n)) sparkleLevel.value = n
}

// ---- arranger technique overrides (ROUND 2 · "ปรับละเอียด" menu — P'Aim: เลือกเปิด/ปิดเองได้) ----
// A per-browser map { <techniqueKey>: value } that OVERRIDES the current preset's default for each
// technique (see src/lib/arranger/techniques.js for the list + how each maps to cfg). Only keys the
// listener explicitly changed are stored; the rest follow the preset. Persisted so a chosen setup
// survives reloads; the viewer merges it into the arrangeCfg (buildArrangeCfg) for both live + MP3.
const OVERRIDES_KEY = 'pleng.arrangeOverrides'
export const arrangeOverrides = ref((() => {
  try { const v = JSON.parse(localStorage.getItem(OVERRIDES_KEY)); if (v && typeof v === 'object') return v } catch { /* ignore */ }
  return {}
})())
watch(arrangeOverrides, (v) => { try { localStorage.setItem(OVERRIDES_KEY, JSON.stringify(v)) } catch { /* ignore */ } }, { deep: true })
// set one technique (new object → the viewer's computed arrangeCfg + watcher re-schedule fire)
export function setArrangeOverride(key, value) { arrangeOverrides.value = { ...arrangeOverrides.value, [key]: value } }
// back to the preset defaults (clear all overrides)
export function resetArrangeOverrides(keys = null) {
  if (!keys) { arrangeOverrides.value = {}; return }
  const next = { ...arrangeOverrides.value }
  for (const k of keys) delete next[k]
  arrangeOverrides.value = next
}

// ---- ensemble mode + lead instrument (B107 P2 · แกน 1 "เสียง") ----
// The spec's axis 1: เดี่ยว (one instrument the whole song) vs เต็มวง/นำวง (a lead instrument +
// auto-filled accompaniment). Step 9 ships all five SOLO instruments (samples self-hosted); เต็มวง
// (auto-filled accompaniment) is still "เร็ว ๆ นี้" while SA designs the ensemble sound. The picks
// persist so someone's chosen instrument survives reloads (§6a localStorage).
// PIANO-ONLY (P'Aim 2026-07-27): the allowed sets come from soundOptions.js (ENABLED_*), the ONE
// switch. That is deliberate — it also closes the stale-pick trap: someone who left "เต็มวง" or
// "กีตาร์" in localStorage fails the `includes()` below and falls back to เดี่ยว + เปียโน instead
// of sitting on a mode the UI can no longer show (which used to mean "กดฟังแล้วเงียบ").
const ENSEMBLE_KEY = 'pleng.ensembleMode'
const ENSEMBLE_MODES = ENABLED_ENSEMBLES
// DEFAULT (หน้าฝึกร้อง · P'Aim 13 ก.ค. final จากภาพ): เปียโนเดี่ยว (รวม · เดี่ยว · เปียโน · บรรเลง).
// (หน้าแก้เพลง มี state แยก editorEnsemble ที่ default = solo สำหรับพี่เปาตรวจโน้ต.)
export const ensembleMode = ref((() => {
  try { const v = localStorage.getItem(ENSEMBLE_KEY); if (ENSEMBLE_MODES.includes(v)) return v } catch { /* ignore */ }
  return 'solo'
})())
watch(ensembleMode, (v) => { try { localStorage.setItem(ENSEMBLE_KEY, v) } catch { /* ignore */ } })
// Instruments the picker can actually SELECT (see ENABLED_INSTRUMENTS in soundOptions.js — the
// single switch). Same fallback story as ENSEMBLE_MODES above.
export const READY_INSTRUMENTS = ENABLED_INSTRUMENTS
const INSTR_KEY = 'pleng.leadInstrument'
export const leadInstrument = ref((() => {
  try { const v = localStorage.getItem(INSTR_KEY); if (READY_INSTRUMENTS.includes(v)) return v } catch { /* ignore */ }
  return 'grand'
})())
watch(leadInstrument, (v) => { try { localStorage.setItem(INSTR_KEY, v) } catch { /* ignore */ } })
export function setEnsembleMode(v) { if (ENSEMBLE_MODES.includes(v)) ensembleMode.value = v }
export function setLeadInstrument(v) { if (READY_INSTRUMENTS.includes(v)) leadInstrument.value = v }

// ---- ใบ v3/pleng#135: how loud the melody and the chords play (lib/volume.js) ----
// Two sources, and the listener's own always wins (พี่เอม 22 ต.ค. 2569):
//   listenerVolume — this person's own setting, kept in THIS browser (no login needed). null = never set
//                    (or reset): they follow the site default, and keep following it when it changes.
//   siteVolume     — the default an approver sets for everyone, read from the server (site_settings,
//                    db/013). null = none saved, or the table is not installed yet: today's sound.
// playVolume is what actually plays; every change is published to the audio engine at once.
const VOLUME_KEY = 'pleng.volume.v1'
export const listenerVolume = ref((() => {
  try { return normalizeVolume(JSON.parse(localStorage.getItem(VOLUME_KEY))) } catch { /* ignore */ }
  return null
})())
watch(listenerVolume, (v) => {
  try { if (v) localStorage.setItem(VOLUME_KEY, JSON.stringify(v)); else localStorage.removeItem(VOLUME_KEY) } catch { /* ignore */ }
}, { deep: true })
export const siteVolume = ref(null)
export const playVolume = computed(() => effectiveVolume(listenerVolume.value, siteVolume.value))
watch(playVolume, (v) => publishLevels(v), { immediate: true })
export function setListenerVolume(v) { listenerVolume.value = normalizeVolume(v) }
// "คืนค่าเริ่มต้น" on the listener's panel: drop their own, follow the site again
export function resetListenerVolume() { listenerVolume.value = null }

const SITE_VOLUME_KEY = 'playback_volume'
let siteVolumeLoad = null
// Read the site default once per page load (the panel and the docks call this when they mount). Any
// failure — offline, or the table not installed yet — leaves siteVolume null, so the page plays today's
// sound and nothing breaks. `force` re-reads (after an approver saves).
export function loadSiteVolume({ force = false } = {}) {
  if (siteVolumeLoad && !force) return siteVolumeLoad
  siteVolumeLoad = (async () => {
    try {
      const { data, error } = await supabase.from('site_settings').select('value').eq('key', SITE_VOLUME_KEY).limit(1)
      if (!error && Array.isArray(data) && data[0]) siteVolume.value = normalizeVolume(data[0].value)
    } catch { /* offline / no table → keep today's sound */ }
  })()
  return siteVolumeLoad
}
// Approver only (the table's RLS refuses anyone else). Shows the new level locally at once, then stores
// it. Returns null on success, or 'no-table' when db/013 has not been run yet, or the error message.
export function previewSiteVolume(v) { siteVolume.value = normalizeVolume(v) }
export async function saveSiteVolume(v) {
  const value = normalizeVolume(v)
  if (!value) return 'invalid'
  siteVolume.value = value
  try {
    const { error } = await supabase.from('site_settings').upsert({ key: SITE_VOLUME_KEY, value })
    if (!error) return null
    // 42P01 = Postgres "no such table"; PGRST205 = the API cannot find it in its schema cache
    if (error.code === '42P01' || error.code === 'PGRST205') return 'no-table'
    return error.message || 'error'
  } catch (e) {
    return e?.message || 'error'
  }
}

// ---- แก้เพลง (editor) page's OWN sound state (B107 step 9 · P'Aim 13 ก.ค.) ----
// The editor remembers its sound choices SEPARATELY from ฝึกร้อง (own localStorage keys), with a
// PLAINEST default — Grand · เดี่ยว · ทำนองอย่างเดียว · ตรงโน้ต — so พี่เปา checks the raw printed
// notes on load, but can open the same "เสียงดนตรี" popover to switch to a fuller sound if wanted.
function editorSoundRef(key, allowed, dflt) {
  const LS = `pleng.editor.${key}`
  const r = ref((() => { try { const v = localStorage.getItem(LS); if (allowed.includes(v)) return v } catch { /* ignore */ } return dflt })())
  watch(r, (v) => { try { localStorage.setItem(LS, v) } catch { /* ignore */ } })
  return r
}
export const editorSound = editorSoundRef('sound', SOUND_MODES, 'melody')
export const editorEnsemble = editorSoundRef('ensemble', ENSEMBLE_MODES, 'solo')
export const editorInstrument = editorSoundRef('instrument', READY_INSTRUMENTS, 'grand')
export const editorStyle = editorSoundRef('style', PLAY_STYLES, 'plain')
export function setEditorSound(v) { if (SOUND_MODES.includes(v)) editorSound.value = v }
export function setEditorEnsemble(v) { if (ENSEMBLE_MODES.includes(v)) editorEnsemble.value = v }
export function setEditorInstrument(v) { if (READY_INSTRUMENTS.includes(v)) editorInstrument.value = v }
export function setEditorStyle(v) { if (PLAY_STYLES.includes(v)) editorStyle.value = v }

// Which shell-bar menu is open ('site' | 'file' | 'manage' | 'mode' | null). Shared so
// the app-wide ShellBar and a page's teleported menus are one open-at-a-time system.
export const shellMenu = ref(null)

// Supabase email links (recovery / invite / email change) land as
// #access_token=…&type=X. Read the type synchronously at load, before supabase-js
// parses and strips the fragment — the hash router would otherwise treat it as a
// bogus route. App.vue redirects home for any of these.
const linkType = (() => {
  try {
    return new URLSearchParams(window.location.hash.slice(1)).get('type')
  } catch {
    return null
  }
})()

// ---- shared auth state (navbar profile tool + Studio both read this) ----
export const session = ref(null)
export const profile = ref(null) // { role, display_name }
export const legacy = ref(false) // true when the draft tables are not installed
// recovery link OR first-time invite both need the user to set a password.
export const recovering = ref(linkType === 'recovery' || linkType === 'invite')
export const inviteMode = ref(linkType === 'invite') // tweaks the wording only
export const emailChanged = ref(linkType === 'email_change')

// ---- permission tiers (single source of truth · DS-02) ----
// The line that matters is "can you STORE into the shared library", not "can you edit":
// ANYONE may open and edit a song (keeping their work as their own JSON). Logging in
// unlocks saving drafts / sending for review; being an approver unlocks publishing to
// the public list + delete / restore. Every mode reads gating from these three getters
// instead of poking at `session` / `profile` on its own.
//   tier       : 'anon' | 'editor' | 'approver'
//   canStore   : editor+   — may save a draft / send for review
//   canApprove : approver  — may publish / delete / restore
// `legacy` (draft tables not installed) is treated as approver so a bare Supabase still
// edits + publishes directly, exactly as before.
export const tier = computed(() =>
  !session.value
    ? 'anon'
    : legacy.value || profile.value?.role === 'approver'
      ? 'approver'
      : 'editor',
)
export const canStore = computed(() => tier.value !== 'anon')
export const canApprove = computed(() => tier.value === 'approver')

let inited = false
export async function initAuth() {
  if (inited) return
  inited = true
  const { data } = await supabase.auth.getSession()
  session.value = data.session
  supabase.auth.onAuthStateChange((event, s) => {
    session.value = s
    // Belt-and-suspenders for reset links (invite is caught by linkType above).
    if (event === 'PASSWORD_RECOVERY') recovering.value = true
    loadProfile()
  })
  await loadProfile()
}

async function loadProfile() {
  profile.value = null
  if (!session.value) return
  const { data, error } = await supabase
    .from('profiles')
    .select('role, display_name')
    .eq('id', session.value.user.id)
    .single()
  if (error) {
    if (error.code === '42P01' || error.code === 'PGRST205') legacy.value = true
    else profile.value = { role: 'editor', display_name: session.value.user.email }
  } else {
    profile.value = data
  }
}

export async function login(email, password) {
  const { error } = await supabase.auth.signInWithPassword({ email, password })
  return error
}

export async function logout() {
  await supabase.auth.signOut()
  forgetClosedSongs() // db/030 — closed songs kept for quick visits leave this device with the account
}

export async function updatePassword(password) {
  const { error } = await supabase.auth.updateUser({ password })
  if (!error) recovering.value = false
  return error
}

export async function requestPasswordReset(email) {
  // redirectTo lands back on this origin as #access_token=…&type=recovery,
  // which initAuth's PASSWORD_RECOVERY handler turns into the set-password form.
  const { error } = await supabase.auth.resetPasswordForEmail(email, {
    redirectTo: window.location.origin + window.location.pathname,
  })
  return error
}

// Rename self via the security-definer RPC (db/003) — display_name only, never role.
export async function updateDisplayName(name) {
  const { error } = await supabase.rpc('update_my_display_name', { new_name: name })
  if (!error) await loadProfile()
  return error
}

// Change own email. Supabase sends a confirmation link to the new address (and,
// if "Secure email change" is on, the old one too); the change applies only after
// it is clicked. redirectTo brings them back here as type=email_change.
export async function updateEmail(email) {
  const { error } = await supabase.auth.updateUser(
    { email },
    { emailRedirectTo: window.location.origin + window.location.pathname },
  )
  return error
}

// ---- draft persistence (DS-D01) ----
// The editor builds the draft row and owns which draft it is editing (currentDraftId);
// the store owns the single Supabase write so "save a draft" is one place, one testable
// action. Without an existingId this is a new draft (insert → returns its new id); with
// one it updates that draft in place. Callers set row.status ('draft' | 'pending').
export async function saveDraftRow(row, existingId) {
  if (existingId) {
    const { error } = await supabase.from('song_drafts').update(row).eq('id', existingId)
    return { id: existingId, error }
  }
  const { data, error } = await supabase.from('song_drafts').insert(row).select('id').single()
  return { id: data?.id ?? null, error }
}

// Change own password while logged in. updateUser() alone would let anyone on an
// open session reset the password, so we re-authenticate with the current one
// first (OWASP: verify current password before change). Returns 'wrong-current'
// if the old password fails, or the update error, or null on success.
export async function changePassword(currentPassword, newPassword) {
  const emailAddr = session.value?.user?.email
  if (!emailAddr) return { message: 'no-session' }
  const { error: reauth } = await supabase.auth.signInWithPassword({
    email: emailAddr,
    password: currentPassword,
  })
  if (reauth) return { message: 'wrong-current' }
  const { error } = await supabase.auth.updateUser({ password: newPassword })
  return error
}
