<script setup>
// SingTransport — the ฝึกร้อง page's DockKey ADAPTER (reference #1 of the library).
// It no longer draws chrome itself: it turns the page's song state (props) into the DockKey
// descriptor list `ITEMS_SING` and hands it to <DockKey>, plus fills the three page-drawn
// cells (ไทม์ไลน์ · เลือกท่อน …) via #cell-<id> slots. The engine owns the bar layout /
// Setting+pin / clamp (ใบ v3/pleng#111: a fixed bottom bar at every width — no drag, no fold,
// no see-through). So ฝึกร้อง = data + custom cells; แผ่นเพลง/แก้ไข add their own
// ITEMS_* to the SAME engine later. Design SSOT: docs/ds/dockkey-library.md +
// docs/design/dockkey-sing-prototype.html.
//
//   Seek row: [ ไทม์ไลน์ ]
//   Buttons:  [ Back ][ Play ][ Fwd ][ ดาวน์โหลด ][ คีย์ ][ ความเร็ว ][ ท่อน ][ เสียง ][ ⚙ ]
//   (ใบ#113: on a wide enough screen the two share ONE row — ไทม์ไลน์ left, the buttons right)
//   (Aa left the bar for the shared top bar — ใบ v3/pleng#142)
//   ⚙ Setting: วนซ้ำ · คอร์ด · แสดงผล · เนื้อร้อง  (each: ปรับ inline · ▲▼ · 📌)
import { ref, computed, onMounted, onUnmounted, watch } from 'vue'
import Icon from './Icon.vue'
import DockKey from './DockKey.vue'
import ExportTool from './ExportTool.vue'
import SoundControl from './SoundControl.vue'
import TempoControl from './TempoControl.vue'
import { t, sectionName } from '../lib/i18n.js'
import { seekLabel, segPx, labelFits } from '../lib/seekLabels.js'

const props = defineProps({
  // ใบ v3/pleng#160 — which face of the song page is showing: 'sing' (ฝึกร้อง) or 'sheet' (แผ่นเพลง)
  viewMode: { type: String, default: 'sing' },
  playing: { type: Boolean, default: false },
  loop: { type: Boolean, default: false },
  frac: { type: Number, default: 0 },
  totalSec: { type: Number, default: 0 },
  // one entry per section OCCURRENCE in play order: { name, frac, startIndex, isHook, active, picked }
  markers: { type: Array, default: () => [] },
  // B102 — the ท่อน sounding now + which pass, for the "รอบ N" badge: { name, round, total } | null
  nowPlaying: { type: Object, default: null },
  // one row per distinct label for the selector: { name, isHook }
  tags: { type: Array, default: () => [] },
  selected: { type: Object, default: () => new Set() }, // Set<name>
  hasSections: { type: Boolean, default: false },
  // page controls as inline descriptors (from SongViewer.settingDescs): display/chord/key/tempo/…
  //   { id, icon, label, kind:'menu'|'action', value, badge, options:[{value,label}], onPick(v) }
  settings: { type: Array, default: () => [] },
  // export (PDF/JSON/MP3) — content + name + the JSON action + MP3 render key/tempo
  content: { type: Object, default: null },
  filenameBase: { type: String, default: 'song' },
  onJson: { type: Function, default: null },
  mp3Bpm: { type: Number, default: 0 },
  mp3Transpose: { type: Number, default: 0 },
  mp3Voices: { type: String, default: 'melody' }, // B104: MP3 honours the chosen sound mode
  // golden-piano — MP3 renders through the SAME arranger as "ฟัง" when these are supplied
  mp3Arranger: { type: Boolean, default: false },
  mp3ArrangeCfg: { type: Object, default: () => ({}) },
  mp3Instrument: { type: String, default: 'synth' },
  mp3SongId: { type: [String, Number], default: undefined },
})
const emit = defineEmits(['toggle-play', 'prev', 'next', 'toggle-loop', 'seek', 'jump', 'toggle-section', 'set-all', 'edit', 'print', 'view-mode'])

// ---------- clock ----------
const two = (n) => String(n).padStart(2, '0')
const fmt = (s) => `${Math.floor(Math.max(0, s) / 60)}:${two(Math.round(Math.max(0, s) % 60))}`
const totalLabel = computed(() => fmt(props.totalSec)) // DS: show total time only
// a screen reader hears which ท่อน the knob is in too (the names under the rail are only drawn)
const seekValueText = computed(() => {
  const time = t('{now} จาก {total}', { now: fmt(props.frac * props.totalSec), total: totalLabel.value })
  const seg = segments.value.findLast((s) => s.left <= props.frac + 1e-9)
  const name = seg ? sectionName(props.markers[segments.value.indexOf(seg)]?.name || '') : ''
  return name ? `${time} · ${name}` : time
})
// B102 — "รอบ N" badge text: the ท่อน sounding now, plus "รอบ n/total" when it repeats (a
// refrain). Empty when idle. Lets the singer see which pass of the refrain is playing (and is
// a live proof the last refrain fires — the badge reaches "รับ • รอบ 4/4").
const nowLabel = computed(() => {
  const n = props.nowPlaying
  if (!n || !n.name) return ''
  return n.total > 1 ? t('{name} • รอบ {round}/{total}', { name: sectionName(n.name), round: n.round, total: n.total }) : sectionName(n.name)
})

