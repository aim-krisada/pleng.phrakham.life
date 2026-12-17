<script setup>
import { ref, reactive, computed, watch, nextTick, onMounted, onUnmounted, onBeforeUnmount, toRaw } from 'vue'
import { onBeforeRouteLeave, useRoute } from 'vue-router'
import { supabase } from '../supabase.js'
import { footnoteMarks, supNum, countStars, entrySig, reconcileNotes, moveLineNotesToWords } from '../lib/footnotes.js'
import { fetchCatalog } from '../lib/catalogSource.js'
import { KEYS, TIME_SIGNATURES, chordOptions, parseChord, normalizeChord, chordError, moveSongChords, songHasChords, semitonesBetween } from '../lib/chords.js'
import { parseNotes, beatCount, expectedBeats, syllableSlots, noteBoxKinds, suggestHoldForBar, storedHold, holdValue, HOLD_STEP, HOLD_MIN, HOLD_DEFAULT, snapHalf, slurSpans } from '../lib/notation.js'
import { planArcs, makeHalfHider } from '../lib/slurArcs.js'
import { noteSlotEdit } from '../lib/noteSlotEdit.js'
import { lintBar, SEVERITY } from '../lib/notationLint.js'
import { migrateToV2, splitSyllables, joinSyllables, resolveContent, lyricSetName, lyricSetIndex, setCaption, songLangs, shownLangs, orderLangs, LANG_LABEL, langMarks } from '../lib/songModel.js'
import { songLangChoice } from '../store.js'
import { songHaystack } from '../lib/songSearch.js'
import { visibleSongs, categoryName, bookList } from '../lib/bookshelf.js'
import { sortSongs } from '../lib/songSort.js'
import { songBookRefs, parseBookRefs, bookRefsCodeText, bookRefLabels } from '../lib/bookCodes.js'
import { pendingReview } from '../lib/reviewQueue.js'
import { WORK_WORDS } from '../i18n/workWords.js'
import { findTitleConflicts, earlyDupNote } from '../lib/songTitleKey.js'
import { playSong, playEnsemble, stopPlayback, songOctave } from '../lib/midi.js'
import { singTarget, keepInBox, SING_HANDS_OFF_MS } from '../lib/singFollow.js'
import { presetCfg } from '../lib/arranger/presets.js'
import { SOUND_OPTS, ENSEMBLE_OPTS, INSTRUMENT_OPTS, STYLE_OPTS } from '../lib/soundOptions.js'
import SongSheet from './SongSheet.vue'
import LangToggle from './LangToggle.vue'
import NoteBoxes from './NoteBoxes.vue'
import ComboSelect from './ComboSelect.vue'
import Icon from './Icon.vue'
import RevisionHistory from './RevisionHistory.vue'
import DockKey from './DockKey.vue'
import ExportTool from './ExportTool.vue'
import SoundControl from './SoundControl.vue'
import AccessPicker from './AccessPicker.vue'
import { loadAccess, ruleFor, saveSongAccess, sameChoice, choiceValid, EVERYONE } from '../lib/access.js'
import { headerHidden, markProgrammaticScroll } from '../lib/headerHide.js'

// ---------- mode contract (DS-04) ----------
// EditorMode is the "แก้ไข" surface, extracted whole from Studio.vue. The shell owns
// which mode is shown and the canonical song; this mode only edits.
//   props.song   : the current song (v2 row: { id, number, title_th, title_en, content })
//   props.tier   : 'anon' | 'editor' | 'approver' (from the store — single gating source)
//   props.active : true while this mode is the visible one (guards the teleported chrome,
//                  which lives OUTSIDE this component's root so v-show can't hide it)
// emits:
//   change(song) : the song was edited — the shell keeps it as central state so switching
//                  modes never loses in-progress work
//   save(kind)   : a save button was pressed · kind ∈ 'json' | 'draft' | 'pending' | 'publish'
const props = defineProps({
  song: { type: Object, default: null },
  tier: { type: String, default: 'anon' },
  active: { type: Boolean, default: false },
  // 717 — which lyric set the reader was on in ดู. Coming into แก้ไข on the set you were just
  // looking at is the whole point of the tabs; landing on set 1 every time means the first
  // thing you do is re-pick the set you already picked. 0 for every ordinary song.
  initialSet: { type: Number, default: 0 },
  // ใบ v3/pleng#148 — the page shows the sheet beside the editor (a wide screen). The floating
  // ดูผลทั้งเพลง window would only cover the editor then, so it goes away (พี่เอม 3 พ.ย. 2569).
  sidePaper: { type: Boolean, default: false },
  // …and that sheet shows one lyric set, so ฟังทั้งเพลง plays exactly what it shows — the lit word
  // then always sits on the sheet (null = the whole song, as the floating window shows it)
  playContent: { type: Object, default: null },
})
const emit = defineEmits(['change', 'save', 'dock', 'from-melody'])

// help-in-context (notation-standard · ทางเสริม ข): the song-maker's standard opens in a NEW
// tab so in-progress keying is never lost (Tier 0 has no autosave). BASE_URL keeps the hash
// route resolving on both hosts.
const notationHelpUrl = import.meta.env.BASE_URL + '#/notation'

// ---------- auth + role (gating comes from the store via props.tier · DS-02) ----------
import { session, legacy, shellMenu, saveDraftRow, readingFontScale,
  editorSound, editorEnsemble, editorInstrument, editorStyle,
  setEditorSound, setEditorEnsemble, setEditorInstrument, setEditorStyle } from '../store.js'

// derive the two flags the editor already reads from the single tier source, so the rest
// of the editor body is untouched (isApprover / loggedIn keep their meaning)
const isApprover = computed(() => props.tier === 'approver')
const loggedIn = computed(() => props.tier !== 'anon')
// the teleported chrome (title input + เพลง/จัดการ menus) renders only while this mode is on
const editing = computed(() => props.active)

// Deep link into a panel. The landing page's "📨 รอตรวจ" chip has to send พี่เปา to a list of
// the drafts waiting for him, and that list already exists here (จัดการ ▸ งานร่าง / รอตรวจ) —
// copying it onto the landing page would mean two lists to keep in step, and only this one can
// open / send back / approve a draft. So the chip navigates to /studio?panel=drafts and we open
// the same panel the menu item opens. loadDrafts() above fills it in as the query returns.
// `route` is undefined when the editor is mounted on its own (the component tests mount it
// without a router), so read it defensively — a deep link is a nice-to-have, never a reason
// for the editor to fail to mount.
const route = useRoute()
onMounted(async () => {
  loadSongList()
  const draftsReady = loadDrafts()
  loadProfilesMap()
  if (route?.query?.panel === 'drafts' && loggedIn.value) openPanel('drafts')
  // `?draft=<id>` — เปิดงานร่างใบที่ระบุมาตรง ๆ. หน้าแรกส่งมาเมื่อพี่เปากดแถวในรายการ "รอตรวจ"
  // ที่ตอนนี้อยู่ในหน้าแรกแล้ว: เขาเลือกใบที่จะทำจากหน้าแรก แล้วมาถึงที่นี่พร้อมใบนั้นเปิดรออยู่
  // ⛔ ไม่ต้องเปิดแผงแล้วให้เขาไล่หาซ้ำอีกรอบ · ใช้ loadDraft ตัวเดียวกับที่แผงใช้ ⛔ ไม่เขียนใหม่
  // ต้องรอ loadDrafts() ให้เสร็จก่อน เพราะรายการยังว่างอยู่ตอนที่ onMounted เริ่มทำงาน
  const wantId = route?.query?.draft
  if (wantId && loggedIn.value) {
    await draftsReady
    const d = [...pendingDrafts.value, ...myDrafts.value].find((x) => x && x.id === wantId)
    if (d) loadDraft(d)
  }
})
onUnmounted(stopPlayback)

// login/logout happen in the navbar — refresh drafts/profiles when auth changes
watch(session, () => {
  loadDrafts()
  loadProfilesMap()
})
// NOTE: the props.song ↔ change/save wiring lives at the END of this script, after the
// editing state (editingId / meta / previewContent / applyRow …) it depends on is defined
// — otherwise the immediate watchers would touch those consts inside their TDZ.

// ---------- editing model (song model v2) ----------
// A song is a set of MELODIES (stanzas, entered once, no lyrics) plus an
// ARRANGEMENT (play order — each row links a stanza and supplies only its words).
// The bar/segment editor below is unchanged: it edits the ACTIVE stanza's lines via
// the `lines` computed, so all the existing line/bar/segment code keeps working.
function newSegment() {
  return { chord: '', note: '', lyric: '' }
}
// A bar can carry repeat marks: repeatStart '‖:' (loop back to here), repeatEnd ':‖'
// (jump back to the last repeatStart), and volta 1/2 (this bar is the 1st / 2nd ending).
// `pickup` (ห้องยก / anacrusis) marks a bar that is intentionally short because its
// beats are completed by another partial bar — a stanza-opening pickup paired with the
// short final bar, or a bar split across a line. Flagged bars are validated as a GROUP
// (their beats must sum to a whole number of bars), never red individually (B055).
function barShell() {
  // The id/times/volta-list fields below are DATA-SAFETY CARRIERS, not editable state: v1 has no
  // UI that writes them (the marker toolbar lives in the /v2 editor), so only the line serde
  // reads and re-emits them. They exist so a load → save round-trip on `/` cannot strip the flow
  // anchors (`id`) and round counts (`times`) a newer editor wrote to the SAME database — an `id`
  // dropped while `arrangement[].flow` survives leaves a directive pointing at nothing, which
  // songFlow treats as an orphan and silently ignores (→ the wrong number of repeats is sung).
  return { segments: [], repeatStart: false, repeatEnd: false, volta: 0, pickup: false,
    repeatStartId: '', repeatEndId: '', voltaId: '', repeatTimes: null }
}
function newBar() {
  return { ...barShell(), segments: [newSegment()] }
}
function newLine() {
  return { marker: '', markerId: '', cont: false, label: '', section: '', end: false, meter: '', bars: [newBar()] }
}
// A bar carries play-order meaning even with no note of its own when it holds a repeat boundary,
// a volta ending or a pickup. Used by the empty-bar filter so a note-less ‖: / :‖ / 1./2. ending
// survives a load → save round-trip instead of being deleted together with its (empty) bar.
function barHasMarker(b) {
  return !!(b && (b.repeatStart || b.repeatEnd || b.volta || b.pickup ||
    b.repeatStartId || b.repeatEndId || b.voltaId))
}

const clone = (x) => JSON.parse(JSON.stringify(x))

// An id identifies ONE marker, so a COPY must never inherit it: two items sharing an id make a
// verse's `flow` ambiguous (the directive would silently apply to a copy nobody asked for). v1 has
// no UI that mints ids, so a copy simply gets none — the /v2 editor does the same on every clone
// path (stripEditorMarkerIds, "R1 rule 2: fresh ids"). Covers `_unknown` items too, because an
// imported jump/segno carries its id in the same namespace (songFlow scans every item's `id`).
function stripMarkerIds(node) {
  if (!node || typeof node !== 'object') return node
  if ('markerId' in node) node.markerId = ''
  for (const u of node._unknown || []) if (u.item && typeof u.item === 'object') delete u.item.id
  // accepts either a line (has `bars`) or a single bar (has `segments`) — both are copied shapes
  const bars = Array.isArray(node.bars) ? node.bars : Array.isArray(node.segments) ? [node] : []
  for (const b of bars) {
    b.repeatStartId = ''
    b.repeatEndId = ''
    b.voltaId = ''
  }
  return node
}

function deserializeLine(items) {
  const src = Array.isArray(items) ? items : []
  const line = { marker: '', markerId: '', cont: false, label: '', section: '', end: false, meter: '', bars: [] }
  let bar = barShell()
  // item types this editor has no branch for (an imported symbol, a {type:'jump'} D.S./Coda, a
  // future token): kept whole and anchored to the note they followed, so a save never deletes
  // them. Anchoring matters — a mid-line D.S. moved to the line end silently reroutes playback.
  const unknown = []
  let segCount = 0
  for (const it of src) {
    if (it?.type === 'continue') line.cont = true
    else if (it?.type === 'section') line.section = it.name || ''
    else if (it?.type === 'label') line.label = it.text || ''
    else if (it?.type === 'end') line.end = true
    else if (it?.type === 'meter') line.meter = String(it.ts || '').trim() // ใบ#159 — meter change from this line on
    else if (it?.type === 'marker') { line.marker = it.label || '***'; line.markerId = it.id || '' }
    else if (it?.type === 'repeat-start') { bar.repeatStart = true; bar.repeatStartId = it.id || '' }
    else if (it?.type === 'repeat-end') {
      bar.repeatEnd = true
      bar.repeatEndId = it.id || ''
      bar.repeatTimes = it.times ?? null
    } else if (it?.type === 'pickup') bar.pickup = true
    else if (it?.type === 'volta') { bar.volta = it.num || 0; bar.voltaId = it.id || '' }
    else if (it?.type === 'bar') {
      line.bars.push(bar)
      bar = barShell()
    } else if (it?.type === 'segment') {
      // `_raw` = the whole original item, so a per-segment key this version does not model
      // (today's `holds` was one; tomorrow's will be another) rides through untouched. The
      // editor still reads/writes only chord/note/lyric on the segment itself.
      const seg = { chord: it.chord || '', note: it.note || '', lyric: it.lyric || '', _raw: clone(it) }
      // fermata hold values (absolute beats per note-box) — carried through unchanged; pruned
      // to boxes that still hold a fermata on save so stale keys can't linger.
      if (it.holds && typeof it.holds === 'object') seg.holds = { ...it.holds }
      bar.segments.push(seg)
      segCount++
    } else unknown.push({ after: segCount, item: clone(it) })
  }
  line.bars.push(bar)
  // Drop only TRULY empty bars — a segment-less bar that still carries a repeat/volta/pickup is
  // play-order data, and losing it changes how many times a phrase is sung.
  line.bars = line.bars.filter((b) => b.segments.length || barHasMarker(b))
  if (!line.bars.length) line.bars = [newBar()]
  if (unknown.length) line._unknown = unknown
  return line
}

// ---- data-safety: never destroy what this editor does not model -------------------------
// This editor rebuilds `content` from its own state on every save, so any key it does not
// itself know about used to vanish the first time someone pressed บันทึก. The permanent
// lyric-set `id` a shared link points at is the first such key (migration 2026-07-26) and
// will not be the last, so the rule is general, NOT a whitelist of one more field: capture
// every unknown key on load, spread it back on save. (Same pass-through the /v2 editor uses
// — src/lib/editorSerde.js there; kept local here to keep the frozen v1 line's diff small.)
// The key lists below must stay in step with what previewContent actually emits, or a key
// the editor DOES model would be stashed twice.
const CONTENT_KEYS = ['version', 'key', 'timeSignature', 'bpm', 'stanzas', 'arrangement', 'lyricSets', 'lines', 'bookRefs', 'langVerified', 'footnote']
// ใบ v3/pleng#96 — `timeSignature` = this melody's own meter (optional; unset = the song's)
const STANZA_KEYS = ['id', 'lines', 'timeSignature']
const ARRANGEMENT_KEYS = ['stanza', 'label', 'syllables', 'key', 'set', 'afterEachVerse', 'lyrics', 'notes']
const LYRIC_SET_KEYS = ['name', 'label']
// Every key of `obj` the editor does not model, deep-cloned so the captured copy can never
// alias (and be mutated through) the loaded row.
function rest(obj, known) {
  const out = {}
  if (!obj || typeof obj !== 'object') return out
  const set = new Set(known)
  for (const k of Object.keys(obj)) {
    if (!set.has(k)) out[k] = JSON.parse(JSON.stringify(obj[k]))
  }
  return out
}

// Keep only the holds whose note-box still carries a fermata (`^`) and are on the 0.5 grid — so a
// value orphaned by editing/deleting the note (box indices shift) never persists. A blank value is
// "not set" and is dropped (ใบ#97), never written as 0. Returns null when nothing is left, so a clean
// segment stays free of a `holds` key.
function pruneHolds(note, holds) {
  if (!holds || typeof holds !== 'object') return null
  const boxes = (note || '').trim() ? note.trim().split(/\s+/) : []
  const out = {}
  for (const [k, v] of Object.entries(holds)) {
    const bi = Number(k)
    const box = boxes[bi]
    const n = holdValue(v)
    if (box == null || n == null) continue
    if (parseNotes(box).some((t) => t.type === 'note' && t.fermata)) out[bi] = Math.max(HOLD_MIN, snapHalf(n))
  }
  return Object.keys(out).length ? out : null
}

// A stanza is a melody — segments carry no lyric (the arrangement supplies words),
// so an empty lyric is dropped from the serialized item to keep the v2 JSON clean.
function serializeLine(line) {
  const items = []
  // Re-emit each `_unknown` item at the segment it was anchored to on load (`after` = how many
  // notes preceded it), never lumped at the line end: for a {type:'jump'} D.S./Coda the POSITION
  // is the whole meaning. Trailing anchors (at/after the last note) keep the end placement.
  const totalSegs = line.bars.reduce((n, b) => n + (b.segments?.length || 0), 0)
  const unknowns = (line._unknown || []).map((u) => ({ after: u.after || 0, item: u.item, done: false }))
  const flushUnknownsAt = (segCount) => {
    if (segCount >= totalSegs) return
    for (const u of unknowns) if (!u.done && u.after === segCount) { items.push(clone(u.item)); u.done = true }
  }
  if (line.section?.trim()) items.push({ type: 'section', name: line.section.trim() })
  if (line.meter?.trim()) items.push({ type: 'meter', ts: line.meter.trim() }) // ใบ#159
  if (line.cont) items.push({ type: 'continue' })
  if (line.marker) items.push({ type: 'marker', label: line.marker, ...(line.markerId ? { id: line.markerId } : {}) })
  flushUnknownsAt(0) // an unknown anchored before the first note
  let segSeen = 0
  line.bars.forEach((b, i) => {
    // a repeat-start IS the left barline; otherwise a plain barline between bars
    if (b.repeatStart) items.push({ type: 'repeat-start', ...(b.repeatStartId ? { id: b.repeatStartId } : {}) })
    else if (i > 0) items.push({ type: 'bar' })
    if (b.pickup) items.push({ type: 'pickup' })
    if (b.volta) items.push({ type: 'volta', num: b.volta, ...(b.voltaId ? { id: b.voltaId } : {}) })
    for (const s of b.segments) {
      // start from the ORIGINAL item so unknown segment keys survive, then refresh only what this
      // editor owns. A brand-new segment (no `_raw`) yields the classic { type, chord, note[, …] }.
      const seg = s._raw ? clone(s._raw) : {}
      seg.type = 'segment'
      seg.chord = s.chord
      seg.note = s.note
      if (s.lyric) seg.lyric = s.lyric
      else delete seg.lyric
      const holds = pruneHolds(s.note, s.holds)
      if (holds) seg.holds = holds
      else delete seg.holds
      delete seg._raw // a nested carrier can never reach the database
      items.push(seg)
      flushUnknownsAt(++segSeen) // an unknown anchored right after this note
    }
    // the round count (`times`) and the flow anchor (`id`) ride back out with the repeat they
    // belong to, so a verse's `flow` keeps pointing at a repeat that still exists
    if (b.repeatEnd) {
      items.push({ type: 'repeat-end', ...(b.repeatEndId ? { id: b.repeatEndId } : {}),
        ...(b.repeatTimes != null ? { times: b.repeatTimes } : {}) })
    }
  })
  if (line.label?.trim()) items.push({ type: 'label', text: line.label.trim() })
  if (line.end) items.push({ type: 'end' })
  for (const u of unknowns) if (!u.done) items.push(clone(u.item)) // trailing, in load order
  return items
}

const editingId = ref(null)
const currentDraftId = ref(null)
const reviewingDraft = ref(null)
const reviewComment = ref('')
const pickerId = ref('')
const meta = reactive({ number: null, title_th: '', title_en: '', category: 'anuchon', theme: '' })
// อ้างอิง (P'Pao 19 ต.ค. 2569: "เพิ่มช่องอ้างอิงเพลง เช่น (ล.305) … เขียนได้เองเลย เพราะจะมีตัวย่อ
// หลายตัว บางเพลงอ้างอิงหลายอัน"). One free-text line; the parse into [{book,no}] and the store
// it writes to (content.bookRefs) live in lib/bookCodes.js — see songBookRefs() for why.
const refsText = ref('')
// true once this song HAS a stored list (typed here, or imported into songs.book_refs). Then
// content.bookRefs is written even when empty, so clearing the box really clears the refs.
// Songs that never had any keep no key at all, so their content stays byte-identical.
const refsStored = ref(false)
const refsPreview = computed(() => bookRefLabels(parseBookRefs(refsText.value)))
const opts = reactive({ key: 'C', timeSignature: '4/4', bpm: null })

// verified flag of the loaded song (songs.verified) — surfaced as the "✓ ตรวจแล้ว" toggle
const verified = ref(false)
// ใบ v1#158 — "ตรวจแล้ว" per language other than Thai (content.langVerified = { en: true }); Thai keeps `verified`
const langVerified = ref({})
// หมายเหตุท้ายเพลง (content.footnote) — free text printed under the song, like a book's footnote
// for a * in the words (พี่เปา via P'Aim 18 พ.ย. 2569: "ใส่ text อิสระได้"). One plain string,
// line breaks kept. A song without one keeps no key, so its content stays byte-identical.
const footnote = ref('')
// ใบ#178 รอบ 4 — หมายเหตุของคำ: every * in the words, in number order, with its word and its note. Shown as
// the list under this box, and in the small box that opens under a starred word (P'Aim: "พอใส่ดาวปุ๊บก็มีช่อง
// ขึ้นมาให้ใส่เลย"). The note is stored on the word's row (row.notes), so it stays with its word.
const wordMarks = computed(() => footnoteMarks(previewContent.value).map((m) => ({ ...m, sup: supNum(m.n) })))

// B108 (หมวดหาย) — `category`/`theme` used to be columns on `songs` ONLY, so after loading a
// DRAFT row meta.category/meta.theme were a GUESS ('anuchon' fallback), not data — and
// publishing that guess silently re-filed songs from เล่มใหญ่ into อนุชน.
// db/010 has since added both columns to `song_drafts`, so a draft can carry them now.
//
// Each field carries its OWN knownness — one shared flag was not enough: touching ธีม would have
// vouched for a guessed หมวด (→ song re-filed), and picking หมวด would have vouched for a guessed
// ธีม (→ theme wiped). Both were reproduced. So:
//   true  = a value we positively established — read off a row that actually carries one,
//           resolved from the linked published song, or picked by the user in THAT field's
//           dropdown → safe to write
//   false = we only have the fallback → the publish path must NOT write it over what is stored
//
// ⚠️ Knownness is "key present AND value non-null", never key-presence alone: every draft saved
// BEFORE db/010 now has both columns present but NULL. A legacy null must not masquerade as a
// real pick, or we would launder the old guess straight back into `songs`.
const categoryKnown = ref(true)
const themeKnown = ref(true)
const isKnown = (row, key) => row != null && row[key] != null

// B060: song settings live inline now (no "เพลง ▾" menu needed). ธีม = the 8 themes the
// library uses (from the songs.theme column); หมวด = the book/collection code (anuchon =
// ไทยอนุชน 120 · docs/pm/book-codes.md). Both are set-and-forget dropdowns so พี่เปา can
// fill them without fear of leaving the page.
const THEMES = [
  'กิตติคุณ',
  'ความสุขแห่งความรอด',
  'คริสตจักร',
  'ประสบการณ์',
  'พระคัมภีร์',
  'มอบถวาย',
  'รักปรารถนา',
  'อาณาจักร',
]
// P'Pao 19 ต.ค. 2569: "ธีมให้เพิ่มได้เองด้วย ตอนนี้มันเพิ่มไม่ได้ มีแค่ให้เลือกเท่าที่มีอยู่". ธีม is a
// free label, not a taxonomy the database enforces (unlike หมวด, which is LOCKED to the 3 books —
// see CATEGORY_OPTIONS), so the field takes any text. The list then grows by itself: a ธีม already
// on a song in the library is offered to the next song, so a new one is typed once, not every time.
const libraryThemes = computed(() => {
  const seen = new Set(THEMES)
  const extra = []
  for (const s of songList.value) {
    const t = (s?.theme || '').trim()
    if (t && !seen.has(t)) {
      seen.add(t)
      extra.push(t)
    }
  }
  // the ธีม on screen may be newer than the library copy (just typed, not saved yet)
  const mine = (meta.theme || '').trim()
  if (mine && !seen.has(mine)) extra.push(mine)
  return extra.sort((a, b) => a.localeCompare(b, 'th'))
})
const themeOptions = computed(() => [
  { value: '', label: '— ไม่ระบุธีม —' },
  ...THEMES.map((t) => ({ value: t, label: t })),
  ...libraryThemes.value.map((t) => ({ value: t, label: t })),
])
const themeText = (t) => String(t ?? '').trim()
// anything with real text is a ธีม; only whitespace is refused (the "— ไม่ระบุธีม —" item clears it)
const themeOk = (t) => themeText(t).length > 0 && themeText(t).length <= 60
const themeErr = (t) =>
  themeText(t).length > 60 ? 'ชื่อธีมยาวเกินไป (ไม่เกิน 60 ตัวอักษร)' : 'พิมพ์ชื่อธีม หรือเลือก "— ไม่ระบุธีม —"'
// The books on the home shelf are the ONLY choices in the "หมวด" ComboSelect. Hard lock: no
// allow-custom — a value not in this list must not stick. Since ใบ v3/pleng#184 the list comes from the
// database (lib/books.js → bookshelf.js, reactive), so a book an approver adds on จัดการเล่ม shows here
// at once; adding a book is done THERE, never by typing here. 1 song = 1 book (single-select).
const CATEGORY_OPTIONS = computed(() => bookList().map((b) => ({ value: b.code, label: b.name })))

// melodies + play order (v2). An arrangement row stores its words as a `syllables`
// array (one token per syllable-bearing note) so the per-note lyric boxes under the
// melody can bind slot-by-slot; the bulk textarea joins/splits the same array.
const stanzas = ref([{ id: 'A', lines: [newLine()] }])
const activeStanza = ref(0)
const arrangement = ref([{ stanza: 'A', label: '', syllables: [], key: '' }])
const migrateWarnings = ref([]) // set when a v1 song is auto-split on load (author reviews)

// ---------- 717 multi-lyric: lyric SETS (แบบ — one melody, several word sets you SWITCH) ----
// A set groups arrangement rows via `row.set`; a row with set==null is shared across all sets.
// `lyricSets` empty = an ordinary song (no set tabs, everything is one set). This is the AUTHOR
// side of the same model the reader (SongViewer) already switches on: content.lyricSets[] +
// arrangement[].set → maps to MusicXML <lyric number>. Notes/chords (the stanza) stay shared.
const lyricSets = ref([]) // [{ name, label }] — >0 shows the set tabs in the editor
const activeSet = ref(0)
// the tabs to render: a song with no declared sets still shows "เนื้อร้องที่ 1" so ＋ เพิ่มชุด can
// bootstrap the second set (matches the reader: tabs only actually appear once >1 set exists).
// `display` = the caption the author sees everywhere (tab, hint, delete confirm) — resolved by
// the shared lyricSetName(), so editor and reader can never caption a set differently.
const setTabs = computed(() =>
  (lyricSets.value.length ? lyricSets.value : [{}]).map((s, i) => ({
    ...s,
    display: lyricSetName(s, i),
  })),
)
function selectSet(i) {
  activeSet.value = i
  const gi = arrangement.value.findIndex((r) => (r.set ?? 0) === i)
  if (gi >= 0) focusRow(gi) // jump the lens to a row of this set so editing targets it
}
// 717 — adopt the reader's tab on the way IN to แก้ไข (not on every render), so ดู → แก้ไข
// lands on the set that was on screen. Clamped, because the set could have been deleted in
// this editor since. Only for a song that actually declares sets — everything else is set 0
// already and must not have its row lens moved.
watch(
  () => props.active,
  (on) => {
    if (!on || lyricSets.value.length <= 1) return
    const i = Math.min(Math.max(0, props.initialSet | 0), lyricSets.value.length - 1)
    if (i !== activeSet.value) selectSet(i)
  },
)

// ---- progressive disclosure (P'Aim, 26 ก.ค.) --------------------------------------------
// ONE set — which is nearly the whole library — shows no tabs at all, only a light
// "＋ เพิ่มชุดเนื้อร้อง" way in, so an ordinary song pays nothing for a feature it doesn't use.
//
// MORE THAN ONE shows the strip OPEN, never folded. The reader folds its switcher because you
// choose a set once and then sing; in here the active set is the thing you are typing into, so
// hiding it behind a fold would make "which words am I editing?" a click away at all times
// (P'Aim, 26 ก.ค.: "โหมดแก้ไข ต้องสลับชุดได้ง่าย").
const hasManySets = computed(() => lyricSets.value.length > 1)
// ＋ เพิ่มชุด — a new WORD set over the SAME melody. First press bootstraps: the existing rows
// become set 0, then a fresh empty row (linked to the shared stanza) is added as the new set.
// A new set carries NO caption in its data (26 ก.ค.). The caption is derived from the set's
// POSITION at render time, so writing it into the row would only bake in a number that goes stale
// the moment a middle set is deleted — and the stale copy would then leak into search. An empty
// set object is enough for the reader: >1 set shows the tabs, lyricSetName supplies the text.
function addLyricSet() {
  if (!lyricSets.value.length) {
    lyricSets.value = [{}]
    arrangement.value.forEach((r) => { if (r.set == null) r.set = 0 })
  }
  const idx = lyricSets.value.length
  lyricSets.value.push({})
  const stanza = arrangement.value.find((r) => (r.set ?? 0) === 0)?.stanza || stanzas.value[0]?.id || 'A'
  arrangement.value.push({ stanza, set: idx, label: '', syllables: [], key: '' })
  selectSet(idx)
  // The new set is now the one your typing goes into, and on a small screen the tab strip may be
  // off-screen — so say which set that is (the same aria-live channel the delete uses).
  removeSetMsg.value = `เพิ่มชุดเนื้อร้องแล้ว · กำลังพิมพ์ที่ ${setCaption(idx)}`
}
// ลบชุดเนื้อ — destructive, so a styled confirm (naming the set) gates it. Deletes ONLY that
// set's words (rows tagged r.set === i); the shared melody (stanzas) and any shared entry
// (no `set`) survive. The last set can never be deleted (a song needs ≥1 set of words). When
// one set is left the song COLLAPSES back to an ordinary song — lyricSets cleared and every
// `set` key stripped — so it round-trips byte-identical to a never-717 song.
const confirmDelSet = ref(-1) // set index pending delete (-1 = no dialog)
const removeSetMsg = ref('') // aria-live announcement after a delete
function askRemoveLyricSet(i) {
  if (lyricSets.value.length <= 1) return // guard (button is also disabled)
  confirmDelSet.value = i
}
function cancelRemoveLyricSet() {
  confirmDelSet.value = -1
}
function doRemoveLyricSet() {
  const i = confirmDelSet.value
  confirmDelSet.value = -1
  if (i < 0 || lyricSets.value.length <= 1) return
  const label = setTabs.value[i]?.display || setCaption(i)
  // drop this set's rows (explicit r.set === i); shared rows (set == null) are untouched
  arrangement.value = arrangement.value.filter((r) => r.set !== i)
  // reindex sets after i down by one so the remaining sets stay contiguous — which is also what
  // RENUMBERS the captions: delete the middle of three and the last one now reads "เนื้อร้องที่ 2"
  // because the caption comes from its position, with nothing stored to go stale.
  arrangement.value.forEach((r) => { if (r.set != null && r.set > i) r.set -= 1 })
  lyricSets.value.splice(i, 1)
  // one set left → back to an ordinary song: no lyricSets, no `set` keys (byte-identical)
  if (lyricSets.value.length <= 1) {
    lyricSets.value = []
    arrangement.value.forEach((r) => { delete r.set })
  }
  if (!arrangement.value.length) {
    arrangement.value.push({ stanza: stanzas.value[0]?.id || 'A', label: '', syllables: [], key: '' })
  }
  activeSet.value = Math.min(Math.max(0, i - 1), Math.max(0, (lyricSets.value.length || 1) - 1))
  nextTick(() => selectSet(activeSet.value))
  removeSetMsg.value = `ลบ “${label}” แล้ว`
}

// verse lens: which arrangement row's words to show under the active stanza's notes
// (-1 = hidden). Lets the author type each syllable right under its note — the old
// "words with the melody" feel, now per syllable (a blank box marks a missing word).
const lensChoice = ref(-1)
const paraOpen = ref(false) // paragraph (free-text) editor for the selected ข้อ

// ---- editor-section-ux: rail "โครงเพลง" shell (inline rename · drag/▲▼ reorder) ----
// This layer only reshapes how ท่อน (arrangement rows) are managed — the v2 model and the
// note/word/beat editor below are untouched (SX7 regression gate).
const editingLabelId = ref(-1) // arrangement index whose label is being renamed (-1 = none)
const editingLabelWhere = ref('') // 'rail' | 'canvas' — which surface opened the input
const labelSnapshot = ref('') // pre-edit label, restored on Esc
const melodyOpen = ref(false) // "ทำนอง (โน้ต)" secondary group — collapsed by default
const mainOpen = ref(true) // "โครงเพลง" primary group — OPEN by default (used often; collapsible to save space)
const dragFromRow = ref(-1) // drag reorder: source index (mouse DnD + touch pointer)
const dragOverRow = ref(-1) // current drop-target index (drop indicator)
const reorderMsg = ref('') // aria-live text announcing the new order (WCAG 2.5.7 fallback)
const vFocus = { mounted: (el) => { el.focus(); el.select?.() } } // autofocus an inline input

// unknown content top-level keys captured on load (see rest() above); the per-stanza,
// per-arrangement-row and per-lyric-set ones ride on each item's own `_extra`.
const contentExtras = ref({})

const saveMsg = ref('')
const playing = ref(false)
// B093: review_flags loaded with the song (so publish keeps DA/other flags and only
// refreshes the lint ones) + the last publish's lint issue count (for the warn message).
const loadedFlags = ref([])
const lastLintCount = ref(0)

// the bar/segment editor operates on the ACTIVE stanza's lines through this computed
const lines = computed({
  get: () => stanzas.value[activeStanza.value]?.lines ?? [],
  set: (v) => {
    const s = stanzas.value[activeStanza.value]
    if (s) s.lines = v
  },
})
const activeStanzaId = computed(() => stanzas.value[activeStanza.value]?.id ?? '')

// ใบ v1#158 — a row's other-language words as saved: each slot trimmed, trailing blanks dropped, a language
// with no word at all left out (and `lyrics` itself left out when nothing is left).
function lyricsOut(r) {
  if (!r.lyrics || typeof r.lyrics !== 'object') return {}
  const out = {}
  for (const [l, arr] of Object.entries(r.lyrics)) {
    if (!Array.isArray(arr)) { out[l] = arr; continue }
    const a = arr.map((t) => String(t ?? '').trim())
    while (a.length && !a[a.length - 1]) a.pop()
    if (a.length) out[l] = a
  }
  return Object.keys(out).length ? { lyrics: out } : {}
}
// the words of `row` in language `lang` as an editable list (Thai = row.syllables). `make` creates
// the list for a language the row has not got yet.
function langArr(row, lang, make = false) {
  if (!row) return null
  if (!lang || lang === 'th') return row.syllables
  if (!row.lyrics || !Array.isArray(row.lyrics[lang])) {
    if (!make) return null
    row.lyrics = { ...(row.lyrics || {}), [lang]: [] }
  }
  return row.lyrics[lang]
}
// the other languages a row carries (whatever keys it has, so a language this page does not show still
// moves with its notes)
function rowLangKeys(row) {
  return row.lyrics && typeof row.lyrics === 'object' ? Object.keys(row.lyrics).filter((l) => Array.isArray(row.lyrics[l])) : []
}
// languages started in this editing session but with no word typed yet (so their boxes stay on screen)
const addedLangs = ref([])
function addLang(l) {
  if (!addedLangs.value.includes(l)) addedLangs.value = [...addedLangs.value, l]
}

function notesOut(r) {
  const n = (r.syllables || []).reduce((t, w) => t + countStars(w), 0)
  if (!n) return {}
  const notes = Array.from({ length: n }, (_, i) => String((r.notes && r.notes[i]) || '').trim())
  return { notes }
}
const previewContent = computed(() => ({
  version: 2,
  key: opts.key,
  timeSignature: opts.timeSignature,
  bpm: opts.bpm || undefined,
  // unknown top-level keys captured on load, spread back untouched (CONTENT_KEYS excludes
  // everything emitted here, so this can never collide with a field the editor owns)
  ...contentExtras.value,
  // อ้างอิง — the paper-book numbers the author typed. Emitted only once this song has a list
  // (so a song that never had one keeps no key), and then even when empty, because an empty
  // list is how "I removed the refs" is stored over an imported songs.book_refs column.
  ...(refsStored.value || parseBookRefs(refsText.value).length
    ? { bookRefs: parseBookRefs(refsText.value) }
    : {}),
  // ใบ v1#158 — only the languages actually ticked ตรวจแล้ว; no key at all when none is
  ...(Object.values(langVerified.value).some(Boolean)
    ? { langVerified: Object.fromEntries(Object.entries(langVerified.value).filter(([, v]) => v).map(([k]) => [k, true])) }
    : {}),
  ...(footnote.value.trim() ? { footnote: footnote.value.replace(/\s+$/, '') } : {}),
  stanzas: stanzas.value.map((s) => ({
    id: s.id,
    lines: s.lines.map(serializeLine),
    ...(s.timeSignature ? { timeSignature: s.timeSignature } : {}), // ใบ#96 — only when the melody sets one
    ...(s._extra || {}), // unknown per-stanza keys
  })),
  // 717: only emit lyricSets when the author actually made >1 set, so ordinary songs stay
  // byte-identical (no lyricSets key, no `set` on rows).
  // Emit only the keys a set actually carries. A set made here now carries NO caption at all
  // (`{}` — the caption is positional, see addLyricSet), while a set that was SAVED with a
  // `name`/`label` keeps it byte-identical: the editor no longer authors those fields but it must
  // never be the thing that deletes them, because they are still what makes the wording a church
  // remembers findable in search. Every key this editor does not model likewise rides back out of
  // `_extra` untouched (the `id` behind a shared ?set= link is one, and will not be the last).
  ...(lyricSets.value.length > 1
    ? {
        lyricSets: lyricSets.value.map((s) => ({
          ...(s.name?.trim() ? { name: s.name.trim() } : {}),
          ...(s.label?.trim() ? { label: s.label.trim() } : {}),
          ...(s._extra || {}),
        })),
      }
    : {}),
  arrangement: arrangement.value.map((r) => ({
    stanza: r.stanza,
    label: r.label?.trim() || '',
    syllables: r.syllables.map((t) => (t || '').trim()),
    ...(r.key ? { key: r.key } : {}),
    // 717 — which lyric set this row belongs to (omitted when there are no sets, so the
    // entry stays clean; a row with no `set` is shared across every set).
    ...(lyricSets.value.length > 1 && r.set != null ? { set: r.set } : {}),
    // ใบ v1#158 — the other languages' words (omitted when there are none, so a Thai-only row stays as it was)
    ...lyricsOut(r),
    // ใบ#178 รอบ 4 — หมายเหตุของคำ: one per * in this row's Thai words, in order. Kept on every row that has a *
    // (even when still blank) so the song reads as notes-on-words, never as the older footnote lines.
    ...notesOut(r),
    // B102 — "ร้องรับทุกข้อ": the refrain is sung after every verse. Stored on the entry
    // (SSOT, visible in the downloaded JSON); playback (resolvePlayOrder) expands it.
    ...(r.afterEachVerse ? { afterEachVerse: true } : {}),
    ...(r._extra || {}), // unknown per-row keys (a future per-verse directive)
  })),
}))

// ใบ v1#158 — the languages this song has (plus any just added), and the ones whose box rows are shown
const edLangHas = computed(() => orderLangs([...songLangs(previewContent.value), ...addedLangs.value]))
const edLangs = computed(() => shownLangs(songLangChoice.value, edLangHas.value).shown)
const edShowTh = computed(() => edLangs.value.includes('th'))
const edAltLangs = computed(() => edLangs.value.filter((l) => l !== 'th'))
// the "ยังไม่ได้ตรวจ" mark on a language button that is not ticked ตรวจแล้ว — logged-in only
const edLangMarks = computed(() => langMarks(previewContent.value, loggedIn.value))
const langName = (l) => LANG_LABEL[l] || l
function setLangVerified(l, on) {
  langVerified.value = { ...langVerified.value, [l]: !!on }
}

// The sheet + playback read v1-shaped `lines`, so resolve the arrangement first.
const resolvedPreview = computed(() => ({
  ...previewContent.value,
  lines: resolveContent(previewContent.value),
}))

// valid chords only, diatonic chords of the current key listed first. chordOptions
// already leads with a "— ไม่มีคอร์ด —" entry (value ''), so the picker reuses it —
// picking that clears/merges a chord at a note (no duplicate "no chord" row).
const chordOpts = computed(() => chordOptions(opts.key))

// เปลี่ยนคีย์แล้วคอร์ดย้ายตาม (ไฟล์เสียง "เปลี่ยน key default" 17 ธ.ค. 2569 — chords all in and right,
// only the key should change; before, each chord had to be retyped). Picking a new song key changes the
// key at once, then — only when the song has chords — asks whether the chords move too: "ย้าย" moves
// every chord and each ท่อน key by the same distance; "ไม่ต้องย้าย" keeps the chords (the key name was the
// thing that was wrong). Same choice music notation programs offer when transposing. `from` stays the
// key the chords are written in, so picking twice before answering still moves them the right distance.
const keyAsk = ref(null) // { from, to } while the question is open
function setSongKey(k) {
  if (!k || k === opts.key) return
  const from = keyAsk.value ? keyAsk.value.from : opts.key
  opts.key = k
  keyAsk.value = semitonesBetween(from, k) && songHasChords(stanzas.value) ? { from, to: k } : null
}
function moveChordsToKey() {
  if (!keyAsk.value) return
  moveSongChords(stanzas.value, arrangement.value, keyAsk.value.from, keyAsk.value.to)
  keyAsk.value = null
}
const chordPickOpts = chordOpts

// The quick-pick lists common chords, but worship music also uses maj7, m7b5, sus2/4, add9,
// slash bass (G/B), °/+ etc. — anything the notation supports. So the chord field is free-text
// (allow-custom): any string parseChord() accepts (a valid root [+ verbatim quality/extension]
// [+ /bass]) is committed and transposes correctly; genuine junk (no valid root) is rejected.
const isValidChord = (text) => parseChord(text) != null
// A desktop keyboard does not auto-capitalise the way the iPad does, so "g/a" has to work
// just as well as "G/A"; what gets SAVED is always the tidy form. And when the text really
// is not a chord, the field says why instead of snapping back without a word.
const normalizeChordText = (text) => normalizeChord(text) ?? text
const chordErrorText = (text) => chordError(text)

// ---------- verse lens (words under the notes) ----------
// arrangement rows that link the stanza currently being edited
const lensRowsForActiveStanza = computed(() =>
  arrangement.value.map((r, i) => ({ i, r })).filter((x) => x.r.stanza === activeStanzaId.value),
)
const lensOptions = computed(() => [
  { value: -1, label: '— ซ่อนเนื้อ —' },
  ...lensRowsForActiveStanza.value.map((x) => ({
    value: x.i,
    label: 'ข้อ ' + (x.i + 1) + (x.r.label ? ' (' + x.r.label + ')' : ''),
  })),
])
const lensRow = computed(() => (lensChoice.value >= 0 ? arrangement.value[lensChoice.value] : null))
const lensActive = computed(() => !!lensRow.value && lensRow.value.stanza === activeStanzaId.value)
// global syllable-slot index where each segment of the active stanza starts, so a
// per-note box binds to lensRow.syllables[start + k]. Keyed "li-bi-si".
const slotStarts = computed(() => {
  const map = {}
  const s = stanzas.value[activeStanza.value]
  if (!s) return map
  let idx = 0
  s.lines.forEach((line, li) =>
    line.bars.forEach((bar, bi) =>
      bar.segments.forEach((seg, si) => {
        map[`${li}-${bi}-${si}`] = idx
        idx += syllableSlots(seg.note || '')
      }),
    ),
  )
  return map
})
function segSlotCount(note) {
  return syllableSlots(note || '')
}
// One lyric cell per note box of a segment. EVERY note gets its own box: an attack
// note bears a word (red when empty = missing word); a held '-' / rest box gets an
// optional box too (blank is fine — it just holds the sustain). Only ( ) { } brackets
// are spacers (slot: null), so each word still lines up under its note.
function sylCells(li, bi, si, note) {
  let slot = slotStarts.value[`${li}-${bi}-${si}`] ?? 0
  return noteBoxKinds(note).map((kind) =>
    kind === 'struct' ? { slot: null } : { slot: slot++, held: kind === 'held' },
  )
}
// total notes the active stanza bears, and any syllables typed BEYOND that — shown as
// note-less boxes so an overflow (more words than notes) is visible, never dropped.
const activeSlotTotal = computed(() => stanzaSlots(activeStanzaId.value))
const overflowSlots = computed(() => {
  if (!lensActive.value) return []
  const out = []
  for (let i = activeSlotTotal.value; i < lensRow.value.syllables.length; i++) out.push(i)
  return out
})
// ใบ v1#158 — the same for each other language shown
const altOverflow = computed(() => {
  const out = {}
  if (!lensActive.value) return out
  for (const l of edAltLangs.value) {
    const arr = langArr(lensRow.value, l) || []
    const xs = []
    for (let i = activeSlotTotal.value; i < arr.length; i++) xs.push(i)
    if (xs.length) out[l] = xs
  }
  return out
})
function sylAt(row, i, lang = 'th') {
  const arr = langArr(row, lang)
  return (arr && arr[i]) || ''
}
// write one syllable slot; pad gaps with '' and trim trailing blanks to stay tidy
function setSyl(row, i, val, lang = 'th') {
  const arr = langArr(row, lang, true)
  while (arr.length <= i) arr.push('')
  arr[i] = val.trim()
  while (arr.length && arr[arr.length - 1] === '') arr.pop()
}

// ---------- align helpers (shift the whole verse to re-align with the notes) ----------
// A missing/extra syllable in the middle shifts every later word off its note. These
// insert/remove one slot and RIPPLE the rest across the whole ข้อ (past bars & lines).
const focusedSlot = ref(-1) // global slot index whose ◀ ▶ tools are shown
const focusedLang = ref('th') // ใบ v1#158 — which language's box that is; ◀ ▶ shift that language only

// ---------- ใบ#178 รอบ 4 — หมายเหตุของคำ ----------
// A ท่อน sung again with the very same words shares the notes of the first time it is sung (the sheet
// numbers it the same), so a note typed on the repeat is written to that first row.
function ownerRow(row) {
  const sig = entrySig(row)
  return arrangement.value.find((r) => entrySig(r) === sig) || row
}
function noteOf(row, k) {
  const o = ownerRow(row)
  return (o.notes && o.notes[k]) || ''
}
function setNote(row, k, val) {
  const o = ownerRow(row)
  const a = Array.isArray(o.notes) ? [...o.notes] : []
  while (a.length <= k) a.push('')
  a[k] = val
  o.notes = a
}
function starsBefore(row, slot) {
  return (row.syllables || []).slice(0, slot).reduce((t, w) => t + countStars(w), 0)
}
// the marks on one word box: [{ k, sup }] — k = which * of the row, sup = its number on the sheet
function slotMarks(row, slot) {
  if (!row) return []
  const c = countStars(sylAt(row, slot))
  if (!c) return []
  const k0 = starsBefore(row, slot)
  const ei = arrangement.value.indexOf(ownerRow(row))
  return Array.from({ length: c }, (_, j) => {
    const m = wordMarks.value.find((x) => x.ei === ei && x.k === k0 + j)
    return { k: k0 + j, sup: m ? m.sup : '*' }
  })
}
// the word box whose note box is open (-1 = none). It opens when a * is typed or a starred box is
// focused, and stays open while the writer types in it (the word box's blur does not close it).
const notePopSlot = ref(-1)
function onThaiSylInput(slot, val) {
  const row = lensRow.value
  const before = countStars(sylAt(row, slot))
  setSyl(row, slot, val)
  if (countStars(val) > before) notePopSlot.value = slot
  else if (!countStars(val)) notePopSlot.value = -1
}
function onThaiSylFocus(slot) {
  focusedSlot.value = slot
  focusedLang.value = 'th'
  notePopSlot.value = countStars(sylAt(lensRow.value, slot)) ? slot : -1
}
// ลบดาว: the k-th * of the row comes out of its word, and its note goes with it (the watcher below)
function removeStar(row, slot, k) {
  const w = sylAt(row, slot)
  let j = k - starsBefore(row, slot)
  let at = -1
  for (let i = 0; i < w.length; i++) if (w[i] === '*' && j-- === 0) { at = i; break }
  if (at < 0) return
  setSyl(row, slot, w.slice(0, at) + w.slice(at + 1))
  if (!countStars(sylAt(row, slot))) notePopSlot.value = -1
}
watch(lensChoice, () => (notePopSlot.value = -1))
// keep the box on screen: a word near the right edge of a phone would push it off the side, so once it
// opens it slides left (or right) by just enough to stay 16px inside the screen
const notePopShift = ref(0)
watch(notePopSlot, async (v) => {
  notePopShift.value = 0
  if (v < 0 || typeof window === 'undefined') return
  await nextTick()
  const el = document.querySelector('.syl-note-pop')
  if (!el) return
  const r = el.getBoundingClientRect()
  // the width the screen really shows (visualViewport): if the page itself is wider than a phone,
  // innerWidth reports that wider width and the box would still hang off the side
  const vw = Math.min(window.visualViewport?.width || Infinity, window.innerWidth || Infinity, document.documentElement.clientWidth || Infinity)
  const ox = window.visualViewport?.offsetLeft || 0
  if (!r.width) return
  let dx = 0
  if (!isFinite(vw)) return
  if (r.right > ox + vw - 16) dx = ox + vw - 16 - r.right
  if (r.left + dx < ox + 16) dx = ox + 16 - r.left
  notePopShift.value = Math.round(dx)
})
// Keep every note on its word whatever changed the words (a word box, the paragraph box, ◀ ▶, split,
// merge): when a row's marks change, reconcileNotes lines the notes back up. Rows are matched by
// object, so loading a song or undo/redo (new row objects, notes already right) is never "reconciled".
const lastSyls = new WeakMap()
watch(
  () => arrangement.value.map((r) => [r, (r.syllables || []).join('')]),
  (pairs) => {
    for (const [r, key] of pairs) {
      const prev = lastSyls.get(r)
      lastSyls.set(r, key)
      if (prev == null || prev === key || applyingHistory) continue
      if (!Array.isArray(r.notes) || !r.notes.length) continue
      r.notes = reconcileNotes(prev.split(''), r.syllables || [], r.notes)
    }
  },
  { flush: 'sync', immediate: true },
)

function slotIdx(li, bi, si, k) {
  return (slotStarts.value[`${li}-${bi}-${si}`] ?? 0) + k - 1
}
// ▶ push: open a blank at slot i, everything from i shifts right — in ONE language (ใบ v1#158)
function pushSlot(i, lang = 'th') {
  if (!lensRow.value) return
  const arr = langArr(lensRow.value, lang, true)
  while (arr.length < i) arr.push('')
  arr.splice(i, 0, '')
}
// ◀ pull: drop slot i, everything after it shifts left — in ONE language
function pullSlot(i, lang = 'th') {
  if (!lensRow.value) return
  const arr = langArr(lensRow.value, lang)
  if (arr && i < arr.length) arr.splice(i, 1)
}
// a word box's selector: Thai keeps its plain data-slot; another language's box is data-lslot + data-lang
const slotSel = (target, lang) => (!lang || lang === 'th' ? `[data-slot="${target}"]` : `[data-lslot="${target}"][data-lang="${lang}"]`)
// Space/Enter inside a syllable box: split a multi-syllable box (e.g. "พระเจ้า" typed
// as one) into one syllable per box — the first stays here, the rest ripple into the
// following notes — then move focus on. Space splits at the caret; Enter splits on any
// space already in the box, else just advances. Feels like the note-box entry.
async function focusSlot(target, caret, lang = 'th') {
  focusedSlot.value = target
  focusedLang.value = lang
  await nextTick()
  const el = document.querySelector(slotSel(target, lang))
  if (el) {
    el.focus()
    const n = caret == null ? el.value.length : Math.min(caret, el.value.length)
    el.setSelectionRange?.(n, n)
  }
}
function distribute(i, val, lang = 'th') {
  if (!lensRow.value) return
  const arr = langArr(lensRow.value, lang, true)
  const tokens = val.split(/\s+/).filter(Boolean)
  while (arr.length <= i) arr.push('')
  if (tokens.length <= 1) {
    arr[i] = tokens[0] ?? ''
    return focusSlot(i + 1, undefined, lang) // nothing to split — just advance
  }
  arr[i] = tokens[0]
  for (let j = tokens.length - 1; j >= 1; j--) arr.splice(i + 1, 0, tokens[j])
  return focusSlot(i + tokens.length, undefined, lang) // continue past the words we just placed
}
// Make a syllable box feel like a text field: Space (or Enter) splits at the caret,
// Backspace at the very start merges into the previous box, Delete at the very end
// pulls the next box in — all rippling the whole verse, nothing dropped.
function onSylKey(e, i, lang = 'th') {
  const el = e.target
  const arr = lensRow.value ? langArr(lensRow.value, lang, true) : null
  if (!arr) return
  if (e.key === 'Enter') {
    e.preventDefault()
    distribute(i, el.value, lang)
  } else if (e.key === ' ') {
    // Space inserts a syllable break at the caret: text before stays here, text after
    // (even empty) moves to a new box and everything ripples right — so a space at the
    // very start pushes the whole syllable right (bug: it used to do nothing).
    e.preventDefault()
    const c = el.selectionStart ?? el.value.length
    arr[i] = el.value.slice(0, c)
    arr.splice(i + 1, 0, el.value.slice(c))
    focusSlot(i + 1, 0, lang)
  } else if (e.key === 'Backspace') {
    if (i > 0 && (el.selectionStart ?? 0) === 0 && (el.selectionEnd ?? 0) === 0) {
      e.preventDefault()
      const prevLen = (arr[i - 1] ?? '').length
      arr[i - 1] = (arr[i - 1] ?? '') + (arr[i] ?? '')
      arr.splice(i, 1)
      focusSlot(i - 1, prevLen, lang)
    }
  } else if (e.key === 'Delete') {
    if (i + 1 < arr.length && (el.selectionStart ?? 0) === el.value.length && (el.selectionEnd ?? 0) === el.value.length) {
      e.preventDefault()
      const curLen = el.value.length
      arr[i] = (arr[i] ?? '') + (arr[i + 1] ?? '')
      arr.splice(i + 1, 1)
      focusSlot(i, curLen, lang)
    }
  }
}
// point the lens at the first row that uses the active stanza (or hide it)
function resetLens() {
  lensChoice.value = arrangement.value.findIndex((r) => r.stanza === activeStanzaId.value)
}
// B097: while undo/redo is restoring a step, applyState() sets activeStanza AND the saved
// lensChoice itself — this switch-driven reset must not fire, or it snaps the lens back to
// the first เที่ยว and the restored lyric view is lost. (applyingHistory declared below with
// the history state; the watcher only ever runs post-setup, so the reference is resolved.)
watch(activeStanzaId, () => {
  if (!applyingHistory) resetLens()
})

// ---------- chord at a note box ----------
// A chord lives on a segment (it covers all that segment's notes). To let the author
// set/insert a chord right above ANY note, note box p of a segment gets a chord cell:
// p===0 shows/edits the segment's own chord; p>0 splits the segment there into a new
// segment that starts with the picked chord. Clearing the chord on a later segment's
// first note merges it back (removes the chord change).
const editingChord = ref(null) // { li, bi, si, p }
function noteBoxCount(note) {
  const t = (note || '').trim()
  return t ? t.split(/\s+/).length : 1
}
function chordEditing(li, bi, si, p) {
  const e = editingChord.value
  return e && e.li === li && e.bi === bi && e.si === si && e.p === p
}
function openChord(li, bi, si, p) {
  editingChord.value = chordEditing(li, bi, si, p) ? null : { li, bi, si, p }
}
function applyChordAt(bar, si, p, chord) {
  const seg = bar.segments[si]
  if (p === 0) {
    if (!chord && si > 0) {
      // clearing a later segment's chord merges its notes back into the previous one
      const prev = bar.segments[si - 1]
      prev.note = [prev.note, seg.note].filter((x) => x && x.trim()).join(' ')
      bar.segments.splice(si, 1)
    } else {
      seg.chord = chord
    }
  } else if (chord) {
    // split the segment at note p; the tail becomes a new segment with this chord
    const toks = (seg.note || '').split(/\s+/).filter(Boolean)
    seg.note = toks.slice(0, p).join(' ')
    bar.segments.splice(si + 1, 0, { chord, note: toks.slice(p).join(' '), lyric: '' })
  }
  editingChord.value = null
}
function onChordOutside(e) {
  if (!e.target.closest?.('.chord-cell')) editingChord.value = null
}
watch(editingChord, (v) => {
  if (v) setTimeout(() => document.addEventListener('mousedown', onChordOutside), 0)
  else document.removeEventListener('mousedown', onChordOutside)
})
onUnmounted(() => document.removeEventListener('mousedown', onChordOutside))

// ---------- stanza (melody) operations ----------
function nextStanzaId() {
  const used = new Set(stanzas.value.map((s) => s.id))
  for (let c = 65; c <= 90; c++) {
    const l = String.fromCharCode(c)
    if (!used.has(l)) return l
  }
  return 'A' + stanzas.value.length
}
function addStanza() {
  stanzas.value.push({ id: nextStanzaId(), lines: [newLine()] })
  activeStanza.value = stanzas.value.length - 1
  activeLine.value = 0
}
function selectStanza(idx) {
  activeStanza.value = idx
  activeLine.value = 0
}
function removeStanza(idx) {
  if (stanzas.value.length <= 1) return
  const id = stanzas.value[idx].id
  if (arrangement.value.some((r) => r.stanza === id)) {
    if (!window.confirm(`ท่อนทำนอง ${id} ถูกใช้ในลำดับเพลงอยู่ — ลบทำนองและแถวที่ใช้มันด้วย?`)) return
  }
  stanzas.value.splice(idx, 1)
  arrangement.value = arrangement.value.filter((r) => r.stanza !== id)
  if (!arrangement.value.length) {
    arrangement.value = [{ stanza: stanzas.value[0].id, label: '', syllables: [], key: '' }]
  }
  activeStanza.value = Math.min(activeStanza.value, stanzas.value.length - 1)
  activeLine.value = 0
  resetLens()
}

// ---------- arrangement (verses/refrains) operations ----------
// syllable slots a stanza's melody bears = sum of syllable-bearing notes across it.
function stanzaSlots(id) {
  const s = stanzas.value.find((x) => x.id === id)
  if (!s) return 0
  let n = 0
  for (const line of s.lines) {
    for (const bar of line.bars) {
      for (const seg of bar.segments) n += syllableSlots(seg.note || '')
    }
  }
  return n
}
// MP2 (B083): a derived preview of a melody so ท่อน that share/pick a melody are told
// apart WITHOUT a name (Q1: no model field, no name input). First few notes = the melody's
// "face"; line + syllable capacity give its shape. All computed from the existing model.
function stanzaFirstNotes(id, n = 6) {
  const s = stanzas.value.find((x) => x.id === id)
  if (!s) return ''
  const toks = []
  for (const line of s.lines)
    for (const bar of line.bars)
      for (const seg of bar.segments)
        for (const t of (seg.note || '').split(/\s+/).filter(Boolean)) {
          toks.push(t)
          if (toks.length >= n) return toks.join(' ') + ' …'
        }
  return toks.join(' ')
}
function stanzaPreview(id) {
  const notes = stanzaFirstNotes(id)
  const s = stanzas.value.find((x) => x.id === id)
  const lines = s ? s.lines.length : 0
  return `${notes ? notes + ' · ' : ''}${lines} บรรทัด · ${stanzaSlots(id)} พยางค์${s?.timeSignature ? ' · ' + s.timeSignature : ''}`
}
// live word-count check per arrangement row (like barStatus). Every note box has a
// lyric slot, but only ATTACK notes require a word — held/rest boxes may stay blank.
// So we count words present on attack slots against the number of attack notes.
function rowStatus(row) {
  const s = stanzas.value.find((x) => x.id === row.stanza)
  if (!s) return { need: 0, got: 0, ok: true }
  let idx = 0
  let need = 0
  let got = 0
  for (const line of s.lines)
    for (const bar of line.bars)
      for (const seg of bar.segments)
        for (const kind of noteBoxKinds(seg.note || '')) {
          if (kind === 'struct') continue
          if (kind === 'attack') {
            need++
            if ((row.syllables[idx] || '').trim()) got++
          }
          idx++
        }
  return { need, got, ok: got === need }
}
// ---------- bulk lyric textarea <-> per-note slots (melody-aware) ----------
// The textarea is the "type the words" view of ONE ข้อ. The per-note boxes above expose
// every slot (attack · held/rest · overflow); this pair maps between the two.
//
// "เนื้อหาย" (พี่เปา, 19 ต.ค. 2569) — the first version read back ONLY the words on attack
// slots and wrote back only onto attack slots. A word that sits on a held/rest box is
// ordinary data: the per-note boxes offer one, the sheet and ฝึกร้อง print it, and words
// land there by themselves — ◀▶ ripple across every slot, and a melody edit that turns an
// attack into a hold (a tie, a rest, or wrapping notes in a ( ) สเลอร์ for เอื้อน) leaves
// the slot count unchanged, so the word stays put while its box becomes 'held'. Those words
// were missing from this box (that IS the "เนื้อหาย" on screen), and the next keystroke here
// rewrote the whole ข้อ from what the box showed, deleting them for good. ✂ แยกพยางค์
// อัตโนมัติ, which round-trips through the same pair, deleted them in one tap.
// So: READ every word, whatever kind of box it is on, and WRITE every word back.
function stanzaKindList(stanzaId) {
  const s = stanzas.value.find((x) => x.id === stanzaId)
  const out = []
  if (!s) return out
  for (const line of s.lines)
    for (const bar of line.bars)
      for (const seg of bar.segments)
        for (const kind of noteBoxKinds(seg.note || '')) {
          if (kind !== 'struct') out.push(kind)
        }
  return out
}
// slot index of every word this ข้อ bears right now, in singing order
function wordSlots(syllables) {
  const at = []
  ;(syllables || []).forEach((t, i) => {
    if (String(t ?? '').trim()) at.push(i)
  })
  return at
}
// words → slots. A word the author did NOT touch keeps the slot it is on (so fixing a typo,
// or adding one word at the end, never re-aligns the rest of the ข้อ — and a word parked on a
// held/rest box is not swept off it). From the first word that changed, the rest flow on the
// usual way: one word per ATTACK note, held/rest boxes blank, extras become overflow slots.
function wordsToSyllables(words, stanzaId, prev = [], slotsOf = wordSlots) {
  const kinds = stanzaKindList(stanzaId)
  const at = slotsOf(prev, kinds)
  let keep = 0
  while (keep < words.length && keep < at.length && words[keep] === String(prev[at[keep]] ?? '').trim()) keep++
  // same number of words = the author only re-worded: every word stays on its own slot
  if (words.length === at.length) keep = at.length
  const out = keep ? prev.slice(0, at[keep - 1] + 1).map((t) => String(t ?? '')) : []
  for (let k = 0; k < keep; k++) out[at[k]] = words[k]
  let w = keep
  for (let i = out.length; w < words.length && i < kinds.length; i++) {
    out[i] = kinds[i] === 'attack' ? (words[w++] ?? '') : ''
  }
  while (w < words.length) out.push(words[w++]) // more words than notes → overflow slots
  while (out.length && !out[out.length - 1].trim()) out.pop()
  return out
}
// ใบ v1#158 (ต่อ) — English/中文 often hold one syllable over two notes, so an ATTACK box can stay
// blank mid-verse. In the paste box a word that is exactly "_" = leave this attack box blank (the
// syllable before is held on). A word starting with "-" still continues the word before it across
// the "_": "trea- _ -sure" → ['trea', '', '-sure'] (the "-" after "trea" is only for reading).
// Thai keeps the old rules untouched.
// the slots the paste box shows: every word (whatever box it is on) + every blank ATTACK box
// between the first and the last word. Held/rest boxes that are blank never show.
function heldSlots(syllables, kinds) {
  const words = wordSlots(syllables)
  if (!words.length) return words
  const first = words[0]
  const last = words[words.length - 1]
  const at = []
  for (let i = first; i <= last; i++) {
    if (String(syllables[i] ?? '').trim() || kinds[i] === 'attack') at.push(i)
  }
  return at
}
// text → tokens: '' for each "_", '-x' for a syllable that continues the word before
function splitHeldText(text) {
  const out = []
  for (const word of (text || '').split(/\s+/).filter(Boolean)) {
    if (word === '_') {
      out.push('')
      continue
    }
    const cont = word.startsWith('-')
    word
      .split('-')
      .filter(Boolean)
      .forEach((p, i) => out.push(i === 0 && !cont ? p : '-' + p))
  }
  return out
}
// tokens → text: '' shows as "_"; a "-x" right after a word is glued ("trea-sure"); a "-x" after
// one or more "_" stands alone and the word before the "_" gets a trailing "-" ("trea- _ -sure")
function joinHeldText(tokens) {
  const parts = []
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]
    if (!t) {
      parts.push('_')
      continue
    }
    const prev = i > 0 ? tokens[i - 1] : null
    if (t.startsWith('-') && prev) parts[parts.length - 1] += t
    else parts.push(t)
    let j = i + 1
    while (j < tokens.length && !tokens[j]) j++
    if (j > i + 1 && j < tokens.length && tokens[j].startsWith('-')) parts[parts.length - 1] += '-'
  }
  return parts.join(' ')
}
// every word of the ข้อ, in singing order — a word on a held/rest box is shown like any other
function syllablesToWords(syllables) {
  return (syllables || []).map((t) => String(t ?? '').trim()).filter(Boolean)
}
function rowLyricText(row, lang = 'th') {
  if (!lang || lang === 'th') return joinSyllables(syllablesToWords(langArr(row, lang) || []))
  const arr = langArr(row, lang) || []
  const kinds = stanzaKindList(row.stanza)
  return joinHeldText(heldSlots(arr, kinds).map((i) => String(arr[i] ?? '').trim()))
}
// ใบ v1#158 — the same paste box for every language: spaces = a new word, "-" = the next syllable of the same
// word. Writing one language never touches another (Thai stays exactly as it was).
function setRowLyricText(row, text, lang = 'th') {
  if (!lang || lang === 'th') {
    row.syllables = wordsToSyllables(splitSyllables(text), row.stanza, row.syllables)
    return
  }
  const next = wordsToSyllables(splitHeldText(text), row.stanza, langArr(row, lang) || [], heldSlots)
  row.lyrics = { ...(row.lyrics || {}), [lang]: next }
}
// ใบ v3/pleng#176 (พี่เปา 16 พ.ย.) — the cursor jumped to the end while deleting in the paragraph box.
// The box showed text REBUILT from the syllables, so any keystroke whose rebuilt text differs from what
// was typed (a deleted space, a double space, a lone "-") made the browser replace the whole value —
// and a replaced value puts the cursor at the end. While a box has focus it now shows exactly what was
// typed; the syllables still update on every key, and the box re-reads them when focus leaves.
const paraDraft = ref({}) // lang → the text being typed, only while that box has focus
function paraValue(row, lang = 'th') {
  return Object.prototype.hasOwnProperty.call(paraDraft.value, lang) ? paraDraft.value[lang] : rowLyricText(row, lang)
}
function paraFocus(row, lang = 'th') {
  paraDraft.value = { ...paraDraft.value, [lang]: rowLyricText(row, lang) }
}
function paraInput(row, text, lang = 'th') {
  paraDraft.value = { ...paraDraft.value, [lang]: text }
  setRowLyricText(row, text, lang)
}
function paraBlur(lang = 'th') {
  const next = { ...paraDraft.value }
  delete next[lang]
  paraDraft.value = next
}
watch(lensChoice, () => { paraDraft.value = {} }) // another ข้อ: show its own words


// MP3 (B083): imported lyrics often arrive as one blob per verse (comma between วรรค). Split
// it into Thai word tokens with Intl.Segmenter (ships with the browser · ICU dict · no lib —
// Q2). Then feed the space-joined tokens back through setRowLyricText so they map onto the
// melody's attack slots, ready to fine-tune with ◀▶. Word-level ≈ syllable, not exact.
const syllableMsg = ref('') // aria-live result of the last ✂ split
function segmentThai(text) {
  const phrases = String(text || '')
    .split(/[,，]/)
    .map((s) => s.trim())
    .filter(Boolean)
  const out = []
  const canSeg = typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
  const seg = canSeg ? new Intl.Segmenter('th', { granularity: 'word' }) : null
  for (const ph of phrases) {
    if (seg) {
      for (const part of seg.segment(ph)) {
        const t = (part.segment || '').trim()
        if (t) out.push(t)
      }
    } else {
      // fallback (no Intl.Segmenter): keep phrases whole, author splits with space/◀▶
      out.push(...ph.split(/\s+/).filter(Boolean))
    }
  }
  return out
}
function autoSyllable() {
  if (!lensRow.value) return
  const tokens = segmentThai(rowLyricText(lensRow.value))
  setRowLyricText(lensRow.value, tokens.join(' '))
  syllableMsg.value = `แยกได้ ${tokens.length} พยางค์ — ปรับต่อด้วย ◀▶ ได้`
}

function addRow() {
  // a new ท่อน inherits the previous row's melody (ท่อน 2 มักทำนองเดียวกับท่อน 1 — SX5),
  // falling back to the active/first stanza, then jumps selection to it so the author can
  // type words immediately (SX5/P8: no "เลือกทำนอง" step to understand first).
  const prev = arrangement.value[arrangement.value.length - 1]
  const stanza = prev?.stanza || activeStanzaId.value || stanzas.value[0].id
  // 717 — a ท่อน added while a set is active belongs to that set (so it stays with the set's
  // words when the tabs filter). Ordinary songs (no sets) leave `set` undefined.
  const row = { stanza, label: '', syllables: [], key: '' }
  if (lyricSets.value.length) row.set = activeSet.value
  arrangement.value.push(row)
  focusRow(arrangement.value.length - 1)
}
function removeRow(i) {
  arrangement.value.splice(i, 1)
  if (!arrangement.value.length) addRow()
  resetLens()
}
// point active stanza + lens at row i (master-detail: selecting a ท่อน shows its melody +
// its words under the notes). The activeStanzaId watcher resets the lens on a stanza
// switch, so re-assert lensChoice after that flush (same ordering railSelectRow relies on).
function focusRow(i) {
  const row = arrangement.value[i]
  if (!row) return
  const s = stanzas.value.findIndex((x) => x.id === row.stanza)
  if (s >= 0 && s !== activeStanza.value) {
    selectStanza(s)
    nextTick(() => { lensChoice.value = i })
  } else {
    lensChoice.value = i
  }
}
// ใบ v3/pleng#115 — "กดลงแล้วไม่ลง": the move DID happen, but nothing on screen said so.
//  · the canvas follows the moved ท่อน, so the same notes + words stay on screen (by design);
//  · a ท่อน with no name of its own is shown as "ข้อ <its place>", so moving ข้อ 1 down renamed
//    it "ข้อ 2" (next to the real ข้อ2) — it read as "now looking at verse 2", the sheet printed
//    verse 1's words as ข้อ 2, and the announcement named the wrong ท่อน;
//  · the only message was for screen readers;
//  · rail rows are keyed by place, so after a keyboard ▲▼ the focus stayed on the SAME place —
//    now the other ท่อน — and the next Enter moved that one back (ping-pong = "ไม่ลง").
// moveFeedback: one visible line above the bottom bar (the dock's status line) + the polite
// screen-reader line; the visible one clears itself after a few seconds.
let moveMsgTimer = null
function moveFeedback(text) {
  reorderMsg.value = text
  const shown = text + ' · ย้อนกลับได้ที่ปุ่ม ↶'
  saveMsg.value = shown
  clearTimeout(moveMsgTimer)
  moveMsgTimer = setTimeout(() => {
    if (saveMsg.value === shown) saveMsg.value = ''
  }, 6000)
}
// keep the names the author SAW before the move: an unnamed ท่อน between from and to gets its
// pre-move "ข้อ N" written in (rowLabel's own default — the sheet uses the same one), so a move
// never renames anything. Part of the same document change → one undo step brings it all back.
function keepShownNames(from, to) {
  const lo = Math.min(from, to)
  const hi = Math.max(from, to)
  for (let k = lo; k <= hi; k++) {
    const r = arrangement.value[k]
    if (r && !r.label?.trim()) r.label = rowLabel(r, k)
  }
}
// the ท่อน next to row i in the list the author SEES: with lyric sets the rail shows only the
// active set's rows, so a plain i±1 could swap with a hidden row and nothing visible would move.
function rowNeighbour(i, dir) {
  const row = arrangement.value[i]
  if (!row) return -1
  for (let k = i + dir; k >= 0 && k < arrangement.value.length; k += dir) {
    if (sameSet(arrangement.value[k], row)) return k
  }
  return -1
}
const canMoveRow = (i, dir) => rowNeighbour(i, dir) >= 0
// reorder a ท่อน from → to (shared by ▲▼ and drag) — the moved row stays selected.
function moveRowTo(from, to) {
  if (from < 0 || to < 0 || from === to) return
  if (from >= arrangement.value.length || to >= arrangement.value.length) return
  keepShownNames(from, to)
  const [r] = arrangement.value.splice(from, 1)
  arrangement.value.splice(to, 0, r)
  focusRow(to)
  moveFeedback(`ย้าย “${rowLabel(r, to)}” ${to > from ? 'ลง' : 'ขึ้น'}ไปเป็นท่อนที่ ${to + 1} แล้ว`)
}
// ▲▼ (rail row or the canvas header). Keyboard focus follows the moved ท่อน: in the rail it goes
// to the same button on the row's NEW place (that also scrolls the rail to it); a button that
// just became disabled (top/bottom) hands focus to its twin instead of dropping it to <body>.
function moveRow(i, dir) {
  const to = rowNeighbour(i, dir)
  if (to < 0) return
  const btn = typeof document !== 'undefined' ? document.activeElement : null
  const inRail = !!btn?.closest?.('#studioRail')
  const inHead = !!btn?.closest?.('.cshead')
  moveRowTo(i, to)
  if (!inRail && !inHead) return
  nextTick(() => {
    const scope = inRail ? document.querySelectorAll('#studioRail .srow')[to] : document.querySelector('.cshead')
    focusMoveButton(scope, dir > 0 ? 'ย้ายท่อนลง' : 'ย้ายท่อนขึ้น', dir > 0 ? 'ย้ายท่อนขึ้น' : 'ย้ายท่อนลง')
  })
}
// focus the move button whose aria-label starts with `same` inside scope — or its twin when that
// one just became disabled (first/last place), so keyboard focus is never dropped to <body>
function focusMoveButton(scope, same, twin) {
  if (!scope) return
  const a = scope.querySelector(`button[aria-label^="${same}"]`)
  const b = scope.querySelector(`button[aria-label^="${twin}"]`)
  const pick = a && !a.disabled ? a : b && !b.disabled ? b : null
  pick?.focus()
}
// MP1 (B083): change the selected ท่อน's melody from the canvas header. Point activeStanza
// at the new melody too (via focusRow) so lensActive stays true — otherwise cshead + the
// word boxes vanish because they're gated on `lensRow.stanza === activeStanzaId`. Q3: a
// mismatch after switching is a warning (rowStatus badge), never a block.
function setRowStanza(id) {
  if (!lensRow.value) return
  lensRow.value.stanza = id
  focusRow(lensChoice.value)
}
// B102 — "ร้องรับทุกข้อ" checkbox: a plain-language helper that writes/removes the strophic
// `afterEachVerse` directive on this ท่อน (the refrain), so the author never needs the music
// term. One refrain per song, so ticking one row clears it on the others. The change lands in
// the arrangement (docState) → captured by undo/redo and by save, like any edit.
function toggleAfterEachVerse(i, on) {
  const row = arrangement.value[i]
  if (!row) return
  if (on) arrangement.value.forEach((r, k) => { r.afterEachVerse = k === i })
  else row.afterEachVerse = false
}
// ---- inline rename (rail row + canvas header edit the same row.label — P1/P5) ----
function startRename(i, where) {
  labelSnapshot.value = arrangement.value[i]?.label ?? ''
  editingLabelWhere.value = where
  editingLabelId.value = i
}
function commitRename() {
  const i = editingLabelId.value
  if (i >= 0 && arrangement.value[i]) arrangement.value[i].label = (arrangement.value[i].label || '').trim()
  editingLabelId.value = -1
  editingLabelWhere.value = ''
}
function cancelRename() {
  const i = editingLabelId.value
  if (i >= 0 && arrangement.value[i]) arrangement.value[i].label = labelSnapshot.value
  editingLabelId.value = -1
  editingLabelWhere.value = ''
}
// ---- drag-to-reorder (mouse = native HTML5 DnD · touch = pointer events on the grip) ----
function rowIndexAtY(y) {
  const rows = document.querySelectorAll('#studioRail .srow')
  let idx = -1
  rows.forEach((r, k) => {
    const b = r.getBoundingClientRect()
    if (y >= b.top && y <= b.bottom) idx = k
  })
  return idx
}
function onRowDragStart(i, e) {
  dragFromRow.value = i
  if (e.dataTransfer) {
    e.dataTransfer.effectAllowed = 'move'
    e.dataTransfer.setData('text/plain', String(i)) // Firefox won't start a drag without data
  }
}
function onRowDragOver(i) {
  if (dragFromRow.value < 0) return
  dragOverRow.value = i
}
function onRowDrop(i) {
  if (dragFromRow.value >= 0) moveRowTo(dragFromRow.value, i)
  dragFromRow.value = -1
  dragOverRow.value = -1
}
function onRowDragEnd() {
  dragFromRow.value = -1
  dragOverRow.value = -1
}
function onGripPointerDown(i, e) {
  if (e.pointerType === 'mouse') return // mouse uses native HTML5 drag
  e.preventDefault()
  dragFromRow.value = i
  const move = (ev) => {
    const t = rowIndexAtY(ev.clientY)
    if (t >= 0) dragOverRow.value = t
  }
  const up = (ev) => {
    document.removeEventListener('pointermove', move)
    document.removeEventListener('pointerup', up)
    const to = rowIndexAtY(ev.clientY)
    if (to >= 0 && dragFromRow.value >= 0) moveRowTo(dragFromRow.value, to)
    dragFromRow.value = -1
    dragOverRow.value = -1
  }
  document.addEventListener('pointermove', move)
  document.addEventListener('pointerup', up)
}
// MP2: the melody picker's options carry a note preview so A vs B read apart at a glance
// (search stays "ทำนอง X" so typing the letter still filters).
const stanzaIdOptions = computed(() =>
  stanzas.value.map((s) => {
    const notes = stanzaFirstNotes(s.id)
    return { value: s.id, label: notes ? `ทำนอง ${s.id} · ${notes}` : `ทำนอง ${s.id}`, search: 'ทำนอง ' + s.id }
  }),
)
// MP4 (B083): per-ท่อน pairing status for the rail badge — reuses rowStatus (got/need). A
// mismatch (import swapped melody↔lyric, or too many/few words) shows a red count; a fit
// shows ✓. Symbols + numbers, not colour alone (ui-standards). Computed once per row.
function pairInfo(row) {
  const s = rowStatus(row)
  return {
    ok: s.ok,
    text: s.ok ? '✓' : `${s.got}/${s.need} ✗`,
    label: s.ok ? 'จับคู่ทำนอง↔เนื้อพอดี' : `จับคู่ยังไม่พอดี — ใส่คำ ${s.got} จาก ${s.need} พยางค์ของทำนอง`,
  }
}
const pairInfos = computed(() => arrangement.value.map((row) => pairInfo(row)))
const rowKeyOptions = computed(() => [{ value: '', label: 'คีย์เดิม' }, ...KEYS.map((k) => ({ value: k, label: k }))])

// beats per bar vs. time signature — honest: unreadable input is an error, never a pass.
// A line marked "cont" continues the previous line's last bar: those two bars are
// counted as ONE bar (the sheet just broke it at the line end).
// ใบ v3/pleng#96 — the meter of the melody being edited: its own, else the song's. The live bar check,
// the ห้องยก grouping, the fermata ceiling and ฟังท่อน/บรรทัด/ห้อง all measure against THIS, so a 4/4
// refrain in a 6/8 song is checked as 4/4.
const activeTs = computed(() => stanzas.value[activeStanza.value]?.timeSignature || opts.timeSignature)
const expBeats = computed(() => expectedBeats(activeTs.value))
// ใบ v3/pleng#159 — a line may switch the melody to another meter from there on (line.meter, the
// book's "3/4" at a line start). Each line's meter: the last switch at or above it, else the melody's.
function tsListOf(lns, base) {
  let cur = base
  return (lns || []).map((ln) => { if (ln?.meter) cur = ln.meter; return cur })
}
const lineTsList = computed(() => tsListOf(lines.value, activeTs.value))
const tsAt = (li) => lineTsList.value[li] || activeTs.value
const expAt = (li) => expectedBeats(tsAt(li))
// the meter picker on a line head: '' = keep the meter of the line above
const lineTsOptions = (li) => [
  { value: '', label: `ตามบรรทัดบน (${li > 0 ? tsAt(li - 1) : activeTs.value})` },
  ...TIME_SIGNATURES.map((t) => ({ value: t, label: t })),
]
function setLineTs(li, v) {
  const line = lines.value[li]
  if (!line) return
  const t = String(v || '').trim()
  // choosing the meter the line above already has is no change at all, so nothing is stored
  line.meter = t && t !== (li > 0 ? tsAt(li - 1) : activeTs.value) ? t : ''
}
const stanzaTsOptions = computed(() => [
  { value: '', label: `ตามเพลง (${opts.timeSignature})` },
  ...TIME_SIGNATURES.map((t) => ({ value: t, label: t })),
])
// set / clear the meter of the melody on the canvas header ('' = follow the song). It is the MELODY's,
// so every ท่อน linked to it follows — the header already says which ท่อน share it (ผูกกับท่อน …).
function setStanzaTs(v) {
  const s = stanzas.value[activeStanza.value]
  if (!s) return
  const t = String(v || '').trim()
  if (t) s.timeSignature = t
  else delete s.timeSignature
}
function barTokensAt(li, bi, lns = lines.value) {
  return lns[li]?.bars[bi]?.segments.flatMap((s) => parseNotes(s.note)) ?? []
}
// Validate the ห้องต่อกัน (pickup) bars of the ACTIVE stanza — each in its OWN group, so
// two unrelated partial-bar pairs never contaminate each other. Two group shapes coexist:
//   • a RUN of pickup bars that are adjacent in reading order (consecutive bars, or a bar
//     split at a line end joined to the first bar of the next line): their beats must sum
//     to a whole number of bars. This is the cross-line "ห้องต่อกัน" case (B073).
//   • ISOLATED pickups — a stanza-opening anacrusis and its complementary short final bar
//     are NOT adjacent (full bars between), so they can't form a run; they are grouped
//     together (their total must be whole bars) as the classic first↔last pair (B055).
// Returns per-bar { ok, sum } keyed by bar identity. Grouping locally (not one stanza-wide
// sum) fixes the 11/4 bug where an unrelated pickup dragged a complete pair red.
// ใบ v3/pleng#96 thread 28348 — a pure function of ONE melody's lines + its bar length, so the publish
// lint (lintSong) groups ห้องยก exactly like this live check, for every melody — not just the open one.
function pickupGroupsOf(lns, expIn) {
  const map = new Map() // bar object -> { ok, sum }
  // ใบ#159 — `expIn` is one bar length for the whole melody, or one per line when the meter changes
  // part-way. Then each stretch of lines in one meter is grouped on its own: a 4/4 pickup is never
  // summed with a 3/4 one.
  const expOf = (li) => (Array.isArray(expIn) ? expIn[li] : expIn)
  const beatsOf = (b) => beatCount(b.segments.flatMap((s) => parseNotes(s.note)))
  const whole = (sum, exp) => sum > 0.01 && Math.abs(sum / exp - Math.round(sum / exp)) < 0.01
  const flat = []
  let region = 0
  lns.forEach((ln, li) => {
    if (li > 0 && expOf(li) !== expOf(li - 1)) region++
    for (const b of ln.bars) flat.push({ b, exp: expOf(li), region })
  })
  const isolated = new Map() // region -> [{ b, exp }]
  let i = 0
  while (i < flat.length) {
    if (!flat[i].b.pickup || flat[i].exp == null) { i++; continue }
    let j = i
    while (j < flat.length && flat[j].b.pickup && flat[j].region === flat[i].region) j++
    const run = flat.slice(i, j)
    if (run.length >= 2) {
      const sum = run.reduce((a, x) => a + beatsOf(x.b), 0)
      const ok = whole(sum, run[0].exp)
      for (const x of run) map.set(x.b, { ok, sum })
    } else {
      if (!isolated.has(run[0].region)) isolated.set(run[0].region, [])
      isolated.get(run[0].region).push(run[0])
    }
    i = j
  }
  for (const group of isolated.values()) {
    const sum = group.reduce((a, x) => a + beatsOf(x.b), 0)
    const ok = whole(sum, group[0].exp)
    for (const x of group) map.set(x.b, { ok, sum })
  }
  return map
}
const pickupCheck = computed(() => pickupGroupsOf(lines.value, lines.value.map((_, li) => expAt(li))))
// The notes one bar is judged on: its own, or — for a bar the sheet split at a line end (the next
// line is "cont") — both halves together. An explicit pickup bar is counted with its group, not
// joined to a neighbour. Shared by barStatus (live) and lintSong (publish).
function barTokensJoined(lns, li, bi) {
  const line = lns[li]
  const bar = line.bars[bi]
  let tokens = bar.segments.flatMap((s) => parseNotes(s.note))
  let joined = false
  if (!bar.pickup) {
    if (bi === 0 && line.cont && li > 0) {
      const prev = lns[li - 1]
      tokens = [...barTokensAt(li - 1, prev.bars.length - 1, lns), ...tokens]
      joined = true
    } else if (bi === line.bars.length - 1 && lns[li + 1]?.cont && !lns[li + 1].bars[0]?.pickup) {
      tokens = [...tokens, ...barTokensAt(li + 1, 0, lns)]
      joined = true
    }
  }
  return { tokens, joined }
}
function barStatus(li, bi) {
  const line = lines.value[li]
  const bar = line.bars[bi]
  const { tokens, joined } = barTokensJoined(lines.value, li, bi)
  let hasText = bar.segments.some((s) => s.note.trim())
  if (joined) hasText = tokens.length > 0
  const pre = joined ? '⤷ ' : ''
  if (!hasText) return { text: 'ว่าง', ok: true }
  const rawTokens = tokens.filter((t) => t.type === 'raw')
  if (rawTokens.length) {
    return { text: `${pre}อ่านไม่ได้: ${rawTokens.map((t) => t.text).join(' ')}`, ok: false }
  }
  const got = beatCount(tokens)
  const exp = expAt(li) // ใบ#159 — this line's own meter
  if (exp == null) return { text: pre + fmt(got), ok: true }
  // ห้องต่อกัน: valid when THIS bar's group (its adjacent run, or the isolated anacrusis
  // pair) fills a whole number of bars — grouped locally so unrelated pickups can't skew it.
  if (bar.pickup) {
    const grp = pickupCheck.value.get(bar) ?? { ok: false, sum: got }
    const text = grp.ok
      ? `⤷ ห้องต่อกัน ${fmt(got)} จังหวะ`
      : `⤷ ห้องต่อกัน ${fmt(got)} — รวมห้องต่อกัน ${fmt(grp.sum)}/${fmt(exp)}`
    return { text, ok: grp.ok, pickup: true }
  }
  const ok = Math.abs(got - exp) < 0.01
  // a bar that is merely short (not empty, not full) can be a pickup/continuation —
  // surface the quick ห้องยก toggle right here so the fix is discoverable (B055).
  const short = !joined && got > 0.01 && got < exp - 0.01
  return { text: `${pre}${fmt(got)}/${fmt(exp)} จังหวะ`, ok, short }
}
function fmt(n) {
  return Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/0+$/, '').replace(/\.$/, '')
}

// ---------- symbol palette ----------
// B033: two rows so the 21 jianpu keys are big enough to tap on mobile — row 1 = numbers
// / rest / dash / tie, row 2 = dots / octave / brackets / accidentals (P'Aim-approved).
const PALETTE = [
  ['1', '2', '3', '4', '5', '6', '7', '0', '-', '~'],
  ['.', "'", '_', '^', '(', ')', '{', '}', '#', 'b', 'n'],
]
let activeInput = null
const activeLine = ref(0) // line the user last touched — target of the floating ▶
function editorFocusIn(e, li) {
  if (li != null) activeLine.value = li
  if (e.target.classList?.contains('note-box') && e.target.tagName === 'INPUT') {
    activeInput = e.target
  }
}
function insertSym(sym) {
  if (!activeInput || !activeInput.isConnected) return
  const start = activeInput.selectionStart ?? activeInput.value.length
  const end = activeInput.selectionEnd ?? start
  activeInput.setRangeText(sym, start, end, 'end')
  activeInput.dispatchEvent(new Event('input', { bubbles: true }))
  activeInput.focus()
}

// ---------- เฟอร์มาต้า "ค้าง" chip (per-note hold control) ----------
// HOST (round-30): a minimalist floating bar UNDER the focused fermata note — teleported to
// <body> (position:fixed) so it clears transformed ancestors, floats above the grid, and can be
// clamped to the viewport. It shows only when a focused note-box carries a fermata (`^`).
//   layout:  𝄐  [ – ]  N  [ + ]
// The number reads/writes the real `holds[boxIdx]` on the segment (absolute beats). When the note
// has no stored hold yet (old song / freshly-added ^) it shows the SUGGESTED default (bar-fill /
// ~2× mid-bar); the first +/- persists it. midi.js reads the same value → playback matches; the
// sheet shows only the 𝄐 symbol (holds live out of the note string, so the sheet is unchanged).
const fermataChip = ref(null) // { li, bi, si, tokenIdx, el } | null — which fermata note is focused
const chipEl = ref(null)
const chipPos = reactive({ left: 0, top: 0 })
const fermataSuggested = ref(HOLD_DEFAULT) // suggested default for the focused note (recomputed on focus)

function noteHasFermata(v) {
  return typeof v === 'string' && v.includes('^')
}
// the segment object the chip is bound to (the same object NoteBoxes v-models)
const fermataSeg = computed(() => {
  const c = fermataChip.value
  if (!c) return null
  return lines.value[c.li]?.bars[c.bi]?.segments[c.si] || null
})
// the value shown: the stored hold if the user has set one, else the suggested default
const fcHold = computed(() => {
  const c = fermataChip.value
  const seg = fermataSeg.value
  if (!c || !seg) return HOLD_DEFAULT
  const stored = storedHold(seg, c.tokenIdx)
  return stored != null ? stored : fermataSuggested.value
})
// soft ceiling ~2 bars (no hard max, per spec — the stepper just stops climbing past it)
const fcMax = computed(() => 2 * (expectedBeats(activeTs.value) || 4))
// suggested default (SA: fill to end of the bar, else ~2× mid-bar) for the focused fermata note
function editorSuggestHold(li, bi, si, tokenIdx) {
  const bar = lines.value[li]?.bars[bi]
  if (!bar) return HOLD_DEFAULT // ใบ#97: not found → the default, never the floor (which is 0 now)
  const flatBoxes = []
  let fermIdx = -1
  bar.segments.forEach((seg, sIdx) => {
    const boxes = (seg.note || '').trim() ? seg.note.trim().split(/\s+/) : []
    boxes.forEach((str, bx) => {
      if (sIdx === si && bx === tokenIdx) fermIdx = flatBoxes.length
      flatBoxes.push(str)
    })
  })
  if (fermIdx < 0) return HOLD_DEFAULT
  return suggestHoldForBar(flatBoxes, fermIdx, activeTs.value)
}
// Glanceable EDITOR-ONLY hold labels for one segment's note boxes: { boxIdx: 'N' } for every box
// that carries a fermata — the stored hold, or the suggested default when none is set yet. Read by
// NoteBoxes to draw the tiny .no-print 𝄐N badge (never printed — the sheet uses NoteRow). Reactive
// on seg.note + seg.holds, so it updates the instant the chip's +/- changes the value.
function noteHoldLabels(li, bi, si) {
  const seg = lines.value[li]?.bars[bi]?.segments[si]
  if (!seg) return {}
  const boxes = (seg.note || '').trim() ? seg.note.trim().split(/\s+/) : []
  const out = {}
  boxes.forEach((str, bx) => {
    if (!parseNotes(str).some((t) => t.type === 'note' && t.fermata)) return
    const stored = storedHold(seg, bx)
    const v = stored != null ? stored : editorSuggestHold(li, bi, si, bx)
    out[bx] = Number.isInteger(v) ? String(v) : v.toFixed(1)
  })
  return out
}
function onNoteActive(li, bi, si, { index, value, el }) {
  if (noteHasFermata(value)) {
    fermataChip.value = { li, bi, si, tokenIdx: index, el }
    fermataSuggested.value = editorSuggestHold(li, bi, si, index)
    nextTick(placeChip)
  } else if (fermataChip.value && fermataChip.value.el === el) {
    fermataChip.value = null // `^` was removed from the focused box → drop the chip
  }
}
function onNoteInactive() {
  // Chip buttons use @mousedown.prevent, so tapping them never blurs the note-box; a real
  // blur therefore means focus truly left the note area → hide the chip.
  fermataChip.value = null
}
// Place the fixed chip under (or, if no room, above) the focused note-box, clamped to the
// viewport horizontally. Flipping above handles the mobile keyboard covering the lower edge.
function placeChip() {
  const chip = fermataChip.value
  if (!chip || !chip.el || !chip.el.isConnected) return
  const r = chip.el.getBoundingClientRect()
  const cw = chipEl.value?.offsetWidth || 320
  const ch = chipEl.value?.offsetHeight || 52
  const vw = window.innerWidth
  const vh = window.visualViewport?.height || window.innerHeight
  const gap = 6
  let left = r.left + r.width / 2 - cw / 2
  left = Math.max(8, Math.min(left, vw - cw - 8))
  let top = r.bottom + gap
  if (top + ch > vh - 8) top = Math.max(8, r.top - ch - gap) // flip above (keyboard-aware)
  chipPos.left = Math.round(left)
  chipPos.top = Math.round(top)
}
function onChipReflow() {
  if (fermataChip.value) placeChip()
}
onMounted(() => {
  window.addEventListener('scroll', onChipReflow, true)
  window.addEventListener('resize', onChipReflow)
  window.visualViewport?.addEventListener('resize', onChipReflow)
})
onUnmounted(() => {
  window.removeEventListener('scroll', onChipReflow, true)
  window.removeEventListener('resize', onChipReflow)
  window.visualViewport?.removeEventListener('resize', onChipReflow)
})
const fcHoldLabel = computed(() => (Number.isInteger(fcHold.value) ? String(fcHold.value) : fcHold.value.toFixed(1)))
// write the hold to the segment's holds map (materialise on the first edit), keeping undo/dirty in
// sync via the same reactive arrangement every other edit uses.
function setHold(v) {
  const c = fermataChip.value
  const seg = fermataSeg.value
  if (!c || !seg) return
  if (!seg.holds) seg.holds = {}
  seg.holds[c.tokenIdx] = Math.max(HOLD_MIN, snapHalf(v))
}
function fcInc() { setHold(Math.min(fcMax.value, fcHold.value + HOLD_STEP)); nextTick(placeChip) }
function fcDec() { setHold(Math.max(HOLD_MIN, fcHold.value - HOLD_STEP)); nextTick(placeChip) }

// ---------- line/bar/segment operations (act on the active stanza) ----------
// B098: add a ห้อง and drop the cursor straight into its (empty) note box, so the user
// can keep typing notes without reaching for the mouse. Focus after nextTick once the new
// bar's seg-strip has rendered — same [data-...] + querySelector idiom as focusSlot.
async function addBar(line, li) {
  line.bars.push(newBar())
  if (li == null) return
  const bi = line.bars.length - 1
  await nextTick()
  document.querySelector(`[data-bar="${li}-${bi}"] .note-box:not(.add)`)?.focus()
}
// ใบ v3/pleng#121 — ลบห้อง drops the ห้อง's words too, in EVERY row on this melody (all linked
// ท่อน, every lyric set, shown or not) — the bar twin of removeLine. Before, only the notes went,
// so every later word slid one ห้อง to the left onto the wrong notes.
function removeBar(line, bi) {
  const s = stanzas.value[activeStanza.value]
  const at = barSlotSpan(line, bi)
  line.bars.splice(bi, 1)
  if (!line.bars.length) line.bars.push(newBar())
  if (s && at && at.len > 0) resliceRows(s.id, (p) => p.splice(at.start, at.len))
}
// Reorder bars (dir -1 = left, +1 = right). Within a line it swaps neighbours; at a line
// edge it HOPS to the adjacent line (B063): the last bar moving right lands at the start
// of the next line, the first bar moving left lands at the end of the previous line — so a
// bar keyed in the wrong line can be walked over without cut/paste. Undo is handled by the
// debounced snapshot watcher, so no explicit history call is needed.
// ใบ v3/pleng#117 — the words go WITH the ห้อง (MuseScore/Sibelius/Dorico: lyrics belong to
// their notes), exactly like ▲▼ on a บรรทัด: a swap with the neighbour swaps the two ห้อง' word
// slices in EVERY row on this melody — every ท่อน linked to it and every lyric set, shown or not.
// Same document change → one undo brings notes and words back together.
function moveBar(li, bi, dir) {
  const line = lines.value[li]
  if (!line) return
  const to = bi + dir
  if (to >= 0 && to < line.bars.length) {
    const s = stanzas.value[activeStanza.value]
    const i = Math.min(bi, to) // adjacent ห้อง → the other is i + 1
    const start = lineSlotStart(lines.value, li) + barsSlotLen(line.bars.slice(0, i))
    const lenI = barsSlotLen([line.bars[i]])
    const lenJ = barsSlotLen([line.bars[i + 1]])
    const [b] = line.bars.splice(bi, 1)
    line.bars.splice(to, 0, b)
    if (s) swapRowSlices(s.id, start, lenI, lenJ)
    focusMovedBar(li, to, dir)
    return
  }
  // past the edge → hop to the neighbouring line. Leaving a line empty would break the
  // "every line has ≥1 bar" invariant, so drop a fresh empty bar in its place (like
  // removeBar). The ⋯ popover is keyed by "li-bi", now stale, so close it.
  // Words need no shuffle here (#117): the last ห้อง of a line and the first of the next are
  // already neighbours in the word order, so the hop keeps every word under its note; the
  // fresh empty ห้อง has no note, so it takes no word slot.
  if (dir > 0 && bi === line.bars.length - 1) {
    const next = lines.value[li + 1]
    if (!next) return
    const [b] = line.bars.splice(bi, 1)
    next.bars.unshift(b)
    if (!line.bars.length) line.bars.push(newBar())
    barMenuOpen.value = ''
    focusMovedBar(li + 1, 0, dir)
  } else if (dir < 0 && bi === 0) {
    const prev = lines.value[li - 1]
    if (!prev) return
    const [b] = line.bars.splice(bi, 1)
    prev.bars.push(b)
    if (!line.bars.length) line.bars.push(newBar())
    barMenuOpen.value = ''
    focusMovedBar(li - 1, prev.bars.length - 1, dir)
  }
}
// ใบ v3/pleng#115 — bars are keyed by place, so after ← → the focused button stayed on the SAME
// place (now the neighbour bar) and a second Enter moved that bar back: ping-pong, "ไม่ไป".
// Send focus after the moved ห้อง to its new place instead (focus also scrolls it into view);
// at the very first/last place the button that just became disabled hands focus to its twin.
function focusMovedBar(li, bi, dir) {
  const btn = typeof document !== 'undefined' ? document.activeElement : null
  if (!btn?.matches?.('.ed-bar-mv')) return
  nextTick(() => {
    const here = document.querySelectorAll(`.ed-bar-mv[data-mvbar="${li}-${bi}"]`)
    const [left, right] = [...here]
    const same = dir > 0 ? right : left
    const twin = dir > 0 ? left : right
    const pick = same && !same.disabled ? same : twin && !twin.disabled ? twin : null
    pick?.focus()
  })
}
// Duplicate bar bi: drop an exact copy (chords + notes) right after it. Faster than
// re-keying a repeated bar; tweak the copy afterwards.
// ใบ v3/pleng#121 — the copy also gets the same words, in EVERY row on this melody (the bar
// twin of copyLine). Before, only the notes were copied, so every later word slid onto the copy.
function duplicateBar(line, bi) {
  const s = stanzas.value[activeStanza.value]
  const at = barSlotSpan(line, bi)
  const copy = stripMarkerIds(JSON.parse(JSON.stringify(line.bars[bi]))) // one id = one marker
  line.bars.splice(bi + 1, 0, copy)
  if (s && at && at.len > 0)
    resliceRows(s.id, (p) => {
      const end = at.start + at.len
      while (p.length < end) p.push('')
      p.splice(end, 0, ...p.slice(at.start, end)) // duplicate this ห้อง's words right after it
    })
}
// #121: where ห้อง bi of `line` (a บรรทัด of the active melody) sits in the flat word list —
// { start, len } in slots, or null when the line is not on the active melody
function barSlotSpan(line, bi) {
  const ls = lines.value
  const li = ls.indexOf(line)
  if (li < 0 || !line.bars[bi]) return null
  return { start: lineSlotStart(ls, li) + barsSlotLen(line.bars.slice(0, bi)), len: barsSlotLen([line.bars[bi]]) }
}
// ใบ v3/pleng#122: where note cell si of `bar` (a ห้อง of the active melody) sits in the flat word
// list — { start, len } in slots, or null when the ห้อง is not on the active melody
function segSlotSpan(bar, si) {
  let start = 0
  for (const line of lines.value)
    for (const b of line.bars) {
      if (b === bar) {
        if (!b.segments[si]) return null
        for (let k = 0; k < si; k++) start += syllableSlots(b.segments[k].note || '')
        return { start, len: syllableSlots(b.segments[si].note || '') }
      }
      start += barsSlotLen([b])
    }
  return null
}
// ใบ v3/pleng#122 — ลบโน้ต drops the note's words too, in EVERY row on this melody (all linked
// ท่อน, every lyric set, shown or not) — the note twin of removeBar. Before, only the notes went,
// so every later word slid onto the wrong note.
function removeSegment(bar, si) {
  const s = stanzas.value[activeStanza.value]
  const at = segSlotSpan(bar, si)
  bar.segments.splice(si, 1)
  if (!bar.segments.length) bar.segments.push(newSegment())
  if (s && at && at.len > 0) resliceRows(s.id, (p) => p.splice(at.start, at.len))
}
// B098 — NOTE-level copy: duplicate ONE segment (chord + note) right after it, leaving the rest
// of the ห้อง untouched. The bar-level twin is duplicateBar (whole ห้อง). Mirrors duplicateBar's
// deep-copy so tweaks to the copy don't mutate the original.
// ใบ v3/pleng#122 — the copy also gets the same words, in EVERY row on this melody: MuseScore's
// "repeat selection" (R) is copy + paste right after the selection, and a copy carries the lyrics
// (handbook.musescore.org/basics/copy-and-paste); duplicateBar / copyLine do the same here.
function duplicateSegment(bar, si) {
  const s = stanzas.value[activeStanza.value]
  const at = segSlotSpan(bar, si)
  const copy = JSON.parse(JSON.stringify(bar.segments[si]))
  bar.segments.splice(si + 1, 0, copy)
  if (s && at && at.len > 0)
    resliceRows(s.id, (p) => {
      const end = at.start + at.len
      while (p.length < end) p.push('')
      p.splice(end, 0, ...p.slice(at.start, end)) // duplicate this note's words right after it
    })
}
// ใบ v3/pleng#122 — typing in a note cell can add or remove notes (two notes typed in one box,
// Space splitting a box, a box cleared, two boxes joined …). The words of every OTHER note stay
// under their note: a new note gets an empty word slot, a removed note takes its word with it, in
// EVERY row on this melody. When a note is cleared and a new one typed in its place (the usual way
// to change a note), its words come back — a pitch change keeps the words, as in MuseScore.
// ใบ v1#158 — stashed words per row AND language: Thai keeps the plain row number, other languages "k:lang"
const wordKey = (k, l) => (!l || l === 'th' ? k : `${k}:${l}`)
let noteEditFrom // the box the edit started at — NoteBoxes says it just before the new value
let noteStash = null // the words of the note just cleared: { seg, at, rows, words[row] }
function onNoteEdit(from) {
  noteEditFrom = from
}
function setSegNote(bar, si, val) {
  const from = noteEditFrom
  noteEditFrom = undefined
  const seg = bar.segments[si]
  if (!seg) return
  const old = seg.note || ''
  const s = stanzas.value[activeStanza.value]
  const span = segSlotSpan(bar, si)
  seg.note = val
  const e = noteSlotEdit(old, val, from)
  if (!e || !s || !span) return
  const at = span.start + e.at
  const rows = arrangement.value.filter((r) => r.stanza === s.id).map((r) => toRaw(r))
  const st = noteStash
  noteStash = null
  if (e.del) {
    const words = []
    resliceRows(s.id, (p, k, l) => {
      words[wordKey(k, l)] = Array.from({ length: e.del }, (_, j) => p[at + j] || '')
      p.splice(at, e.del)
    })
    if (words.some((ws) => ws.some(Boolean))) noteStash = { seg: toRaw(seg), at: e.at, rows, words }
    return
  }
  const back =
    st && st.seg === toRaw(seg) && st.at === e.at && st.words[0]?.length === e.ins &&
    st.rows.length === rows.length && st.rows.every((r, k) => r === rows[k])
  resliceRows(s.id, (p, k, l) => {
    while (p.length < at) p.push('')
    const w = back ? st.words[wordKey(k, l)] : null
    p.splice(at, 0, ...(w && w.length === e.ins ? w : new Array(e.ins).fill('')))
  })
}
function addLine() {
  lines.value.push(newLine())
}
// B088: copy/delete a line must keep each verse's words aligned to the melody, the same way
// B086 (move) does — words are a flat per-row syllables[] indexed by cumulative slot. Copy
// duplicates the line's word slice; delete drops it; both across EVERY verse on the stanza.
function copyLine(li) {
  const s = stanzas.value[activeStanza.value]
  const ls = s ? s.lines : lines.value
  const start = lineSlotStart(ls, li)
  const len = lineSlotLen(ls[li])
  const copy = stripMarkerIds(JSON.parse(JSON.stringify(ls[li]))) // one id = one marker
  ls.splice(li + 1, 0, copy)
  if (s && len > 0)
    resliceRows(s.id, (p) => {
      while (p.length < start + len) p.push('')
      p.splice(start + len, 0, ...p.slice(start, start + len)) // duplicate this line's words
    })
}
function removeLine(li) {
  const s = stanzas.value[activeStanza.value]
  const ls = s ? s.lines : lines.value
  const start = lineSlotStart(ls, li)
  const len = lineSlotLen(ls[li])
  ls.splice(li, 1)
  if (!ls.length) ls.push(newLine())
  if (s && len > 0) resliceRows(s.id, (p) => p.splice(start, len)) // drop this line's words
}
// B086: slot span (flat syllable indices) a line occupies — advances by syllableSlots per
// segment, matching slotStarts. Needed to carry each verse's words when a line moves.
function lineSlotLen(line) {
  return barsSlotLen(line.bars)
}
// #117: the same count for a run of ห้อง (a bar move swaps two neighbours' word slices)
function barsSlotLen(bars) {
  let n = 0
  for (const bar of bars) for (const seg of bar.segments) n += syllableSlots(seg.note || '')
  return n
}
// B086/B088: flat-slot index where line `li` starts, and a helper to mutate every verse's
// syllables[] on a stanza then trim trailing empties (parity with setRowLyricText/moveLine).
function lineSlotStart(ls, li) {
  let start = 0
  for (let k = 0; k < li && k < ls.length; k++) start += lineSlotLen(ls[k])
  return start
}
// `mutate(p, k)` — k = this row's place among the rows on the melody (0, 1, 2 … in play order)
// ใบ v1#158 — every other language on the row gets the SAME change (a 3rd arg says which language), so its
// words stay under their notes too when notes are added, removed, copied or moved.
function resliceRows(stanzaId, mutate) {
  let k = 0
  for (const row of arrangement.value) {
    if (row.stanza !== stanzaId) continue
    const p = row.syllables.slice()
    mutate(p, k, 'th')
    while (p.length && !((p[p.length - 1] || '').trim())) p.pop()
    row.syllables = p
    const langs = rowLangKeys(row)
    if (langs.length) {
      const next = { ...row.lyrics }
      for (const l of langs) {
        const q = row.lyrics[l].slice()
        mutate(q, k, l)
        while (q.length && !((q[q.length - 1] || '').trim())) q.pop()
        next[l] = q
      }
      row.lyrics = next
    }
    k++
  }
}
// B086: move the active line up/down within the stanza AND carry every verse's words with
// it. Words are a flat syllables[] per arrangement row, indexed by cumulative slot
// (line→bar→seg). Swapping two adjacent lines' melody must swap the matching slice in EVERY
// row on this stanza, or the words drift onto the wrong notes. Pad first so empty slots are
// explicit before slicing (trailing empties are trimmed), then re-trim.
function moveLine(dir, from = activeLine.value, anchor = null) {
  const s = stanzas.value[activeStanza.value]
  if (!s) return
  const ls = s.lines
  const li = from
  const lj = li + dir
  if (lj < 0 || lj >= ls.length) return
  const i = Math.min(li, lj) // adjacent lines → the other is i + 1
  const start = lineSlotStart(ls, i)
  const lenI = lineSlotLen(ls[i])
  const lenJ = lineSlotLen(ls[i + 1])
  ;[ls[i], ls[i + 1]] = [ls[i + 1], ls[i]] // swap the melody lines
  swapRowSlices(s.id, start, lenI, lenJ)
  activeLine.value = lj // keep the moved line active/selected
  followLine(lj, dir, anchor)
}
// ใบ v3/pleng#120 — ▲▼ on a บรรทัด's own head: move THAT line, and keep its head where it was on
// the screen (the page shifts by exactly the distance the line moved), so the button stays under
// the finger and a second tap moves the same line again (WCAG 3.2.1/3.2.2: using a control must
// not move the page out from under it).
function moveLineHere(li, dir, e) {
  const head = e?.currentTarget?.closest?.('.ed-line-head')
  moveLine(dir, li, head ? { headTop: head.getBoundingClientRect().top } : null)
}
// The edit header's ▲▼ (they act on the line being edited). Wide screen: the header is pinned, so
// it stays put while the page follows the moved line (ใบ#115). Phone / small tablet (≤ 760px): the
// header is NOT pinned — following the line (~1,500px away) took ▲ off the screen and the next tap
// at the same spot hit whatever slid under the finger (measured: the chord "+", a note "+").
// There the page stays where it is, so ▲ stays under the finger and every tap moves the line one
// more place (the message above the bar says where it went). To watch the line itself move, its
// own ▲▼ on the line's head keep the line under the finger instead (ใบ#120).
function moveLineFromHeader(dir) {
  moveLine(dir, activeLine.value, narrow.value ? { stay: true } : null)
}
// B086 / #117: two neighbouring spans [start, start+lenI) and [start+lenI, start+lenI+lenJ) of
// the flat word list trade places in EVERY row on this melody (all linked ท่อน, all lyric sets).
// Pad first so empty slots (held / tie / เอื้อน) are explicit before slicing, then re-trim.
function swapRowSlices(stanzaId, start, lenI, lenJ) {
  const end = start + lenI + lenJ
  // ใบ v1#158 — the same swap for every language on the row (resliceRows runs it per language)
  resliceRows(stanzaId, (p) => {
    while (p.length < end) p.push('')
    const next = [
      ...p.slice(0, start),
      ...p.slice(start + lenI, end), // the later span's words move up/left
      ...p.slice(start, start + lenI), // the earlier span's words move down/right
      ...p.slice(end), // everything after is untouched
    ]
    p.splice(0, p.length, ...next)
  })
}
// ใบ v3/pleng#115 — after ▲▼ the moved บรรทัด left the screen (a phone line is ~1,500px tall, so
// "line 1 down" put it 3,000px below) and the top/bottom button just pressed went disabled and
// dropped focus to <body>. Say what moved, hand focus to the twin, and bring the line's head
// into view below whatever is pinned at the top (site header · edit header · ท่อน header).
// how far down the pinned bars (site header · edit header · ท่อน header) reach once the page scrolls
function pinnedCover() {
  let cover = 0
  for (const el of document.querySelectorAll('.shell-bar, .edhead, .cshead')) {
    const cs = getComputedStyle(el)
    if (cs.position !== 'sticky' && cs.position !== 'fixed') continue
    const top = el.classList.contains('shell-bar') ? el.getBoundingClientRect().top : parseFloat(cs.top) || 0
    cover = Math.max(cover, top + el.getBoundingClientRect().height)
  }
  return cover
}
function followLine(lj, dir, anchor = null) {
  moveFeedback(`ย้ายบรรทัด ${lj - dir + 1} ${dir > 0 ? 'ลง' : 'ขึ้น'}ไปเป็นบรรทัดที่ ${lj + 1} แล้ว`)
  if (typeof document === 'undefined') return
  if (anchor?.headTop != null) {
    // ใบ#120 — from a line head: the moved line's head goes back to the same spot on the screen —
    // at once, not animated (a page moving under the finger turns the next tap into a mis-tap) —
    // and focus goes to the same button on the moved line (or its twin at the first/last line)
    nextTick(() => {
      const line = document.querySelectorAll('.ed-line')[lj]
      const head = line?.querySelector('.ed-line-head')
      if (!head) return
      const same = line.querySelector(`.ed-line-mv[data-mvdir="${dir}"]`)
      const twin = line.querySelector(`.ed-line-mv[data-mvdir="${-dir}"]`)
      const dy = Math.round(head.getBoundingClientRect().top - anchor.headTop)
      if (dy) {
        markProgrammaticScroll(400) // the page's own move: the phone header stays as it is
        window.scrollBy({ top: dy, left: 0, behavior: 'instant' })
      }
      const pick = same && !same.disabled ? same : twin && !twin.disabled ? twin : null
      pick?.focus({ preventScroll: true })
    })
    return
  }
  const btn = document.activeElement
  const fromHead = !!btn?.matches?.('.ed-mvline')
  nextTick(() => {
    if (fromHead && btn.disabled) {
      const twin = document.querySelector(`.ed-mvline[aria-label="${dir > 0 ? 'ย้ายบรรทัดขึ้น' : 'ย้ายบรรทัดลง'}"]`)
      twin?.focus({ preventScroll: true })
    }
    if (anchor?.stay) return // ใบ#120 — phone: the page stays, ▲ stays under the finger
    const head = document.querySelectorAll('.ed-line')[lj]?.querySelector('.ed-line-head')
    if (!head) return
    const cover = pinnedCover()
    const dock = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--dock-bar-h')) || 0
    const r = head.getBoundingClientRect()
    if (r.top >= cover && r.bottom <= window.innerHeight - dock) return // already in view
    window.scrollTo({ top: window.scrollY + r.top - cover - 8, behavior: 'smooth' })
  })
}

// ---------- B101: คัดลอก→วาง a whole บรรทัด / ห้อง anywhere (incl. a new ท่อน) ----------
// The "ย้ายไปที่อื่น" twin of B098's ทำซ้ำ-in-place (duplicateBar / copyLine). ทำซ้ำ drops a
// copy right next to the original (fast repeat, same spot); คัดลอก loads ONE in-memory slot
// and วาง places it wherever you are — after switching to another (or a brand-new) ท่อน. A
// บรรทัด paste is MELODY-ONLY (notes + chords + its structure): words live per-ข้อ and can't follow
// across ท่อน (ทำซ้ำ stays the with-words path for the same ท่อน). `clip` is VIEW state (not the
// document) → it is NOT snapshotted into undo history; the paste itself mutates the doc and is
// undoable like any edit.
// ใบ v3/pleng#121 — a ห้อง paste keeps every word under its note (MuseScore/Sibelius/Dorico copy
// the lyrics with the notes). The ห้อง lands in the middle of the word list whenever it is not
// pasted on the last บรรทัด, so it MUST take word slots or every later word slides onto it:
//   • same song + same melody → each row gets the words it had under the copied ห้อง (row k on the
//     melody → row k, the way MuseScore maps verse 1 → verse 1; lyric sets included)
//   • another melody or another song → empty slots (red boxes = words to type). Those rows sing
//     other words, so the copied words would be wrong there; the later words still stay in place.
let docGen = 0 // bumped when a song is loaded or the form is reset — "same song" for a paste
const clip = ref(null) // { kind: 'line' | 'bar', data: <deep copy>, from: string, gen?, stanza?, words? }
// per row on the active melody, in play order: its words in slots [start, start + len) ('' = none)
function clipWords(s, start, len) {
  const words = []
  if (s)
    for (const row of arrangement.value)
      if (row.stanza === s.id) words.push(Array.from({ length: len }, (_, k) => row.syllables[start + k] || ''))
  return words
}
// ใบ v1#158 — the same for the other languages: per row on the melody, { en: [...], … }
function clipLangWords(s, start, len) {
  const out = []
  if (s)
    for (const row of arrangement.value)
      if (row.stanza === s.id) {
        const m = {}
        for (const l of rowLangKeys(row)) m[l] = Array.from({ length: len }, (_, k) => row.lyrics[l][start + k] || '')
        out.push(m)
      }
  return out
}
// open `len` word slots at `start` in every row on the active melody, filled with the copied words
// when the clip comes from this song and this melody (#121 · #122), else empty
function pasteClipWords(c, start, len) {
  const s = stanzas.value[activeStanza.value]
  if (!s || len <= 0) return
  const same = c.gen === docGen && c.stanza === s.id
  resliceRows(s.id, (p, k, l) => {
    const src = l === 'th' ? c.words?.[k] : c.langWords?.[k]?.[l]
    const w = same && src?.length === len ? src : new Array(len).fill('')
    while (p.length < start) p.push('')
    p.splice(start, 0, ...w)
  })
}
function copyBarToClip(li, bi) {
  const line = lines.value[li]
  const bar = line?.bars[bi]
  if (!bar) return
  const s = stanzas.value[activeStanza.value]
  const at = barSlotSpan(line, bi)
  clip.value = {
    kind: 'bar',
    data: JSON.parse(JSON.stringify(bar)),
    from: `ห้อง ${bi + 1} · บรรทัด ${li + 1}`,
    gen: docGen,
    stanza: s?.id ?? '',
    words: at ? clipWords(s, at.start, at.len) : [],
    langWords: at ? clipLangWords(s, at.start, at.len) : [],
  }
  barMenuOpen.value = ''
}
function copyLineToClip(li) {
  const line = lines.value[li]
  if (!line) return
  const s = stanzas.value[activeStanza.value]
  clip.value = {
    kind: 'line',
    data: JSON.parse(JSON.stringify(line)),
    from: `บรรทัด ${li + 1}`,
    gen: docGen,
    stanza: s?.id ?? '',
    words: clipWords(s, lineSlotStart(lines.value, li), lineSlotLen(line)), // ใบ#122
    langWords: clipLangWords(s, lineSlotStart(lines.value, li), lineSlotLen(line)), // ใบ v1#158
  }
  lineMoreOpen.value = false
}
function clearClip() {
  clip.value = null
}
// paste the copied ห้อง at the end of บรรทัด li (its words: see #121 above). The button sits on every line,
// so "ที่นี่" = whichever ท่อน/บรรทัด you are on — switch ท่อน first to paste across melodies.
function pasteBarAt(li) {
  const c = clip.value
  if (c?.kind !== 'bar') return
  const line = lines.value[li]
  if (!line) return
  const start = lineSlotStart(lines.value, li) + lineSlotLen(line) // the end of บรรทัด li
  const copy = stripMarkerIds(JSON.parse(JSON.stringify(c.data))) // one id = one marker
  line.bars.push(copy)
  pasteClipWords(c, start, barsSlotLen([copy])) // #121: same song, same melody → words come along
}
// paste the copied บรรทัด at the end of the ACTIVE ท่อน. ใบ v3/pleng#122 — its words come the same
// way a ห้อง's do: same song + same melody → each row gets the words it had under the copied
// บรรทัด; another melody / song → empty slots. Any word typed past the end of the melody stays
// after the pasted บรรทัด.
function pasteLineHere() {
  const c = clip.value
  if (c?.kind !== 'line') return
  const start = lineSlotStart(lines.value, lines.value.length) // the end of the ท่อน
  const copy = stripMarkerIds(JSON.parse(JSON.stringify(c.data))) // one id = one marker
  lines.value.push(copy)
  activeLine.value = lines.value.length - 1
  pasteClipWords(c, start, lineSlotLen(copy))
}
// วางเป็นท่อนใหม่ — the headline: a fresh ท่อน (stanza) whose only บรรทัด is the copy, then
// jump to it. Mirrors addStanza's shape (a new melody with no ข้อ yet — words added later).
function pasteLineAsStanza() {
  if (clip.value?.kind !== 'line') return
  stanzas.value.push({ id: nextStanzaId(), lines: [stripMarkerIds(JSON.parse(JSON.stringify(clip.value.data)))] }) // one id = one marker
  activeStanza.value = stanzas.value.length - 1
  activeLine.value = 0
}

// ---------- ใบ v3/pleng#94: ทำซ้ำ ระดับท่อน (ทำซ้ำเนื้อ · ทำซ้ำท่อน) ----------
// พี่เปา types every repeated ท่อน out in full (the repeat sign doesn't work yet). The first cut was
// คัดลอก→วาง (#16/#18); พี่เปา tried it and could not find where to paste (พี่เอม 1 ต.ค. 2569: "ไม่รู้จะ
// วางยังไง … เอา duplicate แล้ว insert ต่อท้าย และเลื่อนได้"). So it is ONE tap now, like B098's ทำซ้ำ for
// a บรรทัด/ห้อง: the new ท่อน lands right after its source (พี่เอม's pick — a ท่อน sung again usually
// sits next to it) and ▲▼/drag move it from there.
//   ทำซ้ำเนื้อ (เนื้อ card)  → same words on the SAME melody (ผูก — edit a note, both change)
//   ทำซ้ำท่อน (ท่อน row)     → words + key + its OWN copy of the melody (แก้แยกกันได้)
// Plain doc edits → undo/redo and save capture them. No new song field (ใบ#94 Suggestion 6.1).
const sameSet = (a, b) => !lyricSets.value.length || (a.set ?? 0) === (b.set ?? 0)
// other ท่อน (same lyric set) that use row i's melody — a lyric set shares its melody with the
// other sets BY DESIGN, so only same-set rows count as "ผูก" (that is what แยกทำนอง undoes)
function linkedRows(i) {
  const row = arrangement.value[i]
  if (!row) return []
  const out = []
  arrangement.value.forEach((r, k) => {
    if (k !== i && r.stanza === row.stanza && sameSet(r, row)) out.push(k)
  })
  return out
}
const linkedText = (i) => linkedRows(i).map((k) => k + 1).join(', ')
// a NEW melody that is an exact copy of `src` (ไม่ผูก) — fresh id + no marker id carried over
function pushStanzaCopy(src) {
  const s = clone(src)
  s.id = nextStanzaId()
  for (const line of s.lines || []) stripMarkerIds(line) // one id = one marker
  stanzas.value.push(s)
  return s.id
}
const sectionMsg = ref('') // aria-live result of the last ทำซ้ำ / แยกทำนอง
// the copy of row i, inserted right after it and selected. `ownMelody` = ทำซ้ำท่อน.
function duplicateRow(i, ownMelody) {
  const row = arrangement.value[i]
  const st = row && stanzas.value.find((s) => s.id === row.stanza)
  if (!st) return
  const copy = clone(row)
  // one refrain per song (B102): the "ร้องรับทุกข้อ" directive stays on the original only
  delete copy.afterEachVerse
  if (ownMelody) copy.stanza = pushStanzaCopy(st)
  arrangement.value.splice(i + 1, 0, copy)
  focusRow(i + 1)
  sectionMsg.value = ownMelody
    ? `ทำซ้ำท่อน ${i + 1} แล้ว — ท่อนใหม่คือท่อน ${i + 2} ใช้ทำนอง ${copy.stanza} ของตัวเอง แก้โน้ตแยกกันได้`
    : `ทำซ้ำเนื้อท่อน ${i + 1} แล้ว — ท่อนใหม่คือท่อน ${i + 2} ใช้ทำนอง ${copy.stanza} ร่วมกัน`
}
const duplicateWords = (i) => duplicateRow(i, false)
const duplicateSection = (i) => duplicateRow(i, true)
// แยกทำนอง: a linked ท่อน gets its own exact copy of the melody — same notes, words untouched
function unlinkRow(i) {
  const row = arrangement.value[i]
  const st = row && stanzas.value.find((s) => s.id === row.stanza)
  if (!st || !linkedRows(i).length) return
  row.stanza = pushStanzaCopy(st)
  focusRow(i)
  sectionMsg.value = `แยกทำนองของท่อน ${i + 1} แล้ว — เป็นทำนอง ${row.stanza} แก้โน้ตได้โดยท่อนอื่นไม่เปลี่ยน`
}

// ---------- song list / picker ----------
const songList = ref([])

// The team's list holds unchecked songs; a reader's does not. Sign-in lands after mount, so re-read then.
watch(loggedIn, (v) => { if (v) loadSongList() })

async function loadSongList() {
  // Readers: the catalog file on GitHub + only what changed since; the team: the full list from the
  // database, unchecked songs included (lib/catalogSource.js — Supabase quota, 23 พ.ย. 2569).
  // Every song page mounts this editor, so this read used to pull the whole list on every visit.
  const { data } = await fetchCatalog({ signedIn: loggedIn.value })
  // B131: the DB `.order` leaves the blank-number rows unordered, so the picker could list the
  // same songs differently on two loads. sortSongs (songSort.js) is the app's one ordering rule.
  songList.value = sortSongs(data ?? [])
}

const pickerOptions = computed(() => [
  { value: '', label: '— เพลงใหม่ —', search: 'เพลงใหม่ new' },
  // GATE (reuse bookshelf.visibleSongs — same source SongList uses): anon sees only
  // verified songs, team sees all. computed on loggedIn so it re-filters on login/logout
  // without reloading the list.
  ...visibleSongs(songList.value, loggedIn.value).map((s) => ({
    value: s.id,
    label: (s.number != null ? s.number + '. ' : '') + s.title_th,
    search: songHaystack(s),
  })),
])

// Switching songs from the picker replaces the whole document. Ask first when there is
// unsaved work — and on "ยกเลิก" bounce the picker back to the song still on screen, so the
// dropdown can never name one song while the editor holds another.
//
// `skipWatch` lets a caller that has ALREADY asked (the bounce write itself, fileNew,
// deleteSong) move the picker without a second question. It holds the exact value it is
// allowed to swallow, not a bare boolean: any other change falls through to the guard, so a
// stale flag can never eat a real switch and make it vanish silently (G, 2026-07-27).
const NO_SKIP = Symbol('no-skip')
let skipWatch = NO_SKIP
watch(pickerId, (id, prev) => {
  const skip = skipWatch
  skipWatch = NO_SKIP
  if (skip !== NO_SKIP && skip === id) return
  if (!confirmDiscard('เปิดเพลงอื่น')) {
    skipWatch = prev
    pickerId.value = prev
    return
  }
  loadSong(id)
})

// ---------- B-DUP — duplicate title guard (ported from v2) ----------
// The library comparison lives in lib/songTitleKey.js; here it is wired to the live title
// input (so the banner warns as the name is typed) and to the write paths (so a same-name,
// same-เล่ม save is actually refused, not just warned about).
//
// One deliberate softening: when we are editing an EXISTING song whose หมวด we could not
// establish (B108 knownness), the เล่ม on screen is the 'anuchon' fallback, not data — so a
// "same เล่ม" verdict would be a guess. In that one case a hard block is demoted to a warning.
const bookCertain = computed(() => !editingId.value || categoryKnown.value)
// selfId = the row this edit IS (so a song never clashes with itself). Usually editingId;
// when an approver publishes a draft the song id can live on the draft instead.
function conflictsFor(selfId) {
  const r = findTitleConflicts(
    { id: selfId, title_th: meta.title_th, category: meta.category },
    songList.value,
  )
  if (!bookCertain.value && r.blocking.length) {
    return { level: 'warn', blocking: [], warning: [...r.blocking, ...r.warning], info: r.info }
  }
  return r
}
const titleConflicts = computed(() => conflictsFor(editingId.value))
// "12. ชื่อเพลง (เล่มใหญ่)" for each clashing song — what the message points the user at.
const conflictLabel = (s) =>
  (s.number != null ? s.number + '. ' : '') + (s.title_th || '') +
  (s.category ? ` (${categoryName(s.category)})` : '')
// The one message the UI shows, in the user's words. Null when there is nothing to say.
const titleConflictMsg = computed(() => {
  const c = titleConflicts.value
  const names = (list) => list.map(conflictLabel).join(' · ')
  if (c.level === 'block') return `ชื่อนี้มีอยู่แล้วในเล่มเดียวกัน: ${names(c.blocking)} — เปลี่ยนชื่อ หรือไปแก้เพลงเดิม`
  if (c.level === 'warn') return `ชื่อคล้ายกับเพลงที่มีอยู่: ${names(c.warning)} — ถ้าเป็นคนละเพลงจริง บันทึกต่อได้เลย`
  if (c.level === 'info') return `ชื่อนี้มีในเล่มอื่นด้วย: ${names(c.info)} (เพลงเดียวกันอยู่ได้หลายเล่ม — บันทึกได้ตามปกติ)`
  return ''
})
// every clashing song, so the banner can link straight to each one
const conflictLinks = computed(() => {
  const c = titleConflicts.value
  return [...c.blocking, ...c.warning, ...c.info]
})
// B128 — the early hint (name STARTS like a song we already have). It only ever fills the
// SILENCE: whenever the whole-title verdict above has something to say, that wins, because it
// is the one that decides whether the save goes through. Always on — no setting to find.
const earlyNote = computed(() => {
  if (!editing.value || titleConflicts.value.level !== 'ok') return null
  return earlyDupNote(
    { id: editingId.value, title_th: meta.title_th, category: meta.category },
    songList.value,
    categoryName,
  )
})
// What the ONE warning box shows — the verdict when there is one, otherwise the early hint.
const dupLevel = computed(() => (earlyNote.value ? earlyNote.value.level : titleConflicts.value.level))
const dupMsg = computed(() => titleConflictMsg.value || (earlyNote.value ? earlyNote.value.message : ''))
const dupLinks = computed(() => (earlyNote.value ? earlyNote.value.links : conflictLinks.value))
// THE GATE. Returns true when the write may go ahead. An identical name in the same เล่ม is
// refused; only an approver may force past it, and only through an explicit confirm that
// names the song being duplicated (never a button you can click through by habit).
// Set for ONE save when an approver knowingly published a duplicate — it becomes the row's
// `duplicate_ok` flag, which is what lets db/011's partial index allow that one row through
// while still refusing everything else (a bulk import never sets it).
const forcedDuplicate = ref(false)
function passTitleGate(what, selfId = editingId.value) {
  forcedDuplicate.value = false
  const c = conflictsFor(selfId)
  if (c.level !== 'block') return true
  const names = c.blocking.map(conflictLabel).join(' · ')
  if (!isApprover.value) {
    saveMsg.value = `⛔ ${what}ไม่ได้ — ชื่อนี้มีอยู่แล้วในเล่มเดียวกัน: ${names}. เปลี่ยนชื่อเพลง หรือไปแก้เพลงเดิมแทน`
    return false
  }
  const ok = window.confirm(
    `เพลงชื่อนี้มีอยู่แล้วในเล่มเดียวกัน:\n\n${names}\n\n` +
      `การ${what}ต่อจะทำให้มีเพลงซ้ำสองใบในคลัง (ลบใบซ้ำทีหลังได้ที่ จัดการ ▸ ถังขยะ)\n\n` +
      `กด "ตกลง" เฉพาะเมื่อแน่ใจว่าเป็นคนละเพลงจริงๆ`,
  )
  if (!ok) saveMsg.value = `ยกเลิก${what} — ชื่อซ้ำกับ ${names}`
  forcedDuplicate.value = ok
  return ok
}

async function loadSong(id) {
  if (!id) return resetForm()
  const { data, error } = await supabase.from('songs').select('*').eq('id', id).single()
  if (error || !data) return
  applyRow(data)
  editingId.value = data.id
  currentDraftId.value = null
  reviewingDraft.value = null
  saveMsg.value = ''
  nextTick(resetHistory)
}

// Load a stored song into the editor. v2 songs load directly; v1 songs are migrated
// to v2 on the way in (Claude seeds the syllable split, the author fixes) — any
// segment whose words don't line up with its notes is flagged for manual review.
function applyRow(data) {
  docGen++ // #121: a ห้อง copied from the song before must not paste its words into this one
  meta.number = data.number
  meta.title_th = data.title_th
  meta.title_en = data.title_en
  // B108: remember, PER FIELD, whether the row actually carried a value. Post-db/010 a draft row
  // has both columns too, so presence proves nothing — a legacy draft (saved before the
  // migration) has them present and NULL. Only a non-null value counts as data.
  categoryKnown.value = isKnown(data, 'category')
  themeKnown.value = isKnown(data, 'theme')
  meta.category = data.category ?? 'anuchon'
  meta.theme = data.theme ?? ''
  // อ้างอิง: content.bookRefs if this song carries one, else the imported songs.book_refs
  // column (a draft row has no such column, only content) — see songBookRefs().
  const refs = songBookRefs(data)
  refsText.value = bookRefsCodeText(refs)
  refsStored.value = Array.isArray(data?.content?.bookRefs) || refs.length > 0
  verified.value = data.verified ?? false
  footnote.value = typeof data?.content?.footnote === 'string' ? data.content.footnote : ''
  loadedFlags.value = Array.isArray(data.review_flags) ? data.review_flags : [] // B093: keep on publish
  const { content, warnings } = migrateToV2(data.content)
  // ใบ#178 รอบ 4 — an older song kept its word notes as footnote lines (line N = mark N): move them onto
  // the words they explain, and leave only the free text in the footnote box
  const movedNotes = moveLineNotesToWords({ ...content, footnote: footnote.value })
  if (movedNotes) footnote.value = movedNotes.footnote
  opts.key = content.key || 'C'
  keyAsk.value = null
  opts.timeSignature = content.timeSignature || '4/4'
  opts.bpm = content.bpm ?? null
  // Data-safety (see rest() at the top): stash every key this editor does not model so save
  // spreads it back instead of deleting it. Read off the RAW row, not the migrated copy — a v1
  // song's own keys are already in CONTENT_KEYS (`lines`), so nothing v1-shaped leaks into v2.
  contentExtras.value = rest(data.content, CONTENT_KEYS)
  langVerified.value = data.content?.langVerified && typeof data.content.langVerified === 'object' ? clone(data.content.langVerified) : {}
  addedLangs.value = []
  stanzas.value = (content.stanzas || []).map((s) => ({
    id: s.id,
    lines: (s.lines || []).map(deserializeLine),
    ...(s.timeSignature ? { timeSignature: String(s.timeSignature) } : {}), // ใบ#96
    _extra: rest(s, STANZA_KEYS),
  }))
  if (!stanzas.value.length) stanzas.value = [{ id: 'A', lines: [newLine()] }]
  arrangement.value = ((movedNotes ? movedNotes.arrangement : content.arrangement) || []).map((r) => ({
    stanza: r.stanza,
    label: r.label || '',
    syllables: [...(r.syllables || [])],
    key: r.key || '',
    // 717 — which lyric set (round-trips). Normalised to a NUMBER at this boundary so every
    // comparison below (selectSet · the row filter · delete/renumber · the save payload) can
    // stay a plain `===`. A stringified "1" from an import/SQL cast would otherwise match no
    // set at all and its row would be invisible in every tab.
    ...(lyricSetIndex(r.set) != null ? { set: lyricSetIndex(r.set) } : {}),
    afterEachVerse: !!r.afterEachVerse, // B102 — strophic "ร้องรับทุกข้อ" directive (round-trips)
    // ใบ v1#158 — the other languages' words (only when the row has them)
    ...(r.lyrics && typeof r.lyrics === 'object' ? { lyrics: clone(r.lyrics) } : {}),
    ...(Array.isArray(r.notes) ? { notes: r.notes.map((t) => String(t ?? '')) } : {}), // ใบ#178 — one per * in the words
    _extra: rest(r, ARRANGEMENT_KEYS),
  }))
  if (!arrangement.value.length) {
    arrangement.value = [{ stanza: stanzas.value[0].id, label: '', syllables: [], key: '' }]
  }
  // 717 — load the lyric sets (empty for ordinary songs) and start on the first set.
  // Data-safety: this editor only MODELS name + label, so every OTHER key a set carries is
  // stashed in `_extra` and spread back on save. Rebuilding a set as {name,label} silently
  // destroyed anything this version doesn't know about — e.g. the permanent `id` a shared
  // ?set= link points at, which the migration writes and this editor would have erased on
  // the first save, breaking every link already handed out.
  lyricSets.value = Array.isArray(content.lyricSets)
    ? content.lyricSets.map((s) => ({
        name: s?.name || '',
        label: s?.label || '',
        _extra: rest(s, LYRIC_SET_KEYS),
      }))
    : []
  activeSet.value = 0
  activeStanza.value = 0
  activeLine.value = 0
  migrateWarnings.value = warnings
  resetLens()
}

function resetForm() {
  docGen++
  editingId.value = null
  currentDraftId.value = null
  reviewingDraft.value = null
  meta.number = null
  meta.title_th = ''
  meta.title_en = ''
  meta.category = 'anuchon'
  meta.theme = ''
  refsText.value = ''
  refsStored.value = false
  footnote.value = ''
  // a brand-new blank song: the defaults ARE the value (nothing stored to lose)
  categoryKnown.value = true
  themeKnown.value = true
  verified.value = false
  opts.key = 'C'
  keyAsk.value = null
  opts.timeSignature = '4/4'
  opts.bpm = null
  contentExtras.value = {} // a brand-new song inherits no unknown keys from the last one
  langVerified.value = {}
  addedLangs.value = []
  stanzas.value = [{ id: 'A', lines: [newLine()] }]
  arrangement.value = [{ stanza: 'A', label: '', syllables: [], key: '' }]
  activeStanza.value = 0
  activeLine.value = 0
  migrateWarnings.value = []
  saveMsg.value = ''
  resetLens()
  nextTick(resetHistory)
}

// ---------- drafts ----------
const myDrafts = ref([])
const pendingDrafts = ref([])
const profilesMap = ref({})

// ── ใครดูเพลงนี้ได้ (db/030 · พี่เอม 16 ธ.ค. 2569) — approvers only. The box shows only when the
// database has db/030 (loadAccess succeeds), so a song can never be "closed" on a database that
// cannot keep it closed. A closed เล่ม closes every song in it; the box then says so.
const access = ref(null)
const songAccess = ref({ ...EVERYONE })
const songAccessSaved = ref({ ...EVERYONE })
const accessReady = computed(() => isApprover.value && !!access.value && !access.value.error && !reviewingDraft.value)
const bookClosed = computed(() => !!access.value?.bookRules?.has(meta.category))
async function refreshAccess() {
  if (!isApprover.value || !session.value) { access.value = null; return }
  access.value = await loadAccess()
  syncSongAccess()
}
function syncSongAccess() {
  const c = ruleFor(access.value?.songRules, editingId.value)
  songAccess.value = { ...c, users: [...c.users], groups: [...c.groups] }
  songAccessSaved.value = { ...songAccess.value }
}
watch(() => [isApprover.value, session.value?.user?.id], refreshAccess, { immediate: true })
watch(editingId, syncSongAccess)

async function loadProfilesMap() {
  if (legacy.value || !session.value) return
  const { data } = await supabase.from('profiles').select('id, display_name')
  profilesMap.value = Object.fromEntries((data ?? []).map((p) => [p.id, p.display_name]))
}

async function loadDrafts() {
  myDrafts.value = []
  pendingDrafts.value = []
  if (legacy.value || !session.value) return
  let { data, error } = await supabase
    .from('song_drafts')
    .select('*')
    .order('updated_at', { ascending: false })
  if (error) {
    if (error.code === '42P01' || error.code === 'PGRST205') legacy.value = true
    return
  }
  const uid = session.value.user.id
  // ใบ v3/pleng#162 — a draft in the trash (db/015) shows only in ถังขยะ
  const all = data ?? []
  trashDrafts.value = all.filter((d) => d.deleted_at)
  data = all.filter((d) => !d.deleted_at)
  myDrafts.value = data.filter((d) => d.author_id === uid && d.status !== 'approved')
  // through the shared predicate (lib/reviewQueue.js) — the landing chip counts with the same
  // one, so the number on the chip and the rows in this panel cannot drift apart.
  pendingDrafts.value = pendingReview(data)
}

// B108 — read the หมวด/ธีม that are actually stored for a published song and put them in the
// editor. The published `songs` row is the source of truth; a draft row cannot carry them.
// Returns true when it really got them (so the caller can tell "resolved" from "still a guess").
// Fills only the fields we do NOT already know: a value the draft itself stored (or the user
// just picked) is the newer intent and must win over what is currently published. Reading the
// row successfully means we positively know both values — including a genuine null.
async function resolveBook(songId) {
  if (!songId) return false
  const { data, error } = await supabase
    .from('songs')
    .select('category, theme')
    .eq('id', songId)
    .single()
  if (error || !data || !Object.prototype.hasOwnProperty.call(data, 'category')) return false
  if (!categoryKnown.value) {
    meta.category = data.category ?? 'anuchon'
    categoryKnown.value = true
  }
  if (!themeKnown.value) {
    meta.theme = data.theme ?? ''
    themeKnown.value = true
  }
  return true
}

// B108 — the ธีม/หมวด dropdowns. A pick made by a human is a genuine value, so it unlocks the
// publish write even when the editor started from a draft row that could not carry one.
// STRICTLY per field: choosing a ธีม says nothing about whether the หมวด on screen is real, and
// vice versa. Vouching for the other field is exactly how a guess reached the database.
function pickCategory(v) {
  meta.category = v
  categoryKnown.value = true
}
function pickTheme(v) {
  meta.theme = v
  themeKnown.value = true
}

async function loadDraft(d) {
  if (!confirmDiscard('เปิดร่างนี้')) return
  applyRow(d)
  editingId.value = d.song_id
  currentDraftId.value = d.id
  reviewingDraft.value = isApprover.value && d.status === 'pending' ? d : null
  reviewComment.value = d.review_comment || ''
  saveMsg.value = d.status === 'rejected' && d.review_comment ? '↩ ถูกส่งกลับ: ' + d.review_comment : ''
  nextTick(resetHistory)
  // B108: a draft of an EXISTING song → show that song's real หมวด/ธีม instead of the
  // 'anuchon' fallback applyRow() had to use. (A draft of a NEW song has no song to ask.)
  if ((!categoryKnown.value || !themeKnown.value) && d.song_id) await resolveBook(d.song_id)
}

// B108 / db/010: a draft now carries its own หมวด/ธีม, so an author's pick survives
// save → close → reopen even for a song that was never published. Same rule as the publish
// path: persist a value ONLY when it is genuine. Storing a guess would make it look like a
// real pick the next time this draft is opened.
const draftRow = () => ({
  song_id: editingId.value,
  number: meta.number || null,
  title_th: meta.title_th.trim(),
  title_en: meta.title_en?.trim() || null,
  content: JSON.parse(JSON.stringify(previewContent.value)),
  category: categoryKnown.value ? meta.category || null : null,
  theme: themeKnown.value ? meta.theme || null : null,
})

async function saveDraft(status) {
  saveMsg.value = ''
  const row = draftRow()
  if (!row.title_th) {
    saveMsg.value = '⚠️ กรุณาใส่ชื่อเพลงภาษาไทย'
    return
  }
  // B-DUP — a private ร่าง may carry any name (it is not in the library, and the banner is on
  // screen the whole time). "ส่งตรวจ" is a request to publish, so it is gated like a publish:
  // sending a known duplicate up only wastes the approver's review.
  if (status === 'pending' && !passTitleGate('ส่งตรวจ')) return
  emit('save', status === 'pending' ? 'pending' : 'draft')
  row.status = status
  // reuse an existing own draft for this song if we did not start from one
  if (!currentDraftId.value && editingId.value) {
    const { data } = await supabase
      .from('song_drafts')
      .select('id')
      .eq('author_id', session.value.user.id)
      .eq('song_id', editingId.value)
      .in('status', ['draft', 'pending', 'rejected'])
      .limit(1)
    if (data?.[0]) currentDraftId.value = data[0].id
  }
  // the store owns the Supabase write (DS-D01); the editor owns which draft it edits
  const { id, error } = await saveDraftRow(row, currentDraftId.value)
  if (id) currentDraftId.value = id
  saveMsg.value = error
    ? '❌ บันทึกไม่สำเร็จ: ' + error.message
    : status === 'pending'
      ? '📨 ส่งตรวจแล้ว — รอผู้อนุมัติ'
      : '💾 บันทึกร่างแล้ว (ยังไม่เผยแพร่)'
  if (!error) markClean() // B100: a persisted draft is no longer "unsaved"
  loadDrafts()
}

// ---------- publish (approver) ----------
// B093: lint every melody bar before publishing. notationLint tags 'unreadable' as ERROR
// and everything structural (จังหวะไม่ครบ = 'beats', R1/R4-R7) as WARNING; P'Aim's intent
// is to catch the beats/symbol problems, so a real issue = severity ERROR **or** WARNING
// (HINT = advisory, ignored). Returns the distinct rule codes + a total issue count.
function lintSong() {
  const codes = new Set()
  let count = 0
  for (const s of stanzas.value) {
    const ts = s.timeSignature || opts.timeSignature // ใบ#96 — each melody's bars against its own meter
    const lineTs = tsListOf(s.lines, ts) // ใบ#159 — and each line against the meter it switched to
    const groups = pickupGroupsOf(s.lines, lineTs.map((t) => expectedBeats(t)))
    // ใบ#96 thread 28348 — a short bar the editor accepts (a ห้องยก whose group fills whole bars, or a
    // bar split across two lines that is whole once joined) is not a beats error here either, so the
    // song isn't published with a "จังหวะไม่ครบ" flag the editor never showed.
    const beatsOk = (li, bi, bar) => {
      const exp = expectedBeats(lineTs[li])
      if (exp == null) return false
      if (bar.pickup) return !!groups.get(bar)?.ok
      const { tokens, joined } = barTokensJoined(s.lines, li, bi)
      return joined && Math.abs(beatCount(tokens) - exp) < 0.01
    }
    for (const [li, line] of s.lines.entries()) {
      for (const [bi, bar] of line.bars.entries()) {
        const noteStr = bar.segments.map((seg) => seg.note || '').join(' ').trim()
        if (!noteStr) continue
        for (const f of lintBar(noteStr, { timeSignature: lineTs[li] })) {
          if (f.severity === SEVERITY.HINT) continue
          if (f.code === 'beats' && beatsOk(li, bi, bar)) continue
          count++
          codes.add(f.code)
        }
      }
    }
  }
  return { count, codes: [...codes] }
}
// review_flags to write on publish: keep the song's non-lint flags (DA repeat marks etc.),
// refresh the `lint:*` ones from this lint pass (so a fixed song loses its old lint flags).
function reviewFlagsForPublish() {
  const kept = (loadedFlags.value || []).filter((f) => !String(f).startsWith('lint'))
  const { count, codes } = lintSong()
  const lintFlags = count > 0 ? codes.map((c) => 'lint:' + c) : []
  return { flags: [...kept, ...lintFlags], count }
}

async function saveDirect() {
  saveMsg.value = ''
  const row = draftRow()
  delete row.song_id
  delete row.status
  // B108: write each ONLY when it is genuine (loaded from a row that carried one / resolved from
  // the draft's song_id / picked by the user in that field). On an UPDATE with a guessed value we
  // omit THAT key — PostgREST leaves omitted columns untouched, so the song keeps what is stored
  // instead of being silently re-filed into อนุชน. The two are judged separately: touching ธีม
  // must never license writing a guessed หมวด. An INSERT has nothing to preserve, so the editor
  // defaults apply there. (draftRow() seeds both keys for the drafts table — drop them first so
  // "omitted" really means omitted.)
  delete row.category
  delete row.theme
  if (!editingId.value || categoryKnown.value) row.category = meta.category || 'anuchon'
  if (!editingId.value || themeKnown.value) row.theme = meta.theme || null
  if (!row.title_th) {
    saveMsg.value = '⚠️ กรุณาใส่ชื่อเพลงภาษาไทย'
    return false
  }
  if (accessReady.value && !choiceValid(songAccess.value)) {
    saveMsg.value = '⚠️ ใครดูเพลงนี้ได้: กรุณาเลือกอย่างน้อย 1 คน'
    return false
  }
  const wantAccess = accessReady.value && !sameChoice(songAccess.value, songAccessSaved.value) ? { ...songAccess.value } : null
  // B-DUP — the library write. Same name + same เล่ม never goes in unnoticed.
  if (!passTitleGate('เผยแพร่')) return false
  emit('save', 'publish')
  // B093: lint the melody → tag review_flags (keep DA flags) + warn, but never block publish
  const { flags, count } = reviewFlagsForPublish()
  lastLintCount.value = count
  row.review_flags = flags
  // B-DUP — carry the approver's knowing exception into the row (see db/011 §2). Only on the
  // save they confirmed; a normal save never sends it, so it can never be sticky.
  if (forcedDuplicate.value) row.duplicate_ok = true
  const write = async () => {
    if (editingId.value) return await supabase.from('songs').update(row).eq('id', editingId.value)
    row.author_id = session.value?.user?.id
    return await supabase.from('songs').insert(row).select('id').single()
  }
  let res = await write()
  // db/011 may not have been run yet — then the column does not exist and the write is
  // rejected for a reason that has nothing to do with the song. Drop the flag and save.
  if (res.error && row.duplicate_ok && /duplicate_ok/.test(res.error.message || '')) {
    delete row.duplicate_ok
    res = await write()
  }
  const error = res.error
  if (!editingId.value && res.data) editingId.value = res.data.id
  // db/030 — who sees it, right after the song itself is written (a new song needs its id first)
  let accessFailed = false
  if (!error && wantAccess && editingId.value) {
    const r = await saveSongAccess(editingId.value, wantAccess)
    accessFailed = !!r.error
    if (!r.error) {
      if (wantAccess.closed) access.value.songRules.set(editingId.value, wantAccess)
      else access.value.songRules.delete(editingId.value)
      songAccess.value = { ...wantAccess }
      songAccessSaved.value = { ...wantAccess }
    }
  }
  if (error) {
    // B-DUP — db/011 (if P'Aim has run it) refuses a duplicate title at the database, which
    // is also the last line under the bulk-import door. Say that in the user's words instead
    // of showing them a Postgres unique-violation string.
    saveMsg.value = /songs_one_title_per_book/.test(error.message || '')
      ? '⛔ ฐานข้อมูลไม่ยอมให้มีเพลงชื่อซ้ำในเล่มเดียวกัน — เปลี่ยนชื่อเพลง หรือไปแก้เพลงเดิมแทน'
      : '❌ บันทึกไม่สำเร็จ: ' + error.message
  } else {
    saveMsg.value =
      count > 0 ? `⚠️ เผยแพร่แล้ว — แต่พบปัญหาโน้ต ${count} จุด (ติดป้ายไว้ให้ตรวจ)` : '✅ เผยแพร่แล้ว'
    if (accessFailed) saveMsg.value = '⚠️ บันทึกเพลงแล้ว แต่ตั้งว่าใครดูได้ไม่สำเร็จ กดเผยแพร่อีกครั้ง'
    markClean() // B100: a published song is no longer "unsaved"
    loadedFlags.value = flags // keep in sync so a same-session re-publish preserves them
    // publishing from one's own draft closes that draft
    if (currentDraftId.value && !reviewingDraft.value) {
      await supabase
        .from('song_drafts')
        .update({ status: 'approved', song_id: editingId.value })
        .eq('id', currentDraftId.value)
      currentDraftId.value = null
      loadDrafts()
    }
    loadSongList()
  }
  return !error
}

async function approve() {
  const d = reviewingDraft.value
  emit('save', 'publish')
  if (!meta.title_th) {
    saveMsg.value = '⚠️ กรุณาใส่ชื่อเพลงภาษาไทย'
    return
  }
  // B108: the draft the approver is reviewing carries no หมวด/ธีม. Before publishing over an
  // EXISTING song, make sure we hold its real values.
  if (d.song_id && (!categoryKnown.value || !themeKnown.value)) await resolveBook(d.song_id)
  // B-DUP — publishing a draft is a library write too. The song this draft belongs to is not a
  // clash with itself, so it is passed as the self id (it may not be in editingId yet).
  if (!passTitleGate('อนุมัติและเผยแพร่', d.song_id || editingId.value)) return
  // approve_and_publish() coalesces a missing category (safe to omit) but assigns theme
  // outright, so a still-unknown ธีม on an existing song would be WIPED. Refuse rather than
  // destroy it — a transient read failure just means press the button again.
  if (d.song_id && !themeKnown.value) {
    saveMsg.value = '❌ อ่านหมวด/ธีมเดิมของเพลงไม่สำเร็จ — ยังไม่เผยแพร่ กรุณาลองใหม่'
    return
  }
  // B093: lint the melody → tag review_flags (keep DA flags) + warn, but never block publish
  const { flags, count } = reviewFlagsForPublish()
  lastLintCount.value = count
  const p_song = {
    number: meta.number || null,
    title_th: meta.title_th.trim(),
    title_en: meta.title_en?.trim() || null,
    content: JSON.parse(JSON.stringify(previewContent.value)),
    review_flags: flags,
  }
  // only send หมวด/ธีม when that field is genuine (see saveDirect) — an omitted category lets
  // the RPC keep the song's stored one, and a brand-new song falls back to its 'anuchon' default
  if (categoryKnown.value) p_song.category = meta.category || 'anuchon'
  if (themeKnown.value) p_song.theme = meta.theme || null
  // B028: "approve + publish" is ONE logical event. The RPC writes the published song AND
  // flips the draft to approved in a single transaction, tagging both audit rows with the
  // same op_group — so the history shows one line and it is unmistakable who made it public.
  const { data, error } = await supabase.rpc('approve_and_publish', {
    p_draft_id: d.id,
    p_song,
    p_review_comment: reviewComment.value || null,
  })
  if (error) {
    saveMsg.value = '❌ อนุมัติไม่สำเร็จ: ' + error.message
    return
  }
  editingId.value = data
  markClean() // a published song is no longer "unsaved"
  loadedFlags.value = flags // keep in sync so a same-session re-publish preserves them
  saveMsg.value =
    count > 0
      ? `✅ อนุมัติและเผยแพร่แล้ว — แต่พบปัญหาโน้ต ${count} จุด (ติดป้ายไว้ให้ตรวจ)`
      : '✅ อนุมัติและเผยแพร่แล้ว'
  reviewingDraft.value = null
  currentDraftId.value = null
  loadDrafts()
  loadSongList()
}

async function reject() {
  const d = reviewingDraft.value
  const { error } = await supabase
    .from('song_drafts')
    .update({ status: 'rejected', review_comment: reviewComment.value || null })
    .eq('id', d.id)
  saveMsg.value = error ? '❌ ' + error.message : '↩ ส่งกลับให้ผู้เขียนแก้แล้ว'
  reviewingDraft.value = null
  currentDraftId.value = null
  loadDrafts()
}

// issues10 (พี่เปา): "เพลงร่างก็หาที่ลบทั้งเพลงไม่ได้" — there was no way to throw away a draft, so
// abandoned ones piled up in งานร่างของฉัน forever. Scope approved by P'Aim (17 ก.ค.) = OWN DRAFTS
// ONLY; deleting a published song is a separate, unapproved question and is untouched here.
// The RLS policy for this already exists (db/002 "Delete own or as approver"), so no DB change:
// the server refuses a draft that is not yours even if the UI ever slipped. classifyChange()
// already maps a song_drafts DELETE to null ("discard"), so this writes no audit event by design.
// ใบ v3/pleng#162 — the approver may also throw away a draft SOMEONE ELSE sent in (a song the library already
// has, sent again). The DB already allows it (db/002 "Delete own or as approver"); only the button was missing.
// The question then names whose work it is, so it is never deleted by mistake for one's own.
//
// ใบ v3/pleng#162 (พี่เปา 14 พ.ย.) — ลบ now moves the draft to ถังขยะ first (db/015 trash_draft), "in case
// the person who made it disagrees". Until db/015 is applied the function does not exist: then it asks
// once more and deletes for good, as it always did — so the page works before and after the SQL runs.
async function deleteDraft(d) {
  const mine = d.author_id === session.value?.user?.id
  const whose = mine ? '' : ` ของ ${profilesMap.value[d.author_id] || 'คนอื่น'}`
  if (!window.confirm(`ลบงาน "${d.title_th}"${whose}? (ย้ายไปถังขยะ กู้คืนได้ที่ จัดการ ▸ ถังขยะ)`)) return
  const { error: trashErr } = await supabase.rpc('trash_draft', { p_draft_id: d.id })
  const noTrash = trashErr && (trashErr.code === 'PGRST202' || /trash_draft/.test(trashErr.message || ''))
  if (trashErr && !noTrash) {
    saveMsg.value = '❌ ลบร่างไม่สำเร็จ: ' + trashErr.message
    return
  }
  if (noTrash) {
    if (!window.confirm(`ถังขยะของงานร่างยังไม่พร้อม — ลบ "${d.title_th}" ถาวรเลยไหม? (กู้คืนไม่ได้)`)) return
    const { error } = await supabase.from('song_drafts').delete().eq('id', d.id)
    if (error) {
      saveMsg.value = '❌ ลบร่างไม่สำเร็จ: ' + error.message
      return
    }
  }
  // if the open editor is holding the draft we just deleted, let go of the dead id so the next
  // บันทึกร่าง starts a fresh row instead of updating a row that no longer exists
  if (currentDraftId.value === d.id) currentDraftId.value = null
  if (reviewingDraft.value?.id === d.id) reviewingDraft.value = null
  saveMsg.value = trashErr ? '🗑️ ลบร่างแล้ว' : '🗑️ ย้ายไปถังขยะแล้ว — กู้คืนได้ที่ จัดการ ▸ ถังขยะ'
  loadDrafts()
}

// ── Soft-delete (db/012). "ลบเพลง" no longer destroys the row: it moves the song to the
// trash (songs.deleted_at) through the soft_delete_song RPC, so it is recoverable from the
// undo snackbar or ถังขยะ. Approver-only — enforced by the RPC AND the RLS write policy, so
// the client cannot bypass it. deleted_at is NEVER written by a normal content update (a DB
// guard trigger rejects that); this RPC is the only door. ──
const confirmDelSong = ref(false)  // styled confirm dialog open?
const undoDeleted = ref(null)      // { id, title } shown in the undo snackbar (null = hidden)
let undoTimer = null

function askDeleteSong() {
  openMenu.value = null
  if (!editingId.value) return
  confirmDelSong.value = true
}
function cancelDeleteSong() {
  confirmDelSong.value = false
}
async function doDeleteSong() {
  confirmDelSong.value = false
  const id = editingId.value
  if (!id) return
  const title = meta.title_th
  const { error } = await supabase.rpc('soft_delete_song', { p_song_id: id })
  if (error) {
    saveMsg.value = '❌ ลบไม่สำเร็จ: ' + error.message
    return
  }
  resetForm()
  skipWatch = '' // the song left the editor; do not ask whether to keep edits to it
  pickerId.value = ''
  loadSongList()
  saveMsg.value = '🗑️ ย้ายไปถังขยะแล้ว'
  if (undoTimer) clearTimeout(undoTimer)
  undoDeleted.value = { id, title } // undo snackbar; ถังขยะ is the always-available fallback
  undoTimer = setTimeout(() => { undoDeleted.value = null }, 8000)
}
async function undoDelete() {
  const d = undoDeleted.value
  undoDeleted.value = null
  if (undoTimer) clearTimeout(undoTimer)
  if (!d) return
  const { error } = await supabase.rpc('restore_song', { p_song_id: d.id })
  saveMsg.value = error ? '❌ กู้คืนไม่สำเร็จ: ' + error.message : '↩ กู้คืนแล้ว'
  if (!error) loadSongList()
}

// ── ถังขยะ (trash): songs with deleted_at set. Team-visible (RLS lets authenticated read
// trashed rows); each can be restored with restore_song. ──
const trashSongs = ref([])
async function loadTrash() {
  const { data } = await supabase
    .from('songs')
    .select('id, number, title_th, deleted_at')
    .not('deleted_at', 'is', null)
    .order('deleted_at', { ascending: false })
  trashSongs.value = data ?? []
}
// ใบ v3/pleng#162 — drafts in the trash (db/015), filled by loadDrafts
const trashDrafts = ref([])
async function restoreDraft(d) {
  const { error } = await supabase.rpc('restore_draft', { p_draft_id: d.id })
  if (error) {
    saveMsg.value = '❌ กู้คืนไม่สำเร็จ: ' + error.message
    return
  }
  saveMsg.value = '↩ กู้คืนงาน “' + d.title_th + '” แล้ว'
  loadDrafts()
}
async function restoreFromTrash(s) {
  const { error } = await supabase.rpc('restore_song', { p_song_id: s.id })
  if (error) {
    saveMsg.value = '❌ กู้คืนไม่สำเร็จ: ' + error.message
    return
  }
  saveMsg.value = '↩ กู้คืน “' + s.title_th + '” แล้ว'
  loadTrash()
  loadSongList()
}

// ใบ v3/pleng#175 (พี่เปา 16 พ.ย.) — ล้างถังขยะ: the second way out of the trash, beside the daily 30-day
// purge. db/016 empty_trash(false) only counts — the panel uses it to know the function exists (no
// button before the SQL is run) and to word the question; empty_trash(true) deletes it all, logging
// each song like the daily job. Approver only, checked in the database too.
const emptyTrashReady = ref(false)
const confirmEmpty = ref(null) // { songs, drafts } while the question is open
async function probeEmptyTrash() {
  if (!isApprover.value) return (emptyTrashReady.value = false)
  const { error } = await supabase.rpc('empty_trash', { p_confirm: false })
  emptyTrashReady.value = !error
}
async function askEmptyTrash() {
  const { data, error } = await supabase.rpc('empty_trash', { p_confirm: false })
  if (error) {
    saveMsg.value = '❌ ล้างถังขยะไม่สำเร็จ: ' + error.message
    return
  }
  confirmEmpty.value = {
    songs: data?.songs ?? trashSongs.value.length,
    drafts: data?.drafts ?? trashDrafts.value.length,
  }
}
async function doEmptyTrash() {
  confirmEmpty.value = null
  const { data, error } = await supabase.rpc('empty_trash', { p_confirm: true })
  if (error) {
    saveMsg.value = '❌ ล้างถังขยะไม่สำเร็จ: ' + error.message
    return
  }
  saveMsg.value = `🗑️ ล้างถังขยะแล้ว — ลบเพลง ${data?.songs ?? 0} เพลง งานร่าง ${data?.drafts ?? 0} งาน`
  loadTrash()
  loadDrafts()
}

function save() {
  if (legacy.value || (isApprover.value && !reviewingDraft.value)) return saveDirect()
  return saveDraft(reviewingDraft.value ? 'pending' : 'draft')
}

// "✓ ตรวจแล้ว": mark this song as human-checked (songs.verified). The catalog reads this
// flag to show which of the 120 imported songs พี่เปา has already reviewed. Toggles, so a
// mistaken tick can be undone. Writes straight to `songs` (RLS: team/approver write) — the
// song must already be saved, so editingId is required.
async function markVerified() {
  if (!editingId.value) {
    saveMsg.value = '⚠️ บันทึก/เผยแพร่เพลงก่อน จึงกด “ตรวจแล้ว” ได้'
    return
  }
  const next = !verified.value
  const { error } = await supabase.from('songs').update({ verified: next }).eq('id', editingId.value)
  if (error) {
    saveMsg.value = '❌ ทำเครื่องหมายไม่สำเร็จ: ' + error.message
    return
  }
  verified.value = next
  saveMsg.value = next ? '✓ ทำเครื่องหมาย “ตรวจแล้ว”' : '↩ ยกเลิก “ตรวจแล้ว”'
  loadSongList()
}

// ---------- history ----------
// The timeline UI lives in RevisionHistory.vue (reads via lib/auditLog.js). Here we only
// keep restore(), which an approver may use to roll a published song back to an older
// snapshot from that history panel.
// ใบ#133 — the one line the panel shows about the last attempt. Cleared whenever the panel
// opens again, so an old failure never greets the next visit.
const restoreNotice = ref('')
// the same wording the timeline uses, so "ย้อนมาเป็นรุ่นของ …" names a row the reader can see
function revTime(ts) {
  if (!ts) return ''
  try {
    return new Date(ts).toLocaleString('th-TH', { dateStyle: 'medium', timeStyle: 'short' })
  } catch {
    return String(ts)
  }
}

async function restore(rev) {
  // B028: history entries carry a full "after" snapshot; fall back to legacy new_row
  const r = rev.after ?? rev.new_row
  if (!r) return
  // one dialog, not two — when there is unsaved work the question says what will be lost
  if (
    !window.confirm(
      isDirty.value
        ? 'มีงานที่ยังไม่บันทึก ถ้าย้อนเพลงกลับไปเป็นเวอร์ชันนี้งานที่แก้ไว้จะหาย — ย้อนเลยไหม?'
        : 'ย้อนเพลงกลับไปเป็นเวอร์ชันนี้?',
    )
  )
    return
  const { error } = await supabase
    .from('songs')
    .update({ number: r.number, title_th: r.title_th, title_en: r.title_en, content: r.content })
    .eq('id', editingId.value)
  if (error) {
    // stay in the panel: the reader is mid-hunt through the versions and wants to try the next
    restoreNotice.value = '❌ ย้อนไม่สำเร็จ — ' + error.message
    saveMsg.value = '❌ ' + error.message
    return
  }
  // ใบ#133 — close the panel FIRST. It covers the editor's status line, so leaving it open is
  // why a successful rollback looked like nothing had happened at all.
  restoreNotice.value = ''
  closePanel()
  const when = revTime(rev.created_at)
  saveMsg.value = when ? `⏪ ย้อนมาเป็นรุ่นของ ${when} แล้ว` : '⏪ ย้อนเวอร์ชันแล้ว'
  loadSong(editingId.value)
}

// ---------- misc ----------
function downloadJson() {
  emit('save', 'json')
  const data = { ...meta, content: JSON.parse(JSON.stringify(previewContent.value)) }
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = (meta.title_th || 'song') + '.json'
  a.click()
  URL.revokeObjectURL(a.href)
}

const AUDIO_BLOCKED_MSG = '🔇 อุปกรณ์ปิดเสียงอยู่ — ตรวจปุ่มปิดเสียง/โหมดเงียบของเครื่อง แล้วลองใหม่'
const playingBar = ref(null) // "li-bi" of the bar currently sounding
let playSeq = 0 // invalidates stale playbacks so `playing` can't flip out of sync

// ใบ#148 — the word ฟังทั้งเพลง is singing now, on the resolved song's lines: the sheet windows light it
// (karaoke, lib/singFollow.js). Only full-song play sets them — a ท่อน/บรรทัด/ห้อง plays one melody,
// whose line numbers are not the sheet's.
const sungSeg = ref(null) // { li, si }
const sungSyl = ref(null) // { li, si, syk }
function clearSung() {
  sungSeg.value = null
  sungSyl.value = null
}

function stopAll() {
  stopPlayback()
  playSeq++
  playing.value = false
  playingBar.value = null
  clearSung()
}

function followBar(liOffset) {
  return (n) => {
    const key = `${n.li + liOffset}-${n.bi}`
    if (playingBar.value === key) return
    playingBar.value = key
    // แก้ไข plays back WITHOUT moving the page (พี่เปา, 2026-07-27): only the bar highlight
    // advances so the person editing keeps full control of the scroll position. Karaoke
    // follow-scroll belongs to ฝึกร้อง (SongViewer.scrollToPlaying), not the editor.
  }
}

// follow = highlight editor bars (only valid when the played lines ARE the editor's
// active-stanza lines). Full-song play walks the resolved arrangement, whose line
// indices don't map to editor bars, so it plays without highlight — it lights the sheet instead (sing).
function singAlong(n) {
  sungSeg.value = { li: n.li, si: n.si }
  if (n.syk != null) sungSyl.value = { li: n.li, si: n.si, syk: n.syk }
}
async function runPlay(content, liOffset, follow = true, sing = false) {
  if (playing.value) return stopAll()
  // แก้เสียงสูงต่ำ — a ท่อน / บรรทัด / ห้อง plays at the height the whole song plays (lib/midi.js songOctave)
  content = { ...content, _octave: songOctave(resolvedPreview.value) }
  const id = ++playSeq
  playing.value = true
  const onNote = follow ? followBar(liOffset) : sing ? singAlong : undefined
  // B107 step 9: the editor has its OWN "เสียงดนตรี" popover — default Grand · เดี่ยว · ทำนอง ·
  // ตรงโน้ต so พี่เปา checks the raw printed notes on load, but can switch to any instrument/style.
  // ตรงโน้ต = arranger OFF (notes exactly as printed). Choices persist per-page (editor* store refs).
  const sa = editStyleArrange.value
  const songId = props.song?.id ?? props.song?.slug ?? meta.title_th
  const editLead = editorInstrument.value === 'nylon' ? 'guitar' : editorInstrument.value === 'violin' ? 'violin' : 'piano'
  const ok = editorEnsemble.value === 'ensemble'
    ? await playEnsemble(content, { bpm: opts.bpm || 80, onNote, songId, lead: editLead })
    : await playSong(content, {
      bpm: opts.bpm || 80, onNote,
      voices: editorSound.value,
      instrument: editorInstrument.value,
      songId,
      arranger: sa.arranger, arrangeCfg: sa.arrangeCfg,
    })
  if (ok === false) saveMsg.value = AUDIO_BLOCKED_MSG
  if (id === playSeq) {
    playing.value = false
    playingBar.value = null
    clearSung()
  }
}

// ใบ v3/pleng#95 — ฟังท่อน / ฟังบรรทัด / ฟังห้อง play a MELODY, which several ท่อน may share in
// different keys (รับ 1 in C · รับ 2 in A on one melody). So the key comes from the ท่อน the header
// has selected (lensRow), not from the melody; no ท่อน selected / คีย์เดิม → the song key as before.
const playKey = computed(() => (lensActive.value && lensRow.value?.key) || opts.key)
function playStanza() {
  const s = stanzas.value[activeStanza.value]
  return runPlay({ key: playKey.value, timeSignature: activeTs.value, lines: s.lines.map(serializeLine) }, 0, true)
}
function playFull() {
  return runPlay(props.playContent || resolvedPreview.value, 0, false, true)
}
function playLine(li) {
  // (ใบ#96: this one never passed a meter — the arranger's default 4 — so only a melody's OWN meter is added)
  // ใบ#159 — the meter this line is in (a switch above it counts); else only the melody's own, as before
  const own = lineTsList.value[li] !== opts.timeSignature ? lineTsList.value[li] : stanzas.value[activeStanza.value]?.timeSignature
  return runPlay({ key: playKey.value, ...(own ? { timeSignature: own } : {}), lines: [serializeLine({ ...lines.value[li], meter: '' })] }, li, true)
}
function playBar(li, bi) {
  const line = lines.value[li]
  if (!line || !line.bars[bi]) return
  const one = { ...line, bars: [line.bars[bi]], cont: false }
  return runPlay({ key: playKey.value, timeSignature: tsAt(li), lines: [serializeLine({ ...one, meter: '' })] }, li, false)
}

// ---------- undo / redo ----------
// B097: undo/redo must keep the NOTES and the LYRIC boxes under them in sync. A history
// step is a change to the DOCUMENT (meta + opts + stanzas + arrangement). Which ท่อน is
// active and which เที่ยว the lens shows are VIEW state — pure navigation, NOT a document
// change — so switching them must NOT create an undo step. But the view IS remembered per
// step and restored on undo/redo, so after undoing an edit the lyric boxes come back on the
// SAME เที่ยว/ท่อน the edit was made on (before B097 applyState() called resetLens(), which
// snapped the lens back to the FIRST เที่ยว → "โน้ตถูก เนื้อผิด").
const history = ref([]) // each entry: { doc: <json string>, view: { activeStanza, lensChoice } }
const histPos = ref(-1)
let applyingHistory = false
let histTimer = null

// the DOCUMENT — the only thing whose change opens a new undo step
function docState() {
  return JSON.stringify({
    meta: { ...meta },
    opts: { ...opts },
    stanzas: stanzas.value,
    arrangement: arrangement.value,
    langVerified: langVerified.value, // ใบ v1#158
    footnote: footnote.value,
  })
}
// the VIEW — remembered inside a step, restored on undo/redo, never a step of its own
function viewState() {
  return { activeStanza: activeStanza.value, lensChoice: lensChoice.value }
}
// watch source: fires on a document OR a view change (view changes only refresh the current
// step's view; document changes push a new step).
function snapshotState() {
  return docState() + ' ' + JSON.stringify(viewState())
}
function commitSnapshot() {
  const doc = docState()
  const cur = history.value[histPos.value]
  if (cur && cur.doc === doc) {
    // document unchanged → this was pure navigation. Refresh where we're looking so a later
    // undo returns to THIS เที่ยว/ท่อน, but do NOT add a history step.
    cur.view = viewState()
    return
  }
  history.value.splice(histPos.value + 1) // typing after undo drops the redo tail
  history.value.push({ doc, view: viewState() })
  if (history.value.length > 100) history.value.shift()
  histPos.value = history.value.length - 1
}
function scheduleCommit() {
  clearTimeout(histTimer)
  histTimer = setTimeout(() => {
    histTimer = null
    commitSnapshot()
  }, 400)
}
watch(snapshotState, () => {
  if (applyingHistory) return
  // B075: commit on the LEADING edge of a burst too. Without this, a second edit that lands
  // within the 400ms debounce coalesces over the first — so the first edit never enters
  // history and Ctrl+Z skips straight past it (พี่เปา: "ย้อนข้ามการแก้ล่าสุด", common on
  // mobile palette tapping). Committing now makes the first edit its own undo step; the
  // trailing timer still captures the burst's final state. (histTimer null = burst idle.)
  // A view-only change also lands here — commitSnapshot() just refreshes the current view.
  if (!histTimer) commitSnapshot()
  scheduleCommit()
})
function resetHistory() {
  clearTimeout(histTimer)
  histTimer = null
  const doc = docState()
  history.value = [{ doc, view: viewState() }]
  histPos.value = 0
  cleanDoc.value = doc // a freshly loaded / reset song is clean (B100)
}
function applyState(entry) {
  applyingHistory = true
  const s = JSON.parse(entry.doc)
  Object.assign(meta, s.meta)
  Object.assign(opts, s.opts)
  keyAsk.value = null // undo/redo: the question was about a key that may no longer be set
  stanzas.value = s.stanzas
  arrangement.value = s.arrangement
  langVerified.value = s.langVerified || {}
  footnote.value = s.footnote || ''
  // restore the view, clamped to the restored document (arrangement/stanzas may have shrunk,
  // e.g. undoing an add-ท่อน). The activeStanzaId watcher's resetLens() is suppressed while
  // applyingHistory, so the restored lensChoice is not clobbered back to the first เที่ยว.
  const v = entry.view || {}
  activeStanza.value = Math.min(Math.max(v.activeStanza ?? 0, 0), stanzas.value.length - 1)
  let lc = v.lensChoice ?? -1
  if (lc >= arrangement.value.length) lc = arrangement.value.length - 1
  if (lc < -1) lc = -1
  lensChoice.value = lc
  nextTick(() => (applyingHistory = false))
}
const canUndo = computed(() => histPos.value > 0)
const canRedo = computed(() => histPos.value < history.value.length - 1)
function undo() {
  clearTimeout(histTimer)
  histTimer = null
  commitSnapshot() // flush any burst still pending so its final state is the step we leave
  if (histPos.value > 0) {
    histPos.value--
    applyState(history.value[histPos.value])
  }
}
function redo() {
  if (histPos.value < history.value.length - 1) {
    histPos.value++
    applyState(history.value[histPos.value])
  }
}
function onUndoKeys(e) {
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return
  const k = e.key.toLowerCase()
  if (k === 'z') {
    e.preventDefault()
    e.shiftKey ? redo() : undo()
  } else if (k === 'y') {
    e.preventDefault()
    redo()
  }
}
onMounted(() => {
  window.addEventListener('keydown', onUndoKeys)
  resetHistory()
})
onUnmounted(() => window.removeEventListener('keydown', onUndoKeys))

// ---------- B100: warn before leaving with unsaved edits ----------
// "ยังไม่บันทึก" (dirty) = the DOCUMENT (meta + opts + stanzas + arrangement — the same
// docState() the undo history tracks) differs from the last CLEAN checkpoint. A checkpoint
// is set when a song is loaded / the form is reset (resetHistory) AND after every successful
// save (draft/publish), so a saved-then-untouched song never nags. Two exits are guarded:
//   • in-app route change → our confirm dialog (KISS: window.confirm, like the rest of the
//     editor's confirms — B094's shared dialog is still backlog).
//   • tab close / refresh → the browser's own beforeunload prompt (its wording can't be set).
//   • anything that REPLACES the document in place (switch song from the picker, open a
//     draft, roll back to an old version, import a JSON) → confirmDiscard() below. Leaving
//     the page was guarded; overwriting the page without leaving it was not, so unsaved work
//     vanished with no question asked (P'Aim 2026-07-27 — silent, unrecoverable loss).
const cleanDoc = ref(docState())
const isDirty = computed(() => docState() !== cleanDoc.value)
function markClean() {
  cleanDoc.value = docState()
}
function onBeforeUnload(e) {
  if (!isDirty.value) return
  e.preventDefault()
  e.returnValue = '' // Chrome needs a set returnValue to show the native "leave?" prompt
}
onMounted(() => window.addEventListener('beforeunload', onBeforeUnload))
onUnmounted(() => window.removeEventListener('beforeunload', onBeforeUnload))
onBeforeRouteLeave(() => {
  if (!isDirty.value) return true
  return window.confirm('มีงานที่ยังไม่บันทึก ถ้าออกจากหน้านี้งานที่แก้ไว้จะหาย — ออกเลยไหม?')
})
// One gate for every in-place replacement of the document. Clean = never ask (asking when
// there is nothing to lose only teaches people to click through the question).
function confirmDiscard(what) {
  if (!isDirty.value) return true
  return window.confirm(`มีงานที่ยังไม่บันทึก ถ้า${what}งานที่แก้ไว้จะหาย — ${what}เลยไหม?`)
}

// ---------- floating toolbar + sheet overlay ----------
const showSheet = ref(false)
const primaryLabel = computed(() =>
  reviewingDraft.value ? '✅ อนุมัติ' : isApprover.value ? '✅ เผยแพร่' : '📨 ส่งตรวจ'
)
function primaryAction() {
  if (reviewingDraft.value) return approve()
  if (isApprover.value) return saveDirect()
  return saveDraft('pending')
}

// ---------- edit dock = DockKey fed ITEMS_EDIT (DS dockkey-print-edit §2) ----------
// EditorMode mounts its OWN DockKey now (the shared StudioDock is retired). It hands the
// engine a descriptor list: the full-width note-key band (E1), the row-1 chrome (ย้อน/ทำซ้ำ/
// ฟังท่อน↔หยุด), the prime บันทึก + ฟังทั้งเพลง on row 2, and export/draft/preview in ⚙.
// The structural per-bar tools stay INLINE in the table (contextual — not dock commands).
const saveLabel = computed(() => (reviewingDraft.value ? 'อนุมัติ' : isApprover.value ? 'เผยแพร่' : 'ส่งตรวจ'))

// B107 step 9 — the editor's "เสียงดนตรี" popover (same SoundControl as ฝึกร้อง, its own state).
// 'plain' → arranger OFF (notes as printed · ตรวจโน้ต); calm/arrangement → the matching preset.
const editStyleArrange = computed(() =>
  editorStyle.value === 'plain'
    ? { arranger: false, arrangeCfg: {} }
    : { arranger: true, arrangeCfg: presetCfg(editorStyle.value === 'calm' ? 'piano-calm' : 'piano-arrangement') },
)
const soundGroups = computed(() => [
  { key: 'sound', label: 'เสียงที่เล่น', icon: 'volume-2', value: editorSound.value, options: SOUND_OPTS, onPick: setEditorSound },
  { key: 'ensemble', label: 'การบรรเลง', icon: 'blend', value: editorEnsemble.value, options: ENSEMBLE_OPTS, onPick: setEditorEnsemble },
  { key: 'instrument', label: 'เครื่องดนตรี', icon: 'music', value: editorInstrument.value, options: INSTRUMENT_OPTS, onPick: setEditorInstrument },
  { key: 'style', label: 'อารมณ์ / สไตล์', icon: 'sliders-horizontal', value: editorStyle.value, options: STYLE_OPTS, onPick: setEditorStyle },
])
const INSTR_ICON = { grand: 'piano', nylon: 'guitar', felt: 'music', violin: 'music', cello: 'music' }
const soundIcon = computed(() => (editorEnsemble.value === 'ensemble' ? 'users' : (INSTR_ICON[editorInstrument.value] || 'audio-lines')))

const editItems = computed(() => [
  // ใบ#114: on a phone the keypad shows only while a note cell is being edited (like the phone's
  // own keyboard) — DockKey `showFor`. ใบ#118: every screen narrower than 1024px. From 1024px it stays
  // on the bar all the time.
  { id: 'keys', kind: 'keys', name: 'แป้นสัญลักษณ์', rows: PALETTE, onInsert: insertSym, showFor: 'input.note-box' },
  { id: 'undo', kind: 'btn', name: 'ย้อน', icon: 'undo-2', place: { anchor: 'left', row: 1 }, run: undo, disabled: !canUndo.value },
  { id: 'redo', kind: 'btn', name: 'ทำซ้ำ', icon: 'redo-2', place: { anchor: 'rightOf:undo', row: 1 }, run: redo, disabled: !canRedo.value },
  // D4: the two "listen" controls sit side-by-side, so each carries a distinct label +
  // icon — ▶ ฟังท่อน (the stanza being edited) vs ◉ ฟังทั้งเพลง (the whole arrangement).
  // ใบ#114 `phoneIcon`: on a phone these show their icon only (name = aria-label + tooltip) so all
  // the buttons fit in two rows. The main action (save) keeps its words.
  { id: 'play', kind: 'btn', name: 'ฟังท่อน ' + activeStanzaId.value, label: 'ฟังท่อน', icon: 'play', place: { anchor: 'rightOf:redo', row: 1 }, run: playStanza, hidden: playing.value, phoneIcon: true },
  { id: 'stop', kind: 'btn', name: 'หยุด', label: 'หยุด', icon: 'square', danger: true, place: { anchor: 'rightOf:redo', row: 1 }, run: stopAll, hidden: !playing.value, phoneIcon: true },
  // B107 step 9 — the single "เสียงดนตรี" button (audio-lines) → popover with all 4 sound axes,
  // so พี่เปา can switch instrument/style right here (default = ตรงโน้ต for raw note-checking).
  { id: 'soundctl', kind: 'slot', name: 'เสียงดนตรี', icon: 'audio-lines', place: { anchor: 'leftOf:setting', row: 1 } },
  { id: 'setting', kind: 'gear', name: 'ตั้งค่า', place: { anchor: 'right', row: 1 } },
  { id: 'save', kind: 'btn', name: saveLabel.value, label: saveLabel.value, icon: isApprover.value ? 'badge-check' : 'send', prime: true, place: { row: 2, col: 1, span: 2 }, run: primaryAction, hidden: !loggedIn.value },
  { id: 'playAll', kind: 'btn', name: 'ฟังทั้งเพลง', label: 'ฟังทั้งเพลง', icon: 'circle-play', place: { row: 2, col: 3 }, run: playFull, hidden: playing.value, phoneIcon: true },
  { id: 'export', kind: 'slot', name: 'ดาวน์โหลด', place: { row: 2, col: 4 } },
  // issues9 (พี่เปา): บันทึกร่าง used to live in ⚙ (default:'inSetting'), where a `btn` renders no
  // control at all — so pinning it was the ONLY way to get a button that runs ("ทำไมต้องกดปักหมุด
  // ก่อนถึงจะเซฟร่างได้"). It is the most-used command for someone typing in 124 songs, so it has a
  // permanent home on the bar. No `pinnable`: an item with a `place` is already on the bar, and
  // pinning it too would render it twice (single source of action · ui-standards §2).
  { id: 'draft', kind: 'btn', name: 'บันทึกร่าง', label: 'บันทึกร่าง', icon: 'save', place: { row: 2, col: 5 }, run: () => saveDraft('draft'), hidden: !loggedIn.value || legacy.value, phoneIcon: true },
  { id: 'preview', kind: 'toggle', name: 'ดูผลทั้งเพลง', icon: 'maximize', default: 'inSetting', pinnable: true, hidden: props.sidePaper, control: { value: sheetWinOpen.value, onToggle: () => (sheetWinOpen.value = !sheetWinOpen.value) } },
])

// คำสถานะงานร่าง. คำของกอง pending มาจากรายการคำกลาง `src/i18n/workWords.js` (มาตรฐาน ฌ-04)
// ⛔ ไม่พิมพ์ซ้ำที่นี่ — หน้าแรกกับแผงนี้ต้องเรียกกองเดียวกันด้วยคำเดียวกัน (ก-04)
const STATUS_TH = { draft: 'ร่าง', pending: WORK_WORDS.awaitingReview, rejected: 'ถูกส่งกลับ', approved: 'อนุมัติแล้ว' }

// ---------- studio shell (phase 1: header chrome + edit/sheet mode) ----------
// The redesign wraps the EXISTING editor in a Google-Docs-style shell. Phase 1 = the
// single-row top bar (site menu · title · file menu · mode toggle · login) and the
// edit⇄sheet mode. The parts rail / catalog drawer come in phase 2.
const openMenu = shellMenu // shared with the app-wide ShellBar (one menu open at a time)
// This surface is always "the editor"; the shell owns which mode (view/sheet/edit) shows.
// viewMode stays as an internal constant so the editor's existing guards/actions are
// untouched (the several `viewMode.value = 'edit'` calls below are harmless no-ops now).
const viewMode = ref('edit')
function toggleMenu(m) {
  openMenu.value = openMenu.value === m ? null : m
}
function fileNew() {
  openMenu.value = null
  viewMode.value = 'edit'
  // "สร้างเพลงใหม่" wipes the document too. It used to call resetForm() straight away, so the
  // work was already gone by the time the pickerId watcher could ask (G, 2026-07-27).
  if (!confirmDiscard('เริ่มเพลงใหม่')) return
  if (pickerId.value !== '') {
    skipWatch = '' // asked once, right here — the watcher must not ask again
    pickerId.value = ''
  }
  resetForm()
}
// B071: "ออกจากเพลงนี้" (fileClose) was removed — P'Aim found it confusing and unneeded.
function scrollToCard(id) {
  openMenu.value = null
  viewMode.value = 'edit'
  nextTick(() => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
}
// ---------- studio shell (phase 2: parts rail / catalog drawer) ----------
// The rail is the song's table of contents: ทำนอง (stanzas) · เนื้อร้อง (arrangement
// rows / ข้อ) · ลำดับเพลง. Desktop = a sticky left column (📖 collapses it); mobile =
// a slide-in drawer (📖 opens it). Clicking an item selects + scrolls to it.
const railHidden = ref(false) // desktop: collapse the rail to full-width content
const drawerOpen = ref(false) // mobile: slide-in drawer

// clean-editor affordances: the busy per-bar controls are tucked away so the strip reads
// like the wireframe. barMenuOpen = "li-bi" of the bar whose tools popover is open (only
// one at a time). (Line structure moved to the header edhead — US E3.)
const barMenuOpen = ref('')
function toggleBarMenu(li, bi) {
  const k = `${li}-${bi}`
  barMenuOpen.value = barMenuOpen.value === k ? '' : k
}
// the per-bar ⋯ tools popover closes when clicking anywhere outside it
function onBarMenuOutside(e) {
  if (!e.target.closest?.('.ed-bar-more-wrap')) barMenuOpen.value = ''
}
watch(barMenuOpen, (v) => {
  if (v) setTimeout(() => document.addEventListener('mousedown', onBarMenuOutside), 0)
  else document.removeEventListener('mousedown', onBarMenuOutside)
})
onUnmounted(() => document.removeEventListener('mousedown', onBarMenuOutside))
function isMobileView() {
  // ≤900px = "drawer" band: phones AND portrait tablets (768/834) use the slide-in rail.
  // Wide tablets / desktop (≥901, e.g. 1024 landscape) keep the sticky side rail.
  return window.matchMedia('(max-width: 900px)').matches
}
function toggleCatalog() {
  if (isMobileView()) drawerOpen.value = !drawerOpen.value
  else railHidden.value = !railHidden.value
}
function closeDrawer() {
  drawerOpen.value = false
}
function scrollToEl(id, block = 'start') {
  nextTick(() => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block }))
}
function railSelectStanza(i) {
  viewMode.value = 'edit'
  selectStanza(i)
  closeDrawer()
  scrollToEl('pk-editor')
}
function railSelectRow(i) {
  viewMode.value = 'edit'
  focusRow(i) // master-detail: select the ท่อน, show its melody + words under the notes
  closeDrawer()
  scrollToEl('pk-editor')
}
function rowLabel(row, i) {
  return row.label?.trim() || 'ข้อ ' + (i + 1)
}
// verse options for the breadcrumb's ข้อ selector (clean labels, no "ข้อ ข้อ" doubling)
const edLyrOptions = computed(() => [
  { value: -1, label: '— ซ่อนเนื้อ —' },
  ...lensRowsForActiveStanza.value.map((x) => ({ value: x.i, label: rowLabel(x.r, x.i) })),
])

// issues11 (พี่เปา): the edit header carries the tools for the line being edited (⋯ · ฮุก · ซ้ำ ·
// ย้ายขึ้น/ลง · ลบบรรทัด) but was position:static, so it scrolled away with the page — editing
// line 20 meant scrolling back to the top for every single tool ("ต้องเลื่อนมาบนสุดถึงจะกดใช้ได้
// เสียเวลา"). It now sticks under the shell bar. The bar's height changes with the breakpoint
// (105px at 1280 · taller when it wraps), so measure it rather than hard-code an offset — the
// rail's hard-coded top:58px is exactly the drift this avoids.
const shellH = ref(56)
// Both bars are measured off the live DOM (the same way .shell-bar already is) rather than a
// template ref: the ref stayed null through mount, which silently left edheadH at 0 and pinned
// .cshead straight back on top of the edhead.
const edheadH = ref(0)
let edheadRO = null
let shellRO = null
function measureShell() {
  if (typeof document === 'undefined') return
  const bar = document.querySelector('.shell-bar')
  if (bar) shellH.value = Math.round(bar.getBoundingClientRect().height)
  // ใบ#112: the header also grows AFTER mount, when the song's controls are put into it (measured
  // as 64px at mount, really 83px at 1280 · 105px at 1024), with no window resize — so track it.
  // Without this the edhead pinned 19–22px under the header (the rail now pins at the same line).
  if (bar && !shellRO && typeof ResizeObserver !== 'undefined') {
    shellRO = new ResizeObserver(() => { shellH.value = Math.round(bar.getBoundingClientRect().height) })
    shellRO.observe(bar)
  }
  const eh = document.querySelector('.edhead')
  if (!eh) return
  edheadH.value = Math.round(eh.getBoundingClientRect().height)
  // the edhead wraps to more rows as the width shrinks (and as its buttons swap), so track its
  // real box — a fixed number would drift the moment the header re-wraps
  if (!edheadRO && typeof ResizeObserver !== 'undefined') {
    edheadRO = new ResizeObserver(() => { edheadH.value = Math.round(eh.getBoundingClientRect().height) })
    edheadRO.observe(eh)
  }
}

// The ท่อน toolbar (.cshead) was ALREADY sticky at a hard-coded top:58px (B085, same reason as
// this header). Once the edhead pins too, 58px puts .cshead UNDER it — measured: 62px of overlap
// and its buttons failed a hit test, i.e. we would have traded one unreachable toolbar for
// another. So .cshead pins below whatever the edhead actually occupies. The edhead wraps at
// narrow widths, so its height is observed, not assumed.
// ใบ v3/pleng#114 — on a phone the site header slides away while scrolling down (lib/headerHide.js).
// Everything that pins under it pins under what is VISIBLE of it: 0 while it is away, its height
// while it is back — no gap, and nothing tucked under it.
const shellVisH = computed(() => (headerHidden.value ? 0 : shellH.value))
// Up to 760px the edhead is not sticky (see the media query), so .cshead pins straight under the
// header; from 761px it pins under the header AND the pinned edhead.
// ใบ v3/pleng#118 — 600–760px used to keep the stylesheet's hard-coded top:58px: under that
// width's 122px header it hid 64px of the ท่อน header — the number and name row (measured on a
// Fold opened, 712×884, and at 600). Every width now uses the measured line.
const csheadStyle = computed(() => ({ top: shellVisH.value + (narrow.value ? 0 : edheadH.value) + 'px' }))
// ใบ#114 — phone: the ท่อน header is ONE row (name · ▲▼ · this toggle); the rest of its settings
// (ทำนอง · ผูกกับท่อน · แยกทำนอง · จังหวะ · คีย์ · ร้องรับทุกข้อ · ลบ) open under it on demand.
// ใบ#118: every screen narrower than 1024px. From 1024px everything shows as before (no toggle there).
const csOpen = ref(false)
watch(lensChoice, () => { csOpen.value = false })
function toggleCsMore() {
  // opening/closing changes the page's height above what you are looking at; the browser then
  // nudges the scroll position to keep your place — that nudge is not you scrolling up, so it
  // must not bring the site header back
  markProgrammaticScroll(400)
  csOpen.value = !csOpen.value
}

// ---------- edit header (edhead — prototype ps2 §③) ----------
// The header is a BREADCRUMB that opens the rail (the rail is the only navigation — no
// duplicate ท่อน/ข้อ dropdowns: B031/B003/E1) + in-context help + layout/preview toggles
// + line-level quick structure. Everything structural is line-level; a bar keeps only its
// ▶ + ดูผล (US E3). The model still stores repeat/volta per bar (v2) — UI just sets lines.
const showTip = ref(false) // (i) how-to blurb (was always-on; now on demand like the proto)
const showLegend = ref(false) // (?) symbol legend
const barLayout = ref('flow') // default = ห้องต่อกัน (B048) · 'stack' = 1 ห้อง/แถว · 'flow' = ต่อกัน (B035)
const lineMoreOpen = ref(false) // ⋯ advanced settings for the active line (Fine/D.C. · ต่อห้อง · ชื่อ)

// breadcrumb text: "ท่อน A · ข้อ 1" — shows position only; selecting happens in the rail
const crumbLabel = computed(() => {
  const mel = 'ทำนอง ' + activeStanzaId.value
  return lensActive.value ? mel + ' · ' + rowLabel(lensRow.value, lensChoice.value) : mel
})

// quick structure acts on the ACTIVE line (the one last focused; selectStanza resets to 0)
function curLine() {
  return lines.value[activeLine.value] || null
}
function qHook() {
  const l = curLine()
  if (l) l.marker = l.marker ? '' : '***'
}
// "ซ้ำ" wraps the whole active line in repeat marks — the model keeps them per bar (‖: on
// the first bar, :‖ on the last), toggling off if the line is already wrapped.
function qRepeat() {
  const l = curLine()
  if (!l || !l.bars.length) return
  const first = l.bars[0]
  const last = l.bars[l.bars.length - 1]
  const on = first.repeatStart && last.repeatEnd
  first.repeatStart = !on
  last.repeatEnd = !on
}
function qCopyLine() {
  copyLine(activeLine.value)
}
function qDeleteLine() {
  if (!curLine()) return
  if (!window.confirm(`ลบบรรทัด ${activeLine.value + 1} ทั้งบรรทัด?`)) return
  removeLine(activeLine.value)
  activeLine.value = Math.min(activeLine.value, lines.value.length - 1)
  lineMoreOpen.value = false
}
// B091: clear only the WORDS of this line, in EVERY verse (the melody stays). Reuses the
// B086/B088 slot model — blank this line's slice in each row's syllables[] (later lines'
// words keep their positions). Undo (B075) restores it.
function clearLineLyrics(li) {
  const s = stanzas.value[activeStanza.value]
  if (!s) return
  const start = lineSlotStart(s.lines, li)
  const len = lineSlotLen(s.lines[li])
  if (len <= 0) return
  resliceRows(s.id, (p) => {
    for (let k = start; k < start + len && k < p.length; k++) p[k] = ''
  })
}
function qClearLyrics() {
  if (!curLine()) return
  if (!window.confirm(`ล้างเนื้อร้องของบรรทัด ${activeLine.value + 1} (ทุกข้อ)? โน้ตยังอยู่`)) return
  clearLineLyrics(activeLine.value)
  lineMoreOpen.value = false
}
const curLineHook = computed(() => !!curLine()?.marker)
const curLineRepeat = computed(() => {
  const l = curLine()
  return !!(l && l.bars.length && l.bars[0].repeatStart && l.bars[l.bars.length - 1].repeatEnd)
})
function toggleLineMore() {
  lineMoreOpen.value = !lineMoreOpen.value
}
function onLineMoreOutside(e) {
  if (!e.target.closest?.('.ed-more-wrap')) lineMoreOpen.value = false
}
watch(lineMoreOpen, (v) => {
  if (v) setTimeout(() => document.addEventListener('mousedown', onLineMoreOutside), 0)
  else document.removeEventListener('mousedown', onLineMoreOutside)
})
onUnmounted(() => document.removeEventListener('mousedown', onLineMoreOutside))

// ---------- whole-song preview (ดูผลทั้งเพลง) + per-bar ดูผล (B035) ----------
// Each bar flips between the edit grid and a clean jianpu render (ดูผล — REPLACES the grid,
// never stacks a second row). The header master flips every bar of the active stanza at
// once; its label is authoritative — it reflects whether all bars are currently rendered.
const shownBars = ref({}) // key "li-bi" -> true when that bar shows its render
function barShown(li, bi) {
  return !!shownBars.value[`${li}-${bi}`]
}
function toggleBarShown(li, bi) {
  const k = `${li}-${bi}`
  shownBars.value = { ...shownBars.value, [k]: !shownBars.value[k] }
}
// "ดูผลทั้งเพลง" (B) — a NON-MODAL floating window of the whole song sheet. It replaces the
// old "flip every bar to render inline" toggle (which blocked editing until you flipped back):
// now the sheet floats over the page, resolvedPreview is reactive so it live-syncs while you
// keep editing underneath, and it drags + closes. The drag+clamp is the dock-core pattern
// (StudioDock combinedDown/Move/Up + clampToViewport) so it feels like the app's other
// floating chrome — no new floating engine.
const sheetWinOpen = ref(false)
// P'Aim: "ควรใช้พื้นที่เต็ม · เหลือที่ทางขวาเยอะ". Part of that was the window FORGETTING: drag it
// wide, close it, reopen → back to the default every time. Remembered per browser, like the dock's
// pins/transparency. Values are re-clamped to the viewport on open (onFloatResize), so a size
// saved on a big monitor cannot strand the window off-screen on a laptop.
const FLOAT_BOX_KEY = 'pleng.editor.sheetWinBox'
const savedBox = (() => {
  try {
    const b = JSON.parse(localStorage.getItem(FLOAT_BOX_KEY) || 'null')
    if (b && b.size?.width > 0 && b.size?.height > 0) return b
  } catch { /* ignore bad storage */ }
  return null
})()
const sheetWinPos = ref(savedBox?.pos ?? null) // {left, top} viewport coords · null = default CSS spot (top-right)
const sheetWinSize = ref(savedBox?.size ?? null) // {width, height} px · null = default CSS size
const FLOAT_MIN_W = 280 // don't let a resize squash the sheet past readable
const FLOAT_MIN_H = 200
function isNarrow() {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(max-width: 760px)').matches
}
const narrow = ref(isNarrow())
function toggleSheetWin() { sheetWinOpen.value = !sheetWinOpen.value }

const floatEl = ref(null)
// ใบ#148 — karaoke in this window: it scrolls to the word ฟังทั้งเพลง is singing, unless it was just
// scrolled by hand (lib/singFollow.js)
const floatBodyEl = ref(null)
let floatTouchedAt = 0
function onFloatTouched() { floatTouchedAt = Date.now() }
watch([sungSyl, sungSeg], async ([syl, seg]) => {
  if (!sheetWinOpen.value || props.sidePaper || Date.now() - floatTouchedAt < SING_HANDS_OFF_MS) return
  await nextTick()
  keepInBox(floatBodyEl.value, singTarget(floatBodyEl.value, seg, syl))
})
function clampWin(pos, w, h) {
  return {
    left: Math.max(4, Math.min(window.innerWidth - w - 4, pos.left)),
    top: Math.max(4, Math.min(window.innerHeight - h - 4, pos.top)),
  }
}
// drag the window by its title bar — press→move past a small threshold = drag (pins the
// window to explicit fixed coords, then tracks the pointer, clamped inside the viewport).
const FLOAT_DRAG = 5 // px
let fdown = false, fmoved = false, fsx = 0, fsy = 0, foX = 0, foY = 0, fW = 0, fH = 0, fStartL = 0, fStartT = 0
function floatDown(e) {
  if (narrow.value) return // mobile: full-screen, no drag
  fdown = true; fmoved = false
  fsx = e.clientX; fsy = e.clientY
  const el = floatEl.value
  if (el) {
    const r = el.getBoundingClientRect()
    foX = fsx - r.left; foY = fsy - r.top; fW = r.width; fH = r.height; fStartL = r.left; fStartT = r.top
  }
  try { e.target.setPointerCapture(e.pointerId) } catch { /* pointer still tracks without capture */ }
}
function floatMove(e) {
  if (!fdown) return
  const dx = e.clientX - fsx, dy = e.clientY - fsy
  if (!fmoved && dx * dx + dy * dy > FLOAT_DRAG * FLOAT_DRAG) {
    fmoved = true
    sheetWinPos.value = { left: fStartL, top: fStartT } // pin at current spot before tracking
  }
  if (fmoved) { e.preventDefault(); sheetWinPos.value = clampWin({ left: e.clientX - foX, top: e.clientY - foY }, fW, fH) }
}
function floatUp() { if (fmoved) saveWinBox(); fdown = false; fmoved = false }
// resize by the bottom-right corner handle — same press→track→clamp shape as the drag, but it
// grows width/height (from a pinned top-left) instead of moving. Kept inside the viewport with a
// floor (FLOAT_MIN_*) so it can't be squashed and a ceiling so it can't spill off-screen.
let rdown = false, rsx = 0, rsy = 0, rW0 = 0, rH0 = 0, rLeft = 0, rTop = 0
function resizeDown(e) {
  if (narrow.value) return // mobile: full-screen, no resize
  const el = floatEl.value
  if (!el) return
  const r = el.getBoundingClientRect()
  rdown = true
  rsx = e.clientX; rsy = e.clientY
  rW0 = r.width; rH0 = r.height; rLeft = r.left; rTop = r.top
  // pin the top-left so the box grows from the corner (matches what the eye expects)
  if (!sheetWinPos.value) sheetWinPos.value = { left: rLeft, top: rTop }
  e.preventDefault(); e.stopPropagation()
  try { e.target.setPointerCapture(e.pointerId) } catch { /* still tracks without capture */ }
}
function resizeMove(e) {
  if (!rdown) return
  e.preventDefault()
  // issues7 ("ยืดขยายไม่ได้อีก"): the window's home is the TOP-RIGHT, so growing only rightwards
  // from a pinned left edge left just 27px of travel at 1536px — the grip looked broken. When the
  // right edge runs out, slide the window LEFT to make room instead of clamping the width. The
  // sheet scales to the window (previewPageStyle), so a wider window = bigger notes: the grip IS
  // the zoom, which is the gesture พี่เปา already reached for.
  const maxRight = window.innerWidth - 4
  let w = Math.max(FLOAT_MIN_W, rW0 + (e.clientX - rsx))
  let left = rLeft
  if (left + w > maxRight) left = Math.max(4, maxRight - w)
  w = Math.min(w, maxRight - left)
  const maxH = window.innerHeight - rTop - 4
  const h = Math.max(FLOAT_MIN_H, Math.min(maxH, rH0 + (e.clientY - rsy)))
  sheetWinPos.value = { left, top: rTop }
  sheetWinSize.value = { width: w, height: h }
}
function resizeUp(e) {
  rdown = false
  saveWinBox()
  try { e.target.releasePointerCapture(e.pointerId) } catch { /* no-op */ }
}
// remember the box the moment a drag/resize settles (not on every pointermove)
function saveWinBox() {
  if (narrow.value || !sheetWinSize.value) return
  try {
    localStorage.setItem(FLOAT_BOX_KEY, JSON.stringify({ pos: sheetWinPos.value, size: sheetWinSize.value }))
  } catch { /* ignore */ }
}
const floatStyle = computed(() => {
  if (narrow.value) return {}
  const s = {}
  if (sheetWinPos.value) {
    s.left = sheetWinPos.value.left + 'px'
    s.top = sheetWinPos.value.top + 'px'
    s.right = 'auto'
    s.bottom = 'auto'
  }
  if (sheetWinSize.value) {
    s.width = sheetWinSize.value.width + 'px'
    s.height = sheetWinSize.value.height + 'px'
    s.maxHeight = 'none' // an explicit height overrides the default 70vh cap
  }
  return s
})
// issues3 (พี่เปา): the preview must wrap EXACTLY like the แผ่นเพลง SCREEN page, not the A4
// print page. The sheet page renders SongSheet inside the studio-wide reading column
// (.container.studio-wide → .card → .sheet-read-scale at the reader's Aa·1rem), which on a
// wide desktop is ~68em/line — but the old preview locked to the A4 print ratio (42.05em),
// so it dropped bars to new lines the sheet page keeps together ("บรรทัดตก"). Fix: measure the
// live reading column and render the preview at the SAME em-width, so both break identically.
// The .ed-float-page still scales that em-width to fill the window via font-size (B081), which
// keeps SongSheet's B069 tie overlay measuring real px (no transform/zoom).
const CARD_BOX = 34 // .card chrome between the reading column and the sheet: border(1+1) + padding(16+16)
const sheetColW = ref(0) // px width of the sheet page's SongSheet column at 1rem (100% basis)
function measureSheetCol() {
  if (typeof document === 'undefined') return
  const c = document.querySelector('main.container')
  if (!c) return
  const cs = getComputedStyle(c)
  const pad = parseFloat(cs.paddingLeft || '0') + parseFloat(cs.paddingRight || '0')
  // The reading column caps at the container's max-width; the song sheet wraps at that cap. We
  // CANNOT read c.clientWidth here — .container has margin:0 auto in a flex column, so auto
  // margins shrink it to its current content (116px on an empty tab, 1160 on a full one). Derive
  // the stable cap instead: min(available width from the flex parent, the container's max-width).
  // The cap comes back UNRESOLVED from getComputedStyle ("min(1160px, 100%)"), so a plain
  // parseFloat is NaN and the old `|| Infinity` silently fell back to the whole viewport:
  // the column measured 1455px instead of its real 1160px at a 1536px window, which rendered
  // the preview ~25% smaller than designed — and the WIDER the screen the smaller it got
  // (issues7 "ตัวเล็กมาก"). Pull the px length out of the expression instead.
  const cap = parseFloat((cs.maxWidth.match(/([\d.]+)px/) || [])[1]) || Infinity // --container-wide (1160px)
  const parentW = c.parentElement ? c.parentElement.clientWidth : window.innerWidth
  const containerW = Math.min(parentW, cap)
  sheetColW.value = Math.max(0, containerW - pad - CARD_BOX)
}
// P'Aim (17 ก.ค.): "ขยายขนาดตัวอักษรไม่ได้ (ต้องขยายยังไง) · ควรมีปุ่มขยาย font ในหน้านั้นเอง —
// ดูตรงไหนแก้ตรงนั้น". The reader "Aa" DID drive this window all along, but พี่เปา could not find
// it, P'Aim could not find it, and it took reading the source to know — so it may as well not
// exist. This zoom lives in the window itself and is deliberately NOT the global Aa: reaching out
// and reflowing the editor behind you is not what "ขยายตรงนี้" means.
// It divides the em-width rather than multiplying the font: the page is always 100cqw wide, so
// scaling the font alone would push the sheet past the window (ui-standards §2: a popup must
// never scroll sideways). Fewer ems = bigger text, no h-scroll, at zoom 1 = parity untouched.
const PREVIEW_ZOOM_KEY = 'pleng.editor.previewZoom'
const clampZoom = (v) => Math.min(4, Math.max(0.5, Math.round(v * 10) / 10))
const previewZoom = ref((() => {
  try {
    const v = parseFloat(localStorage.getItem(PREVIEW_ZOOM_KEY))
    if (v >= 0.5 && v <= 4) return v
  } catch { /* ignore bad storage */ }
  return 1
})())
// persisted: P'Aim sets his reading size ONCE, not on every re-open (the window forgetting is half
// of why it "ไม่ใช้พื้นที่เต็ม")
watch(previewZoom, (v) => { try { localStorage.setItem(PREVIEW_ZOOM_KEY, String(v)) } catch { /* ignore */ } })
function bumpPreviewZoom(d) { previewZoom.value = clampZoom(previewZoom.value + d) }
const previewZoomPct = computed(() => Math.round(previewZoom.value * 100))

// how many ems fit on one sheet line = column px ÷ reader font px. The preview renders exactly
// this many ems, so its bar wrapping matches the แผ่นเพลง page at the current viewport + Aa size.
// Two different floors, and conflating them is a bug: 20em guards a BAD MEASUREMENT, while the
// zoom is the user deliberately asking for fewer ems. Applying the 20em floor after the division
// silently killed the zoom on a phone (the column there is only ~21em, so any zoom hit the floor
// and + did nothing — measured at 412px). Guard the measurement, then let the zoom through, with
// its own much lower floor so a bar can still fit on a line (no sideways scroll · ui-standards §2).
const PREVIEW_MIN_EM = 8
// ใบ v3/pleng#119/#142: the size is the top-bar Aa (store.readingFontScale) × this window's zoom. The
// 20em floor guards the measurement at 100% only, then the Aa goes through like the zoom — applied
// after the division it would cap the Aa on a phone exactly as it once capped the zoom.
const previewEmWidth = computed(() => {
  const raw = sheetColW.value > 0 ? sheetColW.value / 16 : 42.05 // fall back to A4 ratio before first measure
  const measured = Math.max(20, raw)
  return Math.max(PREVIEW_MIN_EM, measured / ((readingFontScale.value || 1) * previewZoom.value))
})
const previewPageStyle = computed(() => ({ fontSize: `calc(100cqw / ${previewEmWidth.value.toFixed(2)})` }))
// keep the window on-screen (and sized within it) when the viewport shrinks; refresh mobile flag
function onFloatResize() {
  narrow.value = isNarrow()
  measureShell() // the shell bar's height changes with the breakpoint → keep the edhead's sticky top true
  measureSheetCol() // the reading column tracks the viewport → re-measure so the preview keeps parity
  if (narrow.value || !floatEl.value) return
  if (sheetWinSize.value) {
    sheetWinSize.value = {
      width: Math.min(sheetWinSize.value.width, window.innerWidth - 8),
      height: Math.min(sheetWinSize.value.height, window.innerHeight - 8),
    }
  }
  if (sheetWinPos.value) {
    const r = floatEl.value.getBoundingClientRect()
    sheetWinPos.value = clampWin(sheetWinPos.value, r.width, r.height)
  }
}
onMounted(() => {
  window.addEventListener('resize', onFloatResize)
  measureShell()
  nextTick(measureShell) // the header may not be in the DOM yet on the first pass
  measureSheetCol()
})
onUnmounted(() => {
  window.removeEventListener('resize', onFloatResize)
  edheadRO?.disconnect()
  shellRO?.disconnect()
})
// measure fresh each time the preview opens (the reading column may have changed while it was
// closed), and re-clamp the remembered box — a size saved on a wide monitor must not strand the
// window off-screen on a laptop.
watch(sheetWinOpen, (open) => {
  if (!open) return
  nextTick(() => {
    measureSheetCol()
    onFloatResize()
  })
})
// a bar's clean render: a one-line, one-bar content object the SongSheet can draw. Words
// come from the lens verse (if shown) so the render matches what the singer sees.
function barContent(li, bi) {
  const line = lines.value[li]
  if (!line || !line.bars[bi]) return { key: opts.key, lines: [] }
  const isFirst = bi === 0
  const isLast = bi === line.bars.length - 1
  // Each bar renders as its own mini-sheet, so line-level heads/tails must NOT repeat:
  // section + hook marker show only on the first bar, จบเพลง/ป้าย only on the last —
  // otherwise the "♦ ร้อง 1" head stamps every box (B051).
  const one = {
    ...line,
    bars: [line.bars[bi]],
    cont: false,
    section: isFirst ? line.section : '',
    marker: isFirst ? line.marker : '',
    end: isLast ? line.end : false,
    label: isLast ? line.label : '',
    meter: '', // ใบ#159 — the bar renders in this line's meter (below); no badge in every box
  }
  const serial = serializeLine(one)
  // Show the selected verse's words under the notes so the preview matches the sung
  // sheet (B050) — a melody stanza carries no lyric of its own, so pull this bar's
  // slice from the lens row at its global slot offset (same mapping as resolveContent).
  if (lensActive.value && lensRow.value) {
    let slot = slotStarts.value[`${li}-${bi}-0`] ?? 0
    for (const item of serial) {
      if (item.type === 'segment') {
        const n = syllableSlots(item.note || '')
        const slots = lensRow.value.syllables.slice(slot, slot + n)
        item.lyric = joinSyllables(slots)
        item.syllables = slots
        slot += n
      }
    }
  }
  return { version: 2, key: opts.key, timeSignature: tsAt(li), lines: [serial] }
}
// B061 (A): the live inline preview above each line's edit strip — the SAME jianpu the sheet
// draws (octave dots · held dashes · ties), rendered from the current line as you type, no
// button. Now rendered PER BAR (reusing barContent, same as the B035 per-bar "ดูผล") so you
// see each ห้อง resolve on its own in real time — bars laid out left→right with a barline
// between, matching the edit strip below. Read-only; the boxes below stay the edit surface.
// livePreview lets a small screen turn the strip off (default on).
const livePreview = ref(true)
const settingsOpen = ref(true) // B060: inline song-settings card, open by default
function lineHasNotes(li) {
  const line = lines.value[li]
  return !!line && line.bars.some((b) => b.segments.some((s) => (s.note || '').trim()))
}
// A (editor-preview-refine): does THIS ห้อง carry any note? — gate for the per-bar live preview,
// so an empty bar shows only its edit boxes (nothing to render yet).
function barHasNotes(li, bi) {
  const bar = lines.value[li]?.bars[bi]
  return !!bar && bar.segments.some((s) => (s.note || '').trim())
}

// dropping the lens/stanza switch also clears any stale per-bar renders so the fresh
// stanza starts in edit mode (indices would otherwise point at the wrong bars)
watch([activeStanza, lines], () => {
  shownBars.value = {}
})

// ---------- B118: cross-ห้อง tie / slur arcs over the live preview ----------
// Each ห้อง renders as its OWN mini-SongSheet (barContent), so a tie or slur that runs from
// one ห้อง into the next has no component that can span the barline: NoteRow drew a dangling
// ~15px stub on each side and the curve read as broken in two
// (พี่เปา, 20 ก.ค. — "เส้น slur โค้งไม่ต่อเนื่องกัน"; the แผ่นเพลง sheet gets this right
// because there the whole line lives in ONE SongSheet).
//
// Fix: measure the real note positions across the whole .ed-strip and draw the pair as ONE
// arc in a strip-level overlay, reusing the SAME geometry the sheet uses (lib/slurArcs.js).
// Arcs that live INSIDE a single ห้อง are deliberately not touched — that bar's own
// SongSheet already draws them correctly (B062/B076/B099), so there is nothing to regress.
const edArcs = ref({})
const edHalves = makeHalfHider()
const edRoot = ref(null)

// every note element of one line, in reading order, tagged with the ห้อง it sits in
function stripNotes(strip) {
  const out = []
  strip.querySelectorAll('.ed-bar').forEach((barEl) => {
    const bi = barEl.dataset.bar
    barEl.querySelectorAll('.ed-bar-live .note-row .nt').forEach((nt) => out.push({ nt, bi, barEl }))
  })
  return out
}

// the flat note strings of one line's ห้อง, left→right, plus a map back to the DOM: entry i
// is the i-th segment of the line, and lives in ห้อง `bi` as that bar's LOCAL segment `si`
// (each mini-sheet numbers its own segments from 0, so data-seg is always "0-<local si>").
function stripSegments(li) {
  const line = lines.value[li]
  const notes = []
  const where = []
  if (!line) return { notes, where }
  line.bars.forEach((bar, bi) => {
    bar.segments.forEach((seg, si) => {
      notes.push(seg.note || '')
      where.push({ bi, si })
    })
  })
  return { notes, where }
}

function measureEdArcs() {
  edHalves.restore()
  const root = edRoot.value
  if (!root) { edArcs.value = {}; return }
  const byLine = {}
  root.querySelectorAll('.ed-strip[data-li]').forEach((strip) => {
    const li = strip.dataset.li
    const sr = strip.getBoundingClientRect()
    if (!sr.width) return // no layout yet (hidden tab / preview off) — keep the fallback
    const nts = stripNotes(strip)
    if (!nts.length) return
    const rowRects = nts.map((r) => r.nt.getBoundingClientRect())
    const arcs = []
    // claim the two stubs only once a replacement arc actually exists, so anything we
    // cannot measure keeps NoteRow's own halves as a visible fallback (same rule as sheet)
    const draw = (openNt, closeNt, claim) => {
      const produced = planArcs(openNt.getBoundingClientRect(), closeNt.getBoundingClientRect(), sr, rowRects)
      if (!produced.length) return
      claim()
      arcs.push(...produced)
    }
    // --- cross-ห้อง TIES ---
    // Walk back over the '-' extension dashes so the arc starts at the real source DIGIT,
    // not at the last dash of a held run ("2 - - - | ~2") — the same skip the sheet does.
    nts.forEach((rec, i) => {
      if (!rec.nt.classList.contains('tie-end')) return
      let pi = i - 1
      while (pi >= 0 && nts[pi].nt.classList.contains('nt-ext')) pi--
      const src = nts[pi]
      if (!src || src.bi === rec.bi) return // same ห้อง → its own mini-sheet already drew it
      draw(src.nt, rec.nt, () => {
        // we know the exact source note here, so hide ITS start-hook precisely (a segment
        // can hold several tie-starts — grabbing the segment's first would miss this one)
        edHalves.hide(src.nt.querySelector('.tie-start-arc'))
        edHalves.hide(rec.nt.querySelector('.tie-end-arc'))
      })
    })
    // --- cross-ห้อง SLURS ---
    // slurSpans pairs a '(' with its ')' across segment boundaries; keep only the pairs whose
    // two ends land in DIFFERENT ห้อง (anything inside one ห้อง is that mini-sheet's job).
    const { notes: segNotes, where } = stripSegments(Number(li))
    for (const sp of slurSpans(segNotes)) {
      const o = where[sp.open.si]
      const c = where[sp.close.si]
      if (!o || !c || o.bi === c.bi) continue
      const sel = (w, idx) => strip.querySelector(
        `.ed-bar[data-bar="${li}-${w.bi}"] .ed-bar-live .segment[data-seg="0-${w.si}"] .nt[data-idx="${idx}"]`,
      )
      const openNt = sel(o, sp.open.idx)
      const closeNt = sel(c, sp.close.idx)
      if (!openNt || !closeNt) continue
      draw(openNt, closeNt, () => {
        // NoteRow's stray one-note arc sits on the .note-group that holds the dangling '('
        const grp = openNt.closest('.note-group')
        edHalves.hide(grp && grp.querySelector('.slur-arc'))
      })
    }
    if (arcs.length) byLine[li] = { paths: arcs, w: sr.width, h: sr.height }
  })
  edArcs.value = byLine
}

// Debounce on a timer, NOT requestAnimationFrame: rAF is paused in a non-painting tab, and
// the sheet hit exactly this bug (B111/B114) — arcs stayed unpainted until a manual resize.
let edArcTimer = 0
function scheduleEdArcs() {
  clearTimeout(edArcTimer)
  edArcTimer = setTimeout(measureEdArcs, 16)
}
let edArcRO = null
onMounted(() => {
  nextTick(scheduleEdArcs)
  // web fonts swap in after first paint and move every note — re-measure once they settle,
  // otherwise the first measure runs on pre-font (often zero) widths and draws nothing
  if (typeof document !== 'undefined' && document.fonts && document.fonts.ready) {
    document.fonts.ready.then(scheduleEdArcs).catch(() => {})
  }
  if (typeof ResizeObserver !== 'undefined' && edRoot.value) {
    edArcRO = new ResizeObserver(scheduleEdArcs)
    edArcRO.observe(edRoot.value)
  }
  if (typeof window !== 'undefined') window.addEventListener('resize', scheduleEdArcs)
})
onBeforeUnmount(() => {
  if (edArcRO) edArcRO.disconnect()
  if (typeof window !== 'undefined') window.removeEventListener('resize', scheduleEdArcs)
  clearTimeout(edArcTimer)
  edHalves.restore()
})
// any edit reflows the notes (and the ตัวอย่างสด toggle adds/removes the previews entirely)
watch(
  [lines, livePreview, barLayout, activeStanza, lensRow, () => opts.key],
  () => nextTick(scheduleEdArcs),
  { deep: true },
)
// Studio keeps the editor MOUNTED and only v-shows it, so onMounted runs while the editor is
// still display:none — every rect is 0 there and the first measure can draw nothing. Re-measure
// the moment แก้ไข actually becomes visible. This is an explicit signal on purpose: relying on
// the ResizeObserver alone repeats B111/B114, where arcs stayed unpainted until a manual resize
// because the observer never fired in a non-painting tab.
watch(() => props.active, (on) => { if (on) nextTick(scheduleEdArcs) })

// ---------- studio shell (phase 4: menus/panels) ----------
// Set-once / occasional things live in menus now (เพลง = New/Open/Properties,
// จัดการ = drafts/history/download/delete) opened as panels, so the editor page
// stays as clean as the wireframe.
const activePanel = ref(null) // 'open' | 'history' | 'drafts'
const pendingPick = ref('') // Open dialog: the song chosen, applied only on "เปิดเพลง"
function openPanel(p) {
  openMenu.value = null
  viewMode.value = 'edit'
  if (p === 'history') restoreNotice.value = '' // ใบ#133 — never greet a visit with an old failure
  if (p === 'open') pendingPick.value = pickerId.value
  if (p === 'trash') { loadTrash(); loadDrafts(); probeEmptyTrash() }
  activePanel.value = p
}
function closePanel() {
  activePanel.value = null
}
// Open dialog OK: apply the pick (the pickerId watcher loads it; '' = เพลงใหม่)
function confirmOpen() {
  pickerId.value = pendingPick.value
  closePanel()
}
// bring back a previously downloaded JSON to keep editing (the anonymous "save")
function manageUpload() {
  openMenu.value = null
  const inp = document.createElement('input')
  inp.type = 'file'
  inp.accept = 'application/json,.json'
  inp.onchange = async () => {
    const file = inp.files && inp.files[0]
    if (!file) return
    try {
      const data = JSON.parse(await file.text())
      // asked here, not before the file chooser: backing out of the chooser should cost nothing
      if (!confirmDiscard('นำเข้าไฟล์นี้')) return
      applyRow({
        number: data.number ?? null,
        title_th: data.title_th || '',
        title_en: data.title_en || '',
        content: data.content || data,
      })
      editingId.value = null
      currentDraftId.value = null
      viewMode.value = 'edit'
      saveMsg.value = '📂 โหลดไฟล์ JSON แล้ว — แก้ต่อได้เลย'
      nextTick(resetHistory)
    } catch {
      saveMsg.value = '❌ ไฟล์ JSON ไม่ถูกต้อง'
    }
  }
  inp.click()
}
function manageDelete() {
  askDeleteSong()
}
// ใบ v3/pleng#183 — สร้างเพลงใหม่จากทำนองนี้: the same melody as a separate, brand-new song with empty word
// boxes (lib/copyMelody.js says what is kept). Takes the melody as it is on screen. The shell opens it
// (Studio.startFromMelody) the same way สร้างเพลงใหม่ opens a blank one.
function manageFromMelody() {
  openMenu.value = null
  if (!confirmDiscard('สร้างเพลงใหม่จากทำนองนี้')) return
  emit('from-melody', { content: previewContent.value, category: meta.category, theme: meta.theme })
}
// NOTE: the editor strip itself is the read+edit surface (note boxes + a lyric box under
// each note, aligned). We tried a separate per-line sheet preview above it (US-D05) but it
// duplicated the strip and pushed the boxes off-screen — removed per พี่เอม. Full-song
// sheet is still the 🎼 mode button.
const panelTitle = computed(
  () =>
    ({ open: 'เลือกเพลงเพื่อแก้', history: 'ประวัติการแก้ไข', drafts: 'งานร่าง / รอตรวจ', trash: 'ถังขยะ' })[
      activePanel.value
    ] || '',
)

// ---------- mode contract wiring (DS-04) — kept last: depends on the editing state above ----------
// The shell hands us the current song. Load it into the editor whenever a genuinely new
// one arrives (route navigation / shell load) — NOT on our own edits (props.song is fed
// from the shell's loadedSong, which changes only on load, so there is no echo loop).
watch(
  () => props.song,
  (s) => {
    if (!s) return
    applyRow(s)
    editingId.value = s.id ?? null
    currentDraftId.value = null
    reviewingDraft.value = null
    saveMsg.value = ''
    nextTick(resetHistory)
  },
  { immediate: true },
)

// Broadcast every edit upward so the shell's central song (and the ดู/แผ่น previews) stay
// in sync — this is what makes "switch mode, work is not lost" true.
const songOut = computed(() => ({
  id: editingId.value,
  number: meta.number,
  title_th: meta.title_th,
  title_en: meta.title_en,
  content: previewContent.value,
}))
watch(songOut, (s) => emit('change', s), { immediate: true })

// Surfaced for US-D01 unit tests (save a draft · reopen an existing draft to continue).
// These are the same functions the dock button / drafts panel call — exposing them lets
// the AC be asserted without reaching through teleported chrome.
defineExpose({
  saveDraft, loadDraft, meta, editingId, currentDraftId, previewContent,
  // issues9/issues10: บันทึกร่าง's seat on the bar + throwing away one's own draft.
  deleteDraft, restoreDraft, editItems,
  // B097 undo/redo tests: drive the same doc/view state + navigation the UI drives.
  opts, stanzas, arrangement, activeStanza, lensChoice,
  // ใบ v3/pleng#148 — the sheet beside the editor scrolls to the line being edited
  activeStanzaId, activeLine,
  // …and lights the word ฟังทั้งเพลง is singing (karaoke)
  sungSeg, sungSyl,
  undo, redo, selectStanza, focusRow, addStanza, setSyl, applyChordAt,
  // ใบ v1#158 — words in more than one language
  pushSlot, pullSlot, setRowLyricText, rowLyricText, langVerified, setLangVerified, addLang, edLangs, edLangHas,
  toggleAfterEachVerse, // B102 — "ร้องรับทุกข้อ" refrain directive helper (AC-5 tests)
  history, histPos,
  // B100 leave-warning tests: dirty flag + save/load clean checkpoints.
  isDirty, saveDirect,
  // 2026-07-27 unsaved-guard: the in-place replacements the picker/history/import drive.
  pickerId, loadSong, restore, songList, fileNew,
  // B108 หมวดหาย: per-field knownness + the two publish paths that gate on it.
  categoryKnown, themeKnown, approve, pickCategory, pickTheme, reviewingDraft,
  // ใบ v3/pleng#94: ทำซ้ำเนื้อ (ผูกทำนอง) · ทำซ้ำท่อน (ทำนองของตัวเอง) + แยกทำนอง
  linkedRows, duplicateWords, duplicateSection, unlinkRow,
  // ใบ v3/pleng#96: the publish lint — each melody's bars against its own meter
  lintSong,
})
</script>

<template>
  <!-- edRoot: the measuring root for the B118 cross-ห้อง arc overlay (a ResizeObserver here
       re-measures every line's arcs whenever the editor reflows) -->
  <div ref="edRoot" style="padding-bottom: 150px">
    <!-- เฟอร์มาต้า "ค้าง" chip — floating host UNDER the focused fermata note (teleported to
         <body> so position:fixed clears transformed ancestors and clamps to the viewport).
         M1 = presentation: value is a stub, ▶ฟัง/↺แนะนำ inert. Every control is always
         visible (NO @media(hover)/pointer gating — Surface reports hover:none with a mouse). -->
    <Teleport to="body">
      <div
        v-if="fermataChip"
        ref="chipEl"
        class="fermata-chip no-print"
        :style="{ left: chipPos.left + 'px', top: chipPos.top + 'px' }"
        role="group"
        aria-label="ตั้งค่าการค้างเสียงของเฟอร์มาต้า"
      >
        <span class="fc-sym" aria-hidden="true">𝄐</span>
        <button class="fc-step" aria-label="ค้างสั้นลง" :disabled="fcHold <= HOLD_MIN" @mousedown.prevent @click="fcDec">–</button>
        <span class="fc-value" aria-live="polite" :aria-label="`ค้าง ${fcHoldLabel} จังหวะ`">{{ fcHoldLabel }}</span>
        <button class="fc-step" aria-label="ค้างยาวขึ้น" @mousedown.prevent @click="fcInc">+</button>
      </div>
    </Teleport>
    <!-- editor chrome teleported into the app-wide ShellBar — only while this mode is on
         (the shell owns the mode toggle + the static title for view/sheet) -->
    <Teleport to="#shell-title">
      <template v-if="editing">
        <span class="sb-sep" aria-hidden="true"></span>
        <input v-model="meta.title_th" class="sb-title" placeholder="ชื่อเพลง" aria-label="ชื่อเพลง" />
      </template>
    </Teleport>
    <Teleport to="#shell-menus">
      <!-- B071: the "เพลง ▾" menu is gone from the top bar. สร้างเพลงใหม่ / เลือกเพลง now live
           as buttons on the "⚙ ตั้งค่าเพลง" row (#pk-settings); "ออกจากเพลงนี้" was cut
           entirely (P'Aim 10 ก.ค. — confusing, not needed). Only "จัดการ ▾" stays up here. -->
      <!-- help-in-context: link to "คู่มือทำเพลง" (notation standard), new tab so keying isn't lost -->
      <a
        v-if="editing"
        class="sb-text ed-help-link"
        :href="notationHelpUrl"
        target="_blank"
        rel="noopener"
        aria-label="คู่มือทำเพลง (เปิดแท็บใหม่)"
      ><Icon name="circle-help" :size="18" /> คู่มือทำเพลง</a>
      <div v-if="editing" class="sb-menu">
        <button class="sb-text" :aria-expanded="openMenu === 'manage'" aria-haspopup="true" @click.stop="toggleMenu('manage')">จัดการ</button>
        <div v-if="openMenu === 'manage'" class="sb-dropdown" role="menu">
          <!-- B079: JSON/PDF/MP3 download lives ONLY in the dock ExportTool now (single source
               of action · Hick's Law · ui-standards §2). "จัดการ" keeps import + song admin. -->
          <button class="sb-item" role="menuitem" @click="manageUpload"><Icon name="folder-open" /> อัปโหลด JSON</button>
          <template v-if="loggedIn && !legacy">
            <div class="sep"></div>
            <button class="sb-item" role="menuitem" @click="openPanel('drafts')"><Icon name="file-text" /> งานร่าง / รอตรวจ</button>
            <button v-if="editingId" class="sb-item" role="menuitem" @click="openPanel('history')"><Icon name="undo-2" /> ประวัติการแก้ไข</button>
            <button v-if="isApprover" class="sb-item" role="menuitem" @click="openPanel('trash')"><Icon name="trash-2" /> ถังขยะ</button>
            <!-- ใบ v3/pleng#163 — สถิติ moved to the shared top bar / ☰ (พี่เอม 17 พ.ย. 2569), one place only -->
          </template>
          <!-- ใบ v3/pleng#183 — the same melody as a new song, words left empty -->
          <button v-if="editingId" class="sb-item" role="menuitem" data-test="from-melody" @click="manageFromMelody"><Icon name="copy" /> สร้างเพลงใหม่จากทำนองนี้</button>
          <button v-if="isApprover && loggedIn && editingId && !reviewingDraft" class="sb-item sb-danger" role="menuitem" @click="manageDelete"><Icon name="trash-2" /> ลบเพลง</button>
          <!-- ใบ v3/pleng#162 (พี่เปา 14 พ.ย.) — throwing away a draft sent in for review sits where ลบเพลง does -->
          <button v-if="isApprover && loggedIn && reviewingDraft" class="sb-item sb-danger" role="menuitem" @click="deleteDraft(reviewingDraft)"><Icon name="trash-2" /> ลบงานนี้</button>
        </div>
      </div>
    </Teleport>

    <!-- ===== edit workspace: parts rail + the existing editor (unchanged) ===== -->
    <div v-show="viewMode === 'edit'" class="studio-app" :class="{ 'rail-hidden': railHidden }">
      <nav id="studioRail" class="rail" :class="{ open: drawerOpen }" :style="{ '--rail-top': shellVisH + 'px' }" aria-label="ส่วนของเพลง">
        <div class="rail-mhead">
          <span><Icon name="list-music" :size="18" /> ส่วนของเพลง</span>
          <button class="rail-x" aria-label="ปิด" @click="closeDrawer"><Icon name="x" :size="16" /></button>
        </div>
        <!-- ===== โครงเพลง — the one list of ท่อน (arrangement rows), in singing order.
             Drag ⠿ or ▲▼ to reorder · click a name to rename · ♪ picks its melody. Replaces
             the old 3 groups (ทำนอง / เนื้อร้อง / ขั้นสูง→ลำดับเพลง) and the bottom block. ===== -->
        <button class="rail-group rg-toggle rg-main" :aria-expanded="mainOpen" @click="mainOpen = !mainOpen">
          <Icon name="chevron-down" :size="14" class="rg-chev" :class="{ 'rg-chev-open': mainOpen }" /> โครงเพลง
        </button>
        <template v-if="mainOpen">
        <p class="rail-hint no-print">ลากจัดลำดับ · คลิกชื่อเพื่อแก้</p>
        <div
          v-for="(row, ri) in arrangement"
          v-show="!lyricSets.length || (row.set ?? 0) === activeSet"
          :key="ri"
          class="srow"
          :class="{ sel: ri === lensChoice, drag: ri === dragFromRow, over: ri === dragOverRow && ri !== dragFromRow }"
          draggable="true"
          @click="railSelectRow(ri)"
          @dragstart="onRowDragStart(ri, $event)"
          @dragover.prevent="onRowDragOver(ri)"
          @dragleave="dragOverRow = -1"
          @drop.prevent="onRowDrop(ri)"
          @dragend="onRowDragEnd"
        >
          <!-- pointer-only drag handle (touch). Keyboard/AT reorder = the ▲▼ buttons below,
               so the grip is aria-hidden — a role=button here would advertise an activation
               that Enter/Space can't perform (WCAG 4.1.2 / 2.1.1). -->
          <span
            class="grip"
            title="ลากเพื่อจัดลำดับ"
            aria-hidden="true"
            @pointerdown="onGripPointerDown(ri, $event)"
            @click.stop
          ><Icon name="grip-vertical" :size="16" /></span>
          <span class="snum">{{ ri + 1 }}</span>
          <input
            v-if="editingLabelId === ri && editingLabelWhere === 'rail'"
            v-model="row.label"
            v-focus
            class="snameinp"
            aria-label="แก้ชื่อท่อน"
            @click.stop
            @keydown.enter.prevent="commitRename"
            @keydown.esc.prevent="cancelRename"
            @blur="commitRename"
          />
          <span
            v-else
            class="sname"
            :title="rowLabel(row, ri) + ' — คลิกเพื่อแก้ชื่อ'"
            @click.stop="startRename(ri, 'rail')"
          >{{ rowLabel(row, ri) }}</span>
          <!-- ใบ#94 5.2: a ท่อน whose melody is shared (ผูก) shows a link mark + names the partners -->
          <span
            class="mchip"
            :class="{ linked: linkedRows(ri).length }"
            :title="'ทำนอง ' + row.stanza + ' · ' + stanzaPreview(row.stanza) + (linkedRows(ri).length ? ' · ผูกกับท่อน ' + linkedText(ri) + ' (ใช้โน้ตชุดเดียวกัน)' : '') + ' — เปลี่ยนทำนองได้ที่หัวท่อน'"
          >♪{{ row.stanza }}<span v-if="linkedRows(ri).length" class="mchip-link" role="img" :aria-label="'ผูกกับท่อน ' + linkedText(ri)"><Icon name="link" :size="10" /></span></span>
          <!-- MP4: melody↔lyric pairing status (spots an import that swapped tune/words) -->
          <span class="pair-badge" :class="pairInfos[ri].ok ? 'good' : 'bad'" :title="pairInfos[ri].label" :aria-label="pairInfos[ri].label">{{ pairInfos[ri].text }}</span>
          <!-- ใบ#94: the row's buttons are ONE group that drops to a second line when the row is too
               narrow (375px phone: 383px of controls in a 319px row) — so the name gets the whole
               first line instead of being squeezed to 3 letters (ใบ#94 เสร็จเมื่อ 8.2) -->
          <span class="srow-tools">
          <span class="updown" @click.stop>
            <button aria-label="ย้ายท่อนขึ้น" :disabled="!canMoveRow(ri, -1)" @click="moveRow(ri, -1)">▲</button>
            <button aria-label="ย้ายท่อนลง" :disabled="!canMoveRow(ri, 1)" @click="moveRow(ri, 1)">▼</button>
          </span>
          <!-- ใบ#94: ทำซ้ำท่อน — one tap: a copy (words + key + its own melody) right below this ท่อน -->
          <button class="srow-act" title="ทำซ้ำท่อนนี้ — ได้ท่อนใหม่ต่อท้าย เนื้อเหมือนกัน ทำนองแก้แยกกันได้" :aria-label="'ทำซ้ำท่อน ' + (ri + 1)" @click.stop="duplicateSection(ri)"><Icon name="copy" :size="14" /> ทำซ้ำ</button>
          <button v-if="arrangement.length > 1" class="srow-del" title="ลบท่อนนี้" aria-label="ลบท่อนนี้" @click.stop="removeRow(ri)"><Icon name="trash-2" :size="14" /></button>
          </span>
        </div>
        <button class="addsec" @click="addRow(); closeDrawer()"><Icon name="plus" :size="16" /> เพิ่มท่อน</button>
        </template>

        <div class="rail-sep"></div>
        <!-- ทำนอง (โน้ต): secondary group, collapsed — for editing notes / reusing a melody.
             Adding a ท่อน above already gives it a melody, so most authors never open this. -->
        <button class="rail-group rg-toggle" :aria-expanded="melodyOpen" @click="melodyOpen = !melodyOpen">
          <Icon name="chevron-down" :size="14" class="rg-chev" :class="{ 'rg-chev-open': melodyOpen }" /> ทำนอง (โน้ต)
        </button>
        <template v-if="melodyOpen">
          <p class="rail-hint no-print">สำหรับแก้โน้ต / ใช้ทำนองซ้ำ — ปกติไม่ต้องแตะ</p>
          <div v-for="(s, si) in stanzas" :key="s.id" class="rail-rowwrap mel" :class="{ sel: si === activeStanza }">
            <button class="rail-row mel-row" @click="railSelectStanza(si)">
              <Icon name="music" :size="17" />
              <span class="mel-row-main">ทำนอง {{ s.id }}<small class="mel-row-sub">{{ stanzaPreview(s.id) }}</small></span>
            </button>
            <button v-if="stanzas.length > 1" class="rail-del" title="ลบทำนองนี้" aria-label="ลบท่อนทำนองนี้" @click.stop="removeStanza(si)"><Icon name="trash-2" :size="14" /></button>
          </div>
          <button class="rail-row add" @click="addStanza(); closeDrawer()"><Icon name="plus" :size="16" /> เพิ่มทำนอง</button>
        </template>
      </nav>
      <div class="rail-backdrop" :class="{ open: drawerOpen }" aria-hidden="true" @click="closeDrawer"></div>
      <!-- ใบ v3/pleng#119/#142 — the top-bar Aa (store.readingFontScale, one size for the whole site).
           font-size is set in rem here, so the em-based jianpu previews (SongSheet) and any
           inherited text grow/shrink; --ed-fs carries the same number to the note / chord / word
           cells (px sizes × --ed-fs), so all three columns grow together and stay lined up. The
           toolbars, tools and the bar keep their own px/rem sizes (48px targets). -->
      <div class="content ed-read-scale" :style="{ fontSize: readingFontScale + 'rem', '--ed-fs': readingFontScale }">
    <!-- B060: song settings inline. These used to hide in the "เพลง ▾ ▸ ตั้งค่า" menu, which
         พี่เปา avoided (afraid a menu would switch the page). Now every field sits right on
         the sheet being edited. "✓ ตรวจแล้ว" marks the song human-checked (catalog reads it). -->
    <div id="pk-settings" class="card ed-settings no-print">
      <div class="ed-settings-head">
        <button class="ed-settings-toggle" :aria-expanded="settingsOpen" @click="settingsOpen = !settingsOpen">
          <Icon name="settings" :size="16" /> ตั้งค่าเพลง
          <Icon name="chevron-down" :size="15" :class="{ 'ed-chev-open': settingsOpen }" />
        </button>
        <span class="ed-grow"></span>
        <!-- B071: song file actions moved here from the removed "เพลง ▾" top-bar menu. ใบ v3/pleng#147:
             สร้างเพลงใหม่ left for the shared top bar / ☰ — one place per screen (fileNew stays for its callers). -->
        <div class="ed-song-acts">
          <button class="ed-song-act" @click="openPanel('open')"><Icon name="folder-open" :size="15" /> เลือกเพลง</button>
        </div>
        <!-- "✓ ตรวจแล้ว" writes songs.verified — RLS lets ONLY approvers (พี่เปา) do that,
             so gate the button on isApprover: editors (ติว) never saw a button whose click
             the DB would reject. -->
        <button
          v-if="isApprover"
          class="ed-verify"
          :class="{ on: verified }"
          :aria-pressed="verified"
          :title="verified ? 'ตรวจแล้ว — กดเพื่อยกเลิก' : 'ทำเครื่องหมายว่าตรวจเพลงนี้แล้ว'"
          @click="markVerified"
        >
          <Icon :name="verified ? 'badge-check' : 'check'" :size="15" /> {{ verified ? 'ตรวจแล้ว' : 'ตรวจแล้ว?' }}
        </button>
      </div>
      <div v-if="settingsOpen" class="ed-settings-grid">
        <label>เลขเพลง<input v-model.number="meta.number" type="number" placeholder="เลขเพลง" /></label>
        <label>ชื่อเพลง (ไทย)<input v-model="meta.title_th" placeholder="ชื่อเพลง (ไทย)" /></label>
        <label>ชื่อเพลง (อังกฤษ)<input v-model="meta.title_en" placeholder="ถ้ามี" /></label>
        <label>คีย์<ComboSelect :model-value="opts.key" :options="KEYS" width="100%" @update:model-value="setSongKey" /></label>
        <div v-if="keyAsk" class="ed-key-ask" role="status">
          <span>คอร์ดยังเป็นคีย์ {{ keyAsk.from }} ย้ายคอร์ดทั้งเพลงไปคีย์ {{ keyAsk.to }} ไหม?</span>
          <button type="button" @click="moveChordsToKey">ย้ายคอร์ดไป {{ keyAsk.to }}</button>
          <button type="button" class="secondary" @click="keyAsk = null">ไม่ต้องย้าย</button>
        </div>
        <label>จังหวะ<ComboSelect v-model="opts.timeSignature" :options="TIME_SIGNATURES" allow-custom width="100%" /></label>
        <label>ความเร็ว (BPM)<input v-model.number="opts.bpm" type="number" min="30" max="240" placeholder="BPM" /></label>
        <!-- B108: a value the user actually picks IS genuine — mark that FIELD so publish may write it.
             ธีม takes free text (allow-custom): a new ธีม is typed straight in and joins the list
             for every song after it. หมวด below stays LOCKED to the 3 books on purpose. -->
        <label>ธีม<ComboSelect
          :model-value="meta.theme"
          :options="themeOptions"
          allow-custom
          :validate="themeOk"
          :normalize="themeText"
          :error-for="themeErr"
          width="100%"
          @update:model-value="pickTheme"
        /></label>
        <label>หมวด<ComboSelect :model-value="meta.category" :options="CATEGORY_OPTIONS" width="100%" @update:model-value="pickCategory" /></label>
        <!-- อ้างอิง — the same song's number in other books ("ล.305"). Free text: more than one
             ref per song, and any abbreviation, not just the 9 in lib/bookCodes.js. -->
        <label class="ed-refs">อ้างอิง (เล่มอื่น)
          <input
            v-model="refsText"
            placeholder="เช่น ล.305 · ย.274"
            aria-label="อ้างอิงเล่มอื่น"
            aria-describedby="edRefsHint"
          />
          <span id="edRefsHint" class="muted ed-refs-hint">
            {{ refsPreview.length ? refsPreview.join(' · ') : 'คั่นหลายเล่มด้วยเว้นวรรคหรือ , — ตัวย่อพิมพ์เองได้' }}
          </span>
        </label>
        <!-- ใบ#178 รอบ 4 — หมายเหตุของคำ: every * in the words with its note, in number order (the same notes
             as the small box under each starred word — edit either). Then the free text under the song. -->
        <div v-if="wordMarks.length" class="ed-footnote ed-wordnotes">
          <span>หมายเหตุของคำ</span>
          <ol class="ed-footnote-list" aria-label="หมายเหตุของคำ">
            <li v-for="m in wordMarks" :key="m.n" :class="{ 'ed-footnote-warn': !m.text }">
              <span class="ed-footnote-label"><b>{{ m.sup }}</b><span v-if="m.before" class="ed-footnote-ctx">{{ m.before }}</span><span class="ed-footnote-word">{{ m.word }}</span><span v-if="m.after" class="ed-footnote-ctx">{{ m.after }}</span><span v-if="m.where" class="ed-footnote-where">({{ m.where }})</span></span>
              <input
                class="ed-footnote-input"
                :value="noteOf(arrangement[m.ei], m.k)"
                placeholder="(ยังไม่ได้เขียน)"
                :aria-label="`คำอธิบายของคำ ${m.word}`"
                @input="setNote(arrangement[m.ei], m.k, $event.target.value)"
              />
            </li>
          </ol>
        </div>
        <label class="ed-footnote">หมายเหตุท้ายเพลง (ข้อความอิสระ)
          <textarea
            v-model="footnote"
            rows="2"
            placeholder="ข้อความอื่นที่จะขึ้นใต้เพลง ไม่ผูกกับคำไหน"
            aria-label="หมายเหตุท้ายเพลง"
            aria-describedby="edFootnoteHint"
          ></textarea>
          <span id="edFootnoteHint" class="muted ed-refs-hint">ขึ้นใต้เพลง ตัวเล็ก ติดไปตอนพิมพ์ด้วย ⇒ อยากอธิบายคำไหน ใส่ * ท้ายคำนั้นในเนื้อ แล้วมีกล่องให้พิมพ์ใต้คำเลย ระบบเปลี่ยนดาวเป็นเลข ¹ ² ³ ให้เอง</span>
        </label>
        <AccessPicker
          v-if="accessReady"
          v-model="songAccess"
          class="ed-access"
          label="ใครดูเพลงนี้ได้"
          :people="access.people"
          :groups="access.groups"
          :note="bookClosed ? 'เล่มนี้ตั้งให้ดูได้เฉพาะบางคนอยู่แล้ว คนที่ถูกเลือกที่เล่มจะเห็นเพลงนี้ด้วย' : ''"
        />
      </div>
    </div>

    <!-- B-DUP — the live duplicate-title warning. ⛔ = same name, same เล่ม (the save is
         refused) · ⚠️ = a similar name in the same เล่ม, which might really be a different
         song, confirm and pass · ℹ️ = the same name in another เล่ม, which is normal.
         Every clashing song is a link, so "ไปดู/ไปแก้เพลงนั้น" is one click (hash router).
         B128: when there is no verdict yet, the same box carries the early ℹ️ hint from
         5 typed characters on ("มีเพลงชื่อขึ้นต้นแบบนี้แล้ว …"). -->
    <div
      v-if="editing && dupMsg"
      class="card dup-alert no-print"
      :class="'dup-' + dupLevel"
      role="status"
      aria-live="polite"
    >
      <strong>{{ dupLevel === 'block' ? '⛔' : dupLevel === 'warn' ? '⚠️' : 'ℹ️' }}</strong>
      {{ dupMsg }}
      <span class="dup-links">
        <a
          v-for="s in dupLinks"
          :key="s.id"
          :href="'#/song/' + s.id"
          target="_blank"
          rel="noopener"
        >เปิดเพลง {{ (s.number != null ? s.number + '. ' : '') + s.title_th }} ↗</a>
      </span>
    </div>

    <!-- review banner (contextual — while an approver is reviewing a draft) -->
    <div v-if="reviewingDraft" class="card review-banner no-print">
      <strong>🔍 กำลังตรวจฉบับร่างของ {{ profilesMap[reviewingDraft.author_id] || '?' }}</strong>
      <span class="muted"> — แก้ไขในฟอร์มด้านล่างได้ก่อนอนุมัติ</span>
      <div style="display: flex; gap: 8px; margin-top: 8px; flex-wrap: wrap; align-items: center">
        <button @click="approve">✅ อนุมัติและเผยแพร่</button>
        <button class="danger" @click="reject">↩ ส่งกลับให้แก้</button>
        <input v-model="reviewComment" placeholder="ความเห็นถึงผู้เขียน (ถ้ามี)" style="flex: 1; min-width: 200px" />
      </div>
    </div>

    <!-- picker → "เพลง › Open" panel · metadata → "เพลง › Properties" panel (below) -->

    <!-- migrate notice: v1 song auto-split into v2, some rows need a human check -->
    <div v-if="migrateWarnings.length" class="card no-print migrate-note">
      <strong>⚠️ แปลงจากรูปแบบเดิม (v1) — ตรวจ {{ migrateWarnings.length }} จุดที่พยางค์ไม่พอดีโน้ต</strong>
      <ul class="muted" style="margin: 6px 0 0 18px">
        <li v-for="(w, i) in migrateWarnings" :key="i">
          โน้ต "{{ w.note }}" ต้องการ {{ w.slots }} พยางค์ แต่เนื้อ "{{ w.lyric }}" มี {{ w.got }} — แก้ในกล่องใต้โน้ต หรือแผง “📝 แก้เนื้อแบบย่อหน้า”
        </li>
      </ul>
    </div>

    <!-- ===== edit header (edhead) — ps2 prototype §③: breadcrumb OPENS the rail (the rail
         is the only navigation, no duplicate ท่อน/ข้อ dropdowns · B031/B003/E1) · in-context
         help · layout / whole-song-preview toggles · line-level quick structure ===== -->
    <!-- ใบ v3/pleng#120: `top` is only for the pinned (sticky) header on a wide screen. On a phone /
         small tablet (≤ 760px) the header is NOT pinned (position: relative there), so a `top`
         just pushed it down over the content below by the site header's height — and since
         ใบ#114 that height flips 114px ↔ 0 as the site header slides, so ▲▼ jumped under the finger. -->
    <div id="pk-editor" class="edhead no-print" :style="narrow ? null : { top: shellVisH + 'px' }">
      <button
        class="ed-crumb"
        aria-label="เปิดแถบองค์ประกอบเพลง (ทำนอง·เนื้อ·ลำดับ)"
        title="องค์ประกอบเพลง — เลือกท่อน/ข้อจากแถบซ้าย"
        @click.stop="toggleCatalog"
      >
        <Icon name="panel-left-open" :size="17" /> <span class="ed-crumb-t">{{ crumbLabel }}</span>
      </button>
      <button class="ed-ico" :class="{ on: showTip }" title="วิธีใช้โต๊ะแก้" aria-label="วิธีใช้โต๊ะแก้" @click="showTip = !showTip"><Icon name="info" :size="16" /></button>
      <button class="ed-ico" :class="{ on: showLegend }" title="ความหมายสัญลักษณ์โน้ต" aria-label="ความหมายสัญลักษณ์โน้ต" @click="showLegend = !showLegend"><Icon name="circle-help" :size="16" /></button>
      <span class="ed-grow"></span>
      <div class="ed-lay" role="group" aria-label="เค้าโครงห้อง">
        <button :class="{ on: barLayout === 'stack' }" :aria-pressed="barLayout === 'stack'" @click="barLayout = 'stack'">1 ห้อง/แถว</button>
        <button :class="{ on: barLayout === 'flow' }" :aria-pressed="barLayout === 'flow'" @click="barLayout = 'flow'">ต่อกัน</button>
      </div>
      <!-- พรีวิว group: A = live per-bar preview inline · B = pop-out floating whole-song window -->
      <span class="ed-preview-grp" role="group" aria-label="พรีวิว">
        <button class="ed-chip" :class="{ act: livePreview }" :aria-pressed="livePreview" title="ตัวอย่างสด — เห็นผลแต่ละห้องระหว่างพิมพ์ (เหนือบรรทัด)" @click="livePreview = !livePreview">
          <Icon name="eye" :size="15" /> ตัวอย่างสด
        </button>
        <button v-if="!sidePaper" class="ed-chip" :class="{ act: sheetWinOpen }" :aria-pressed="sheetWinOpen" title="ดูผลทั้งเพลง — เปิดหน้าต่างลอยแผ่นเพลง แก้ไปดูไป (ลากได้ · ปิดได้)" @click="toggleSheetWin">
          <Icon name="picture-in-picture-2" :size="15" /> ดูผลทั้งเพลง
        </button>
      </span>
      <button class="ed-ico" title="ฟังท่อนนี้" aria-label="ฟังท่อนนี้" @click="playStanza"><Icon name="play" :size="16" /></button>
      <span class="ed-quick" aria-label="โครงเพลงด่วน (บรรทัดที่กำลังแก้)">
        <button class="ed-ico" :class="{ on: curLineHook }" title="ทำเครื่องหมายท่อนฮุกให้บรรทัดที่กำลังแก้" aria-label="ท่อนฮุก" @click="qHook"><Icon name="fishing-hook" :size="16" /></button>
        <button class="ed-ico" :class="{ on: curLineRepeat }" title="เล่นซ้ำบรรทัดที่กำลังแก้ ‖: :‖" aria-label="เล่นซ้ำบรรทัด" @click="qRepeat"><Icon name="repeat" :size="16" /></button>
        <!-- B086: move the active line up/down; each verse's words follow the melody line -->
        <button class="ed-ico ed-mvline" title="ย้ายบรรทัดที่กำลังแก้ขึ้น (เนื้อทุกข้อตามไปด้วย)" aria-label="ย้ายบรรทัดขึ้น" :disabled="activeLine === 0" @click="moveLineFromHeader(-1)"><span aria-hidden="true">▲</span></button>
        <button class="ed-ico ed-mvline" title="ย้ายบรรทัดที่กำลังแก้ลง (เนื้อทุกข้อตามไปด้วย)" aria-label="ย้ายบรรทัดลง" :disabled="activeLine === lines.length - 1" @click="moveLineFromHeader(1)"><span aria-hidden="true">▼</span></button>
        <button class="ed-ico" title="ทำซ้ำบรรทัดที่กำลังแก้ (วางถัดไปทันที · เนื้อทุกข้อตามไปด้วย) — ถ้าอยากวางที่ท่อนอื่น ใช้ ⋯ › คัดลอกบรรทัด" aria-label="ทำซ้ำบรรทัด" @click="qCopyLine"><Icon name="copy" :size="16" /></button>
        <button class="ed-ico danger-ic" title="ลบบรรทัดที่กำลังแก้" aria-label="ลบบรรทัด" @click="qDeleteLine"><Icon name="trash-2" :size="16" /></button>
      </span>
      <span class="ed-more-wrap">
        <button class="ed-ico" :class="{ on: lineMoreOpen }" :aria-expanded="lineMoreOpen" title="เพิ่มเติม — ชื่อบรรทัด · ต่อห้อง · ป้าย (Fine/D.C.)" aria-label="เพิ่มเติม" @click.stop="toggleLineMore"><Icon name="ellipsis" :size="16" /></button>
        <div v-if="lineMoreOpen && curLine()" class="ed-more-menu" role="menu">
          <div class="ed-more-title">บรรทัด {{ activeLine + 1 }}</div>
          <input v-model="curLine().section" class="ed-opt-input" placeholder="ชื่อบรรทัด (เว้นว่างได้)" aria-label="ชื่อกำกับบรรทัดนี้" />
          <label v-if="activeLine > 0" class="ed-opt-check"><input v-model="curLine().cont" type="checkbox" /> ⤷ ต่อห้องจากบรรทัดก่อน</label>
          <!-- B056: "จบเพลง" ยกออกไปเป็นปุ่มเห็นชัดในหัวแต่ละบรรทัด (ed-line-end) แล้ว -->
          <input v-model="curLine().label" class="ed-opt-input" placeholder="ป้าย เช่น Fine, D.C. al Fine" aria-label="ข้อความกำกับท้ายบรรทัด" />
          <!-- B101: copy this บรรทัด onto the clipboard to วาง it in another ท่อน (or a new one).
               ทำซ้ำ (header ⧉) drops a copy right here; คัดลอก moves it anywhere. -->
          <div class="ed-more-sep" role="separator"></div>
          <button class="ed-more-act" aria-label="คัดลอกบรรทัดนี้ไปวางที่ท่อนอื่น" @click="copyLineToClip(activeLine)"><Icon name="clipboard-copy" :size="14" /> คัดลอกบรรทัด (ไปวางที่ท่อนอื่น)</button>
          <!-- B091: clear just the words (all verses) OR just the notes of this line -->
          <div class="ed-more-sep" role="separator"></div>
          <button class="ed-more-act" @click="qClearLyrics"><span aria-hidden="true">🧹</span> ล้างเนื้อบรรทัดนี้ (ทุกข้อ · โน้ตอยู่)</button>
        </div>
      </span>
    </div>
    <!-- (?) legend + (i) how-to — in-context help, hidden until asked (prototype) -->
    <div v-if="showLegend" class="ed-legend no-print">
      <span><b>1–7</b> ระดับเสียง</span><span><b>5'</b> จุดบน=สูงทบ</span><span><b>.5</b> จุดล่าง=ต่ำทบ</span>
      <span><b>5_</b> ขีดใต้=เขบ็ต</span><span><b>5.</b> จุดขวา=เพิ่มครึ่ง</span><span><b>6~6</b> โค้ง=เอื้อน</span>
      <span><b>–</b> ลากเสียง</span><span><b>|</b> เส้นแบ่งห้อง</span>
    </div>
    <p v-if="showTip" class="muted no-print ed-tip">
      พิมพ์โน้ตในช่อง — <b>1 ช่อง = 1 โน้ต</b> · กด <b>Enter</b>/<b>เว้นวรรค</b> ขึ้นช่องถัดไป · <b>← →</b> เลื่อนช่อง ·
      จุด/ขีด/เครื่องหมายอื่นแตะช่องแล้วจิ้มปุ่มแถบล่าง · แต่ละห้องกด “ดูผล” เห็นแบบแผ่นเพลง ·
      เนื้อร้องพิมพ์ในกล่องใต้โน้ต หรือแผง “📝 แก้เนื้อแบบย่อหน้า” (เลือกข้อจากแถบซ้าย)
      <router-link class="pk-info" style="margin-left: 6px" :to="{ path: '/guide', hash: '#notation' }" aria-label="คู่มือโน้ตตัวเลข">เปิดคู่มือ →</router-link>
    </p>
    <!-- aria-live: announce the new order after a drag/▲▼ move (WCAG 2.5.7 · screen readers) -->
    <div class="sr-only" aria-live="polite">{{ reorderMsg }}</div>

    <!-- ===== 717 multi-lyric — lyric-SET tabs (one melody, several word sets you SWITCH).
         Picking a tab targets that set's ท่อน for editing; ＋ เพิ่มชุด makes a new set on the
         SAME melody (words empty). Ordinary songs still show "ทำนอง ๑" + ＋ so a 2nd set is
         one tap away. The shared-melody contract is stated right under the tabs. ===== -->
    <div class="eset-bar no-print">
      <!-- ONE SET (≈ the whole library): no tabs, no accordion, nothing to read past — just a
           light way in, so making a second set stays one tap away without charging every
           ordinary song for the feature (P'Aim, 26 ก.ค.). -->
      <button
        v-if="!hasManySets"
        class="eset-add-lone"
        title="เพิ่มเนื้อร้องชุดใหม่บนทำนองเดิม (โน้ตใช้ร่วมกัน)"
        @click="addLyricSet"
      >＋ เพิ่มชุดเนื้อร้อง</button>

      <!-- MORE THAN ONE SET: the strip stands OPEN. The reader folds its switcher because you
           choose a set once and then sing; here the active set is what your typing goes into, so
           it must be readable and switchable without a click (P'Aim, 26 ก.ค.). v-if, not v-show,
           on the one-set case: that song must not carry a hidden tablist a screen reader could
           still meet — the feature simply is not there for it yet. -->
      <div v-if="hasManySets" id="eset-tabs" class="eset-tabs" role="tablist" aria-label="เลือกชุดเนื้อร้อง">
        <!-- No rename affordance (26 ก.ค.): a tab reads "เนื้อร้องที่ N" from its POSITION, so a
             name the author types would be stored and never shown — an invitation to work that
             visibly does nothing. The `name` field itself is untouched in the data; it is simply
             no longer authored here. -->
        <button
          v-for="(ls, i) in setTabs"
          :key="i"
          class="eset-tab"
          :class="{ active: activeSet === i }"
          role="tab"
          :aria-selected="activeSet === i ? 'true' : 'false'"
          @click="selectSet(i)"
        >{{ ls.display }}</button>
        <button class="eset-add" title="เพิ่มเนื้อร้องชุดใหม่บนทำนองเดิม" aria-label="เพิ่มชุดเนื้อร้อง" @click="addLyricSet">＋ เพิ่มชุด</button>
        <button
          class="eset-del"
          title="ลบชุดเนื้อที่เลือกอยู่ (เนื้อชุดนี้จะหาย · ทำนองยังอยู่)"
          :aria-label="'ลบชุด ' + (setTabs[activeSet]?.display || '')"
          @click="askRemoveLyricSet(activeSet)"
        ><Icon name="trash-2" :size="14" /> ลบชุดนี้</button>
        <!-- the shared-melody contract belongs WITH the choice, so it costs nothing while the
             panel is folded and is right there the moment you pick a set to type into -->
        <p class="eset-hint">♪ โน้ต/คอร์ด = ทำนองเดียว ใช้ร่วม<b>ทุกชุด</b> · พิมพ์เนื้อ = เฉพาะ “{{ setTabs[activeSet]?.display }}”</p>
      </div>
      <!-- destructive confirm — names the set, gives a keyboard path (Enter=ลบ · Esc=ยกเลิก) -->
      <div v-if="confirmDelSet >= 0" class="eset-confirm" role="alertdialog" aria-modal="true" aria-labelledby="eset-confirm-t" @keydown.esc="cancelRemoveLyricSet" @keydown.enter.prevent="doRemoveLyricSet">
        <p id="eset-confirm-t" class="eset-confirm-t">ลบ “{{ setTabs[confirmDelSet]?.display }}” ?</p>
        <p class="eset-confirm-d">เนื้อร้องชุดนี้จะหายทั้งหมด (กู้ไม่ได้ในหน้านี้) · <b>ทำนองยังอยู่</b></p>
        <div class="eset-confirm-btns">
          <button class="secondary" @click="cancelRemoveLyricSet">ยกเลิก</button>
          <button class="eset-confirm-del" v-focus @click="doRemoveLyricSet"><Icon name="trash-2" :size="14" /> ลบชุดนี้</button>
        </div>
      </div>
      <span class="sr-only" aria-live="polite">{{ removeSetMsg }}</span>
    </div>

    <!-- ===== canvas section header for the selected ท่อน — rename + melody + reorder right
         where you edit (SX2/SX3/SX5). The note/word/beat editor below is unchanged (SX7). ===== -->
    <div v-if="lensActive" class="cshead no-print" :class="{ 'cs-open': csOpen }" :style="csheadStyle">
      <span class="grip" aria-hidden="true"><Icon name="grip-vertical" :size="16" /></span>
      <span class="cs-num">{{ lensChoice + 1 }}</span>
      <input
        v-if="editingLabelId === lensChoice && editingLabelWhere === 'canvas'"
        v-model="lensRow.label"
        v-focus
        class="cs-name-inp"
        aria-label="แก้ชื่อท่อน"
        @keydown.enter.prevent="commitRename"
        @keydown.esc.prevent="cancelRename"
        @blur="commitRename"
      />
      <span
        v-else
        class="cs-name"
        role="button"
        tabindex="0"
        title="คลิกเพื่อแก้ชื่อท่อน"
        @click="startRename(lensChoice, 'canvas')"
        @keydown.enter.prevent="startRename(lensChoice, 'canvas')"
      >{{ rowLabel(lensRow, lensChoice) }}</span>
      <!-- ใบ#114 — phone only (ใบ#118: every screen under 1024px; hidden from 1024px up): opens the rest of this ท่อน's settings -->
      <button
        type="button"
        class="cs-moretgl"
        :class="{ on: csOpen }"
        :aria-expanded="csOpen"
        aria-controls="cs-more"
        aria-label="ตั้งค่าท่อนนี้"
        :title="csOpen ? 'ซ่อนตั้งค่าท่อนนี้' : 'ตั้งค่าท่อนนี้ — ทำนอง จังหวะ คีย์ ร้องรับทุกข้อ ลบท่อน'"
        @click="toggleCsMore"
      ><Icon name="sliders-horizontal" :size="16" /><Icon name="chevron-down" :size="14" class="cs-chev" /></button>
      <!-- the ท่อน's settings: in the row on a wide screen (display: contents), behind the toggle on a phone -->
      <div id="cs-more" class="cs-more">
      <ComboSelect
        class="cs-mel"
        :model-value="lensRow.stanza"
        :options="stanzaIdOptions"
        aria-label="เลือกทำนองของท่อนนี้ (ตัวเลือกโชว์พรีวิวโน้ต)"
        width="150px"
        @update:model-value="setRowStanza($event)"
      />
      <!-- ใบ#94: which ท่อน share this melody (ผูก) + แยกทำนอง, beside the melody picker -->
      <span class="cs-mel-acts">
        <span v-if="linkedRows(lensChoice).length" class="cs-linked"><Icon name="link" :size="12" /> ผูกกับท่อน {{ linkedText(lensChoice) }}</span>
        <button
          v-if="linkedRows(lensChoice).length"
          class="cs-act"
          :title="'ท่อนนี้ผูกทำนองกับท่อน ' + linkedText(lensChoice) + ' — แยกออกมาเป็นทำนองของตัวเอง โน้ตเหมือนเดิม แก้ได้โดยท่อนอื่นไม่เปลี่ยน'"
          aria-label="แยกทำนองของท่อนนี้"
          @click="unlinkRow(lensChoice)"
        ><Icon name="unlink" :size="14" /> แยกทำนอง</button>
      </span>
      <!-- ใบ v3/pleng#96 — this MELODY's own meter (shared by every ท่อน on it); ตามเพลง = the song's -->
      <label class="cs-key" :title="'จังหวะของทำนอง ' + lensRow.stanza + ' — ทุกท่อนที่ใช้ทำนองนี้ใช้จังหวะเดียวกัน'">จังหวะ
        <ComboSelect
          :model-value="stanzas[activeStanza]?.timeSignature || ''"
          :options="stanzaTsOptions"
          allow-custom
          aria-label="จังหวะของทำนองนี้"
          width="120px"
          @update:model-value="setStanzaTs($event)"
        />
      </label>
      <label class="cs-key">คีย์
        <ComboSelect
          :model-value="lensRow.key"
          :options="rowKeyOptions"
          aria-label="เปลี่ยนคีย์ท่อนนี้"
          width="94px"
          @update:model-value="lensRow.key = $event"
        />
      </label>
      <!-- B102 — "ร้องรับทุกข้อ": mark this ท่อน as the refrain sung after every verse. Writes
           the strophic directive; the sheet still shows it once, playback repeats it. -->
      <label class="cs-refrain" title="ให้ฝึกร้องเล่นท่อนนี้ (ท่อนรับ) ซ้ำหลังทุกข้อ — แผ่นเพลงยังโชว์ครั้งเดียว">
        <input
          type="checkbox"
          :checked="!!lensRow.afterEachVerse"
          aria-label="ร้องรับทุกข้อ"
          @change="toggleAfterEachVerse(lensChoice, $event.target.checked)"
        /> ร้องรับทุกข้อ
      </label>
      </div>
      <span class="cs-grow"></span>
      <span class="updown">
        <button aria-label="ย้ายท่อนขึ้น" :disabled="!canMoveRow(lensChoice, -1)" @click="moveRow(lensChoice, -1)">▲</button>
        <button aria-label="ย้ายท่อนลง" :disabled="!canMoveRow(lensChoice, 1)" @click="moveRow(lensChoice, 1)">▼</button>
      </span>
      <button v-if="arrangement.length > 1" class="cs-del" title="ลบท่อนนี้" aria-label="ลบท่อนนี้" @click="removeRow(lensChoice)"><Icon name="trash-2" :size="15" /></button>
    </div>

    <!-- ใบ v1#158 — ไทย · English · 中文: which languages' word boxes to show (the one choice shared with
         แผ่นเพลง and ฝึกร้อง) + "+ English" / "+ 中文" to start a language this song does not have yet -->
    <div v-if="lensActive" class="ed-langs no-print">
      <LangToggle :has="edLangHas" :marks="edLangMarks" editor @add="addLang" />
      <span v-if="edAltLangs.length" class="ed-lang-checks">
        <label v-for="l in edAltLangs" :key="l" class="ed-lang-check" :data-verify-lang="l">
          <input type="checkbox" :checked="!!langVerified[l]" @change="setLangVerified(l, $event.target.checked)" />
          {{ langName(l) }} ตรวจแล้ว
        </label>
      </span>
    </div>
    <p v-if="lensActive" class="muted no-print" style="margin: 0 0 8px">
      พิมพ์คำร้องในช่องใต้โน้ต · ช่องสีแดง = ยังไม่ได้ใส่คำ · ช่องเส้นประ = โน้ตลากเสียง (เว้นว่างได้ หรือใส่ “-”)
    </p>

    <!-- B101: clipboard tray — appears only while a บรรทัด/ห้อง is on the clipboard, so the
         normal editor stays clean. Tells you what is held + how to place it, and (for a line)
         the one-tap "วางเป็นท่อนใหม่". The inline "วาง…" buttons live down at each ＋ zone. -->
    <div v-if="clip" class="ed-clip no-print" role="status" aria-live="polite">
      <span class="ed-clip-what">
        <Icon name="clipboard-copy" :size="15" />
        คัดลอกไว้: <b>{{ clip.kind === 'line' ? 'บรรทัด' : 'ห้อง' }}</b>
        <span class="muted">({{ clip.from }})</span>
      </span>
      <span class="ed-clip-hint">— เปิดท่อนที่ต้องการ แล้วกด “วาง{{ clip.kind === 'line' ? 'บรรทัด' : 'ห้อง' }}” (วางในทำนองเดิม เนื้อมาด้วย · ทำนองอื่น ช่องเนื้อว่างไว้)</span>
      <button v-if="clip.kind === 'line'" class="ed-clip-new" title="สร้างท่อน (ทำนอง) ใหม่ แล้ววางบรรทัดนี้เป็นบรรทัดแรก" @click="pasteLineAsStanza">
        <Icon name="plus" :size="13" /> วางเป็นท่อนใหม่
      </button>
      <button class="ed-clip-x" aria-label="ยกเลิกการคัดลอก" title="ยกเลิกการคัดลอก" @click="clearClip">✕ ยกเลิก</button>
    </div>

    <!-- line editor (edits the ACTIVE stanza) — clean strip like the wireframe: the
         busy per-line / per-bar controls are tucked behind ⋯ so the notes read first,
         but every one of them is still here (revealed on tap, never removed) -->
    <div
      v-for="(line, li) in lines"
      :key="`${activeStanzaId}-${li}`"
      class="ed-line"
      :class="{ 'line-active': li === activeLine }"
      @focusin="editorFocusIn($event, li)"
    >
      <div class="ed-line-head no-print">
        <strong class="ed-line-no">บรรทัด {{ li + 1 }}</strong>
        <span v-if="line.section" class="ed-line-tag">{{ line.section }}</span>
        <span v-if="line.marker" class="ed-line-tag">*** ฮุก</span>
        <span v-if="line.cont" class="ed-line-tag">⤷ ต่อห้อง</span>
        <span v-if="line.label" class="ed-line-tag">{{ line.label }}</span>
        <span class="ed-line-actions">
          <!-- ใบ v3/pleng#159 — change the melody's meter from this line on (book: "3/4" at a line start).
               Line 1 uses the melody's own meter, set on the ท่อน header. -->
          <label v-if="li > 0" class="ed-line-ts" :class="{ on: !!line.meter }" title="เปลี่ยนจังหวะตั้งแต่บรรทัดนี้ — ทุกท่อนที่ใช้ทำนองนี้เปลี่ยนตาม">จังหวะ
            <ComboSelect
              :model-value="line.meter || ''"
              :options="lineTsOptions(li)"
              allow-custom
              :aria-label="`จังหวะตั้งแต่บรรทัด ${li + 1}`"
              width="112px"
              @update:model-value="setLineTs(li, $event)"
            />
          </label>
          <!-- B056: "จบเพลง" — ปุ่มเห็นชัดต่อบรรทัด (ยกออกจาก ⋯) · เปิด = เส้นจบเพลง (final
               barline) สำหรับเพลงที่ไม่มีย้อนซ้ำ · ไม่ผูก repeat/volta -->
          <button
            class="ed-line-end"
            :class="{ on: line.end }"
            :aria-pressed="line.end"
            title="จบเพลง — ทำเส้นจบเพลง (สำหรับเพลงที่ไม่มีย้อนซ้ำ)"
            aria-label="ทำเครื่องหมายจบเพลงที่บรรทัดนี้"
            @click="line.end = !line.end"
          >‖ จบเพลง</button>
          <button class="ed-mini" title="ฟังบรรทัดนี้" aria-label="ฟังบรรทัดนี้" @click="playLine(li)"><Icon name="play" :size="14" /></button>
          <!-- ใบ v3/pleng#120 — phone / small tablet only (CSS, ≤ 760px): ▲▼ for THIS บรรทัด, right on
               its head. There the edit header (with its ▲▼) is not pinned and a บรรทัด is ~1,500px
               tall, so after one move the page went to the moved line and the header's ▲ was far
               off-screen. Here the line stays under the finger: tap ▲ again to keep moving it. -->
          <button
            class="ed-mini ed-line-mv"
            :data-mvdir="-1"
            title="ย้ายบรรทัดนี้ขึ้น (เนื้อทุกข้อตามไปด้วย)"
            :aria-label="`ย้ายบรรทัด ${li + 1} ขึ้น`"
            :disabled="li === 0"
            @click="moveLineHere(li, -1, $event)"
          ><span aria-hidden="true">▲</span></button>
          <button
            class="ed-mini ed-line-mv"
            :data-mvdir="1"
            title="ย้ายบรรทัดนี้ลง (เนื้อทุกข้อตามไปด้วย)"
            :aria-label="`ย้ายบรรทัด ${li + 1} ลง`"
            :disabled="li === lines.length - 1"
            @click="moveLineHere(li, 1, $event)"
          ><span aria-hidden="true">▼</span></button>
        </span>
      </div>
      <!-- A (editor-preview-refine): the live jianpu preview now sits IN PLACE — a small
           read-only render above each ห้อง's own edit boxes (see .ed-bar-live inside the strip),
           not one shared strip on the line head. So editing a bar shows that bar's render right
           above it, in real time, in both layouts. Toggle off via "ตัวอย่างสด". -->
      <!-- line structure (ชื่อ · ฮุก · ต่อห้อง · จบเพลง · ป้าย · สำเนา · ลบ) now lives in the
           header quick-struct + ⋯, acting on the focused line — US E3 "all structure is
           line-level in the header; a bar keeps only ▶ + ดูผล". The tags above echo state. -->
      <!-- the strip: bars flow left→right with a drawn barline between them. This IS the
           read+edit surface — note boxes (ripple) with a lyric box under each note (ripple),
           aligned in one column, chords on top. No separate sheet preview (would duplicate
           this and overflow the screen). -->
      <div class="ed-strip" :class="'lay-' + barLayout" :data-li="li">
        <!-- B118: a tie/slur that runs from one ห้อง into the next is drawn HERE, at strip
             level, because each ห้อง renders as its own mini-SongSheet and none of them can
             span a barline on its own — without this the curve broke into two stubs
             (พี่เปา: "เส้น slur โค้งไม่ต่อเนื่องกัน"). Arcs INSIDE one ห้อง are untouched:
             that bar's own SongSheet still draws them (B062/B076). -->
        <svg
          v-if="edArcs[li]"
          class="ed-arc-layer no-print"
          :viewBox="`0 0 ${edArcs[li].w} ${edArcs[li].h}`"
          :width="edArcs[li].w"
          :height="edArcs[li].h"
          preserveAspectRatio="none"
          aria-hidden="true"
          focusable="false"
        >
          <path v-for="a in edArcs[li].paths" :key="a.key" :d="a.d" />
        </svg>
        <template v-for="(bar, bi) in line.bars" :key="bi">
          <span v-if="bi > 0" class="ed-barline" aria-hidden="true"></span>
          <div
            class="ed-bar"
            :class="{ 'bar-playing': playingBar === `${li}-${bi}` }"
            :data-bar="`${li}-${bi}`"
          >
            <!-- A (editor-preview-refine): live jianpu preview of THIS ห้อง, in place right above
                 its edit boxes — the same render the sheet draws, updating as you type. Read-only;
                 the boxes below stay the edit surface. Hidden when the bar is empty or already
                 flipped to full ดูผล (which replaces the grid). barContent keeps section/hook on the
                 first bar only, so the head shows once per line (B051). -->
            <div v-if="livePreview && !barShown(li, bi) && barHasNotes(li, bi)" class="ed-bar-live no-print" aria-label="ตัวอย่างโน้ตห้องนี้ (อ่านอย่างเดียว)">
              <SongSheet :content="barContent(li, bi)" mode="full" chord-system="letter" :display-key="opts.key" />
            </div>
            <!-- one column per note: chord on top, note box, then the syllable box
                 directly under its note (edit everything here — no duplicate preview).
                 ใบ v3/pleng#119: NoteBoxes draws the columns; the chord goes in its #above slot and
                 the word in #below, so a long ท่อน that wraps (big Aa · narrow phone) keeps each
                 chord · note · word together and lined up instead of scrolling sideways. -->
            <div v-if="!barShown(li, bi)" class="seg-strip">
              <div v-for="(seg, si) in bar.segments" :key="si" class="seg-col">
                <NoteBoxes
                  :model-value="seg.note"
                  :hold-labels="noteHoldLabels(li, bi, si)"
                  @note-edit="onNoteEdit"
                  @update:model-value="setSegNote(bar, si, $event)"
                  @note-active="onNoteActive(li, bi, si, $event)"
                  @note-inactive="onNoteInactive"
                >
                  <template #above="{ index, add }">
                    <span v-if="!add && index < noteBoxCount(seg.note)" class="chord-cell">
                      <ComboSelect
                        v-if="chordEditing(li, bi, si, index)"
                        :model-value="index === 0 ? seg.chord : ''"
                        :options="index === 0 ? chordPickOpts : chordOpts"
                        allow-custom
                        :validate="isValidChord"
                        :normalize="normalizeChordText"
                        :error-for="chordErrorText"
                        placeholder="คอร์ด (พิมพ์เองได้ เช่น F#m7b5, G/B)"
                        aria-label="เลือกหรือพิมพ์คอร์ด"
                        width="120px"
                        class="chord-pick"
                        autofocus
                        @update:model-value="applyChordAt(bar, si, index, $event)"
                      />
                      <button
                        v-else
                        class="chord-btn"
                        :class="index === 0 && seg.chord ? 'chord-set' : 'chord-add'"
                        :aria-label="index === 0 ? 'คอร์ดของช่วงนี้' : 'ใส่คอร์ดที่โน้ตนี้'"
                        @click="openChord(li, bi, si, index)"
                      >{{ index === 0 && seg.chord ? seg.chord : '+' }}</button>
                    </span>
                    <span v-else class="chord-cell chord-gap" aria-hidden="true"></span>
                  </template>
                  <template v-if="lensActive" #below="{ index }">
                    <template v-if="edShowTh">
                    <span v-for="cell in [sylCells(li, bi, si, seg.note)[index]]" :key="index" class="syl-slot">
                      <template v-if="cell && cell.slot !== null">
                        <span v-if="focusedSlot === cell.slot && focusedLang === 'th'" class="slot-tools">
                          <button class="secondary slot-btn" aria-label="ดึงคำมาซ้าย (ลบช่องนี้)" title="ดึงคำมาซ้าย (ลบช่องนี้)" @mousedown.prevent @click="pullSlot(cell.slot)">◀</button>
                          <button class="secondary slot-btn" aria-label="ดันคำไปขวา (แทรกช่องว่าง)" title="ดันคำไปขวา (แทรกช่องว่าง)" @mousedown.prevent @click="pushSlot(cell.slot)">▶</button>
                        </span>
                        <input
                          class="syl-box"
                          :class="{ 'syl-empty': !cell.held && !sylAt(lensRow, cell.slot), 'syl-held': cell.held }"
                          :value="sylAt(lensRow, cell.slot)"
                          :data-slot="cell.slot"
                          :placeholder="cell.held ? '-' : ''"
                          :aria-label="cell.held ? `โน้ตลากเสียง ช่องที่ ${cell.slot + 1} (เว้นว่างได้)` : `พยางค์ที่ ${cell.slot + 1}`"
                          @focus="onThaiSylFocus(cell.slot)"
                          @blur="focusedSlot = -1"
                          @keydown="onSylKey($event, cell.slot)"
                          @input="onThaiSylInput(cell.slot, $event.target.value)"
                        />
                        <!-- ใบ#178 รอบ 4 — หมายเหตุของคำ: a * typed in this word opens a small box right here -->
                        <div
                          v-if="notePopSlot === cell.slot && slotMarks(lensRow, cell.slot).length"
                          class="syl-note-pop"
                          :style="notePopShift ? { transform: `translateX(${notePopShift}px)` } : null"
                          role="group"
                          :aria-label="`หมายเหตุของคำ ${sylAt(lensRow, cell.slot).replace(/\*/g, '')}`"
                          @keydown.esc="notePopSlot = -1"
                        >
                          <div v-for="m in slotMarks(lensRow, cell.slot)" :key="m.k" class="syl-note-row">
                            <span class="syl-note-title"><b>{{ m.sup }}</b> หมายเหตุของคำ “{{ sylAt(lensRow, cell.slot).replace(/\*/g, '') }}”</span>
                            <textarea
                              class="syl-note-text"
                              rows="2"
                              :value="noteOf(lensRow, m.k)"
                              placeholder="พิมพ์คำอธิบาย ขึ้นท้ายเพลงพร้อมเลขเดียวกัน"
                              aria-label="คำอธิบายของคำนี้"
                              @input="setNote(lensRow, m.k, $event.target.value)"
                            ></textarea>
                            <span class="syl-note-acts">
                              <button type="button" class="secondary tiny" @click="removeStar(lensRow, cell.slot, m.k)">ลบดาวและหมายเหตุ</button>
                              <button type="button" class="secondary tiny" @click="notePopSlot = -1">ปิด</button>
                            </span>
                          </div>
                        </div>
                      </template>
                      <span v-else class="syl-spacer" aria-hidden="true"></span>
                    </span>
                    </template>
                    <!-- ใบ v1#158 — one more word box per other language, under the same note. ◀ ▶ on a box move
                         THAT language's words only; the Thai and every other language stay where they are. -->
                    <template v-for="l in edAltLangs" :key="'lang-' + l">
                      <span v-for="cell in [sylCells(li, bi, si, seg.note)[index]]" :key="l + '-' + index" class="syl-slot syl-slot-lang">
                        <template v-if="cell && cell.slot !== null">
                          <span v-if="focusedSlot === cell.slot && focusedLang === l" class="slot-tools">
                            <button class="secondary slot-btn" :aria-label="`ดึงคำ ${langName(l)} มาซ้าย (ลบช่องนี้)`" :title="`ดึงคำ ${langName(l)} มาซ้าย (ลบช่องนี้)`" @mousedown.prevent @click="pullSlot(cell.slot, l)">◀</button>
                            <button class="secondary slot-btn" :aria-label="`ดันคำ ${langName(l)} ไปขวา (แทรกช่องว่าง)`" :title="`ดันคำ ${langName(l)} ไปขวา (แทรกช่องว่าง)`" @mousedown.prevent @click="pushSlot(cell.slot, l)">▶</button>
                          </span>
                          <input
                            class="syl-box syl-lang"
                            :class="{ 'syl-empty': !cell.held && !sylAt(lensRow, cell.slot, l), 'syl-held': cell.held }"
                            :value="sylAt(lensRow, cell.slot, l)"
                            :data-lslot="cell.slot"
                            :data-lang="l"
                            :lang="l"
                            :placeholder="cell.held ? '-' : (l === 'zh' ? '中' : 'EN')"
                            :aria-label="cell.held ? `${langName(l)} โน้ตลากเสียง ช่องที่ ${cell.slot + 1} (เว้นว่างได้)` : `${langName(l)} พยางค์ที่ ${cell.slot + 1}`"
                            @focus="focusedSlot = cell.slot; focusedLang = l"
                            @blur="focusedSlot = -1"
                            @keydown="onSylKey($event, cell.slot, l)"
                            @input="setSyl(lensRow, cell.slot, $event.target.value, l)"
                          />
                        </template>
                        <span v-else class="syl-spacer" aria-hidden="true"></span>
                      </span>
                    </template>
                  </template>
                </NoteBoxes>
                <!-- B098: NOTE-level tools (this ตัวโน้ต only) — คัดลอกโน้ต + ลบโน้ต. The bar-
                     level twins (คัดลอกห้อง/ลบห้อง) live in the bar foot below, so it is clear
                     which control acts on one note vs the whole ห้อง. -->
                <span class="seg-tools">
                  <button class="secondary tiny seg-copy" title="คัดลอกโน้ตนี้ (เพิ่มถัดจากนี้)" aria-label="คัดลอกโน้ตนี้" @click="duplicateSegment(bar, si)"><Icon name="copy" :size="13" /></button>
                  <button class="secondary tiny seg-del" title="ลบโน้ตนี้ (ห้องยังอยู่)" aria-label="ลบโน้ตนี้" @click="removeSegment(bar, si)">✕</button>
                </span>
              </div>
            </div>
            <!-- ดูผล: the same bar drawn clean (jianpu render) — REPLACES the edit grid, not
                 stacked. Words come from the lens verse so it matches the singer's sheet. -->
            <div v-else class="ed-bar-render" @click="toggleBarShown(li, bi)" title="แตะเพื่อกลับไปแก้">
              <SongSheet :content="barContent(li, bi)" mode="full" chord-system="letter" :display-key="opts.key" />
            </div>
            <!-- bar foot: beat status + repeat/volta marks + ▶ฟัง + ดูผล + ⋯ tools popover -->
            <div class="ed-bar-foot no-print">
              <span class="ed-bar-status" :class="{ bad: !barStatus(li, bi).ok }">
                <template v-if="barStatus(li, bi).text">{{ barStatus(li, bi).text }} {{ barStatus(li, bi).ok ? '✓' : '❌' }}</template>
                <template v-else>ห้อง {{ bi + 1 }}</template>
              </span>
              <!-- B055: a short bar can be a ห้องยก (pickup) whose beats finish in another
                   partial bar — offer the one-tap toggle right where the ❌ shows -->
              <button
                v-if="barStatus(li, bi).short"
                class="ed-bar-pickup"
                title="ห้องต่อกัน — จังหวะไม่เต็ม แต่นับรวมกับห้องที่ต่อกัน เช่น เริ่มกลางห้อง"
                aria-label="ทำเครื่องหมายห้องต่อกัน (จังหวะข้ามห้อง)"
                @click="bar.pickup = true"
              >↻ ห้องต่อกัน</button>
              <button
                v-else-if="bar.pickup"
                class="ed-bar-pickup on"
                title="ห้องต่อกัน (นับรวมจังหวะกับห้องที่ต่อกัน) — แตะเพื่อยกเลิก"
                aria-label="ยกเลิกห้องต่อกัน"
                @click="bar.pickup = false"
              >↻ ห้องต่อกัน</button>
              <span v-if="bar.repeatStart" class="ed-bar-mark" title="เริ่มเล่นซ้ำ">‖:</span>
              <span v-if="bar.repeatEnd" class="ed-bar-mark" title="วนกลับ">:‖</span>
              <span v-if="bar.volta" class="ed-bar-mark" :title="bar.volta === 1 ? 'ห้องจบรอบแรก' : 'ห้องจบรอบสอง'">{{ bar.volta }}.</span>
              <span class="ed-bar-acts">
                <button class="ed-mini" title="ฟังห้องนี้" aria-label="ฟังห้องนี้" @click="playBar(li, bi)"><Icon name="play" :size="14" /></button>
                <button class="ed-mini" :class="{ on: barShown(li, bi) }" :aria-pressed="barShown(li, bi)" title="ดูผล — สลับ แก้ ⇄ แผ่นเพลง (ห้องนี้)" aria-label="ดูผลห้องนี้" @click="toggleBarShown(li, bi)"><Icon name="music" :size="14" /></button>
                <!-- B092: bar move/copy/delete surfaced out of the ⋯ popover — one tap, no menu.
                     Icon-only + compact. Responsive-split: ← → stay surfaced on every screen;
                     ⧉สำเนา/✕ลบ are surfaced on tablet/desktop but fold back into ⋯ on a phone
                     (≤480) so the bar foot stays one row (ui-standards no-crowd). -->
                <button class="ed-mini ed-bar-mv" title="ย้ายห้องไปทางซ้าย" aria-label="ย้ายห้องไปทางซ้าย (สุดขอบ = ไปบรรทัดก่อน)" :data-mvbar="li + '-' + bi" :disabled="bi === 0 && li === 0" @click="moveBar(li, bi, -1)"><span aria-hidden="true">←</span></button>
                <button class="ed-mini ed-bar-mv" title="ย้ายห้องไปทางขวา" aria-label="ย้ายห้องไปทางขวา (สุดขอบ = ไปบรรทัดถัดไป)" :data-mvbar="li + '-' + bi" :disabled="bi === line.bars.length - 1 && li === lines.length - 1" @click="moveBar(li, bi, 1)"><span aria-hidden="true">→</span></button>
                <button class="ed-mini bar-act-wide" title="ทำซ้ำทั้งห้องนี้ (วางเป็นห้องถัดไปทันที) — ถ้าอยากวางที่ท่อนอื่น ใช้ ⋯ › คัดลอกห้อง" aria-label="ทำซ้ำห้องนี้เป็นห้องถัดไป" @click="duplicateBar(line, bi)"><Icon name="copy" :size="14" /></button>
                <button class="ed-mini danger-ic bar-act-wide" title="ลบทั้งห้องนี้ (ทุกโน้ตในห้อง)" aria-label="ลบห้องนี้" @click="removeBar(line, bi)"><Icon name="trash-2" :size="14" /></button>
              </span>
              <span class="ed-bar-more-wrap">
                <button
                  class="ed-mini"
                  :class="{ on: barMenuOpen === `${li}-${bi}` }"
                  :aria-expanded="barMenuOpen === `${li}-${bi}`"
                  aria-label="เครื่องมือห้องนี้ (ห้องต่อกัน · เล่นซ้ำ · วนกลับ · ห้องจบ)"
                  title="เครื่องมือห้อง"
                  @click.stop="toggleBarMenu(li, bi)"
                >⋯</button>
                <div v-if="barMenuOpen === `${li}-${bi}`" class="ed-bar-menu" role="menu">
                  <!-- B101: copy this ห้อง onto the clipboard to วาง it in another ท่อน/บรรทัด.
                       Distinct from ทำซ้ำ (below/foot) which drops a copy right here. -->
                  <div class="ed-bar-menu-row">
                    <button class="secondary tiny" aria-label="คัดลอกห้องนี้ไปวางที่ท่อนหรือบรรทัดอื่น" title="คัดลอกไปวางที่อื่น (ท่อน/บรรทัดไหนก็ได้)" @click="copyBarToClip(li, bi)"><Icon name="clipboard-copy" :size="13" /> คัดลอกห้อง (ไปวางที่อื่น)</button>
                  </div>
                  <!-- B092 responsive-split: on a phone (≤480) ทำซ้ำ/ลบ live here instead of the
                       foot (hidden on tablet/desktop where they're surfaced) -->
                  <div class="ed-bar-menu-row bar-menu-narrow">
                    <button class="secondary tiny" aria-label="ทำซ้ำห้องนี้ วางถัดไปทันที" @click="duplicateBar(line, bi)">⧉ ทำซ้ำห้อง</button>
                    <button class="danger tiny" aria-label="ลบห้องนี้" @click="removeBar(line, bi)">✕ ลบห้อง</button>
                  </div>
                  <label class="ed-bar-menu-check" title="จังหวะไม่เต็ม แต่นับรวมกับห้องที่ต่อกัน เช่น เริ่มกลางห้อง"><input v-model="bar.pickup" type="checkbox" /> ↻ ห้องต่อกัน (จังหวะไม่เต็ม — นับรวมกับห้องที่ต่อกัน)</label>
                  <label class="ed-bar-menu-check"><input v-model="bar.repeatStart" type="checkbox" /> ‖: เริ่มเล่นซ้ำ</label>
                  <label class="ed-bar-menu-check"><input v-model="bar.repeatEnd" type="checkbox" /> :‖ วนกลับ</label>
                  <label class="ed-bar-menu-check">ห้องจบ:
                    <select v-model.number="bar.volta">
                      <option :value="0">— ไม่ใช่ —</option>
                      <option :value="1">รอบแรก (จบ 1)</option>
                      <option :value="2">รอบสอง (จบ 2)</option>
                    </select>
                  </label>
                </div>
              </span>
            </div>
          </div>
        </template>
        <button class="ed-addbar" title="เพิ่มห้อง" aria-label="เพิ่มห้อง" @click="addBar(line, li)"><Icon name="plus" :size="14" /> ห้อง</button>
        <!-- B101: paste the copied ห้อง at the end of THIS บรรทัด — only shown when a ห้อง is
             on the clipboard, in whichever ท่อน you're on (แล้วเลื่อน ← → จัดตำแหน่งได้) -->
        <button v-if="clip && clip.kind === 'bar'" class="ed-addbar ed-paste" title="วางห้องที่คัดลอกไว้ ต่อท้ายบรรทัดนี้" aria-label="วางห้องที่นี่" @click="pasteBarAt(li)"><Icon name="clipboard-paste" :size="14" /> วางห้อง</button>
      </div>
    </div>
    <!-- live word-count for the ข้อ being shown under the notes (like the wireframe) -->
    <div v-if="lensActive" class="ed-count no-print" :class="{ bad: !rowStatus(lensRow).ok }">
      {{ rowStatus(lensRow).ok ? '✓' : '⚠' }} {{ rowStatus(lensRow).got }}/{{ rowStatus(lensRow).need }} คำ
      {{ rowStatus(lensRow).ok ? '· ลงพอดี' : '· ยังไม่ครบ' }}
    </div>
    <span class="ed-addline-row">
      <button class="ed-addline" @click="addLine"><Icon name="plus" :size="14" /> เพิ่มบรรทัด</button>
      <!-- B101: paste the copied บรรทัด at the end of THIS ท่อน — only when a บรรทัด is copied -->
      <button v-if="clip && clip.kind === 'line'" class="ed-addline ed-paste" title="วางบรรทัดที่คัดลอกไว้ ต่อท้ายท่อนนี้" aria-label="วางบรรทัดที่นี่" @click="pasteLineHere"><Icon name="clipboard-paste" :size="14" /> วางบรรทัด</button>
    </span>

    <!-- overflow: syllables typed past the last note — shown as note-less boxes so an
         over-count is visible and fixable, never silently dropped -->
    <div v-if="edShowTh && overflowSlots.length" class="card overflow-strip no-print">
      <strong style="color: var(--red)">⚠ เกินโน้ต {{ overflowSlots.length }} พยางค์ — ไม่มีโน้ตรองรับ (ดึงกลับ ◀ หรือลบทิ้ง)</strong>
      <div class="syl-boxes" style="margin-top: 8px; flex-wrap: wrap">
        <span v-for="i in overflowSlots" :key="i" class="syl-slot">
          <span v-if="focusedSlot === i && focusedLang === 'th'" class="slot-tools">
            <button class="secondary slot-btn" aria-label="ดึงคำมาซ้าย (ลบช่องนี้)" @mousedown.prevent @click="pullSlot(i)">◀</button>
            <button class="secondary slot-btn" aria-label="ดันคำไปขวา (แทรกช่องว่าง)" @mousedown.prevent @click="pushSlot(i)">▶</button>
          </span>
          <input
            class="syl-box syl-overflow"
            :data-slot="i"
            :value="sylAt(lensRow, i)"
            :aria-label="`พยางค์เกินที่ ${i + 1}`"
            @focus="focusedSlot = i; focusedLang = 'th'"
            @blur="focusedSlot = -1"
            @keydown="onSylKey($event, i)"
            @input="setSyl(lensRow, i, $event.target.value)"
          />
        </span>
      </div>
    </div>
    <!-- ใบ v1#158 — the same strip for another language's words past the last note -->
    <div v-for="(xs, l) in altOverflow" :key="'ovf-' + l" class="card overflow-strip no-print" :data-overflow-lang="l">
      <strong style="color: var(--red)">⚠ {{ langName(l) }} เกินโน้ต {{ xs.length }} พยางค์ — ไม่มีโน้ตรองรับ (ดึงกลับ ◀ หรือลบทิ้ง)</strong>
      <div class="syl-boxes" style="margin-top: 8px; flex-wrap: wrap">
        <span v-for="i in xs" :key="i" class="syl-slot">
          <span v-if="focusedSlot === i && focusedLang === l" class="slot-tools">
            <button class="secondary slot-btn" aria-label="ดึงคำมาซ้าย (ลบช่องนี้)" @mousedown.prevent @click="pullSlot(i, l)">◀</button>
            <button class="secondary slot-btn" aria-label="ดันคำไปขวา (แทรกช่องว่าง)" @mousedown.prevent @click="pushSlot(i, l)">▶</button>
          </span>
          <input
            class="syl-box syl-overflow syl-lang"
            :data-lslot="i"
            :data-lang="l"
            :lang="l"
            :value="sylAt(lensRow, i, l)"
            :aria-label="`${langName(l)} พยางค์เกินที่ ${i + 1}`"
            @focus="focusedSlot = i; focusedLang = l"
            @blur="focusedSlot = -1"
            @keydown="onSylKey($event, i, l)"
            @input="setSyl(lensRow, i, $event.target.value, l)"
          />
        </span>
      </div>
    </div>

    <!-- paragraph editor for the chosen ข้อ (collapsible) — edit lyrics as free text -->
    <div v-if="lensActive" class="card no-print" style="margin-top: 10px">
      <div class="para-head">
        <button class="secondary" @click="paraOpen = !paraOpen">
          📝 แก้เนื้อแบบย่อหน้า (ข้อที่เลือก) {{ paraOpen ? '▲' : '▼' }}
        </button>
        <!-- ใบ#94: ทำซ้ำเนื้อ — one tap: a new ท่อน right below with these words on the SAME melody -->
        <button class="secondary para-act" title="ทำซ้ำเนื้อท่อนนี้ — ได้ท่อนใหม่ต่อท้าย เนื้อเหมือนกัน ใช้ทำนองร่วมกัน" aria-label="ทำซ้ำเนื้อท่อนนี้" @click="duplicateWords(lensChoice)"><Icon name="copy" :size="14" /> ทำซ้ำเนื้อ</button>
      </div>
      <div v-if="paraOpen" style="margin-top: 8px">
        <p class="muted" style="margin: 0 0 6px">เว้นวรรค = พยางค์ใหม่ · "-" = ต่อคำเดิม · แก้ตรงนี้แล้วกล่องใต้โน้ตขยับตาม</p>
        <template v-if="edShowTh">
        <span v-if="edAltLangs.length" class="para-lang">ไทย</span>
        <textarea
          :value="paraValue(lensRow)"
          rows="4"
          class="arr-lyric"
          aria-label="เนื้อร้องแบบย่อหน้า"
          @focus="paraFocus(lensRow)"
          @input="paraInput(lensRow, $event.target.value)"
          @blur="paraBlur()"
        ></textarea>
        <!-- MP3: split a pasted/imported lyric blob into syllables that land on the melody's
             notes, then fine-tune with the ◀▶ tools under each note -->
        <div class="para-tools">
          <button class="secondary auto-syl" aria-label="แยกพยางค์อัตโนมัติ" @click="autoSyllable">
            <span aria-hidden="true">✂</span> แยกพยางค์อัตโนมัติ
          </button>
          <span class="muted para-tools-hint">แตกเนื้อที่วางมาเป็นก้อน → ช่องพยางค์ (คร่าว ๆ · ปรับต่อด้วย ◀▶)</span>
        </div>
        </template>
        <!-- ใบ v1#158 — the same box for each other language shown (writing here never changes the Thai) -->
        <template v-for="l in edAltLangs" :key="'para-' + l">
          <span class="para-lang" :lang="l">{{ langName(l) }}</span>
          <textarea
            :value="paraValue(lensRow, l)"
            rows="4"
            class="arr-lyric"
            :lang="l"
            :data-para-lang="l"
            :aria-label="`เนื้อร้อง ${langName(l)} แบบย่อหน้า`"
            @focus="paraFocus(lensRow, l)"
            @input="paraInput(lensRow, $event.target.value, l)"
            @blur="paraBlur(l)"
          ></textarea>
        </template>
        <span class="sr-only" aria-live="polite">{{ syllableMsg }}</span>
      </div>
    </div>

    <!-- (arrangement of ท่อน — order · name · melody · key — now lives in the "โครงเพลง" rail
         + the canvas section header above, not a separate bottom block. editor-section-ux.) -->

    <!-- (play ทั้งเพลง = dock · ดาวน์โหลด/ลบ/ประวัติ = "จัดการ" menu · แผ่นเต็ม = 🎼 mode) -->
      </div>
      <!-- /content -->
    </div>
    <!-- ===== end edit workspace ===== -->

    <!-- edit dock — the DockKey engine fed ITEMS_EDIT (แป้นโน้ต band · ย้อน/ทำซ้ำ/ฟัง ·
         บันทึก prime · export/draft/preview in ⚙). Same engine as ฝึกร้อง/แผ่นเพลง.
         ใบ#111 — a fixed full-width bar at the bottom at every width, like the other two pages. -->
    <DockKey :items="editItems" store-key="edit" label="แถบแก้ไข" :message="saveMsg">
      <template #cell-export="{ open, toggle, close }">
        <ExportTool
          :content="previewContent"
          :filename-base="meta.title_th || 'song'"
          :on-json="downloadJson"
          :open="open"
          @toggle="toggle"
          @close="close"
        />
      </template>
      <!-- เสียงดนตรี — one button → popover with all 4 sound axes (B107 step 9) -->
      <template #cell-soundctl="{ open, toggle, close }">
        <SoundControl :open="open" :groups="soundGroups" :icon="soundIcon" @toggle="toggle" @close="close" />
      </template>
      <!-- ใบ#119 — Aa: the same button + popover as ฝึกร้อง, the editor's own remembered size -->
    </DockKey>

    <!-- B: NON-MODAL floating whole-song preview (ดูผลทั้งเพลง). No backdrop → the editor
         underneath stays interactive (edit-and-watch). resolvedPreview is reactive so it
         live-syncs while you type. Drag by the title bar (dock-core clamp keeps it on-screen);
         ✕ closes. Mobile (≤760px): opens full-screen with the same ✕, no drag. -->
    <div
      v-if="sheetWinOpen && !sidePaper"
      ref="floatEl"
      class="ed-float no-print"
      :style="floatStyle"
      role="dialog"
      aria-label="แผ่นเพลงทั้งเพลง (แก้ไปดูไป)"
    >
      <div
        class="ed-float-head"
        @pointerdown="floatDown"
        @pointermove="floatMove"
        @pointerup="floatUp"
        @pointercancel="floatUp"
      >
        <Icon name="grip-horizontal" :size="16" class="ed-float-grip" />
        <span class="ed-float-title">{{ meta.number != null ? meta.number + '. ' : '' }}{{ meta.title_th || 'แผ่นเพลง' }}</span>
        <span class="ed-float-key muted">Key {{ opts.key }}</span>
        <!-- ใบ#148 karaoke — on a phone this window covers the whole screen, ฟังทั้งเพลง included, so the
             window carries its own play/stop -->
        <button
          class="ed-float-zb ed-float-play"
          :class="{ on: playing }"
          :aria-label="playing ? 'หยุด' : 'ฟังทั้งเพลง'"
          :title="playing ? 'หยุด' : 'ฟังทั้งเพลง'"
          @pointerdown.stop
          @click="playing ? stopAll() : playFull()"
        ><Icon :name="playing ? 'square' : 'circle-play'" :size="16" /></button>
        <!-- P'Aim: "ควรมีปุ่มขยาย font ในหน้านั้นเอง — ดูตรงไหนแก้ตรงนั้น". pointerdown.stop so a
             press on the buttons never starts the title bar's drag. -->
        <span class="ed-float-zoom" role="group" aria-label="ขนาดตัวอักษรในหน้าต่างนี้" @pointerdown.stop>
          <button
            class="ed-float-zb"
            aria-label="ตัวอักษรเล็กลง"
            title="ตัวอักษรเล็กลง"
            :disabled="previewZoom <= 0.5"
            @click="bumpPreviewZoom(-0.1)"
          ><Icon name="minus" :size="15" /></button>
          <button
            class="ed-float-zpct"
            :aria-label="'ขนาดตัวอักษร ' + previewZoomPct + ' เปอร์เซ็นต์ — กดเพื่อคืนค่าปกติ'"
            title="คืนค่าปกติ (100%)"
            @click="previewZoom = 1"
          >{{ previewZoomPct }}%</button>
          <button
            class="ed-float-zb"
            aria-label="ตัวอักษรใหญ่ขึ้น"
            title="ตัวอักษรใหญ่ขึ้น"
            :disabled="previewZoom >= 4"
            @click="bumpPreviewZoom(0.1)"
          ><Icon name="plus" :size="15" /></button>
        </span>
        <button class="ed-float-x" aria-label="ปิดหน้าต่างแผ่นเพลง" title="ปิด" @click="sheetWinOpen = false"><Icon name="x" :size="16" /></button>
      </div>
      <div
        ref="floatBodyEl"
        class="ed-float-body"
        @wheel.passive="onFloatTouched"
        @touchstart.passive="onFloatTouched"
        @pointerdown="onFloatTouched"
      >
        <!-- B081: render at the REAL A4 printable width (178mm : 1rem ratio) so bars wrap
             exactly like the printed page. The .ed-float-page is scaled to fit the window
             (font-size, not transform → keeps SongSheet's tie overlay measuring real px),
             so there is no horizontal scroll and no clipped column. -->
        <div class="ed-float-page" :style="previewPageStyle">
          <SongSheet :content="resolvedPreview" mode="full" chord-system="letter" :display-key="opts.key" :playing-seg="sungSeg" :playing-syl="sungSyl" :langs="edLangs" />
        </div>
      </div>
      <!-- resize by dragging this bottom-right corner (desktop only; mobile is full-screen) -->
      <div
        v-if="!narrow"
        class="ed-float-resize"
        role="separator"
        aria-label="ปรับขนาดหน้าต่างแผ่นเพลง"
        title="ลากเพื่อปรับขนาด"
        @pointerdown="resizeDown"
        @pointermove="resizeMove"
        @pointerup="resizeUp"
        @pointercancel="resizeUp"
      ></div>
    </div>

    <!-- full sheet overlay -->
    <div v-if="showSheet" class="sheet-overlay no-print" role="dialog" aria-label="แผ่นเพลง" @click.self="showSheet = false" @keydown.esc="showSheet = false">
      <div class="sheet-panel">
        <button class="secondary" style="float: right" aria-label="ปิดแผ่นเพลง" @click="showSheet = false">✕ ปิด</button>
        <h2 style="margin-top: 0; color: var(--brand)">{{ meta.number != null ? meta.number + '. ' : '' }}{{ meta.title_th || '(ยังไม่มีชื่อเพลง)' }}</h2>
        <p class="muted">Key {{ opts.key }} · {{ opts.timeSignature }}<template v-if="opts.bpm"> · ♩= {{ opts.bpm }}</template></p>
        <SongSheet :content="resolvedPreview" mode="full" chord-system="letter" :display-key="opts.key" :langs="edLangs" />
      </div>
    </div>

    <!-- ===== menu panels: Open / Properties / History / Drafts ===== -->
    <div v-if="activePanel" class="panel-overlay no-print" role="dialog" aria-modal="true" @click.self="closePanel">
      <div class="panel-box">
        <div class="panel-head">
          <strong>{{ panelTitle }}</strong>
          <button class="secondary panel-x" aria-label="ปิด" @click="closePanel"><Icon name="x" :size="16" /></button>
        </div>

        <!-- Open: pick a song to edit (applied on "เปิดเพลง", not on select) -->
        <div v-if="activePanel === 'open'">
          <label style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap">เลือกเพลง:
            <ComboSelect v-model="pendingPick" :options="pickerOptions" placeholder="พิมพ์ค้นหา: ชื่อ เลข เนื้อร้อง โน้ต…" width="320px" />
          </label>
          <p class="muted" style="margin: 10px 0 0">เลือกเพลงจากรายการ แล้วกด “เปิดเพลง” · หรือเลือก “— เพลงใหม่ —” เพื่อเริ่มเพลงเปล่า</p>
          <div class="panel-foot">
            <button class="secondary" @click="closePanel">ยกเลิก</button>
            <button @click="confirmOpen">เปิดเพลง</button>
          </div>
        </div>

        <!-- History (B028): full timeline across draft + published, snapshot names, both
             hands colour-coded. Reads via lib/auditLog.js — cannot be edited by anyone. -->
        <div v-else-if="activePanel === 'history'">
          <RevisionHistory
            :song-id="editingId"
            :draft-id="currentDraftId"
            :can-restore="isApprover"
            :profiles-map="profilesMap"
            :notice="restoreNotice"
            @restore="restore"
          />
          <div class="panel-foot"><button class="secondary" @click="closePanel">ปิด</button></div>
        </div>

        <!-- Drafts / review queue -->
        <div v-else-if="activePanel === 'drafts'">
          <p v-if="!pendingDrafts.length && !myDrafts.length" class="muted">ยังไม่มีงานร่างหรือรายการรอตรวจ</p>
          <template v-if="isApprover && pendingDrafts.length">
            <!-- ก-04: กองนี้คือกองเดียวกับเลข "รอตรวจ" บนหน้าแรก — เดิมหัวข้อนี้เขียนว่า
                 "รออนุมัติ" ⇒ คนกดจากหน้าแรกมาเจอคำใหม่ แล้วไม่แน่ใจว่ามาถูกที่ไหม -->
            <strong>📨 {{ WORK_WORDS.awaitingReview }} ({{ pendingDrafts.length }})</strong>
            <div v-for="d in pendingDrafts" :key="d.id" class="draft-row">
              <a href="#" @click.prevent="loadDraft(d); closePanel()">{{ d.number != null ? d.number + '. ' : '' }}{{ d.title_th }}</a>
              <span class="muted"> — โดย {{ profilesMap[d.author_id] || '?' }}</span>
              <!-- ใบ v3/pleng#162 — the approver can throw away a draft sent in, right on its row -->
              <button
                class="draft-del"
                :aria-label="'ลบงาน ' + d.title_th + ' ของ ' + (profilesMap[d.author_id] || 'คนอื่น')"
                title="ลบงานนี้ (ย้ายไปถังขยะ)"
                @click="deleteDraft(d)"
              ><Icon name="trash-2" :size="16" /></button>
            </div>
            <hr v-if="myDrafts.length" style="border: none; border-top: 1px solid var(--line); margin: 10px 0" />
          </template>
          <template v-if="myDrafts.length">
            <strong>📝 งานร่างของฉัน</strong>
            <!-- issues10: the ลบ lives ON the draft's own row — the row IS the draft, so that is
                 where พี่เปา looks for it ("หาที่ลบทั้งเพลงไม่ได้ · ทำไมมันหายาก"). -->
            <div v-for="d in myDrafts" :key="d.id" class="draft-row">
              <a href="#" @click.prevent="loadDraft(d); closePanel()">{{ d.number != null ? d.number + '. ' : '' }}{{ d.title_th }}</a>
              <span :class="['status-chip', 's-' + d.status]">{{ STATUS_TH[d.status] }}</span>
              <button
                class="draft-del"
                :aria-label="'ลบร่าง ' + d.title_th"
                title="ลบร่างนี้ (ย้ายไปถังขยะ)"
                @click="deleteDraft(d)"
              ><Icon name="trash-2" :size="16" /></button>
            </div>
          </template>
          <div class="panel-foot"><button class="secondary" @click="closePanel">ปิด</button></div>
        </div>

        <!-- ถังขยะ (db/012): songs moved to the trash. Restore brings one back to the library;
             it is auto-purged after 30 days. Approver only. -->
        <div v-else-if="activePanel === 'trash'">
          <p v-if="!trashSongs.length && !trashDrafts.length" class="muted">ถังขยะว่าง — ยังไม่มีเพลงหรืองานที่ลบ</p>
          <p v-else class="muted" style="margin: 0 0 8px">ของในถังขยะจะถูกลบถาวรอัตโนมัติหลัง 30 วัน · กด “กู้คืน” เพื่อนำกลับ</p>
          <!-- ใบ v3/pleng#162 — drafts thrown away (db/015): who made it, and กู้คืน -->
          <template v-if="trashDrafts.length">
            <strong>งานร่างที่ลบ</strong>
            <div v-for="d in trashDrafts" :key="'d-' + d.id" class="draft-row">
              <span class="trash-name">{{ d.number != null ? d.number + '. ' : '' }}{{ d.title_th }}</span>
              <span class="muted"> — โดย {{ profilesMap[d.author_id] || '?' }}</span>
              <button class="secondary tiny trash-restore" @click="restoreDraft(d)"><Icon name="undo-2" :size="14" /> กู้คืน</button>
            </div>
            <hr v-if="trashSongs.length" style="border: none; border-top: 1px solid var(--line); margin: 10px 0" />
          </template>
          <!-- ใบ v3/pleng#175 — songs show whether or not drafts are in the trash too (they used to hide) -->
          <template v-if="trashSongs.length">
            <strong v-if="trashDrafts.length">เพลงที่ลบ</strong>
            <div v-for="s in trashSongs" :key="s.id" class="draft-row">
              <span class="trash-name">{{ s.number != null ? s.number + '. ' : '' }}{{ s.title_th }}</span>
              <button class="secondary tiny trash-restore" @click="restoreFromTrash(s)"><Icon name="undo-2" :size="14" /> กู้คืน</button>
            </div>
          </template>
          <div class="panel-foot">
            <button
              v-if="isApprover && emptyTrashReady && (trashSongs.length || trashDrafts.length)"
              class="eset-confirm-del trash-empty"
              @click="askEmptyTrash"
            ><Icon name="trash-2" :size="14" /> ล้างถังขยะ</button>
            <button class="secondary" @click="closePanel">ปิด</button>
          </div>
        </div>
      </div>
    </div>

    <!-- styled confirm for deleting a whole song (destructive, but recoverable) -->
    <div v-if="confirmDelSong" class="del-song-overlay no-print" role="alertdialog" aria-modal="true" aria-labelledby="del-song-t" @click.self="cancelDeleteSong" @keydown.esc="cancelDeleteSong">
      <div class="del-song-box">
        <p id="del-song-t" class="eset-confirm-t">ลบเพลง “{{ meta.title_th }}” ?</p>
        <p class="eset-confirm-d">เพลงจะย้ายไปถังขยะ · <b>กู้คืนได้</b> ที่ จัดการ ▸ ถังขยะ (ลบถาวรอัตโนมัติหลัง 30 วัน)</p>
        <div class="eset-confirm-btns">
          <button class="secondary" @click="cancelDeleteSong">ยกเลิก</button>
          <button class="eset-confirm-del" v-focus @click="doDeleteSong"><Icon name="trash-2" :size="14" /> ลบเพลง</button>
        </div>
      </div>
    </div>

    <!-- ใบ v3/pleng#175 — confirm ล้างถังขยะ: says how many, and that there is no way back -->
    <div v-if="confirmEmpty" class="del-song-overlay no-print" role="alertdialog" aria-modal="true" aria-labelledby="empty-trash-t" @click.self="confirmEmpty = null" @keydown.esc="confirmEmpty = null">
      <div class="del-song-box">
        <p id="empty-trash-t" class="eset-confirm-t">ล้างถังขยะ ?</p>
        <p class="eset-confirm-d">จะลบเพลง {{ confirmEmpty.songs }} เพลง และงานร่าง {{ confirmEmpty.drafts }} งาน ออกถาวร · <b>กู้คืนไม่ได้</b></p>
        <div class="eset-confirm-btns">
          <button class="secondary" v-focus @click="confirmEmpty = null">ยกเลิก</button>
          <button class="eset-confirm-del trash-empty-go" @click="doEmptyTrash"><Icon name="trash-2" :size="14" /> ล้างถังขยะ</button>
        </div>
      </div>
    </div>

    <span class="sr-only" aria-live="polite">{{ sectionMsg }}</span>

    <!-- undo snackbar after a soft-delete -->
    <div v-if="undoDeleted" class="undo-snack no-print" role="status" aria-live="polite">
      <span>🗑️ ลบ “{{ undoDeleted.title }}” แล้ว</span>
      <button class="undo-btn" @click="undoDelete"><Icon name="undo-2" :size="15" /> เลิกทำ</button>
    </div>
  </div>
</template>

<style scoped>
.section-title {
  margin: 6px 0 8px;
  color: var(--brand);
}
.stanza-tabs {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
  align-items: center;
  margin-bottom: 10px;
}
.stanza-tab {
  background: #fff;
  border: 1px solid var(--line);
  border-radius: 10px 10px 0 0;
  padding: 6px 12px;
  font-weight: 700;
  color: var(--muted);
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.stanza-tab.active {
  border-color: var(--brand);
  color: var(--brand);
  background: var(--cream);
}
.stanza-x {
  font-size: 11px;
  color: var(--muted);
  border-radius: 50%;
  padding: 0 4px;
}
.stanza-x:hover { color: var(--red); }
.bar-box {
  border: 1px dashed var(--line);
  border-radius: 8px;
  padding: 8px;
  /* one bar per row, full width, so a bar reads as a single horizontal line and the
     next bar sits below it (easier to read words + notes than side-by-side bars) */
  width: 100%;
}
.bar-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: 13px;
  margin-bottom: 6px;
  gap: 6px;
}
.bar-head > span:first-child { flex: 1; min-width: 0; }
.bar-tools { display: flex; gap: 3px; flex-shrink: 0; }
.bar-tools .tiny { padding: 4px 6px; }
.repeat-row {
  display: flex;
  gap: 12px;
  flex-wrap: wrap;
  align-items: center;
  font-size: 13px;
  color: var(--muted);
  margin-bottom: 8px;
}
.repeat-row label { display: inline-flex; align-items: center; gap: 4px; }
/* one bar = a strip of note-columns (chord / notes / syllable) that reads left to
   right; segments wrap only if the bar is very long */
.seg-strip { display: flex; gap: 16px; flex-wrap: wrap; align-items: flex-start; }
.seg-col { display: flex; flex-direction: column; gap: 4px; align-items: flex-start; }
.seg-col :deep(.combo input) { color: var(--chord-red); font-weight: 700; }
/* ใบ v3/pleng#119 — the note columns of a ท่อน wrap onto a new row when they don't fit (big Aa, a
   narrow phone, a long ท่อน) instead of pushing the page sideways (WCAG 1.4.10). Each column carries
   its own chord + word, so wrapping never breaks the note ↔ word line-up. */
.seg-col { min-width: 0; max-width: 100%; }
.seg-col :deep(.note-boxes) { flex-wrap: wrap; row-gap: 10px; }
/* chord cell: one above each note box (same 46px × Aa as the note box, so it lines up). It is the
   height of the old chord row so a note with no chord change keeps its place. */
.chord-cell { position: relative; display: block; width: calc(46px * var(--ed-fs, 1)); min-height: calc(28px * var(--ed-fs, 1)); }
.chord-btn {
  position: absolute;
  left: 0;
  top: 0;
  white-space: nowrap;
  min-height: calc(26px * var(--ed-fs, 1));
  padding: 2px 6px;
  border-radius: 5px;
  font-weight: 700;
  font-size: calc(var(--fs-base) * var(--ed-fs, 1)); /* ใบ#119: the chord grows with the Aa */
}
.chord-btn.chord-set { color: var(--chord-red); background: var(--cream); border: 1px solid var(--line); z-index: 2; }
.chord-btn.chord-add {
  color: var(--muted);
  background: transparent;
  border: 1px dashed var(--line);
  font-weight: 400;
  opacity: 0.5;
}
.chord-btn.chord-add:hover { opacity: 1; }
.chord-pick { position: absolute; left: 0; top: 0; z-index: 20; }
/* B098: note-level tools (คัดลอกโน้ต + ลบโน้ต) sit together under each note column */
.seg-tools { display: inline-flex; gap: 4px; align-self: flex-start; }
.seg-copy { color: var(--muted); padding: 2px 6px; }
.seg-del { color: var(--muted); padding: 2px 8px; }
.seg-del:hover { color: var(--red); }
/* plain-language "how to" overview card */
.how-to { background: var(--cream); border-color: var(--brand); }
.how-to ol { line-height: 1.5; }
.lens-bar { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; margin: 0 0 10px; }
/* a word box sits under its own note box, inside that note's column (NoteBoxes #below · ใบ#119).
   .syl-boxes is now only the row of extra words past the last note (overflow strip). */
.syl-boxes { display: inline-flex; gap: 3px; flex-wrap: nowrap; align-items: center; }
.syl-slot { position: relative; display: inline-flex; }
.syl-spacer { display: inline-block; width: calc(46px * var(--ed-fs, 1)); }
/* ใบ#119: the word cell grows with the Aa exactly like the note cell above it (46px × --ed-fs) */
.syl-box {
  width: calc(46px * var(--ed-fs, 1));
  padding: 6px 2px;
  text-align: center;
  font-size: calc(0.95rem * var(--ed-fs, 1));
  border: 1px solid var(--line);
  border-radius: 5px;
  min-height: 30px;
}
.syl-box.syl-empty { border-color: var(--red); background: #fff5f5; }
/* held '-' / rest box: optional, so a blank one is calm (dashed, faint) — never red */
.syl-box.syl-held { border-style: dashed; background: #fafafa; color: var(--muted); }
.syl-box.syl-held::placeholder { color: var(--line); }
.syl-box.syl-overflow { border-color: var(--red); background: #fff0f0; color: var(--red); }
/* ใบ v1#158 — another language's word box: same size as the Thai one, a blue tint so the rows read apart;
   blank = red exactly like Thai (the .syl-empty rule below wins on purpose) */
.syl-box.syl-lang { background: #f3f7fc; color: #24456e; }
.syl-box.syl-lang::placeholder { color: #9fb3cc; font-size: 0.8em; }
.syl-box.syl-lang.syl-empty { border-color: var(--red); background: #fff5f5; }
.syl-box.syl-lang.syl-held { border-style: dashed; background: #fafafa; }
.ed-langs { display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: 4px 12px; margin: 0 0 6px; }
.ed-lang-checks { display: inline-flex; flex-wrap: wrap; gap: 4px 12px; }
.ed-lang-check { display: inline-flex; align-items: center; gap: 6px; min-height: 38px; font-size: var(--fs-sm, 0.95rem); cursor: pointer; }
.para-lang { display: block; margin: 8px 0 2px; font-weight: 700; color: var(--brand); font-size: var(--fs-sm, 0.95rem); }
.overflow-strip { border-color: var(--red); background: #fff7f7; }
/* ◀ ▶ align tools float above the focused syllable box, no layout shift */
.slot-tools {
  position: absolute;
  bottom: 100%;
  left: 50%;
  transform: translateX(-50%);
  display: flex;
  gap: 2px;
  margin-bottom: 3px;
  padding: 2px;
  background: #fff;
  border: 1px solid var(--line);
  border-radius: 6px;
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.15);
  z-index: 5;
  white-space: nowrap;
}
.slot-btn { min-width: 30px; min-height: 26px; padding: 2px 6px; font-size: 12px; }
/* ===== เฟอร์มาต้า "ค้าง" chip — floating per-note hold control (host under the note) ===== */
/* Teleported to <body>; Vue scoped-style attr still applies to teleported nodes. Position is
   set inline (fixed left/top, clamped in JS). Everything always visible — no hover/pointer gate. */
/* Minimalist (P'Aim): just  𝄐  [ – ]  N  [ + ]  — no label / meter / ฟัง / แนะนำ. */
.fermata-chip {
  position: fixed;
  z-index: 60;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  max-width: calc(100vw - 16px);
  padding: 4px 6px;
  background: #fff;
  border: 1px solid var(--line);
  border-radius: 12px;
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.18);
  font-size: 14px;
}
.fc-sym { font-size: 20px; line-height: 1; color: var(--brand); padding: 0 2px; }
/* size family with the bar-foot .ed-mini tools (30x30, P'Aim "just right") */
.fc-step {
  display: inline-flex; align-items: center; justify-content: center;
  min-width: 30px; min-height: 30px; padding: 4px;
  font-size: 18px; font-weight: 700; line-height: 1;
  color: var(--brand); background: #fff;
  border: 1px solid var(--line); border-radius: 7px; cursor: pointer;
  flex: 0 0 auto;
}
.fc-step:active { background: #eef2f7; }
.fc-step:disabled { opacity: 0.35; cursor: default; } /* ใบ#97: – stops at 0 = no extra hold */
.fc-value {
  min-width: 28px; text-align: center;
  font-variant-numeric: tabular-nums; font-weight: 700; font-size: 16px;
  color: var(--ink, #222);
}
/* ===== editor-section-ux: "โครงเพลง" rail rows + canvas section header ===== */
/* screen-reader-only live region (reorder announcements) */
.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}
.rail-group.rg-main { color: var(--brand); }
.rail-hint { font-size: 11.5px; color: var(--muted); margin: 0 6px 6px; }
/* the collapsible "ทำนอง (โน้ต)" group header is a button */
.rg-toggle {
  display: flex;
  align-items: center;
  gap: 4px;
  width: 100%;
  background: transparent;
  border: none;
  cursor: pointer;
  text-align: left;
  text-transform: none;
}
.rg-chev { transform: rotate(-90deg); transition: transform 0.15s; }
.rg-chev-open { transform: rotate(0); }
/* a ท่อน row in the rail — ONE line, controls aligned (ui-standards §2 list-row):
   grip · num · name (roomy, only truncates when it must) · ♪ pill · ▲▼ (side-by-side,
   never stacked) · delete. Row height is a single control tall, not two. */
.srow {
  display: flex;
  flex-wrap: wrap; /* ใบ#94: .srow-tools wraps under the name rather than squeezing it */
  align-items: center;
  gap: 4px;
  border: 1px solid var(--line);
  background: #fff;
  border-radius: 9px;
  padding: 3px 6px;
  margin-bottom: 6px;
  cursor: pointer;
  transition: box-shadow 0.12s, border-color 0.12s, opacity 0.12s;
}
.srow.sel { border-color: var(--brand); box-shadow: 0 0 0 2px rgba(139, 69, 19, 0.14); background: var(--cream); }
.srow.drag { opacity: 0.5; }
.srow.over { border-color: var(--ok); border-style: dashed; }
.grip {
  color: var(--muted);
  cursor: grab;
  flex: 0 0 14px;
  display: inline-flex;
  align-items: center;
  touch-action: none;
}
.snum { color: var(--muted); font-size: 12px; min-width: 12px; text-align: right; flex: 0 0 auto; }
.sname {
  flex: 1 1 auto;
  min-width: 48px;
  font-size: 0.92rem;
  font-weight: 600;
  cursor: text;
  padding: 4px 5px;
  border-radius: 6px;
  border: 1px solid transparent;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.sname:hover { background: var(--cream); }
.snameinp {
  flex: 1 1 auto;
  min-width: 48px;
  width: 100%;
  font-size: 0.92rem;
  font-weight: 600;
  padding: 4px 5px;
  border: 1px solid var(--brand);
  border-radius: 6px;
  font-family: inherit;
}
/* ♪ pill = compact melody indicator (change the melody in the canvas header) */
.mchip {
  flex: 0 0 auto;
  font-size: 11px;
  color: var(--brand);
  font-weight: 700;
  background: var(--cream);
  border: 1px solid var(--line);
  border-radius: 20px;
  padding: 3px 7px;
  white-space: nowrap;
}
/* MP4: pairing badge — melody↔lyric fit. Symbols + numbers (not colour alone). */
.pair-badge {
  flex: 0 0 auto;
  font-size: 10.5px;
  font-weight: 700;
  border-radius: 20px;
  padding: 2px 7px;
  white-space: nowrap;
}
.pair-badge.good { color: #fff; background: var(--ok); }
.pair-badge.bad { color: #fff; background: var(--red); }
/* MP2: melody list row shows a note preview under "ทำนอง X" */
.mel-row { align-items: flex-start !important; }
.mel-row-main { display: flex; flex-direction: column; min-width: 0; line-height: 1.25; }
.mel-row-sub { font-size: 11px; font-weight: 400; color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
/* MP3: ✂ auto-syllable tools under the paragraph textarea */
.para-tools { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin-top: 8px; }
.auto-syl { display: inline-flex; align-items: center; gap: 6px; }
.para-tools-hint { font-size: 12px; }
/* ▲▼ side by side (single line — never stacked; ui-standards §2). Override the global
   button min-height (44px) so the row stays compact; ≥24px still meets WCAG 2.5.8. */
.updown { display: inline-flex; flex-direction: row; gap: 2px; flex: 0 0 auto; align-items: center; }
.updown button {
  border: 1px solid var(--line);
  background: #fff;
  color: var(--muted);
  border-radius: 5px;
  width: 26px;
  height: 26px;
  min-height: 26px;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  padding: 0;
  font-size: 9px;
  line-height: 1;
}
.updown button:disabled { opacity: 0.3; cursor: default; }
.srow-del {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: transparent;
  border: none;
  color: var(--muted);
  border-radius: 6px;
  padding: 3px;
  min-width: 26px;
  min-height: 26px;
  cursor: pointer;
}
.srow-del:hover { color: var(--red); background: #fff0ef; }
.srow-tools { display: inline-flex; align-items: center; gap: 4px; flex: 0 0 auto; margin-left: auto; }
/* ใบ#94: ทำซ้ำท่อน — quiet like ถังขยะ, but WORDED ("ทำซ้ำ"): an icon-only copy button is what
   พี่เปา could not read in the คัดลอก/วาง round. It sits on the row's 2nd line, so the text fits. */
.srow-act {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 3px;
  font: inherit;
  font-size: 0.8rem;
  background: transparent;
  border: none;
  color: var(--muted);
  border-radius: 6px;
  padding: 3px;
  min-width: 26px;
  min-height: 26px;
  cursor: pointer;
}
.srow-act:hover { color: var(--brand); background: var(--cream); }
.mchip.linked { border-color: var(--brand); }
.mchip-link { display: inline-flex; vertical-align: -1px; margin-left: 2px; }
/* "+ เพิ่มท่อน" and "+ เพิ่มทำนอง" primary add row */
.addsec {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  width: 100%;
  border: 1px dashed var(--brand);
  background: transparent;
  color: var(--brand);
  border-radius: 9px;
  padding: 8px;
  font: inherit;
  font-size: 0.92rem;
  font-weight: 600;
  cursor: pointer;
  min-height: var(--touch-min);
}
.addsec:hover { background: var(--cream); }
/* canvas section header — rename/melody/reorder for the selected ท่อน, above the notes */
/* B085: the ท่อน toolbar (melody · rename · ▲▼ · delete) stays pinned under the top bar so
   its controls are reachable while scrolling down through a long ท่อน. Opaque bg so the
   notes scroll cleanly underneath; z-index over the note strip, under menus/dropdowns.
   `top` below is the MOBILE value only — on desktop the edhead is sticky too, so this pins
   under it via the measured csheadStyle (58px would put it 62px behind the edhead). */
.cshead {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  background: var(--cream);
  border: 1px solid var(--line);
  border-radius: 11px 11px 0 0;
  padding: 8px 10px;
  margin-bottom: 10px;
  position: sticky;
  top: 58px;
  z-index: 4;
  box-shadow: 0 3px 8px rgba(45, 42, 38, 0.08);
}
/* B086: ▲▼ move-line buttons — plain glyphs sized to sit in the .ed-ico square */
.ed-mvline { font-size: 11px; line-height: 1; font-weight: 700; }
.cshead .grip { color: var(--muted); cursor: default; }
.cs-num { color: var(--muted); font-size: 13px; min-width: 16px; text-align: right; }
.cs-name {
  font-size: 1.05rem;
  font-weight: 800;
  color: var(--brand);
  cursor: text;
  padding: 3px 7px;
  border-radius: 6px;
  border: 1px solid transparent;
}
.cs-name:hover { background: #fff; }
.cs-name-inp {
  font-size: 1.05rem;
  font-weight: 800;
  color: var(--brand);
  padding: 3px 7px;
  border: 1px solid var(--brand);
  border-radius: 6px;
  font-family: inherit;
  min-width: 120px;
}
.cs-mel { flex: 0 0 auto; }
.cs-mel :deep(input) { color: var(--brand); font-weight: 700; }
/* ใบ#94: melody คัดลอก / วาง / แยก beside the picker */
.cs-mel-acts { display: inline-flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.cs-act {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-height: 32px;
  padding: 0 9px;
  border: 1px solid var(--line);
  border-radius: 7px;
  background: #fff;
  color: var(--brand);
  font: inherit;
  font-size: 0.85rem;
  cursor: pointer;
  white-space: nowrap;
}
.cs-act:hover { border-color: var(--brand); }
.cs-linked { display: inline-flex; align-items: center; gap: 3px; font-size: 0.82rem; color: var(--brand); white-space: nowrap; }
.cs-key { display: inline-flex; align-items: center; gap: 4px; font-size: 0.85rem; color: var(--muted); }
/* B102 — "ร้องรับทุกข้อ" refrain toggle in the ท่อน header */
.cs-refrain { display: inline-flex; align-items: center; gap: 5px; font-size: 0.85rem; color: var(--muted); cursor: pointer; white-space: nowrap; }
.cs-refrain input { width: 16px; height: 16px; cursor: pointer; }
.cs-grow { flex: 1; }
/* ใบ#114 — the phone toggle for the ท่อน settings (ใบ#118: < 1024px); on a wide screen the settings sit in the row */
.cs-moretgl { display: none; }
.cs-more { display: contents; }
.cs-del {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: transparent;
  border: 1px solid var(--line);
  color: var(--muted);
  border-radius: 7px;
  padding: 4px;
  min-width: 32px;
  min-height: 32px;
  cursor: pointer;
}
.cs-del:hover { color: var(--red); background: #fff0ef; border-color: var(--red); }
.arr-lyric {
  width: 100%;
  min-height: 46px;
  padding: 6px 8px;
  font-size: 1rem;
  resize: vertical;
}
/* ---- 717 multi-lyric: lyric-SET tabs in the editor (matches the reader's segmented tabs) ----
   Progressive disclosure (P'Aim, 26 ก.ค.): one set → only .eset-add-lone, a text link's weight
   of chrome. More than one → the strip itself, standing OPEN — the reader may fold its switcher
   away, an editor may not fold away the thing you are typing into. Same shapes and the same
   38/44px targets as the reader's switcher, so the two read as one control. */
.eset-bar { display: flex; flex-direction: column; align-items: center; margin: 2px 0 10px; max-width: 100%; }
/* the ONE-set entry point: quiet on purpose — nearly every song in the library renders this and
   only this, so it must not look like a feature the author has to deal with */
.eset-add-lone {
  appearance: none;
  min-height: 38px;
  padding: 4px 12px;
  border: 1px dashed var(--line, #e0d6c8);
  border-radius: 999px;
  background: transparent;
  color: var(--muted, #757575);
  font: inherit;
  font-size: 0.9rem;
  cursor: pointer;
  transition: background .15s, border-color .15s, color .15s;
}
.eset-add-lone:hover {
  border-color: var(--brand, #8b4513);
  color: var(--brand, #8b4513);
  background: color-mix(in srgb, var(--brand, #8b4513) 8%, transparent);
}
.eset-add-lone:focus-visible { outline: 2px solid var(--brand, #8b4513); outline-offset: 2px; }
@media (pointer: coarse) {
  .eset-add-lone { min-height: 44px; }
}
.eset-tabs {
  display: inline-flex; flex-wrap: wrap; justify-content: center; gap: 2px; max-width: 100%;
  padding: 3px; border: 1px solid var(--line, #e0d6c8); border-radius: 21px; background: var(--cream, #faf6f0);
}
.eset-tab {
  appearance: none; border: 0; min-height: 38px; padding: 7px 16px; border-radius: 999px;
  background: transparent; color: var(--muted, #757575); font: inherit; font-weight: 600; cursor: pointer;
  transition: background .15s, color .15s;
  /* the caption is short now ("เนื้อร้องที่ 2"), but keep the wrap rules: they cost nothing and
     hold the strip inside the editor at 360px whatever the count reaches */
  max-width: 100%; min-width: 0; overflow-wrap: anywhere; line-height: 1.35; text-align: center;
}
.eset-tab:hover:not(.active) { background: color-mix(in srgb, var(--brand, #8b4513) 10%, transparent); }
/* same focus ring + coarse-pointer target as the reader's tabs (consistent identification) */
.eset-tab:focus-visible { outline: 2px solid var(--brand, #8b4513); outline-offset: 2px; }
@media (pointer: coarse) {
  .eset-tab { min-height: 44px; }
}
.eset-tab.active { background: var(--brand, #8b4513); color: #fff; }
.eset-add {
  appearance: none; min-height: 38px; margin-left: 4px; padding: 0 14px; border: 1px dashed var(--brand, #8b4513);
  border-radius: 999px; background: transparent; color: var(--brand, #8b4513); font: inherit; font-weight: 600; cursor: pointer;
}
.eset-add:hover { background: color-mix(in srgb, var(--brand, #8b4513) 12%, transparent); }
/* the hint now lives INSIDE the wrapping strip — its own full-width row under the controls,
   never squeezed in beside a pill */
.eset-hint {
  flex: 1 0 100%; text-align: center;
  margin: 4px 0 0; padding: 3px 12px; border-radius: 8px; background: var(--cream, #faf6f0);
  color: var(--muted, #757575); font-size: 0.82rem;
}
/* ลบชุด — destructive: red, set apart from the ＋ add affordance */
.eset-del {
  appearance: none; display: inline-flex; align-items: center; gap: 4px;
  min-height: 38px; margin-left: 8px; padding: 0 14px; border: 1px solid var(--red, #c0392b);
  border-radius: 999px; background: transparent; color: var(--red, #c0392b); font: inherit; font-weight: 600; cursor: pointer;
}
.eset-del:hover:not(:disabled) { background: color-mix(in srgb, var(--red, #c0392b) 10%, transparent); }
.eset-del:disabled { opacity: 0.4; cursor: not-allowed; border-color: var(--line, #e0d6c8); color: var(--muted, #757575); }
.eset-confirm {
  margin: 10px auto 0; max-width: 360px; padding: 14px 16px; border: 1px solid var(--red, #c0392b);
  border-radius: 12px; background: #fff; box-shadow: 0 6px 24px rgba(0,0,0,.14); text-align: center;
}
.eset-confirm-t { margin: 0 0 4px; font-weight: 700; color: var(--ink, #2b2b2b); }
.eset-confirm-d { margin: 0 0 12px; font-size: 0.85rem; color: var(--muted, #757575); }
.eset-confirm-btns { display: flex; gap: 8px; justify-content: center; }
.eset-confirm-del {
  appearance: none; display: inline-flex; align-items: center; gap: 4px; min-height: 38px; padding: 0 16px;
  border: 0; border-radius: 8px; background: var(--red, #c0392b); color: #fff; font: inherit; font-weight: 600; cursor: pointer;
}
/* delete-a-song confirm — a centered modal (the set-confirm above is inline in the rail) */
.del-song-overlay {
  position: fixed; inset: 0; z-index: 60; display: flex; align-items: center; justify-content: center;
  background: rgba(0,0,0,.32); padding: 16px;
}
.del-song-box {
  max-width: 380px; width: 100%; padding: 18px 20px; border: 1px solid var(--red, #c0392b);
  border-radius: 14px; background: #fff; box-shadow: 0 10px 34px rgba(0,0,0,.2); text-align: center;
}
.para-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.para-act { display: inline-flex; align-items: center; gap: 4px; }
/* undo snackbar — bottom-center toast with an action. ใบ#112: it sits above the bottom bar (it was
   24px above the screen edge, i.e. hidden behind the bar together with its เลิกทำ button), and
   high enough to clear the bar's own status line (ย้ายไปถังขยะแล้ว) that shows at the same time */
.undo-snack {
  position: fixed; left: 50%; bottom: calc(var(--dock-bar-h, 0px) + 56px); transform: translateX(-50%); z-index: 70;
  display: flex; align-items: center; gap: 14px; max-width: 92vw;
  padding: 10px 12px 10px 16px; border-radius: 10px;
  background: #2b2b2b; color: #fff; font-size: 0.95rem; box-shadow: 0 6px 24px rgba(0,0,0,.28);
}
.undo-btn {
  appearance: none; display: inline-flex; align-items: center; gap: 5px; min-height: 36px; padding: 0 14px;
  border: 0; border-radius: 8px; background: #ffd27a; color: #2b2b2b; font: inherit; font-weight: 700; cursor: pointer;
}
.undo-btn:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }
.trash-name { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.trash-restore { flex: 0 0 auto; display: inline-flex; align-items: center; gap: 4px; }
/* ใบ v3/pleng#175 — ล้างถังขยะ sits apart from ปิด, at the left of the panel foot */
.trash-empty { margin-right: auto; }
/* small buttons still meet the 24x24 target size (WCAG 2.2 2.5.8) */
.tiny { padding: 4px 10px; font-size: 13px; min-height: 28px; min-width: 28px; }
.role-badge {
  background: var(--cream);
  color: var(--brand);
  border-radius: 10px;
  padding: 2px 10px;
  font-size: 13px;
  margin-left: 6px;
}
/* one row = one line: title grows, chip and ลบ hold their size at the end (ui-standards §2) */
.draft-row { margin-top: 6px; display: flex; align-items: center; gap: 4px; }
.draft-row > a { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.status-chip { border-radius: 10px; padding: 1px 10px; font-size: 12px; margin-left: 8px; flex: 0 0 auto; }
/* ghost until wanted — ลบ must not compete with the title for attention, but stays a 44px
   target (WCAG 2.2 AA 2.5.8 · the project's 44px goal) so it is tappable on พี่เปา's phone */
.draft-del {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  min-height: 0;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 8px;
  background: transparent;
  color: var(--muted);
  cursor: pointer;
}
@media (hover: hover) { .draft-del:hover { color: var(--danger, #c53030); border-color: var(--line); background: #fff; } }
.draft-del:focus-visible { color: var(--danger, #c53030); }
.s-draft { background: #edf2f7; }
.s-pending { background: #fefcbf; }
.s-rejected { background: #fed7d7; }
.review-banner { background: #fffbeb; border-color: #f6e05e; }
.migrate-note { background: #fffbeb; border-color: #f6e05e; }
.dup-alert { border-left: 4px solid var(--line); }
.dup-block { background: #fff4ed; border-color: var(--red, #c53030); border-left-color: var(--red, #c53030); }
.dup-warn { background: #fffbeb; border-color: #f6e05e; border-left-color: #b7791f; }
.dup-info { background: #f7fafc; border-color: var(--line); border-left-color: #4a5568; }
.dup-links { display: flex; flex-wrap: wrap; gap: 12px; margin-top: 6px; }
/* 44px row = WCAG 2.5.8 target size on a phone, where these links are the way out of the problem */
.dup-links a { min-height: 44px; display: inline-flex; align-items: center; color: var(--brand); }
.rev-row { border-top: 1px solid var(--line); padding: 8px 0; margin-top: 8px; }
.line-active { border-color: var(--brand); }
.bar-playing {
  border: 1.5px solid var(--brand);
  background: var(--cream);
  box-shadow: 0 0 0 3px rgba(139, 69, 19, 0.15);
}
/* B: non-modal floating preview window — position:fixed with its own drag+clamp (dock-core
   pattern). No backdrop: the editor underneath stays fully interactive (edit-and-watch). */
.ed-float {
  position: fixed;
  top: 72px;
  right: 16px;
  z-index: 95;
  /* The sheet SCALES TO THE WINDOW (.ed-float-page), so this width sets the reading size: at the
     old 720px the song rendered at ~9px and พี่เปา could not read it (issues7). P'Aim then asked
     for "ใช้พื้นที่เต็ม" and reminded us not to bake fixed numbers in — so this tracks the screen
     (65% of it) instead of a magic pixel count, floored so a small laptop still gets a usable
     window and capped by the viewport. Whatever P'Aim drags it to is remembered from then on. */
  width: clamp(min(680px, calc(100vw - 32px)), 65vw, calc(100vw - 32px));
  /* ใบ#112: its default height also ends above the bottom bar, so the window does not cover the
     note keys you type with while watching the result (a size the user drags is kept as is) */
  max-height: min(80vh, calc(100vh - 96px - var(--dock-bar-h, 0px)));
  display: flex;
  flex-direction: column;
  background: #fff;
  border: 1px solid var(--line);
  border-radius: 12px;
  box-shadow: 0 10px 30px rgba(0, 0, 0, 0.22);
  overflow: hidden;
}
.ed-float-head {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 10px;
  border-bottom: 1px solid var(--line);
  background: var(--cream);
  cursor: grab;
  touch-action: none;
  user-select: none;
}
.ed-float-head:active { cursor: grabbing; }
.ed-float-grip { color: var(--muted); flex: 0 0 auto; }
.ed-float-title { font-weight: 700; color: var(--brand); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; flex: 1 1 auto; }
.ed-float-key { font-size: 0.8rem; flex: 0 0 auto; }
/* font zoom for THIS window (P'Aim: ดูตรงไหนแก้ตรงนั้น). Sits with the ✕ as title-bar chrome:
   same 32px box as .ed-float-x so the bar keeps one rhythm, with the 44px pointer target coming
   from the padded row rather than a taller button (WCAG 2.2 AA 2.5.8 · ui-standards §1). */
.ed-float-zoom { display: inline-flex; align-items: center; gap: 2px; flex: 0 0 auto; }
.ed-float-zb,
.ed-float-zpct {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 32px;
  min-height: 0;
  padding: 0;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: #fff;
  color: var(--ink);
  font: inherit;
  cursor: pointer;
}
.ed-float-zb { width: 32px; }
.ed-float-zpct { min-width: 48px; padding: 0 6px; font-size: 0.78rem; color: var(--muted); font-variant-numeric: tabular-nums; }
.ed-float-zb:disabled { opacity: 0.4; cursor: default; }
.ed-float-play { flex: 0 0 auto; color: var(--brand); }
.ed-float-play.on { color: var(--red); }
@media (hover: hover) {
  .ed-float-zb:not(:disabled):hover,
  .ed-float-zpct:hover { background: var(--cream); border-color: var(--brand); color: var(--brand); }
}
.ed-float-x {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  min-height: 0;
  padding: 0;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: #fff;
  color: var(--ink);
  cursor: pointer;
}
@media (hover: hover) { .ed-float-x:hover { background: var(--cream); border-color: var(--brand); } }
/* The floating "ดูผลทั้งเพลง" preview scales the whole song sheet to fit the window with no
   horizontal scroll and no clipped column (the old nowrap + max-content forced one long row
   per line → overflow). It renders SongSheet at a fixed em-width and scales-to-fit via font:
   • container-type on the body → 100cqw == the body's content width (inside the 12px pad).
   • .ed-float-page width = 100cqw, so it always fills the window (no h-scroll).
   • font-size = 100cqw / <em-width> is set INLINE (previewPageStyle). Because the sheet is
     em-based, scaling the font scales every bar the same, so bar wrapping is identical at ANY
     window width. Scaling via font-size (not transform/zoom) keeps SongSheet's B069 tie overlay
     measuring real px.
   B081 locked <em-width> to the A4 print ratio (42.05). issues3 (พี่เปา) instead wants the
   preview to match the แผ่นเพลง SCREEN page, so <em-width> is now the LIVE reading-column width
   (previewEmWidth, measured from .container) → both wrap at the same bar. The global
   .song-line { flex-wrap: wrap } (styles.css) then wraps bars exactly like that page. */
/* scrollbar-gutter:stable reserves the vertical scrollbar's width up front, so 100cqw is the
   real available width and the page can't end up a scrollbar-width too wide (that stray ~15px
   was the only horizontal scroll left). max-width:100% is the belt-and-suspenders cap for
   engines without scrollbar-gutter. */
.ed-float-body { padding: 12px; overflow: auto; flex: 1 1 auto; min-height: 0; container-type: inline-size; scrollbar-gutter: stable; }
.ed-float-page { width: 100cqw; max-width: 100%; } /* font-size set inline via previewPageStyle */
/* resize grip (bottom-right corner) — the diagonal lines are the standard resize affordance.
   Sits above the scrolling body so it stays grabbable. Desktop only (v-if hides it on mobile). */
.ed-float-resize {
  position: absolute;
  right: 0;
  bottom: 0;
  width: 18px;
  height: 18px;
  cursor: nwse-resize;
  touch-action: none;
  z-index: 2;
  background: linear-gradient(
    135deg,
    transparent 0 46%,
    var(--muted) 46% 54%,
    transparent 54% 66%,
    var(--muted) 66% 74%,
    transparent 74%
  );
}
/* mobile (≤760px): the floating window makes no sense on a small screen → full-screen sheet
   with the same ✕, no drag (brief B mobile path). */
@media (max-width: 760px) {
  .ed-float {
    inset: 0;
    width: 100%;
    max-height: none;
    border: none;
    border-radius: 0;
  }
  .ed-float-head { cursor: default; }
}
.sheet-overlay {
  position: fixed;
  inset: 0;
  background: rgba(45, 42, 38, 0.55);
  z-index: 100;
  display: flex;
  align-items: flex-start;
  justify-content: center;
  padding: 20px 8px;
  overflow: auto;
}
.sheet-panel {
  background: #fff;
  border-radius: 12px;
  padding: 20px;
  max-width: 920px;
  width: 100%;
  max-height: calc(100vh - 40px);
  overflow: auto;
}

/* ===== studio shell header (phase 1) ===== */
.studio-bar {
  position: sticky;
  top: 0;
  z-index: 50;
  display: flex;
  align-items: center;
  gap: 8px;
  background: #f8f9fa;
  border-bottom: 1px solid var(--line);
  /* bleed to the container edges so the bar spans full width and reads as a top chrome */
  margin: -16px -16px 12px;
  padding: 8px 12px;
}
.sb-menu { position: relative; display: inline-flex; align-items: center; }
.sb-brand,
.sb-text {
  background: transparent;
  border: none;
  color: var(--ink);
  font: inherit;
  font-size: 1rem;
  padding: 6px 8px;
  border-radius: 8px;
  cursor: pointer;
  min-height: 36px;
  display: inline-flex;
  align-items: center;
  gap: 5px;
}
.sb-brand { color: var(--brand); font-weight: 700; white-space: nowrap; text-decoration: none; }
.sb-caret {
  background: transparent;
  border: none;
  color: var(--muted);
  cursor: pointer;
  padding: 6px;
  border-radius: 8px;
  min-height: 36px;
  display: inline-flex;
  align-items: center;
}
@media (hover: hover) {
  .sb-brand:hover,
  .sb-caret:hover,
  .sb-text:hover { background: rgba(0, 0, 0, 0.06); }
}
.sb-sep { width: 1px; align-self: stretch; background: var(--line); min-height: 22px; }
.sb-title {
  flex: 1;
  min-width: 60px;
  font-weight: 700;
  font-size: 1.05rem;
  border: 1px solid transparent;
  background: transparent;
  border-radius: 6px;
  padding: 4px 8px;
  min-height: 36px;
}
.sb-title:hover { border-color: var(--line); }
.sb-title:focus { border-color: var(--brand); background: #fff; outline: none; }
.sb-title-static { flex: 1; min-width: 0; font-weight: 700; font-size: 1.05rem; color: var(--ink); padding: 4px 8px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sb-mode-label { font-weight: 600; }
.chev { opacity: 0.55; }
.sb-brand-icon { display: none; }
.sb-login { display: inline-flex; align-items: center; }
/* mobile: keep the top bar on one row — brand collapses to a menu icon, mode shows
   icon-only, the title ellipsizes, so nothing overflows the narrow screen */
@media (max-width: 760px) {
  .studio-bar { gap: 4px; padding: 8px; }
  .sb-brand { font-size: 0.98rem; }
  .sb-sep { display: none; }
  .sb-mode-label { display: none; }
  .sb-title,
  .sb-title-static { font-size: 1rem; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .sb-text { padding: 6px; }
}
.sb-dropdown {
  position: absolute;
  top: calc(100% + 6px);
  left: 0;
  min-width: 234px;
  max-width: calc(100vw - 20px);
  background: #fff;
  border: 1px solid var(--line);
  border-radius: 10px;
  box-shadow: 0 10px 30px rgba(0, 0, 0, 0.16);
  padding: 6px;
  z-index: 60;
  display: flex;
  flex-direction: column;
}
.sb-dropdown.sb-mode-menu { left: auto; right: 0; } /* mode sits at the right — align to its edge */
.sb-dropdown a,
.sb-item {
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 9px 10px;
  border-radius: 8px;
  color: var(--ink);
  text-decoration: none;
  background: transparent;
  border: none;
  font: inherit;
  font-size: 0.98rem;
  cursor: pointer;
  text-align: left;
  width: 100%;
  min-height: 40px;
}
/* clearly visible highlight (cream-hover was too faint) — a warm brand tint that
   works on hover AND keyboard focus */
.sb-dropdown a:hover,
.sb-item:hover,
.sb-dropdown a:focus-visible,
.sb-item:focus-visible { background: rgba(139, 69, 19, 0.1); outline: none; }
.sb-dropdown .icn { color: var(--brand); }
.sb-k { margin-left: auto; color: var(--muted); font-size: 0.8rem; }
.sb-mode-item { align-items: flex-start; }
.sb-mode-item .mt { display: flex; flex-direction: column; line-height: 1.25; }
.sb-mode-item .mt small { color: var(--muted); font-size: 0.8rem; }
.sb-chk { margin-left: auto; color: var(--brand); font-weight: 700; }
.sb-backdrop { position: fixed; inset: 0; z-index: 40; }
.sb-cat {
  background: transparent;
  border: none;
  color: var(--brand);
  cursor: pointer;
  padding: 6px;
  border-radius: 8px;
  min-height: 36px;
  display: inline-flex;
  align-items: center;
}
@media (hover: hover) {
  .sb-cat:hover { background: rgba(0, 0, 0, 0.06); }
}

/* ===== parts rail (phase 2) ===== */
.studio-app { display: flex; gap: 16px; align-items: flex-start; }
.content { flex: 1; min-width: 0; }
/* ใบ v3/pleng#112 — the rail is the song's table of contents and must be readable to its last row
   ("เพิ่มทำนอง"). It sticks right under the site header (--rail-top = the header's measured
   height, set on the element — the old hard-coded 58px left 6–47px of its top under a header
   that is 64–105px tall) and ends 16px above the bottom bar (--dock-bar-h: the bar's full
   height incl. the note keypad, published by lib/dockClear.js only while a fixed bar shows —
   so a short window, where the bar sits in the page flow, gets the full height back).
   scroll-padding keeps a row reached with Tab off the rail's own edges (WCAG 2.4.11). */
.rail {
  flex: 0 0 288px;
  width: 288px;
  position: sticky;
  top: var(--rail-top, 58px);
  align-self: flex-start;
  max-height: calc(100dvh - var(--rail-top, 58px) - 16px - var(--dock-bar-h, 0px));
  overflow: auto;
  scroll-padding-block: 8px;
  background: #fff;
  border: 1px solid var(--line);
  border-radius: 12px;
  padding: 8px;
}
.studio-app.rail-hidden .rail { display: none; }
.rail-mhead { display: none; }
.rail-group { font-size: 12px; color: var(--muted); font-weight: 700; padding: 8px 8px 4px; }
.rail-row {
  display: flex;
  align-items: center;
  gap: 9px;
  width: 100%;
  text-align: left;
  background: transparent;
  border: none;
  color: var(--ink);
  font: inherit;
  font-size: 0.98rem;
  padding: 8px 9px;
  border-radius: 8px;
  cursor: pointer;
  min-height: 38px;
}
.rail-row .icn { color: var(--muted); }
.rail-row.mel .icn { color: var(--note-blue); }
.rail-row.lyr .icn { color: #6b4fb0; }
.rail-row.arr .icn { color: #b5771a; }
.rail-row.add { color: var(--muted); }
.rail-row.sel { background: var(--cream); border: 1px solid var(--line); font-weight: 700; }
/* a row + its delete button (B032). The whole wrapper carries mel/lyr colour + sel state */
.rail-rowwrap { display: flex; align-items: center; border-radius: 8px; }
.rail-rowwrap .rail-row { flex: 1; min-width: 0; }
.rail-rowwrap.mel .icn { color: var(--note-blue); }
.rail-rowwrap.lyr .icn { color: #6b4fb0; }
.rail-rowwrap.sel { background: var(--cream); border: 1px solid var(--line); }
.rail-rowwrap.sel .rail-row { font-weight: 700; }
.rail-del {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: transparent;
  border: none;
  color: var(--muted);
  border-radius: 7px;
  padding: 4px;
  min-width: 30px;
  min-height: 30px;
  margin-right: 3px;
  cursor: pointer;
  opacity: 0;
  transition: opacity 0.12s;
}
.rail-rowwrap:hover .rail-del,
.rail-rowwrap:focus-within .rail-del { opacity: 1; }
.rail-del:hover { color: var(--red); background: #fff0ef; }
@media (hover: none) {
  .rail-del { opacity: 1; }
}
@media (hover: hover) {
  .rail-row:hover { background: rgba(139, 69, 19, 0.08); }
}
.rail-sep { border-top: 1px solid var(--line); margin: 6px 4px; }
.rail-backdrop { display: none; }

/* ≤900px = tablet + phone "drawer" band: the 288px side rail becomes a slide-in
   drawer so portrait tablets (768/834) get the full width for writing notes.
   Phones (≤760) are a subset — their rules are unchanged. Wide tablet / desktop
   (≥901, e.g. 1024 landscape) keep the sticky side rail. Paired with isMobileView()
   at 900px so the breadcrumb trigger opens the drawer (not collapse) in this band. */
@media (max-width: 900px) {
  .studio-app { display: block; }
  /* ใบ#112: the drawer stops at the bottom bar's top edge instead of running under it. The bar
     stays above the dimmed backdrop as before, so neither ever hides the other: a row reached
     with Tab in the drawer, or a bar button reached after it, is always fully in view
     (WCAG 2.4.11). No fixed bar (short window / on-screen keyboard) → full height. */
  .rail {
    position: fixed;
    top: 0;
    left: 0;
    height: calc(100dvh - var(--dock-bar-h, 0px));
    width: 90%;
    max-width: 340px;
    z-index: 80;
    border-radius: 0;
    max-height: none;
    transform: translateX(-102%);
    transition: transform 0.22s ease;
  }
  .rail.open { transform: none; }
  .studio-app.rail-hidden .rail { display: block; } /* drawer visibility is via .open, not collapse */
  .rail-mhead {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 2px 4px 8px;
    border-bottom: 1px solid var(--line);
    margin-bottom: 6px;
    font-weight: 700;
  }
  .rail-mhead > span { display: inline-flex; align-items: center; gap: 6px; }
  .rail-x {
    margin-left: auto;
    background: var(--cream);
    border: 1px solid var(--line);
    border-radius: 8px;
    padding: 4px 8px;
    min-height: 32px;
    color: var(--ink);
    cursor: pointer;
  }
  .rail-backdrop.open {
    display: block;
    position: fixed;
    inset: 0;
    background: rgba(30, 20, 5, 0.4);
    z-index: 75;
  }
}
@media (prefers-reduced-motion: reduce) {
  .rail { transition: none; }
}
/* ===== edit header (edhead — ps2 §③) ===== */
.edhead {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  background: #fffdf8;
  border: 1px solid var(--line);
  border-radius: 10px;
  padding: 7px 9px;
  margin: 0 0 10px;
}
/* issues11: the header sticks under the shell bar so the line tools (⋯ · ฮุก · ซ้ำ · ย้าย · ลบ)
   stay reachable from any line instead of forcing a scroll back to the top. `top` is measured
   (shellH) because the shell bar's height moves with the breakpoint. z-index sits above the
   editor content but below the shell bar (50), the floating preview (95) and the dock (90).
   DESKTOP ONLY — measured at 360px the header wraps to 6 rows / 256px, so pinning it there would
   eat a third of the phone screen for good. Making it stick on a phone needs the header to be
   short first, which is a different job (see docs/reports/editor-friction.md). */
@media (min-width: 761px) {
  .edhead {
    position: sticky;
    z-index: 20;
  }
}
/* breadcrumb button — opens the rail, shows "ท่อน A · ข้อ 1" (position only, not a menu) */
.ed-crumb {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  background: var(--cream);
  border: 1px solid var(--line);
  color: var(--brand);
  font: inherit;
  font-weight: 700;
  border-radius: 8px;
  padding: 6px 11px;
  min-height: 34px;
  cursor: pointer;
  max-width: 100%;
}
.ed-crumb-t { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ed-grow { flex: 1 1 8px; }
/* generic header icon button (24×24 target · WCAG 2.5.8) */
.ed-ico {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: #fff;
  border: 1px solid var(--line);
  color: var(--ink);
  border-radius: 8px;
  padding: 5px;
  min-width: 32px;
  min-height: 32px;
  cursor: pointer;
}
.ed-ico.on { background: var(--cream); border-color: var(--brand); color: var(--brand); }
.ed-ico.danger-ic { color: var(--red); }
/* layout segmented control: 1 ห้อง/แถว ⇄ ต่อกัน */
.ed-lay { display: inline-flex; border: 1px solid var(--line); border-radius: 8px; overflow: hidden; }
.ed-lay button {
  background: #fff;
  border: none;
  color: var(--muted);
  font: inherit;
  font-size: 0.85rem;
  padding: 6px 10px;
  min-height: 32px;
  cursor: pointer;
}
.ed-lay button + button { border-left: 1px solid var(--line); }
.ed-lay button.on { background: var(--cream); color: var(--brand); font-weight: 700; }
/* whole-song preview chip */
.ed-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  background: #fff;
  border: 1px solid var(--line);
  color: var(--ink);
  font: inherit;
  font-size: 0.88rem;
  border-radius: 8px;
  padding: 6px 10px;
  min-height: 32px;
  cursor: pointer;
}
.ed-chip.act { background: var(--cream); border-color: var(--brand); color: var(--brand); font-weight: 700; }
.ed-preview-grp { display: inline-flex; gap: 4px; }
.ed-quick { display: inline-flex; gap: 4px; }
/* ⋯ line-more popover (advanced settings for the active line) */
.ed-more-wrap { position: relative; display: inline-flex; }
.ed-more-menu {
  position: absolute;
  top: calc(100% + 4px);
  right: 0;
  z-index: 30;
  min-width: 240px;
  background: #fff;
  border: 1px solid var(--line);
  border-radius: 10px;
  box-shadow: 0 10px 28px rgba(60, 40, 10, 0.18);
  padding: 10px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.ed-more-title { font-weight: 700; color: var(--brand); font-size: 0.85rem; }
/* B091: line clear-parts actions in the ⋯ menu */
.ed-more-sep { border-top: 1px solid var(--line); margin: 2px 0; }
.ed-more-act {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  text-align: left;
  background: var(--cream);
  color: var(--ink);
  border: 1px solid var(--line);
  border-radius: 8px;
  padding: 8px 10px;
  font: inherit;
  font-size: 0.9rem;
  cursor: pointer;
  min-height: var(--touch-min);
}
.ed-more-act:hover { background: var(--cream-hover); border-color: var(--brand); }
/* in-context help: (?) legend + (i) tip */
.ed-legend {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 14px;
  background: var(--cream);
  border: 1px solid var(--line);
  border-radius: 8px;
  padding: 8px 12px;
  margin: 0 0 8px;
  font-size: 0.85rem;
  color: var(--ink);
}
.ed-legend b { color: var(--brand); font-family: 'Courier New', monospace; }
.ed-tip { margin: 0 0 10px; }
.ed-mini {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: #fff;
  border: 1px solid var(--line);
  color: var(--ink);
  border-radius: 7px;
  padding: 4px;
  min-width: 30px;
  min-height: 30px;
  cursor: pointer;
}
.ed-mini:disabled { opacity: 0.35; cursor: default; }
.ed-mini.danger-ic { color: var(--red); }
/* B092: move-bar ← → glyphs sized to read as directional (distinct from the ▶ play icon) */
.ed-bar-mv { font-size: 15px; line-height: 1; font-weight: 700; }
/* B092 responsive-split: on a phone (≤480) keep only ← → surfaced and fold สำเนา/ลบ back
   into ⋯ so the bar foot stays one row; tablet/desktop keep all four surfaced. */
.bar-menu-narrow { display: none; }
@media (max-width: 480px) {
  .bar-act-wide { display: none; }
  .bar-menu-narrow { display: flex; }
}
@media (hover: hover) {
  .ed-ico:hover,
  .ed-crumb:hover,
  .ed-chip:hover,
  .ed-mini:hover { background: var(--cream-hover); }
}
/* mobile: quick-struct (ฮุก·ซ้ำ·สำเนา·ลบบรรทัด) stays reachable on tablet/phone — the
   header just wraps to more rows; tighten spacing so it doesn't overflow */
@media (max-width: 760px) {
  .edhead { gap: 5px; padding: 6px; }
  .ed-quick { flex-wrap: wrap; }
  .ed-lay button { padding: 6px 8px; font-size: 0.8rem; }
  .ed-chip { padding: 6px 8px; font-size: 0.82rem; }
  /* B101 fix: on a phone the header wraps, so the ⋯ button can land anywhere. Its dropdown was
     anchored to that tiny wrapper (right:0 + 240px), so when ⋯ sat on the left the menu ran off
     the left edge and "คัดลอกบรรทัด" was hard to tap. Anchor it to the FULL-WIDTH header instead
     (edhead) + clamp width to the viewport, so it always opens on-screen wherever ⋯ wrapped to. */
  .edhead { position: relative; }
  .ed-more-wrap { position: static; }
  .ed-more-menu {
    top: calc(100% + 4px);
    right: 6px;
    left: auto;
    min-width: 0;
    width: max-content;
    max-width: calc(100vw - 16px);
  }
  /* same viewport clamp for the per-ห้อง ⋯ menu (holds "คัดลอกห้อง") — never wider than the screen */
  .ed-bar-menu { max-width: calc(100vw - 16px); }
}
/* read row (phase 4): the pair in sheet style, above the edit boxes */
/* จัดการ menu danger item + divider */
.sb-danger { color: var(--red); }
.sb-danger .icn { color: var(--red); }
.sb-dropdown .sep { border-top: 1px solid var(--line); margin: 4px 6px; }
/* menu panels (Open / Properties / History / Drafts) */
.panel-overlay {
  position: fixed;
  inset: 0;
  background: rgba(45, 42, 38, 0.5);
  z-index: 95;
  display: flex;
  align-items: flex-start;
  justify-content: center;
  padding: 60px 12px 20px;
  overflow: auto;
}
.panel-box {
  background: #fff;
  border-radius: 14px;
  padding: 18px 20px;
  max-width: 560px;
  width: 100%;
  box-shadow: 0 16px 44px rgba(60, 40, 10, 0.28);
}
.panel-head { display: flex; align-items: center; margin-bottom: 12px; }
.panel-head strong { font-size: 1.1rem; color: var(--brand); }
.panel-x { margin-left: auto; padding: 6px 8px; display: inline-flex; }
.panel-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
.panel-grid label { display: flex; flex-direction: column; gap: 4px; font-size: 0.9rem; color: var(--muted); }
.panel-grid label input { color: var(--ink); }
.panel-foot { display: flex; justify-content: flex-end; gap: 8px; margin-top: 18px; }
@media (max-width: 560px) {
  .panel-grid { grid-template-columns: 1fr; }
}
/* ===== clean editing strip (matches the wireframe) ===== */
.ed-line {
  background: #fffdf8;
  border: 1px solid var(--line);
  border-radius: 10px;
  padding: 10px 12px;
  margin-bottom: 10px;
}
.ed-line.line-active { border-color: var(--brand); }
/* A (editor-preview-refine): live per-bar preview IN PLACE — a tinted read-only render that
   sits directly above each ห้อง's own edit boxes and updates as you type. Sits at the top of the
   .ed-bar flex column, so it works the same in both layouts (1 ห้อง/แถว + ห้องต่อกัน). Scrolls
   horizontally on its own so a long bar never widens the column. */
.ed-bar-live {
  background: #fffdf5;
  border: 1px dashed var(--brand);
  border-radius: 6px;
  padding: 3px 6px;
  overflow-x: auto;
  min-width: 0;
  /* ใบ v3/pleng#119: the preview takes the width of its ห้อง and never sets it — at a big Aa on a
     phone the note columns below wrap, while one bar of notation cannot, so the bar scrolls
     inside this box instead of making the page scroll sideways. */
  contain: inline-size;
}
/* …and the bar inside keeps its own natural width (no squeezing the words onto two lines) */
.ed-bar-live :deep(.sheet-root) { width: max-content; min-width: 100%; }
/* B060: inline song-settings card */
.ed-settings { padding: 10px 12px; margin-bottom: 12px; }
/* flex-wrap so the ⚙ + song-action buttons + ✓ตรวจแล้ว stack onto a second row when the
   card is too narrow (mobile) instead of overflowing (B071) */
.ed-settings-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
/* B071: สร้างเพลงใหม่ / เลือกเพลง — ghost pills matching the ✓ตรวจแล้ว button next to them */
.ed-song-acts { display: inline-flex; gap: 6px; flex-wrap: wrap; }
.ed-song-act {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  background: #fff;
  border: 1px solid var(--line);
  color: var(--ink);
  font: inherit;
  font-size: 0.88rem;
  border-radius: 999px;
  padding: 5px 12px;
  min-height: 32px;
  cursor: pointer;
}
.ed-song-act:hover { border-color: var(--brand); color: var(--brand); }
.ed-settings-toggle {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  background: transparent;
  border: none;
  color: var(--brand);
  font: inherit;
  font-weight: 700;
  cursor: pointer;
  padding: 4px 2px;
  min-height: 34px;
}
.ed-chev-open { transform: rotate(180deg); }
.ed-settings-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
  gap: 10px 12px;
  margin-top: 10px;
}
.ed-settings-grid label { display: flex; flex-direction: column; gap: 4px; font-size: 0.85rem; color: var(--muted); }
.ed-settings-grid label input {
  color: var(--ink);
  min-height: 34px;
  padding: 4px 8px;
  border: 1px solid var(--line);
  border-radius: 8px;
}
/* อ้างอิง — a free-text line, so give it the width of two ordinary fields where there is
   room, and keep the live reading ("เล่มเล็ก 305") under it instead of beside it. */
.ed-settings-grid label.ed-refs { grid-column: span 2; }
@media (max-width: 520px) {
  .ed-settings-grid label.ed-refs { grid-column: auto; }
}
.ed-refs-hint { font-size: 0.78rem; line-height: 1.3; }
.ed-settings-grid .ed-footnote { grid-column: 1 / -1; }
.ed-settings-grid .ed-access { grid-column: 1 / -1; }
/* เปลี่ยนคีย์แล้วคอร์ดย้ายตาม — the question under the key field, full width */
.ed-settings-grid .ed-key-ask {
  grid-column: 1 / -1;
  display: flex; flex-wrap: wrap; align-items: center; gap: 8px;
  padding: 8px 10px; border: 1px solid var(--line); border-radius: 8px;
  font-size: 0.9rem;
}
.ed-wordnotes { display: flex; flex-direction: column; gap: 4px; }
.ed-wordnotes .ed-footnote-list li { display: flex; flex-wrap: wrap; align-items: center; gap: 2px 8px; margin: 3px 0; }
.ed-footnote-label { white-space: nowrap; }
.ed-footnote-input { flex: 1 1 14em; min-width: 0; font: inherit; font-size: 0.9rem; padding: 4px 6px; border: 1px solid var(--line); border-radius: 6px; color: var(--ink); }
.ed-footnote-warn .ed-footnote-input { border-color: #d97706; }
/* ใบ#178 รอบ 4 — the small note box that opens under a starred word box */
.syl-note-pop { position: absolute; top: 100%; left: 0; z-index: 40; margin-top: 4px; width: 16rem; max-width: calc(100vw - 32px); padding: 8px; background: var(--card, #fff); border: 1px solid var(--accent, #b45309); border-radius: 8px; box-shadow: 0 6px 18px rgba(0, 0, 0, 0.18); text-align: left; white-space: normal; }
.syl-note-row + .syl-note-row { margin-top: 8px; padding-top: 8px; border-top: 1px solid var(--line); }
.syl-note-title { display: block; font-size: 0.85rem; margin-bottom: 4px; color: var(--ink); }
.syl-note-text { width: 100%; box-sizing: border-box; font: inherit; font-size: 0.9rem; padding: 4px 6px; border: 1px solid var(--line); border-radius: 6px; resize: vertical; color: var(--ink); }
.syl-note-acts { display: flex; gap: 6px; justify-content: flex-end; margin-top: 4px; }
.ed-footnote-list { list-style: none; margin: 2px 0 0; padding: 0; font-size: 0.85rem; color: var(--muted); }
.ed-footnote-warn { color: #b45309; font-weight: 600; }
.ed-footnote-list li { margin: 1px 0; }
.ed-footnote-list b { margin-right: 4px; }
.ed-footnote-word { color: var(--ink); font-weight: 600; }
.ed-footnote-where { font-size: 0.9em; }
.ed-footnote-ctx { opacity: 0.7; font-weight: 400; margin: 0 0.3em; }
.ed-footnote textarea {
  color: var(--ink);
  font: inherit;
  font-size: 0.95rem;
  line-height: 1.5;
  padding: 6px 8px;
  border: 1px solid var(--line);
  border-radius: 6px;
  resize: vertical;
  min-height: 2.6em;
}
/* "✓ ตรวจแล้ว" toggle — ghost until ticked, then green (checked/verified) */
.ed-verify {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  background: #fff;
  border: 1px solid var(--line);
  color: var(--ink);
  font: inherit;
  font-size: 0.88rem;
  border-radius: 999px;
  padding: 5px 12px;
  min-height: 32px;
  cursor: pointer;
  white-space: nowrap;
}
.ed-verify:hover { border-color: var(--brand); color: var(--brand); }
.ed-verify.on { background: #2f7d4f; border-color: #2f7d4f; color: #fff; }
.ed-line-head { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-bottom: 8px; }
.ed-line-no { font-size: 0.82rem; color: var(--muted); font-weight: 700; }
.ed-line-tag {
  font-size: 0.72rem;
  color: var(--brand);
  background: var(--cream);
  border: 1px solid var(--line);
  border-radius: 6px;
  padding: 1px 7px;
}
.ed-line-actions { margin-left: auto; display: inline-flex; gap: 4px; align-items: center; }
/* ใบ v3/pleng#120 — the line's own ▲▼: only where the edit header is not pinned (≤ 760px) */
.ed-line-mv { display: none; }
@media (max-width: 760px) {
  .ed-line-mv { display: inline-flex; align-items: center; justify-content: center; min-width: var(--touch-min); min-height: var(--touch-min); font-size: 11px; font-weight: 700; line-height: 1; }
}
/* B056: จบเพลง per-line toggle — ghost when off, filled when the line ends the song */
.ed-line-end {
  font-size: 0.72rem;
  line-height: 1;
  padding: 4px 9px;
  border: 1px solid var(--line);
  border-radius: 999px;
  background: transparent;
  color: var(--muted);
  cursor: pointer;
  white-space: nowrap;
}
.ed-line-end:hover { border-color: var(--brand); color: var(--brand); }
.ed-line-end.on { background: var(--brand); border-color: var(--brand); color: #fff; }
/* ใบ v3/pleng#159 — meter from this line on; brand-coloured once the line switches meter */
.ed-line-ts { display: inline-flex; align-items: center; gap: 4px; font-size: 0.85rem; color: var(--muted); white-space: nowrap; }
.ed-line-ts.on { color: var(--brand); font-weight: 700; }
.ed-mini.on { background: var(--cream); border-color: var(--brand); color: var(--brand); }
.ed-line-opts {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
  align-items: center;
  padding: 8px 4px 10px;
  margin-bottom: 8px;
  border-bottom: 1px dashed var(--line);
}
.ed-opt-input {
  min-height: 32px;
  padding: 4px 8px;
  font-size: 0.85rem;
  border: 1px solid var(--line);
  border-radius: 8px;
  flex: 1 1 150px;
  min-width: 130px;
}
.ed-opt-check { display: inline-flex; align-items: center; gap: 4px; font-size: 0.85rem; color: var(--muted); }
/* the strip: bars laid out per the layout toggle (B035).
   lay-stack = 1 ห้อง/แถว (each bar its own full-width row) · lay-flow = ห้องต่อกัน (side by
   side, wrapping only when very long). stack is the default (matches the prototype). */
.ed-strip { display: flex; align-items: flex-start; gap: 10px; flex-wrap: wrap; position: relative; }
/* B118: cross-ห้อง tie/slur overlay. Absolute so it never becomes a flex item of the strip,
   and pointer-events:none so it can't steal a tap from the note/lyric boxes underneath.
   Screen-only (.no-print): printing goes through the แผ่นเพลง sheet, which draws its own. */
.ed-arc-layer {
  position: absolute;
  left: 0;
  top: 0;
  overflow: visible;
  pointer-events: none;
  z-index: 2;
}
/* same ink as the sheet's .tie-overlay so an arc looks identical on both surfaces */
.ed-arc-layer path { fill: var(--note-blue); stroke: none; }
.ed-strip.lay-flow { flex-direction: row; }
.ed-strip.lay-stack { flex-direction: column; align-items: stretch; gap: 8px; }
.ed-strip.lay-stack .ed-barline { display: none; } /* 1 bar/row — no vertical barline needed */
.ed-strip.lay-stack .ed-bar { width: 100%; }
.ed-strip.lay-stack .ed-addbar { align-self: flex-start; }
.ed-barline { align-self: stretch; width: 0; border-left: 2px solid var(--muted); margin: 4px 0; min-height: 44px; }
.ed-bar { display: flex; flex-direction: column; gap: 6px; border-radius: 8px; padding: 4px 2px 2px; }
/* ใบ v3/pleng#119: wrap here too (was nowrap) — only kicks in when a ห้อง is wider than the column
   (a big Aa): a whole ท่อน moves to the next row first, and only a ท่อน wider than the column wraps
   inside itself, so the notes still read in order and nothing scrolls sideways. */
.ed-bar .seg-strip { gap: 10px; flex-wrap: wrap; }
.ed-bar.bar-playing { background: var(--cream); box-shadow: 0 0 0 3px rgba(139, 69, 19, 0.15); }
.ed-bar-foot { display: flex; align-items: center; gap: 6px; font-size: 12px; }
.ed-bar-status { color: var(--muted); }
.ed-bar-status.bad { color: var(--red); font-weight: 700; }
.ed-bar-mark { font-family: 'Courier New', monospace; font-weight: 700; color: var(--brand); font-size: 12px; }
/* B055: ห้องยก (pickup) quick toggle — a small chip beside the beat status */
.ed-bar-pickup {
  font-size: 11px;
  line-height: 1;
  padding: 3px 7px;
  border: 1px solid var(--brand);
  border-radius: 999px;
  background: transparent;
  color: var(--brand);
  cursor: pointer;
  white-space: nowrap;
}
.ed-bar-pickup:hover { background: var(--cream-hover); }
.ed-bar-pickup.on { background: var(--brand); color: #fff; }
.ed-bar-acts { display: inline-flex; gap: 4px; margin-left: auto; }
.ed-bar-more-wrap { position: relative; }
/* ดูผล render: the clean bar drawn in place of the edit grid (tap to go back to editing) */
.ed-bar-render {
  border: 1px dashed var(--brand);
  border-radius: 8px;
  background: #fffdf5;
  padding: 8px 10px;
  cursor: pointer;
  min-height: 44px;
}
@media (hover: hover) {
  .ed-bar-render:hover { background: var(--cream); }
}
.ed-bar-menu {
  position: absolute;
  top: calc(100% + 4px);
  right: 0;
  z-index: 30;
  min-width: 210px;
  background: #fff;
  border: 1px solid var(--line);
  border-radius: 10px;
  box-shadow: 0 10px 28px rgba(60, 40, 10, 0.18);
  padding: 8px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.ed-bar-menu-row { display: flex; gap: 6px; }
.ed-bar-menu-row .tiny { flex: 1; }
.ed-bar-menu-check { display: flex; align-items: center; gap: 6px; font-size: 13px; color: var(--muted); }
.ed-addbar,
.ed-addline {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  background: #fff;
  border: 1px dashed var(--line);
  color: var(--muted);
  border-radius: 8px;
  padding: 6px 12px;
  min-height: 34px;
  cursor: pointer;
  font: inherit;
  font-size: 0.9rem;
}
.ed-addbar { align-self: center; }
.ed-addline { margin: 2px 0 6px; }
@media (hover: hover) {
  .ed-addbar:hover,
  .ed-addline:hover { background: var(--cream); color: var(--brand); border-color: var(--brand); }
}
.ed-count { font-size: 0.9rem; color: #2f7d4f; margin: 2px 0 8px; font-weight: 600; }
.ed-count.bad { color: var(--red); }
/* B101 clipboard: the paste "วาง…" buttons echo the ＋ add buttons but in brand colour so
   they read as an ACTION (a filled destination), not another dashed placeholder. */
.ed-addline-row { display: inline-flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.ed-paste {
  border-style: solid;
  border-color: var(--brand);
  color: var(--brand);
  background: var(--cream);
}
@media (hover: hover) {
  .ed-paste:hover { background: var(--brand); color: #fff; border-color: var(--brand); }
}
/* B101 clipboard tray — a sticky notice while a บรรทัด/ห้อง is held, so you always see what
   will be pasted no matter how far you scroll to the target ท่อน. */
.ed-clip {
  position: sticky;
  top: 6px;
  z-index: 5;
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  margin: 6px 0 10px;
  padding: 7px 12px;
  border: 1px solid var(--brand);
  border-radius: 10px;
  background: var(--cream);
  color: var(--ink);
  font-size: 0.9rem;
}
.ed-clip-what { display: inline-flex; align-items: center; gap: 6px; font-weight: 600; }
.ed-clip-hint { color: var(--muted); font-size: 0.82rem; margin-right: auto; }
.ed-clip-new {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 5px 11px;
  min-height: 32px;
  border: 1px solid var(--brand);
  border-radius: 8px;
  background: var(--brand);
  color: #fff;
  cursor: pointer;
  font: inherit;
  font-size: 0.85rem;
  white-space: nowrap;
}
.ed-clip-new:hover { filter: brightness(1.08); }
.ed-clip-x {
  padding: 5px 10px;
  min-height: 32px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: #fff;
  color: var(--muted);
  cursor: pointer;
  font: inherit;
  font-size: 0.82rem;
  white-space: nowrap;
}
@media (hover: hover) {
  .ed-clip-x:hover { border-color: var(--brand); color: var(--brand); }
}
/* the note-level tools (คัดลอก/ลบ โน้ต) are quiet until you hover / focus the column */
.seg-col .seg-tools { opacity: 0; transition: opacity 0.12s; }
.seg-col:hover .seg-tools,
.seg-col:focus-within .seg-tools { opacity: 1; }
@media (hover: none) {
  .seg-col .seg-tools { opacity: 1; }
}
.sheet-head { display: flex; align-items: center; gap: var(--sp-3); margin-bottom: var(--sp-2); }
.only-print { display: none; }
@media print {
  .only-print { display: block; }
}

/* ===== S3 responsive polish — mobile (≤760px) =====
   Desktop keeps its compact, mouse-precise density; on phones every editing
   control grows to the app's 44px touch standard (design tokens) and dense
   rows WRAP instead of pushing the page wider. Pure layout — no behaviour
   change, no logic touched, no colour hard-coded. */
@media (max-width: 760px) {
  /* ⭐ kill the horizontal page scroll: a wide bar wraps its note-columns
     instead of overflowing. Each column keeps chord·note·syllable stacked and
     aligned within itself, so wrapping COLUMNS never breaks the 1:1 note↔word
     alignment (a horizontal scroll box was rejected — it would clip the ◀▶
     align tools and the chord dropdown that pop above/below a cell). */
  .ed-bar .seg-strip { flex-wrap: wrap; column-gap: var(--sp-3); row-gap: var(--sp-4); }
  .ed-bar-render { overflow-x: auto; }
  .ed-bar-foot { flex-wrap: wrap; row-gap: var(--sp-1); }

  /* header + inline action buttons → full 44px hit targets */
  .ed-ico,
  .ed-mini,
  .fc-step { min-width: var(--touch-min); min-height: var(--touch-min); }
  .ed-crumb,
  .ed-verify,
  .ed-settings-toggle,
  .ed-lay button,
  .ed-chip,
  .ed-addbar,
  .ed-addline,
  .ed-line-end,
  .ed-bar-pickup { min-height: var(--touch-min); }

  /* dense secondary tools (bar ⋯ menu · arrangement ▲▼✎✕ · ◀▶ align) */
  .tiny,
  .slot-btn { min-width: var(--touch-min); min-height: var(--touch-min); }

  /* primary editing inputs under each note */
  .syl-box { min-height: var(--touch-min); }
  .chord-btn { min-height: 34px; }

  /* parts drawer (rail) — the mobile navigation */
  .rail-row { min-height: var(--touch-min); }
  .rail-del,
  .rail-x { min-width: var(--touch-min); min-height: var(--touch-min); }

  /* โครงเพลง rows + canvas header: fat touch targets (WCAG 2.5.8; SOP ≥44px),
     still a single-line row — ▲▼ stay side-by-side, just taller for the thumb */
  .srow { padding: 6px; gap: 5px; }
  .grip { min-width: 30px; min-height: 40px; }
  .srow-del,
  .srow-act,
  .cs-del { min-width: var(--touch-min); min-height: var(--touch-min); }
  .cs-act { min-height: var(--touch-min); }
  .updown button { width: 34px; height: 40px; font-size: 11px; }
  .addsec { min-height: var(--touch-min); }
}
/* ใบ v3/pleng#114 — phone (< 600px): the pinned ท่อน header is ONE row — ชื่อท่อน · ⚙▾ · ▲▼.
   The rest (ทำนอง · ผูกกับท่อน · แยกทำนอง · จังหวะ · คีย์ · ร้องรับทุกข้อ · 🗑) opens under it with
   the toggle (aria-expanded). Its `top` follows the site header sliding away / back.
   ใบ v3/pleng#118 — every screen narrower than 1024px too (COMPACT_Q in lib/headerHide.js): from
   600px the ท่อน header wrapped to 120px; one row is 50px (measured at 600, 712, 768, 884, 900). */
@media (max-width: 1023px) {
  .cshead { gap: 6px; padding: 2px 8px; margin-bottom: 8px; transition: top 0.2s ease; }
  .cshead .grip { display: none; }
  .cshead .cs-name { flex: 0 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .cs-moretgl {
    display: inline-flex; align-items: center; justify-content: center; gap: 2px; flex: 0 0 auto;
    min-width: var(--touch-min); min-height: var(--touch-min); padding: 0 8px;
    border: 1px solid var(--line); border-radius: 8px; background: #fff; color: var(--brand); cursor: pointer;
  }
  .cs-moretgl.on { border-color: var(--brand); }
  .cs-chev { transition: transform 0.2s ease; }
  .cs-moretgl.on .cs-chev { transform: rotate(180deg); }
  .cshead:not(.cs-open) .cs-more,
  .cshead:not(.cs-open) .cs-del { display: none; }
  .cshead.cs-open .cs-more {
    display: flex; flex-wrap: wrap; align-items: center; gap: 8px;
    order: 10; flex: 1 1 calc(100% - 56px); padding: 8px 0 6px; border-top: 1px solid var(--line);
  }
  /* 🗑 sits at the end of the opened settings, on their last line */
  .cshead.cs-open .cs-del { order: 11; align-self: flex-end; margin: 0 0 6px auto; }
}
/* ใบ#118 — 761–1023px: the edit header is pinned too, under the site header; it follows the header
   sliding away / back at the same pace as the ท่อน header under it */
@media (min-width: 761px) and (max-width: 1023px) {
  .edhead { transition: top 0.2s ease; }
}
@media (max-width: 1023px) and (prefers-reduced-motion: reduce) {
  .cshead,
  .edhead,
  .cs-chev { transition: none; }
}
/* ใบ#118 — a touch screen under 1024px: the ท่อน header's ▲▼ get the app's 44px touch size
   (WCAG 2.5.8; SOP ≥44px). They were 26×26 at 761–1023px and 34×40 up to 760px — now that the
   one-row ท่อน header reaches tablets, a finger needs the full square. A mouse keeps the small
   ones; from 1024px nothing changes. */
@media (max-width: 1023px) and (pointer: coarse) {
  .cshead .updown { gap: 4px; }
  .cshead .updown button { width: var(--touch-min); height: var(--touch-min); min-height: var(--touch-min); font-size: 11px; }
}
</style>