// The knob is INSET from both ends of the seek so at the very start/end it doesn't hug the
// dock edge (P'Aim). Everything on the rail — knob, section bars, dividers — maps a 0..1
// fraction into [INSET, width−INSET] via posOf(); the track spans the same inset range; and
// fracAt() inverts it so a tap/drag still lands exactly under the finger (1:1 with the rail).
const INSET = 10 // px each side — with the 8/10px dock padding this keeps the knob ≥10px off both dock edges on every breakpoint
const posOf = (f) => `calc(${INSET}px + ${Math.max(0, Math.min(1, f))} * (100% - ${INSET * 2}px))`
const widthOf = (w) => `calc(${Math.max(0, w)} * (100% - ${INSET * 2}px) - 4px)`

// ---------- selection summary ----------
const selCountLabel = computed(() => {
  const n = props.selected.size
  if (!n) return '·'
  return n === props.tags.length ? t('ทั้งหมด') : `${n}/${props.tags.length}`
})
// a SUBSET of ท่อน is picked (not all · not none) → show the count badge + highlight the button
const isSubset = computed(() => props.selected.size > 0 && props.selected.size < props.tags.length)
const isSelected = (name) => props.selected.has(name)

// ---------- timeline segments (เส้นท่อน — เลือก=น้ำตาล · ไม่เลือก=เทา · หัวอยู่=หนา) ----------
// one bar per occurrence, spanning to the next occurrence's start (DS §3 · reuses markers).
const segments = computed(() => {
  const ms = props.markers
  return ms.map((m, i) => {
    const left = Math.max(0, Math.min(1, m.frac))
    const right = i + 1 < ms.length ? Math.max(left, Math.min(1, ms[i + 1].frac)) : 1
    return { left, width: Math.max(0, right - left), picked: m.picked, active: m.active, label: seekLabel(m.name) }
  })
})
// พี่เอม 20 ธ.ค. 2569 — the ท่อน names under the rail (lib/seekLabels.js): measured against the rail's real width,
// each shown only where it fits its own ท่อน. Text at 12px, weight 600 — the same as .st-lab below.
const railW = ref(0)
let measureCtx = null
function textW(s) {
  if (!s) return 0
  try {
    measureCtx = measureCtx || document.createElement('canvas').getContext('2d')
    if (!measureCtx) return s.length * 8
    measureCtx.font = `600 12px ${getComputedStyle(seekEl.value || document.body).fontFamily}`
    return measureCtx.measureText(s).width
  } catch { return s.length * 8 }
}
const segLabels = computed(() => {
  if (!railW.value) return []
  return segments.value.map((s) => (labelFits(textW(s.label), segPx(s.width, railW.value)) ? s.label : ''))
})
// the rail lives in a DockKey slot that can render after this component mounts (and again when the bar
// changes layout), so follow the element itself rather than reading it once on mount
let railRO = null
onMounted(() => {
  if (typeof ResizeObserver !== 'function') return
  railRO = new ResizeObserver(() => { railW.value = seekEl.value?.clientWidth || 0 })
  watch(seekEl, (el) => {
    railRO.disconnect()
    railW.value = el?.clientWidth || 0
    if (el) railRO.observe(el)
  }, { immediate: true, flush: 'post' })
})
onUnmounted(() => railRO?.disconnect())
// D5: a visible divider at every section boundary (each segment start except the first) so
// a 2-section song clearly reads as 2 parts, not one bar.
const dividers = computed(() => segments.value.slice(1).map((s) => s.left))

// ---------- scrub (tap/drag the bar = วิ่งไปทันที) ----------
const seekEl = ref(null)
let scrubbing = false
function fracAt(e) {
  const r = seekEl.value.getBoundingClientRect()
  // invert posOf(): the rail's usable span is [INSET, width−INSET], so subtract the inset
  // and divide by the inset width — a tap on the visible track maps 1:1 to the knob.
  return Math.max(0, Math.min(1, (e.clientX - r.left - INSET) / (r.width - INSET * 2)))
}
function onSeekDown(e) {
  scrubbing = true
  try { seekEl.value.setPointerCapture(e.pointerId) } catch { /* capture optional */ }
  emit('seek', fracAt(e))
}
function onSeekMove(e) { if (scrubbing) emit('seek', fracAt(e)) }
function onSeekUp() { scrubbing = false }
// ใบ v3/pleng#113 — the seek bar works from the keyboard too (WAI-ARIA slider pattern): Tab reaches
// it, ← → (and ↓ ↑) move 5 seconds, Page Up/Down 10% of the song, Home/End the start/end.
function onSeekKey(e) {
  const step = props.totalSec > 0 ? Math.min(0.1, 5 / props.totalSec) : 0.02
  const k = e.key
  let f = null
  if (k === 'ArrowRight' || k === 'ArrowUp') f = props.frac + step
  else if (k === 'ArrowLeft' || k === 'ArrowDown') f = props.frac - step
  else if (k === 'PageUp') f = props.frac + 0.1
  else if (k === 'PageDown') f = props.frac - 0.1
  else if (k === 'Home') f = 0
  else if (k === 'End') f = 1
  if (f === null) return
  e.preventDefault() // the page must not scroll while the seek bar moves
  emit('seek', Math.max(0, Math.min(1, f)))
}

// ---------- map the page's `settings` into ITEMS_SING controls ----------
const findSetting = (id) => props.settings.find((s) => s.id === id)
function menuControl(id) {
  const s = findSetting(id)
  if (!s) return null
  return { options: s.options, value: s.value, badge: s.badge, onPick: s.onPick }
}

// ---------- "เสียงดนตรี" — the 4 sound axes collapsed into ONE dock button (P'Aim 13 ก.ค.) ----------
// Build the popover groups from the page's four sound settings (เสียงที่เล่น · การบรรเลง ·
// เครื่องดนตรี · อารมณ์/สไตล์). Only the axes the page actually supplies appear.
const SOUND_AXES = [
  { key: 'sound', label: 'เสียงที่เล่น', icon: 'volume-2' },
  { key: 'ensemble', label: 'การบรรเลง', icon: 'blend' },
  { key: 'instrument', label: 'เครื่องดนตรี', icon: 'music' },
  { key: 'style', label: 'อารมณ์ / สไตล์', icon: 'sliders-horizontal' },
  // ประกายเสียงสูง (B107 P2 ข้อ 3) — a live slider; the page supplies it ONLY in บรรเลง mode, so it
  // appears/disappears with the style. Carries `kind:'slider'` + `control` (SoundControl renders it).
  { key: 'sparkle', label: 'ประกายเสียงสูง', icon: 'sparkles' },
  // ROUND 2 — "ปรับละเอียด": a collapsible panel of per-technique toggles/sliders (kind 'advanced').
  { key: 'advanced', label: 'ปรับละเอียด', icon: 'sliders-horizontal' },
]
const soundGroups = computed(() =>
  SOUND_AXES.map((a) => {
    const s = findSetting(a.key)
    if (!s) return null
    // 'advanced' carries the technique rows + handlers; the others carry value/options or a slider control.
    return { ...a, kind: s.kind || 'menu', value: s.value, options: s.options, onPick: s.onPick, control: s.control, rows: s.rows, onSet: s.onSet, onReset: s.onReset, canReset: s.canReset }
  }).filter(Boolean),
)
// the bar button is icon-only — the glyph reflects the current mode/instrument (P'Aim 13 ก.ค.):
// เต็มวง → users · เปียโน → piano · กีตาร์ → guitar · felt/violin/cello → music.
const INSTR_ICON = { grand: 'piano', nylon: 'guitar', felt: 'music', violin: 'music', cello: 'music' }
// a phone narrower than 375px has no room on the play row (360px Androids); 375px and up does, once the
// ฝึกร้อง | แผ่นเพลง pill is a little slimmer there (below) — พี่เอม 8 ธ.ค. 2569: his ~392px phone hid the button
const TINY_Q = '(max-width: 374px)'
const mqTiny = typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia(TINY_Q) : null
const tinyBar = ref(!!mqTiny?.matches)
const onTiny = (e) => { tinyBar.value = e.matches }
onMounted(() => mqTiny?.addEventListener?.('change', onTiny))
onUnmounted(() => mqTiny?.removeEventListener?.('change', onTiny))
const tinyCrowded = computed(() => tinyBar.value && instrChoices.value.length > 1 && !!findSetting('lyricjoin'))
const instrOnPlayRow = computed(() => !tinyBar.value && instrChoices.value.length > 1)
const instrChoices = computed(() => (findSetting('instrument')?.options || []).filter((o) => !o.disabled))
const instrValue = computed(() => findSetting('instrument')?.value)
const instrCtl = computed(() => {
  const s = findSetting('instrument')
  return s ? { options: instrChoices.value, value: s.value, badge: s.badge, onPick: s.onPick } : null
})
const soundIcon = computed(() => {
  if (findSetting('ensemble')?.value === 'ensemble') return 'users'
  return INSTR_ICON[findSetting('instrument')?.value] || 'audio-lines'
})
const hasSound = computed(() => soundGroups.value.length > 0)

// ---------- ความเร็ว (ใบ v3/pleng#102) — fed by the page's `tempo` setting ----------
// The descriptor carries the bpm sounding now (`value`), the song's own stored bpm (`songBpm`, for
// the "ตามเพลง" chip) and `onPick` to set a new one. Any bpm in the allowed window is valid now, so
// the cell no longer uses the setting's `options` list — those became quick-pick chips inside it.
const tempoSetting = computed(() => findSetting('tempo'))
const tempoBpm = computed(() => Number(tempoSetting.value?.value) || 92)
const tempoSongBpm = computed(() => Number(tempoSetting.value?.songBpm) || 0)
// ใบ v3/pleng#103 — อัตราจังหวะของเพลง ('3/4' …) so the tap pad knows a tap may be a whole bar
const tempoTimeSig = computed(() => String(tempoSetting.value?.timeSignature || ''))
// `src` ('tap' | 'ui') travels with the new speed: the page waits out a whole tap run before
// it re-schedules the sound, instead of restarting on every single tap (ใบ v3/pleng#103 ข้อ 2).
function setTempo(v, src) { tempoSetting.value?.onPick?.(v, src) }

// ---------- ITEMS_SING — the descriptor list handed to the engine ----------
const items = computed(() => {
  const keyCtl = menuControl('key')
  const list = [
    // ใบ v3/pleng#160 — ฝึกร้อง | แผ่นเพลง, first on the bar: written as WORDS, never an icon (แผ่นเพลง hidden
    // behind the download icon is exactly why พี่เปา could not find it). It shares the row with เล่น, so the
    // bar is no taller than before.
    { id: 'viewmode', kind: 'slot', name: t('ฝึกร้อง หรือ แผ่นเพลง'), place: { anchor: 'left', row: 1 }, permanent: true },
    { id: 'back', kind: 'btn', name: t('ท่อนก่อน'), icon: 'skip-back', place: { anchor: instrOnPlayRow.value ? 'rightOf:instr' : 'rightOf:viewmode', row: 1 }, hidden: !props.hasSections, run: () => emit('prev') },
    { id: 'play', kind: 'play', name: t('เล่น/หยุด'), place: { anchor: 'rightOf:back', row: 1 }, control: { value: props.playing }, run: () => emit('toggle-play') },
    { id: 'forward', kind: 'btn', name: t('ท่อนถัดไป'), icon: 'skip-forward', place: { anchor: 'rightOf:play', row: 1 }, hidden: !props.hasSections, run: () => emit('next') },
    // พี่เอม 7 ธ.ค. 2569 — วนซ้ำ is part of playing, so it sits with ⏮ ▶ ⏭ (it lived under ⚙, then pinned).
    { id: 'repeat', kind: 'toggle', name: t('วนซ้ำ'), icon: 'repeat', place: { anchor: 'rightOf:forward', row: 1 }, permanent: true, control: { value: props.loop, onToggle: () => emit('toggle-loop') } },
    // เครื่องดนตรี (พี่เอม 8 ธ.ค. 2569): one button showing what you hear (piano / guitar icon); tap → a list with
    // icon + name, tick on the one playing. A list, not a two-part switch, so เชลโล / ดูโอ้ join later as one more line.
    // Where it fits: right after ฝึกร้อง | แผ่นเพลง on the play row (พี่เอม 8 ธ.ค. 2569 — what you hear sits beside where you choose to sing) (a phone from 400px up has room there once buttons are 44px);
    // under 375px that row is full, so it leads the second row (ดาวน์โหลด then moves under ⚙ if เนื้อร้อง is there too).
    { id: 'instr', kind: 'menu', name: t('เครื่องดนตรี'), icon: INSTR_ICON[instrValue.value] || 'music', place: instrOnPlayRow.value ? { anchor: 'rightOf:viewmode', row: 1 } : { row: 2, col: 3.5, span: 1 }, narrowIcon: true, permanent: true, hidden: instrChoices.value.length < 2, control: instrCtl.value },
    // ดาวน์โหลด is not playing: it gave วนซ้ำ its seat on row 1 (a ~370px phone has room for one of them there)
    // the narrowest phones (under 375px) with เนื้อร้อง on the bar: eight buttons cannot fit the second row, so
    // ดาวน์โหลด moves under ⚙ — the instrument stays on the bar (พี่เอม 8 ธ.ค. 2569: "ยังไม่เห็นปุ่มเลือกเครื่องดนตรี")
    tinyCrowded.value
      ? { id: 'export', kind: 'slot', name: t('ดาวน์โหลด'), icon: 'download', default: 'inSetting' }
      : { id: 'export', kind: 'slot', name: t('ดาวน์โหลด'), place: { row: 2, col: 8 } },
    // ใบ v3/pleng#145 — ✎ แก้เพลงนี้: the way into แก้ไข, where Aa used to sit (Aa moved to the top bar, ใบ#142).
    // Everyone sees it — the mission says anyone may edit; only where the work is kept differs (login).
    // ใบ v3/pleng#160 — on the second row, just before ⚙, so ฝึกร้อง | แผ่นเพลง fits the first row beside เล่น on a phone
    { id: 'edit', kind: 'btn', name: t('แก้เพลงนี้'), icon: 'pencil', place: { row: 2, col: 9 }, permanent: true, run: () => emit('edit') },
    { id: 'setting', kind: 'gear', name: t('ตั้งค่า'), place: { anchor: 'right', row: 1 } },
    // `flex` = the ONE row-2 cell allowed to shrink: the rail gives up pixels on a narrow phone so
    // the row (now carrying ความเร็ว too, ใบ#102) can never overflow the dock.
    { id: 'timeslide', kind: 'timeline', name: t('ไทม์ไลน์'), place: { row: 2, col: 1, span: 3 }, flex: '1 1 auto' },
    { id: 'key', kind: 'menu', name: t('คีย์'), icon: 'key-round', place: { row: 2, col: 4, span: 1 }, control: keyCtl },
    // ใบ v3/pleng#102 — ความเร็ว is a BAR cell now, not a ⚙ menu: the number must be readable at all
    // times (ข้อ 4) and a new speed must be ≤3 taps away from the song page (ข้อ 3 — here it is 2:
    // tap the button, tap +). TempoControl draws the button and its popover.
    { id: 'speed', kind: 'slot', name: t('ความเร็ว'), icon: 'gauge', place: { row: 2, col: 5, span: 1 }, permanent: true, hidden: !tempoSetting.value },
    // พี่เอม 6 ธ.ค. 2569 (ใบ v3/pleng#189) — แสดงผล and เนื้อร้อง are used far more than ท่อน and เสียงดนตรี, so they
    // trade places: แสดงผล · เนื้อร้อง sit on the bar, ท่อน · เสียงดนตรี live under ⚙ (pin either back if wanted).
    { id: 'layer', kind: 'menu', name: t('แสดงผล'), icon: 'layers', place: { row: 2, col: 6, span: 1 }, narrowIcon: true, control: menuControl('display') },
    // ใบ v3/pleng#100 — เนื้อล้วน: แยกพยางค์ or ติดกันเป็นวรรค. The page supplies it only while แสดงผล = เนื้อล้วน,
    // so the filter below drops this button in every other display.
    { id: 'lyricjoin', kind: 'menu', name: t('เนื้อร้อง'), icon: 'file-text', place: { row: 2, col: 7, span: 1 }, narrowIcon: true, control: menuControl('lyricjoin') },
    { id: 'tuan', kind: 'sel', name: t('เลือกท่อน'), icon: 'list-music', default: 'inSetting', pinnable: true, hidden: !props.hasSections },
    // B107 step 9 — the ONE "เสียงดนตรี" button (audio-lines) → popover with all 4 sound axes.
    // On row 2 (with the collapsed ท่อน) so row 1's transport never overflows a narrow phone.
    { id: 'soundctl', kind: 'slot', name: t('เสียงดนตรี'), icon: 'audio-lines', default: 'inSetting', pinnable: true, hidden: !hasSound.value },
    { id: 'chord', kind: 'menu', name: t('คอร์ด'), icon: 'guitar', default: 'inSetting', pinnable: true, control: menuControl('chord') },
    // B107 step 9 — เสียงที่เล่น · การบรรเลง · เครื่องดนตรี · อารมณ์/สไตล์ moved into the single
    // "เสียงดนตรี" bar button + popover (soundctl above), so they're no longer separate ⚙ items.
    // ใบ#111 — โปร่งใส is gone: the bar is always solid.
  ]
  // drop menu items whose control the page didn't supply (keeps the engine fed with valid data)
  return list.filter((it) => it.kind !== 'menu' || it.control)
})
</script>

<template>
  <!-- ใบ#111 — a fixed full-width bar at the bottom at every width -->
  <DockKey :items="items" store-key="sing" :label="t('แถบเล่นเพลง')">
    <!-- ===== ไทม์ไลน์ (col 1-3) — tap/drag = seek · เส้นท่อนเชื่อม selection · เวลารวม ===== -->
    <template #cell-timeslide>
      <span class="st-seekwrap">
        <span
          ref="seekEl"
          class="st-seek"
          role="slider"
          :aria-label="t('ตำแหน่งการเล่น — แตะเพื่อไป')"
          tabindex="0"
          :aria-valuenow="Math.round(frac * 100)"
          aria-valuemin="0"
          aria-valuemax="100"
          :aria-valuetext="seekValueText"
          @keydown="onSeekKey"
          @pointerdown="onSeekDown"
          @pointermove="onSeekMove"
          @pointerup="onSeekUp"
          @pointercancel="onSeekUp"
        >
          <span class="st-trk"></span>
          <span
            v-for="(s, i) in segments"
            :key="i"
            class="st-seg"
            :class="{ on: s.picked, cur: s.active }"
            :style="{ left: posOf(s.left), width: widthOf(s.width) }"
          ></span>
          <span v-for="(d, i) in dividers" :key="'d' + i" class="st-div" :style="{ left: posOf(d) }"></span>
          <span
            v-for="(s, i) in segments"
            v-show="segLabels[i]"
            :key="'l' + i"
            class="st-lab"
            :class="{ off: !s.picked }"
            :style="{ left: posOf(s.left + s.width / 2) }"
            aria-hidden="true"
          >{{ segLabels[i] }}</span>
          <span class="st-kn" :style="{ left: posOf(frac) }"></span>
        </span>
        <!-- always in the page (empty while stopped): a live region that is already there is read out
             reliably, and its place beside the slider stays the same, so the bar's one-row/two-row
             choice does not change when the song starts or stops (ใบ#113) -->
        <span class="st-now" data-dk-shrink aria-live="polite">{{ nowLabel }}</span>
        <span class="st-time">{{ totalLabel }}</span>
      </span>
    </template>

    <!-- ===== คีย์ (col 4) drawn by the engine (kind menu) ===== -->

    <!-- ===== ความเร็ว (col 5) — ตัวเลขเห็นตลอด · แตะเพื่อปรับ/เคาะจังหวะ (ใบ v3/pleng#102) ===== -->
    <template #cell-speed="{ open, toggle }">
      <TempoControl :open="open" :value="tempoBpm" :song-bpm="tempoSongBpm" :time-signature="tempoTimeSig" @toggle="toggle" @set="setTempo" />
    </template>

    <!-- ===== เลือกท่อน (col 6) — trigger + selector panel (one-at-a-time via engine) ===== -->
    <template #cell-tuan="{ open, toggle, close }">
      <!-- ICON-ONLY (P'Aim 13 ก.ค. · มือถือแคบ): the "ทั้งหมด" text is dropped to save width. The
           count badge shows ONLY when a SUBSET is picked (ท่อนเดียว/วนซ้ำ) — then the button is also
           highlighted — so "all vs a subset" is still readable without the word. -->
      <button
        class="st-seltrig"
        :class="{ on: open, sub: isSubset }"
        :aria-expanded="open"
        :aria-label="t('เลือกท่อนที่จะฟัง — {count}', { count: selCountLabel })"
        :title="t('เลือกท่อนที่จะฟัง')"
        @click.stop="toggle"
      ><Icon name="list-music" :size="17" /><b v-if="isSubset">{{ selCountLabel }}</b></button>
      <div v-if="open" class="dk-pop st-selpanel" role="menu" @click.stop>
        <div class="st-sshead">{{ t('เลือกท่อนที่จะฟัง') }}</div>
        <div class="st-ssall">
          <button class="st-ssallbtn" @click="emit('set-all', true)">{{ t('ทั้งหมด') }}</button>
          <button class="st-ssallbtn" @click="emit('set-all', false)">{{ t('ไม่เลือก') }}</button>
        </div>
        <div class="st-sslist">
          <button
            v-for="s in tags"
            :key="s.name"
            class="st-ssrow"
            :class="{ on: isSelected(s.name) }"
            :aria-pressed="isSelected(s.name)"
            @click="emit('toggle-section', s.name)"
          >
            <span class="st-cx"><Icon v-if="isSelected(s.name)" name="check" :size="14" /></span>
            <span class="st-ssname">{{ sectionName(s.name) }}</span>
            <span v-if="s.isHook" class="st-hk">{{ t('ฮุก') }}</span>
          </button>
        </div>
      </div>
    </template>

    <!-- ===== ใบ v3/pleng#160 — ฝึกร้อง | แผ่นเพลง: two words, the one showing is filled ===== -->
    <template #cell-viewmode>
      <span class="st-vm" role="group" :aria-label="t('เลือกหน้า ฝึกร้อง หรือ แผ่นเพลง')">
        <button
          type="button"
          class="st-vmbtn dk-ownsize"
          :class="{ on: viewMode !== 'sheet' }"
          :aria-pressed="viewMode !== 'sheet' ? 'true' : 'false'"
          @click="emit('view-mode', 'sing')"
        ><span class="st-vmlbl">{{ t('ฝึกร้อง') }}</span></button>
        <button
          type="button"
          class="st-vmbtn dk-ownsize"
          :class="{ on: viewMode === 'sheet' }"
          :aria-pressed="viewMode === 'sheet' ? 'true' : 'false'"
          @click="emit('view-mode', 'sheet')"
        ><span class="st-vmlbl">{{ t('แผ่นเพลง') }}</span></button>
      </span>
    </template>

    <!-- ===== export (PDF/JSON/MP3) — MP3 in the chosen key/tempo (matches "ฟัง") ===== -->
    <template #cell-export="{ open, toggle, close }">
      <ExportTool
        :content="content"
        :filename-base="filenameBase"
        :on-json="onJson"
        :bpm="mp3Bpm"
        :transpose="mp3Transpose"
        :voices="mp3Voices"
        :arranger="mp3Arranger"
        :arrange-cfg="mp3ArrangeCfg"
        :instrument="mp3Instrument"
        :song-id="mp3SongId"
        :on-print="() => emit('print')"
        :open="open"
        @toggle="toggle"
        @close="close"
      />
    </template>

    <!-- ===== เสียงดนตรี — one button → popover with all 4 sound axes (B107 step 9) ===== -->
    <template #cell-soundctl="{ open, toggle, close }">
      <SoundControl :open="open" :groups="soundGroups" :icon="soundIcon" @toggle="toggle" @close="close" />
    </template>
  </DockKey>
</template>

<style scoped>
/* ===== ใบ v3/pleng#160 — ฝึกร้อง | แผ่นเพลง (a two-part pill, the page showing is filled) =====
   พี่เอม 1 ธ.ค. 2569 "จอเล็ก android ไม่ pixel perfect เช่นเดียวกับ ipad" — what was wrong:
   1. the bar's 48px floor for its buttons (DockKey) beat this rule, so each half was 48px tall inside a 40px
      pill: the overflow was clipped away and the words were centred 4px below the pill's middle. The halves
      now opt out of that floor (dk-ownsize) and are exactly the pill's height.
   2. `font: inherit` came after `line-height: 1` and put the line height back to 1.6.
   3. the filled half was clipped by the pill's rounded edge, leaving a pale hairline inside the border on
      high-density screens. Each half now draws its own border and round corners, so fill and border are
      one shape with nothing between them. The second half lies 1px over the first, so where the halves meet
      on a part-pixel there is no pale gap either: the two borders sit on top of each other as one line.
   Size follows Material 3 segmented buttons: 40px to the eye, a 48px touch target (4px above and below,
   invisible). On a Fold opened flat the bar's buttons are 44px, and the pill is 44px with no extension. */
.st-vm { --vm-h: 40px; --vm-reach: 4px; display: inline-flex; align-items: stretch; height: var(--vm-h); }
.st-vmbtn {
  position: relative; display: inline-flex; align-items: center; justify-content: center;
  box-sizing: border-box; height: var(--vm-h); min-height: 0; min-width: 0; padding: 0 12px;
  border: 1px solid var(--brand); border-radius: 0; background: var(--card, #fff); color: var(--brand);
  font-family: inherit; font-size: 0.9rem; font-weight: 600; line-height: 1; white-space: nowrap; cursor: pointer;
}
.st-vmbtn:first-child { border-radius: calc(var(--vm-h) / 2) 0 0 calc(var(--vm-h) / 2); }
.st-vmbtn:last-child { border-radius: 0 calc(var(--vm-h) / 2) calc(var(--vm-h) / 2) 0; margin-left: -1px; }
.st-vmbtn::before { content: ''; position: absolute; inset: calc(-1px - var(--vm-reach)) 0; }
/* the words: a Thai line box keeps room for the marks above (ึ ้), so where the browser can, trim the box to
   the letters' body (x-height → baseline) and centre THAT (พี่เอม 15 พ.ย. 2569). With line-height 1 the
   untrimmed box lands within half a pixel of the same place, so browsers without text-box look the same. */
.st-vmlbl { display: block; text-box: trim-both ex alphabetic; }
.st-vmbtn.on { background: var(--brand); color: #fff; }
.st-vmbtn:focus-visible { outline: 2px solid var(--brand); outline-offset: 2px; z-index: 1; }
@media (max-width: 420px) { .st-vmbtn { padding: 0 8px; font-size: 0.82rem; } }
/* 375–459px: 5px inside each half so the เครื่องดนตรี button still fits the play row (พี่เอม 8 ธ.ค. 2569) */
@media (min-width: 375px) and (max-width: 459px) { .st-vm:not(.st-inst) .st-vmbtn { padding: 0 5px; } }
/* a Fold opened flat: slimmer, so the whole bar fits one row (DockKey's 600–767px rule) */
@media (min-width: 600px) and (max-width: 767px) { .st-vm { --vm-h: 44px; --vm-reach: 0px; } .st-vmbtn { padding: 0 9px; } }

/* ===== ไทม์ไลน์ ===== */
/* The timeline cell asks for its natural width (so it never overflows into คีย์ · B1) but the RAIL
   inside it may shrink when the dock hits the viewport cap — the clock + "รอบ N" keep their size. */
.st-seekwrap { display: flex; align-items: center; gap: 8px; padding-right: 4px; min-width: 0; max-width: 100%; font-size: 10.5px; color: var(--muted); font-variant-numeric: tabular-nums; }
/* Preferred timeline width; the fit-content dock hugs it + the คีย์/ความเร็ว/ท่อน cells.
   Narrower on a phone so row 2 fits the viewport-capped dock (no overflow). ใบ#102: the rail may now
   SHRINK (flex-shrink 1, floor 72px) — row 2 gained the ความเร็ว cell, and on a narrow phone the rail
   giving up a few pixels is far better than the whole row spilling out of the dock. */
.st-seek { position: relative; flex: 0 1 158px; width: 158px; min-width: 72px; height: 26px; display: flex; align-items: center; cursor: pointer; touch-action: none; }
@media (max-width: 760px) { .st-seek { flex-basis: 112px; width: 112px; } }
/* ใบ v3/pleng#109 — on the phone bar the seek bar has the whole top row to itself: the rail takes
   every pixel left after the section name and the time, which sit at its end. 40px tall so the
   whole strip is easy to hit with a thumb. */
.dk-bar .st-seekwrap { flex: 1 1 auto; width: 100%; padding: 0 4px; font-size: 12px; }
.dk-bar .st-seek { flex: 1 1 auto; width: auto; height: 40px; }
.dk-bar .st-now { max-width: 45%; }
/* พี่เอม 15 พ.ย. 2569 — seek inside the first button row ('stack2h', แผ่นเพลง on a phone): the rail may be
   as short as DockKey's HEAD_SEEK_MIN; the ท่อน name steps aside (it is on the sheet itself) */
.dk-headrow .st-seek { min-width: 56px; }
.dk-headrow .st-now { display: none; }
.st-time { flex: 0 0 auto; }
/* B102 — "รอบ N" now-playing badge: the current ท่อน + refrain pass, in the brand colour so it
   reads as the live playhead label (not muted chrome). Ellipsis so a long ท่อน name never pushes
   the total time off the dock. */
.st-now { flex: 0 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--brand); font-weight: 700; }
/* track inset to match the knob's travel range [8px, width−8px] so the knob at start/end
   doesn't hug the dock edge (P'Aim) — the rail breathes equally on both ends. */
.st-trk { position: absolute; left: 10px; right: 10px; height: 4px; background: #ece5d9; border-radius: 3px; top: 50%; transform: translateY(-50%); }
/* B2: NO progress fill (it masqueraded as selection). Selection = the section bars only:
   skipped = a visible mid-grey (distinct from the track) · selected = brand · current = taller. */
/* พี่เอม 20 ธ.ค. 2569 — WCAG 2.2 AA + colour-blind safe: a skipped ท่อน differs by SHAPE as well as colour
   (thin 4px vs the picked 8px), and its grey is 3.4:1 on the white bar (1.4.11). Refrain vs verse is told by
   the name under the rail, never by a colour (1.4.1). */
.st-seg { position: absolute; height: 4px; top: 50%; transform: translateY(-50%); border-radius: 3px; background: #958a76; pointer-events: none; transition: height 0.1s; }
.st-seg.on { background: var(--brand); height: 8px; }
.st-seg.cur { height: 12px; }
.st-seg.cur:not(.on) { height: 6px; }
/* the ท่อน name under its ท่อน — 12px · 600; #4a4a4a 8.9:1, a skipped ท่อน's #757575 4.6:1 (1.4.3). Only on the
   40px-tall phone/tablet rail; the short rails (wide dock · แผ่นเพลง's first row) have no room under the line. */
.st-lab { display: none; position: absolute; top: calc(50% + 8px); transform: translateX(-50%); font-size: 12px; line-height: 12px; font-weight: 600; color: #4a4a4a; white-space: nowrap; pointer-events: none; z-index: 1; }
.st-lab.off { color: #757575; }
.dk-bar .st-lab { display: block; }
.dk-headrow .st-lab { display: none; }
/* D5: a clear tick at every section boundary so 2 ท่อน read as 2 parts, not one bar */
.st-div { position: absolute; top: 50%; transform: translate(-50%, -50%); width: 2px; height: 16px; background: #fff; border-radius: 1px; z-index: 2; pointer-events: none; }
.st-kn { position: absolute; width: 16px; height: 16px; background: var(--brand); border: 3px solid #fff; border-radius: 50%; top: 50%; transform: translate(-50%, -50%); box-shadow: 0 1px 4px rgba(0, 0, 0, 0.35); pointer-events: none; z-index: 3; }

/* ===== popovers (slot-rendered · anchor to the DOCK right edge = same spot as every popup · §A) ===== */
.st-selpanel {
  pointer-events: auto;
  position: absolute; bottom: calc(100% + 8px); right: 8px; left: auto;
  background: #fff; border: 1px solid var(--line); border-radius: 12px;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.2); z-index: 30;
}

/* ===== เลือกท่อน trigger + panel ===== */
.st-seltrig {
  display: inline-flex; align-items: center; justify-content: center; gap: 5px;
  border: 1px solid var(--line); background: transparent; color: var(--ink);
  border-radius: 8px; padding: 0 10px; font: inherit; font-size: 12px; font-weight: 600;
  height: var(--touch-min); min-height: 0; cursor: pointer;
}
@media (hover: hover) { .st-seltrig:hover { border-color: var(--brand); color: var(--brand); } }
.st-seltrig.on { border-color: var(--brand); color: var(--brand); }
/* a subset of ท่อน selected (ท่อนเดียว/วนซ้ำ) → highlight so the narrowed play scope stands out */
.st-seltrig.sub { border-color: var(--brand); }
.st-seltrig b { color: var(--brand); font-size: 12px; }
.st-selpanel { width: 290px; max-width: calc(100vw - 24px); display: flex; flex-direction: column; padding: 0; }
.st-sshead { padding: 10px 12px 6px; font-weight: 700; }
.st-ssall { display: flex; gap: 8px; padding: 0 12px 8px; border-bottom: 1px solid var(--line); flex-wrap: wrap; align-items: center; }
.st-ssallbtn { border: 1px solid var(--line); background: transparent; color: var(--ink); border-radius: 8px; padding: 5px 12px; font: inherit; font-size: 12px; min-height: var(--touch-min); cursor: pointer; }
@media (hover: hover) { .st-ssallbtn:hover { border-color: var(--brand); color: var(--brand); } }
.st-sshint { font-size: 11px; color: var(--muted); }
.st-sslist { padding: 6px; max-height: 52vh; overflow: auto; }
.st-ssrow { display: flex; align-items: center; gap: 12px; width: 100%; padding: 9px 12px; border: 0; background: transparent; border-radius: 10px; cursor: pointer; font: inherit; font-size: 14px; color: var(--ink); text-align: left; min-height: var(--touch-min); }
@media (hover: hover) { .st-ssrow:hover { background: var(--cream); } }
.st-cx { width: 22px; height: 22px; flex: 0 0 22px; border: 1.5px solid var(--muted); border-radius: 6px; display: flex; align-items: center; justify-content: center; color: #fff; }
.st-ssrow.on .st-cx { background: var(--ok, #1d7a54); border-color: var(--ok, #1d7a54); }
.st-ssrow.on { color: var(--ok, #1d7a54); font-weight: 600; }
.st-ssname { flex: 1; }
.st-hk { font-size: 10px; color: var(--brand); border: 1px dashed var(--brand); border-radius: 10px; padding: 0 7px; }

</style>
