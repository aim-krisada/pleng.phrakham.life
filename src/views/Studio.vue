<script setup>
// Studio = the single song SURFACE (US-01 / US-04). It is a THIN shell: it owns the
// current song + which of the three modes is shown, and mounts one component per mode.
// All editing lives in EditorMode; reading lives in SongViewer / SongSheet. A/B/C/D can
// evolve their own mode file without touching this shell (that is the whole point of
// DS-04's contract: every mode takes { song, tier } and emits change / save).
import { ref, computed, watch, watchEffect, onMounted, onUnmounted, nextTick } from 'vue'
import { pageBreaks } from '../lib/printPages.js'
import { useRoute, useRouter } from 'vue-router'
import { supabase } from '../supabase.js'
import { fetchCatalog, peekCatalog, FILE_KEEP_MS } from '../lib/catalogSource.js'
import { migrateToV2, resolveContent, lyricSetName, inLyricSet, songLangs, shownLangs, readerContent, langMarks, headTitles } from '../lib/songModel.js'
import { readCatalog, readSong, saveCatalog, isNetworkFailure } from '../lib/offlineSongs.js'
import { songBasename } from '../lib/songName.js'
import { loadBookPhrases, bookPhraseMap, bookPhraseNotice } from '../lib/bookPhrases.js'
import { stopPlayback } from '../lib/midi.js'
import { singTarget, keepInBox, SING_HANDS_OFF_MS } from '../lib/singFollow.js'
import { KEYS } from '../lib/chords.js'
import { noteBook } from '../lib/currentBook.js'
import { tier, canStore, canApprove, initAuth, shellMenu, currentSong, sheetLyricJoin, newSongRequest, songLangChoice, zhScript } from '../store.js'
import { loadT2S, t2sReady, isTrad, zhTextOf, simpContent } from '../lib/zhScript.js'
import { t } from '../lib/i18n.js'
import { withUiTitle } from '../lib/songTitle.js'
import { trackPage, songPageTitle, trackFeature, trackDeadEnd, songParts } from '../lib/analytics.js'
import { songBookRefs } from '../lib/bookCodes.js'
import { songBookName } from '../lib/bookshelf.js'
import Icon from '../components/Icon.vue'
import SongViewer from '../components/SongViewer.vue'
import NumberEntry from '../components/NumberEntry.vue'
import SongSheet from '../components/SongSheet.vue'
import LangToggle from '../components/LangToggle.vue'
import EditorMode from '../components/EditorMode.vue'
import { songFromMelody } from '../lib/copyMelody.js'
import { readViewMode, saveViewMode, VIEW_SHEET } from '../lib/viewMode.js'

const route = useRoute()
const router = useRouter()

// three views on one surface: ดู (ร้องตาม) · แผ่น (พิมพ์) · แก้ (แก้ไข)
const mode = ref('view')
// 717 — the lyric set the reader is on in ดู, carried across to แก้ไข so switching mode keeps
// the set you were looking at. 0 for every ordinary song (they never emit).
const viewSet = ref(0)
// bumped to force a fresh (blank) EditorMode when "สร้างเพลงใหม่" is used from the
// "เพลง ▾" panel — remounting is the clean way to reset the editor from the shell
// without reaching into its internal state (S2 create-new).
const editorNonce = ref(0)

// central song state — lifted to the shell so switching modes never loses work (US-01).
//   loadedSong : the raw DB row · changes only on load · hands the editor a song to (re)load
//   liveSong   : the current song incl. unsaved edits (editor emits `change`) · feeds ดู/แผ่น
const loadedSong = ref(null)
const liveSong = ref(null)

async function loadSong(id) {
  // Offline (lib/offlineSongs.js): the copy saved on this device stands in ONLY when the database
  // could not be reached at all — never when it answered "no such song", so a song deleted or
  // hidden since the copy was saved does not come back from it.
  const saved = await readSong(id)
  let data = null
  // Local first (พี่เอม 7 ธ.ค. 2569 — Supabase quota): a reader takes the song from the song list this page
  // already holds — catalog.json from GitHub alone, no database at all (lib/catalogSource.js) — so
  // opening a song costs the database nothing. The team (signed in on this device; read locally, no
  // network) still reads the full row, which the editor needs. Not in the list → the database, as before.
  const fromList = (await signedInHere()) ? null : await listRow(id)
  if (fromList) {
    data = fromList
  } else if (saved && navigator.onLine === false) {
    data = saved
  } else {
    let q = supabase.from('songs').select('*').eq('id', id)
    if (saved) q = q.retry(false) // a copy is on hand → no ~7 s of retries before using it
    const res = await q.single()
    data = res.data
    if (!data && saved && isNetworkFailure(res)) data = saved
  }
  // db/012: a trashed song is "gone" — do not render it as a live song. Anon never even
  // receives the row (RLS); this also covers a team member following a stale link. The
  // song is recoverable from จัดการ ▸ ถังขยะ, not from its public URL.
  if (!data || data.deleted_at) {
    loadedSong.value = null
    liveSong.value = null
    return
  }
  loadedSong.value = data
  liveSong.value = liveFromRow(data)
}
// the song as ดู/แผ่น read it, straight from a DB row (no unsaved edits)
function liveFromRow(data) {
  const { content } = migrateToV2(data.content)
  return {
    id: data.id,
    number: data.number,
    title_th: data.title_th,
    title_en: data.title_en,
    category: data.category, // ใบ#105 — which printed book the ตามต้นฉบับ phrasing comes from
    // db/030 — only chosen people see it: the team's list marks such songs (lib/catalogSource.js)
    closed: !!(data.closed || peekCatalog(true)?.find((r) => r.id === data.id)?.closed),
    content,
  }
}

// ---------- ใบ v3/pleng#145 — in and out of แก้ไข: ✎ on the ฝึกร้อง bar · ← กลับไปฝึกร้อง ----------
// In: the ✎ on the ฝึกร้อง bar opens the SAME song in แก้ไข. Out: the "← กลับไปฝึกร้อง" row at the top
// left of แก้ไข (พี่เอม picked ข้อเสนอ ก, 2 พ.ย. 2569 — the same corner as ใบ#146's "← ก่อนพิมพ์").
// ใบ v3/pleng#148 (พี่เปา 3 พ.ย. 2569) — ← goes back to ฝึกร้อง WITH the unsaved edits, to hear them, and ✎ comes
// back to them right where the editing was: "ควรกลับไปฟังได้แล้วกลับมาแก้ต่อได้เหมือนเมื่อก่อน". Nothing is
// thrown away, so there is nothing to ask — the editor stays mounted (v-show) and ฝึกร้อง plays liveSong,
// which the editor keeps current. (ใบ#145 asked first and offered only "ทิ้งแล้วกลับ" or staying.)
// สร้างเพลงใหม่ does replace the work, so that one still asks first, "แก้ต่อ" being the safe default.
const editorRef = ref(null)
const backBtn = ref(null)
const keepBtn = ref(null)
// what the "ยังไม่ได้บันทึก" question is about: null (closed) · 'new' (สร้างเพลงใหม่)
const leaveAsk = ref(null)
const LEAVE_TEXT = {
  new: { what: 'ถ้าเริ่มเพลงใหม่ตอนนี้ ที่แก้ไว้จะหาย', go: 'ทิ้งแล้วเริ่มใหม่' },
}
// ใบ v3/pleng#145 — a ฝึกร้อง page to go back to: the saved song, OR a draft the editor has open. รอตรวจ on the
// home page opens a draft straight in แก้ไข (/studio?draft=…), with no saved song behind it, so "← กลับไปฝึกร้อง"
// used to be missing there — พี่เอม 3 พ.ย. 2569: entering from รอตรวจ must look like entering with ✎, with a way
// back to hear the whole song. ฝึกร้อง plays what the editor holds, so it plays the draft.
// ใบ#148 (พี่เปา) — after อนุมัติและเผยแพร่ the draft is gone and the editor holds the published song (editingId),
// so that counts too: the ← no longer vanishes the moment a draft is approved.
const hasSingPage = computed(() => !!(loadedSong.value || editorRef.value?.currentDraftId || editorRef.value?.editingId))
// where the editing was, so ✎ after ← lands back on it instead of at the top (null = never left: open at the top)
let editScrollY = null
function openEditor() {
  mode.value = 'edit'
  const y = editScrollY ?? 0
  editScrollY = null
  nextTick(() => window.scrollTo({ top: y }))
}
function backToSing() {
  editScrollY = window.scrollY
  mode.value = 'view'
}
function ask(what) {
  leaveAsk.value = what
  nextTick(() => keepBtn.value?.focus())
}
function keepEditing() {
  leaveAsk.value = null
}
function discardAndGo() {
  leaveAsk.value = null
  startNew()
}

// ใบ v3/pleng#147 — สร้างเพลงใหม่ from the top bar / ☰ while this surface is open. Unsaved work in the editor
// (whichever mode is showing — the editor stays mounted) is never dropped silently: same question as ←.
watch(newSongRequest, () => {
  if (editorRef.value?.isDirty) return ask('new')
  startNew()
})

onMounted(async () => {
  initAuth()
  refreshCatalog()
  if (route.params.id) {
    await loadSong(route.params.id)
    trackPage(route.path, songPageTitle(loadedSong.value)) // ใบ#154 — counted once the song (and its book) is known
    noteFace()
    // A routed song opens in a reading view (US-01 AC1) — UNLESS the link asked for the editor.
    // `?mode=edit` is the ONE way in: it lets the landing page's ✏️ open a song straight in แก้ไข
    // (พี่เปา 30 ก.ค. บรรทัด 307 — "ล็อกอินแล้วมันก็ควรจะขึ้นให้มันเข้าไปได้เลยจากหน้าแรก ...
    // รวมไปถึงกดแก้ไขได้ด้วย"), instead of landing in ฝึกร้อง and making him press แก้ไข again.
    // Nothing else changes: a plain /song/:id link is byte-for-byte the old behaviour, and the
    // editor's own login/permission gates are untouched — this only picks which tab is showing.
    // ใบ v3/pleng#160 — otherwise the face this device used last: ฝึกร้อง, or แผ่นเพลง for a musician
    if (route.query.mode === 'edit') mode.value = 'edit'
    else if (readViewMode() === VIEW_SHEET) setViewMode('sheet')
    else mode.value = 'view'
  } else {
    // a bare /studio is a brand-new song → straight to the editor
    loadedSong.value = null
    liveSong.value = null
    mode.value = 'edit'
  }
})
// Switching songs while the shell stays mounted (the "เปิดเพลง" picker, or browser
// back/forward) keeps the CURRENT mode — US-05: a reader in ดู/แผ่น must not be
// bounced out, and picking a song must not jump into แก้. A fresh routed entry from a
// link still opens in ดู via onMounted above (that component mounts anew).
watch(
  () => route.params.id,
  async (id) => {
    if (!id) return
    await loadSong(id)
    trackPage(route.path, songPageTitle(loadedSong.value)) // ใบ#154
    noteFace()
    // picking another song while already in ฝึกร้อง must land at its top too (same rule as
    // a mode switch above); a route change also fires the router's scrollBehavior, so this is
    // just the belt-and-braces for the async-load timing.
    if (mode.value === 'view') nextTick(() => window.scrollTo({ top: 0 }))
  },
)

// Each mode may play audio (ดู listen-along · แก้ preview). The mode components stay
// mounted (v-show), so their own onUnmounted stop never fires on a switch — the shell
// stops any sound when you leave a mode. midi is a single global player, so one call does it.
// Entering ฝึกร้อง always opens at the very top of the song, never wherever the previous
// mode/song was scrolled to (พี่เปา, 2026-07-27). Mode-switch isn't a route change, so the
// router's scrollBehavior({top:0}) can't cover it — reset here on every switch INTO view.
// ใบ v3/pleng#160 — ฝึกร้อง ↔ แผ่นเพลง is one page with two faces, sharing one bottom bar and one player:
// the song keeps playing across that switch. Into or out of แก้ไข still stops it.
// ใบ v3/pleng#171 · #172 (หน้าสถิติ) — which face a song open used, and whether that face had anything to
// show: ฝึกร้อง on a song with no melody, แผ่นเพลง on a song with no chords. Called after trackPage, so the
// count lands on the right song even while the next song is loading.
function noteFace() {
  const s = loadedSong.value
  if (!s || !route.params.id) return
  const parts = songParts(s.content)
  if (mode.value === 'view' && !parts.notes) trackDeadEnd('sing_no_notes')
  if (mode.value === 'sheet' && previewFrom.value === 'view') {
    trackFeature('sheet')
    if (!parts.chords) trackDeadEnd('sheet_no_chords')
  }
}
watch(mode, (m, old) => {
  nextTick(noteFace)
  if (m === 'edit' || old === 'edit') stopPlayback()
  if (m === 'view') nextTick(() => window.scrollTo({ top: 0 }))
})

// Name the browser tab after the open song, so ANY print path (our button OR Ctrl+P)
// gets the right PDF filename — the print dialog suggests document.title. Restore the
// site's own title when leaving the surface. (US-I2: same "เพลง.พระคำ.ชีวิต - ชื่อ" base.)
const SITE_TITLE = document.title
watch(
  liveSong,
  (s) => {
    document.title = s ? songBasename(s) : SITE_TITLE
    // I1: the open song is the store SSOT for the navbar (title + DownloadTool) — every
    // mode + the editor feed liveSong, so this stays in sync as the song/title changes.
    currentSong.value = s
    // ใบ v3/pleng#189 — remember the เล่ม being sung from, so 🔍 lists its songs first
    if (s) noteBook(s.category)
  },
  { immediate: true },
)
onUnmounted(() => {
  document.title = SITE_TITLE
  currentSong.value = null
})

// the editor pushes every edit up here → previews follow + no work is lost on a switch
function onChange(song) {
  liveSong.value = song
}
// save persistence stays inside the editor (it owns the editing state + Supabase writes);
// this is the contract's observability hook, kept so the shell can react later if needed
function onSave() {}

// ใบ v3/pleng#190 — จีนเต็ม/จีนย่อ: traditional Chinese shown in simplified when the reader picked 简.
// The table loads once the song has Chinese words; until then the words show as stored.
const songZhText = computed(() => zhTextOf(liveSong.value?.content))
watch(songZhText, (t) => { if (t) loadT2S() }, { immediate: true })
const zhTrad = computed(() => (void t2sReady.value, isTrad(songZhText.value)))
function zhView(c) {
  void t2sReady.value // re-run once the table has loaded
  return zhScript.value === 'simp' ? simpContent(c) : c
}

// each reading surface wants the song in a slightly different shape
// B053 — carry the song's source books (book_refs) + scripture reference through to the
// reading view so ฝึกร้อง shows the same "แหล่งเพลง"/📖 captions as the catalog card. These
// live on the raw DB row (loadedSong), not on liveSong, so read them from there.
const viewerSong = computed(() =>
  liveSong.value
    ? {
        // ชื่อเพลงที่เว็บแปลเอง (lib/songTitle.js) หาด้วย id ⇒ ส่งแยกช่อง ⛔ ไม่ใส่ id เพราะ id ของหน้านี้มีผลกับการเล่นเสียง
        titleId: liveSong.value.id ?? loadedSong.value?.id,
        number: liveSong.value.number,
        title_th: liveSong.value.title_th,
        title_en: liveSong.value.title_en ?? loadedSong.value?.title_en, // ใบ v3/pleng#190
        // ใบ v1#158 — the public sees only the languages that are ตรวจแล้ว (the team sees all)
        content: zhView(readerContent(liveSong.value.content, canStore.value)), // ใบ #190 — 繁/简
        category: liveSong.value.category ?? loadedSong.value?.category, // ใบ#105 — which printed book this is
        book_refs: loadedSong.value?.book_refs,
        scripture: loadedSong.value?.scripture,
      }
    : null,
)
// 717 — แผ่นเพลง has no set switcher of its own, so it prints the set the reader last chose in
// ดู (viewSet · the first set until they pick one). Printing the raw song instead ran the sets
// together as ข้อ 1..13 — one sheet of words nobody sings in that order.
const sheetSetContent = computed(() => {
  const c = zhView(readerContent(liveSong.value?.content, canStore.value)) // ใบ v1#158 — hidden languages are not on the paper · ใบ #190 — 繁/简
  if (!c) return null
  const sets = Array.isArray(c.lyricSets) && c.lyricSets.length > 1
  if (!sets || !Array.isArray(c.arrangement)) return c
  return { ...c, arrangement: c.arrangement.filter((e) => inLyricSet(e, viewSet.value)) }
})
// ใบ v1#158 — the languages of the words on the paper: the same one choice as ฝึกร้อง and แก้ไข
const sheetLangList = computed(() => songLangs(sheetSetContent.value))
const sheetLangs = computed(() => shownLangs(songLangChoice.value, sheetLangList.value).shown)
const sheetLangMarks = computed(() => langMarks(sheetSetContent.value, canApprove.value))
const sheetContent = computed(() => {
  const c = sheetSetContent.value
  if (!c) return { key: 'C', timeSignature: '4/4', lines: [] }
  return { ...c, lines: resolveContent(c) } // SongSheet reads v1-shaped `lines`
})
// The name of the set on the paper. Two printouts of the same song number otherwise carry
// different words under an identical heading — same reason ฝึกร้อง stamps it (SongViewer).
// `titleText` is the plain name (number + title) the set name is added to.
const sheetSetName = computed(() => {
  const ls = liveSong.value?.content?.lyricSets
  return Array.isArray(ls) && ls.length > 1 ? lyricSetName(ls[viewSet.value], viewSet.value) : ''
})
const titleText = computed(() => {
  const s = liveSong.value
  if (!s) return 'เพลง'
  return (s.number != null ? s.number + '. ' : '') + (s.title_th || 'เพลง')
})
// ใบ v3/pleng#190 — the paper's title follows the language buttons, the same rule as ฝึกร้อง (SongViewer):
// English only ⇒ the English title · Thai and English ⇒ the Thai title with the English one under it.
// ใบ v3/pleng#190 — Chinese too (content.titles.zh): the same rule for every language (songModel.headTitles)
const sheetHeads = computed(() => {
  const s = liveSong.value
  if (!s) return { main: '', sub: '' }
  const song = { titleId: s.id ?? loadedSong.value?.id, title_en: s.title_en ?? loadedSong.value?.title_en, title_th: s.title_th, content: zhView(s.content) }
  return withUiTitle(headTitles(song, sheetLangs.value), song)
})
const sheetPrintTitle = computed(() => {
  let t = titleText.value
  if (sheetHeads.value.main) {
    const s = liveSong.value
    t = (s && s.number != null ? s.number + '. ' : '') + sheetHeads.value.main
  }
  return sheetSetName.value ? t + ' — ' + sheetSetName.value : t
})
const sheetPrintSubtitle = computed(() => sheetHeads.value.sub)

// ---------- ก่อนพิมพ์ — the sheet's settings (ใบ v3/pleng#146; were the แผ่นเพลง dock, DS dockkey-print-edit §1) ----------
// The sheet used to be locked to ครบ · สมุดเพลง · ตัวอักษร · คีย์เดิม. These controls let the
// user tune what the paper prints; defaults keep the old locked behavior.
const DISPLAY_OPTS = [
  { value: 'all', label: 'ครบ (เนื้อ+คอร์ด+โน้ต)', chord: true, note: true, lyric: true },
  { value: 'chord', label: 'เนื้อ+คอร์ด', chord: true, note: false, lyric: true },
  { value: 'note', label: 'เนื้อ+โน้ต', chord: false, note: true, lyric: true },
  { value: 'lyric', label: 'เนื้อล้วน', chord: false, note: false, lyric: true },
  { value: 'noteonly', label: 'โน้ตล้วน', chord: false, note: true, lyric: false },
]
const CHORD_OPTS = [
  { value: 'letter', label: 'คอร์ดตัวอักษร (A B C)' },
  { value: 'roman', label: 'คอร์ดโรมัน (I IV V)' },
  { value: 'hidden', label: 'ซ่อนคอร์ด' },
]
const sheetDisplay = ref('all')
const sheetChord = ref('letter')
const sheetBook = ref('songbook') // 'songbook' = ทำนองครั้งเดียว · 'full' = โน้ตทุกเที่ยว
const sheetKey = ref('C')
watch(() => liveSong.value?.content?.key, (k) => { if (k) sheetKey.value = k }, { immediate: true })

const printDisplayDef = computed(() => DISPLAY_OPTS.find((o) => o.value === sheetDisplay.value) || DISPLAY_OPTS[0])
const printShowChord = computed(() => printDisplayDef.value.chord && sheetChord.value !== 'hidden')
const printShowNote = computed(() => printDisplayDef.value.note)
const printShowLyric = computed(() => printDisplayDef.value.lyric)
const sheetPrintChordSystem = computed(() => (sheetChord.value === 'roman' ? 'roman' : 'letter'))
const sheetPrintMode = computed(() => (printShowLyric.value && !printShowNote.value && !printShowChord.value ? 'lyrics' : 'full'))
const keyOptions = computed(() =>
  KEYS.map((k) => ({ value: k, label: k + (k === liveSong.value?.content?.key ? ' (ต้นฉบับ)' : '') })),
)
// ใบ v3/pleng#101 — the lyrics-only lines of the sheet (เนื้อล้วน, and in สมุดเพลง every verse after the first that
// reuses the melody) can be written "ติดกันเป็นวรรค" like the songbook, the same way and with the same breaks
// as ฝึกร้อง (ใบ#100 · lib/lyricPhrase.js). Lines with notes above stay split — each syllable under its note.
// Remembered on this device for แผ่นเพลง alone (store.sheetLyricJoin — พี่เอม 5 ต.ค. 2569: each page keeps its own),
// so a new song opens the same way and a pick here never changes ฝึกร้อง.
// ใบ v3/pleng#105 — a third way: ตามต้นฉบับ, the breaks the printed songbook itself drew
// (lib/bookPhrases.js). Where the book has nothing for a line, that line keeps the tune's breaks
// and the page says so above the sheet.
const LYRIC_JOIN_OPTS = [
  { value: 'split', label: 'แยกพยางค์' },
  { value: 'join', label: 'ติดกันเป็นวรรคตามทำนอง' },
  { value: 'book', label: 'ตามต้นฉบับ (วรรคในหนังสือ)' },
]
const sheetHasLyricLines = computed(() => printShowLyric.value && (sheetDisplay.value === 'lyric' || sheetBook.value === 'songbook'))
// ใบ#105 — an unsaved edit replaces liveSong with the editor's own object, which carries no
// category, so read the book off the loaded row as well: the sheet keeps its phrasing while editing.
const bookSong = computed(() => (liveSong.value
  ? { number: liveSong.value.number, category: liveSong.value.category ?? loadedSong.value?.category }
  : null))
const sheetBookMap = computed(() => (sheetLyricJoin.value === 'book' ? bookPhraseMap(bookSong.value) : null))
const sheetBookNote = computed(() => (sheetLyricJoin.value === 'book' && sheetHasLyricLines.value
  ? bookPhraseNotice(bookSong.value, sheetBookMap.value, sheetContent.value.lines)
  : ''))
watchEffect(() => { if (sheetLyricJoin.value === 'book' && bookSong.value) loadBookPhrases(bookSong.value) })
// ใบ#128 — อ้างอิงเล่มอื่น on the printed head. ONE read point for every surface (lib/bookCodes
// songBookRefs), so the paper can never disagree with the catalog card or ฝึกร้อง.
// The `book_refs` fallback is load-bearing, not defensive: liveSong is built field by field above
// (and again by the editor on every keystroke), and `book_refs` is not one of those fields — so the
// refs DA imported live only on the loaded row. Drop the fallback and an imported song prints no
// อ้างอิง at all. Refs an author typed travel inside `content`, so those come through liveSong.
const sheetBookRefs = computed(() => (liveSong.value
  ? songBookRefs({ ...liveSong.value, book_refs: liveSong.value.book_refs ?? loadedSong.value?.book_refs })
  : []))

// พี่เอม 27 ธ.ค. 2569 — แผ่นเพลง names its เล่ม like ฝึกร้อง does (screen only; paper keeps its one-line head)
const sheetBookName = computed(() => {
  const category = liveSong.value?.category ?? loadedSong.value?.category
  return category ? songBookName({ category }) : ''
})

// ใบ v3/pleng#146 — every setting the แผ่นเพลง dock had, now a row in the ก่อนพิมพ์ panel (nothing taken away).
// ดาวน์โหลด (JSON · MP3) stays in ฝึกร้อง's ดาวน์โหลด button (ใบ#146 Notes 2).
const printSettings = computed(() => [
  { id: 'book', name: 'แบบแผ่น', value: sheetBook.value, set: (v) => (sheetBook.value = v), options: [{ value: 'songbook', label: 'สมุดเพลง (ทำนองครั้งเดียว)' }, { value: 'full', label: 'เต็ม (โน้ตทุกเที่ยว)' }] },
  // ใบ#160 — opened by the ฝึกร้อง | แผ่นเพลง switch, the key is the bottom bar's (one place to change it)
  ...(previewFrom.value === 'edit' ? [{ id: 'key', name: 'คีย์', value: sheetKey.value, set: (v) => (sheetKey.value = v), options: keyOptions.value }] : []),
  // ใบ#101 — only while the sheet has lyrics-only lines to write that way
  ...(sheetHasLyricLines.value ? [{ id: 'lyricjoin', name: 'เนื้อร้อง', value: sheetLyricJoin.value, set: (v) => (sheetLyricJoin.value = v), options: LYRIC_JOIN_OPTS }] : []),
  { id: 'display', name: 'แสดงผล', value: sheetDisplay.value, set: (v) => (sheetDisplay.value = v), options: DISPLAY_OPTS.map((o) => ({ value: o.value, label: o.label })) },
  { id: 'chord', name: 'คอร์ด', value: sheetChord.value, set: (v) => (sheetChord.value = v), options: CHORD_OPTS },
])

// ---------- ใบ v3/pleng#146 — the paper at its real size, the picture shrunk to fit · ซูม ----------
// The paper is laid out at real A4 size on every screen (210mm wide, the print font) and only its
// picture is scaled (transform) — so the lines break, the sheet fits them, and the pages count exactly
// as on paper, whatever the window or the zoom (lib/layoutRect.js says why it cannot be laid out small).
// It opens เต็มแผ่น — the whole width of the page in the column, never bigger than real size — and
// − / + step through ZOOMS (พี่เอม 3 พ.ย. 2569: "แสดงเป็น full ก่อน แล้วก็ zoom in zoom out ได้").
const PAPER_PX = (210 / 25.4) * 96
const ZOOMS = [0.25, 0.5, 0.75, 1, 1.5, 2]
const frameEl = ref(null)
const frameW = ref(0)
const paperH = ref(0)
const zoom = ref(null) // null = เต็มแผ่น
const fitZoom = computed(() => (frameW.value > 0 ? Math.min(1, frameW.value / PAPER_PX) : 1))
const scale = computed(() => zoom.value ?? fitZoom.value)
const canZoomIn = computed(() => scale.value < ZOOMS.at(-1) - 1e-3)
const canZoomOut = computed(() => scale.value > ZOOMS[0] + 1e-3)
function zoomIn() {
  const z = ZOOMS.find((v) => v > scale.value + 1e-3)
  if (z) zoom.value = z
}
function zoomOut() {
  const z = [...ZOOMS].reverse().find((v) => v < scale.value - 1e-3)
  if (z) zoom.value = z
}
function measureFrame() {
  frameW.value = frameEl.value?.clientWidth || 0
  paperH.value = paperEl.value?.offsetHeight || 0
}

// ---------- ใบ v3/pleng#146 — where page 2 (3, …) starts, drawn on the preview ----------
// The paper is A4 at its real size (see above), so the printable height is known: 297mm minus the
// @page margins 15 + 16mm. lib/printPages.js walks the sheet's lines the way the printer does (a ท่อน is
// kept whole when it fits on a page, else it breaks between lines) and returns where each new page
// begins; the preview draws a "หน้า 2" line there, so a long song never gets its end cut off unseen.
const paperEl = ref(null)
const breaks = ref([])
function measurePages() {
  const paper = paperEl.value
  const root = paper?.querySelector('.sheet-root')
  if (!root || mode.value !== 'sheet') return
  breaks.value = pageBreaks(paper, root)
}
let pagesRO = null
let pagesTimer = null
function schedulePages() {
  measureFrame()
  clearTimeout(pagesTimer)
  pagesTimer = setTimeout(measurePages, 60) // after the sheet's own fit-lines pass has settled
}
onMounted(() => {
  if (typeof ResizeObserver === 'function') {
    pagesRO = new ResizeObserver(schedulePages)
    watch([paperEl, frameEl], ([el, fr]) => {
      pagesRO.disconnect()
      if (el) pagesRO.observe(el)
      if (fr) pagesRO.observe(fr)
    }, { immediate: true })
  }
  document.fonts?.ready?.then(schedulePages)
})
onUnmounted(() => { pagesRO?.disconnect(); clearTimeout(pagesTimer) })
watch([mode, sheetContent, sheetBook, sheetKey, sheetDisplay, sheetChord, sheetLyricJoin, sheetLangs], () => nextTick(schedulePages))
const pageCount = computed(() => breaks.value.length + 1)
// the one set of SongSheet settings the paper is drawn with — ก่อนพิมพ์ and the sheet beside แก้ไข (ใบ#148).
// The fixed switches (song-head · screen-title · fit-lines) stay written on each SongSheet tag.
const paperSheetProps = computed(() => ({
  content: sheetContent.value,
  mode: sheetPrintMode.value,
  chordSystem: sheetPrintChordSystem.value,
  showChord: printShowChord.value,
  showNote: printShowNote.value,
  showLyric: printShowLyric.value,
  displayKey: sheetKey.value,
  songTitle: sheetPrintTitle.value,
  songSubtitle: sheetPrintSubtitle.value,
  bookRefs: sheetBookRefs.value,
  book: sheetBookName.value,
  scripture: loadedSong.value?.scripture || '',
  source: liveSong.value?.content?.sourceNote || '',
  songbook: sheetBook.value === 'songbook',
  lyricJoin: sheetLyricJoin.value !== 'split',
  bookPhrases: sheetBookMap.value,
  langs: sheetLangs.value,
}))
// ← back from ก่อนพิมพ์ = the page it was opened from: ฝึกร้อง (ใบ#146 ข้อ 5), or แก้ไข with every unsaved
// edit still there — พี่เปา checks how an edit will print and goes straight back to editing (พี่เอม 3 พ.ย. 2569).
// The editor stays mounted (v-show), and the paper is drawn from liveSong, which the editor keeps current.
const previewFrom = ref('view')
const previewBackLabel = computed(() => (previewFrom.value === 'edit' ? 'กลับไปแก้ไข' : 'กลับไปฝึกร้อง'))
function openPreview() {
  previewFrom.value = mode.value === 'edit' ? 'edit' : 'view'
  if (previewFrom.value === 'view') saveViewMode(VIEW_SHEET) // ใบ#160 — the same as tapping แผ่นเพลง
  mode.value = 'sheet'
  zoom.value = null // always opens เต็มแผ่น
  nextTick(() => { measureFrame(); window.scrollTo({ top: 0 }) })
}

// ใบ v3/pleng#160 — the bottom bar's ฝึกร้อง | แผ่นเพลง switch. แผ่นเพลง is the same paper as ก่อนพิมพ์, with the
// bar of ฝึกร้อง still under it (เล่น · คีย์ · the switch back). The device remembers the choice.
function setViewMode(m) {
  saveViewMode(m)
  if (m === 'sheet') {
    if (mode.value === 'sheet' && previewFrom.value === 'view') return
    previewFrom.value = 'view'
    mode.value = 'sheet'
    zoom.value = null
    nextTick(() => { measureFrame(); window.scrollTo({ top: 0 }) })
  } else {
    mode.value = 'view'
  }
}
// the key chosen on the bar is the key แผ่นเพลง is drawn in
function onViewKey(k) { if (k) sheetKey.value = k }

// ---------- ใบ v3/pleng#148 — แผ่นเพลงข้างหน้าแก้ไข บนจอคอม ----------
// On a wide screen the sheet sits on the right of แก้ไข: the same paper as ก่อนพิมพ์ (same settings,
// real A4 laid out, only the picture shrunk to the column), drawn from liveSong, which the editor
// pushes on every edit — so it follows the typing without a save. It replaces the editor's floating
// ดูผลทั้งเพลง window there, which covered the very rows being edited (พี่เอม 3 พ.ย. 2569).
// Narrower screens keep ดูแผ่นเพลง (ก่อนพิมพ์) as before.
const SIDE_MIN_W = 1280
const SIDE_KEY = 'pleng.editor.sidePaper'
const sideWide = ref(false)
let sideMQ = null
const syncSideWide = () => { sideWide.value = !!sideMQ?.matches }
const sideOpen = ref((() => {
  try { return localStorage.getItem(SIDE_KEY) !== '0' } catch { return true }
})())
watch(sideOpen, (v) => {
  try { localStorage.setItem(SIDE_KEY, v ? '1' : '0') } catch { /* ignore */ }
})
const sideReady = computed(() => mode.value === 'edit' && sideWide.value) // the editor drops its floating window
const showSide = computed(() => sideReady.value && sideOpen.value)
const sideFrameEl = ref(null)
const sidePaperEl = ref(null)
const sideScrollEl = ref(null)
const sideW = ref(0)
const sidePaperH = ref(0)
const sideScale = computed(() => (sideW.value > 0 ? Math.min(1, sideW.value / PAPER_PX) : 0.5))
function measureSide() {
  sideW.value = sideFrameEl.value?.clientWidth || 0
  sidePaperH.value = sidePaperEl.value?.offsetHeight || 0
}
// ใบ#148 ข้อ 6 — keep the line being edited in view on the sheet. A resolved sheet line knows which
// ท่อน (melody) and which of its lines it came from; the first one actually drawn is where its notes are
// (a reused ท่อน's words sit under the line that printed them).
function scrollSideToLine(atLine, always = false) {
  const box = sideScrollEl.value
  const id = editorRef.value?.activeStanzaId
  const li = typeof atLine === 'number' ? atLine : editorRef.value?.activeLine
  if (!showSide.value || !box || !id) return
  const lines = sheetContent.value.lines
  let el = null
  for (let i = 0; i < lines.length && !el; i++) {
    if (lines[i]._stanza !== id || lines[i]._stanzaLine !== li) continue
    const e = box.querySelector(`.song-line[data-li="${i}"]`)
    if (e && e.getClientRects().length) el = e
  }
  if (!el) return
  const br = box.getBoundingClientRect()
  const er = el.getBoundingClientRect()
  if (!always && er.top >= br.top && er.bottom <= br.bottom) return // already in view
  box.scrollTo({ top: box.scrollTop + er.top - br.top - box.clientHeight / 3, behavior: 'smooth' })
}
watch(() => [editorRef.value?.activeStanzaId, editorRef.value?.activeLine], () => nextTick(scrollSideToLine))
// ใบ#148 (พี่เปา 3 พ.ย. 2569) — the sheet also follows the editor's own scrolling: the line sitting a third of the
// way down the screen in the editor is brought into view on the sheet. The editor shows one melody's
// lines (.ed-line, in order), so a line's place among them is its line number in that melody.
// It moves ONCE, after the scrolling stops, and only when that line is off the sheet's view: following every
// scroll step restarted the sheet's own smooth scroll over and over, so it shook and never settled
// (พี่เปา, the same day: "ยังกระพริบอยู่เหมือน scroll ไม่ลงล็อก"). And while someone is scrolling the sheet
// itself it is left alone — their wheel reaching the sheet's end used to roll the page, which pulled the
// sheet back (CSS overscroll-behavior on .ed-side now keeps the wheel in the sheet as well).
let followKey = ''
let followTimer = 0
let sideTouchedAt = 0
const SIDE_HANDS_OFF_MS = 1500
function onSideTouched() { sideTouchedAt = Date.now() }
function followEditorScroll() {
  followTimer = 0
  if (Date.now() - sideTouchedAt < SIDE_HANDS_OFF_MS) return
  const box = sideScrollEl.value
  const id = editorRef.value?.activeStanzaId
  if (!showSide.value || !box || !id) return
  const mark = window.innerHeight / 3
  const rows = [...document.querySelectorAll('.ed-split-main .ed-line')]
  let li = -1
  rows.forEach((r, i) => { if (r.getBoundingClientRect().top <= mark) li = i })
  const key = id + ':' + li
  if (key === followKey) return
  followKey = key
  if (li < 0) return box.scrollTo({ top: 0, behavior: 'smooth' }) // above the first line (the song's settings): the sheet's top
  scrollSideToLine(li)
}
// waits for the page to stop scrolling (a timer, not requestAnimationFrame: rAF stops in a page that is not
// being painted — SongSheet says the same)
const FOLLOW_SETTLE_MS = 180
function onEditScroll() {
  if (!showSide.value) return
  clearTimeout(followTimer)
  followTimer = setTimeout(followEditorScroll, FOLLOW_SETTLE_MS)
}
// ใบ#148 (พี่เปา 4 พ.ย. 2569) — karaoke on the sheet: ฟังทั้งเพลง plays the set this sheet shows and lights
// the word being sung on it, and the sheet (not the editor) scrolls to keep that word in view — unless it
// was just scrolled by hand (lib/singFollow.js)
watch(() => [editorRef.value?.sungSeg, editorRef.value?.sungSyl], async ([seg, syl]) => {
  if (!showSide.value || Date.now() - sideTouchedAt < SING_HANDS_OFF_MS) return
  await nextTick()
  keepInBox(sideScrollEl.value, singTarget(sideScrollEl.value, seg, syl))
})
onMounted(() => window.addEventListener('scroll', onEditScroll, { passive: true }))
onUnmounted(() => { window.removeEventListener('scroll', onEditScroll); clearTimeout(followTimer) })
let sideRO = null
onMounted(() => {
  if (typeof window.matchMedia === 'function') {
    sideMQ = window.matchMedia(`(min-width: ${SIDE_MIN_W}px)`)
    syncSideWide()
    sideMQ.addEventListener?.('change', syncSideWide)
  }
  if (typeof ResizeObserver === 'function') {
    sideRO = new ResizeObserver(measureSide)
    watch([sideFrameEl, sidePaperEl], ([fr, el]) => {
      sideRO.disconnect()
      if (fr) sideRO.observe(fr)
      if (el) sideRO.observe(el)
    }, { immediate: true })
  }
})
onUnmounted(() => { sideMQ?.removeEventListener?.('change', syncSideWide); sideRO?.disconnect() })
watch([showSide, sheetContent], () => nextTick(measureSide))
// ใบ#148 (พี่เปา: "หน้าจอหลายครั้งก็กระพริบ ๆ เฉพาะแผ่นเพลง") — the editor pushes a new song object on every
// change, and each one made the sheet beside it redraw and re-fit. The sheet takes the paper's settings only
// once the typing pauses, and not at all when nothing on the paper changed.
const sideSheetProps = ref(null)
let sideSheetJson = ''
let sideSheetTimer = 0
function takeSideSheet() {
  const p = paperSheetProps.value
  const j = JSON.stringify(p)
  if (j === sideSheetJson) return
  sideSheetJson = j
  sideSheetProps.value = p
}
watch(paperSheetProps, () => {
  clearTimeout(sideSheetTimer)
  // nothing on screen to flicker yet (sheet closed, or the song still loading): take it straight away
  if (!showSide.value || !sideSheetProps.value?.content?.lines?.length) return takeSideSheet()
  sideSheetTimer = setTimeout(takeSideSheet, 250)
}, { immediate: true })
onUnmounted(() => clearTimeout(sideSheetTimer))

// ใบ v3/pleng#141 — the second row of the song page (เพลง ▾ + ฝึกร้อง · แผ่นเพลง · แก้ไข) is gone. A song opens
// in ฝึกร้อง; ✎ goes to แก้ไข (ใบ#145) and ← comes back; ก่อนพิมพ์ opens from ดาวน์โหลด › พิมพ์ in ฝึกร้อง
// (ใบ#146) and from "ดูแผ่นเพลง" in แก้ไข; finding another song is the top bar's ค้นหา.

// The เพลง ▾ picker's song-list fetch also kept this device's offline copy of the catalog fresh
// (ใบ#136) for someone who only ever opens songs from links. The picker is gone; the refresh stays.
// → the reader's song list (or null offline / on failure). Kept for FILE_KEEP_MS, so a song page opened
// soon after asks nothing again; older than that, the next song asks "what changed" once more.
let listAsk = null
let listAt = 0
function refreshCatalog() {
  listAt = Date.now()
  listAsk = (async () => {
    const cached = await readCatalog()
    if (cached && navigator.onLine === false) return null
    // the catalog file on GitHub + only what changed since (lib/catalogSource.js — Supabase quota)
    const { data } = await fetchCatalog({ quick: !!cached })
    if (data && data.length) saveCatalog(data)
    return data || null
  })().catch(() => null)
  return listAsk
}
async function signedInHere() {
  try { return !!(await supabase.auth.getSession())?.data?.session } catch { return true } // unsure → the database, as before
}
async function listRow(id) {
  const rows = await (listAsk && Date.now() - listAt < FILE_KEEP_MS ? listAsk : refreshCatalog())
  return (rows || []).find((r) => r.id === id) || null
}
// A blank editor: remount EditorMode (nonce) so it resets cleanly, drop the loaded song, switch to แก้ไข.
// Go to a bare /studio when the URL still names a song or a draft, so it matches "no song open" — AFTER the
// old editor is gone, so its own leave-guard cannot ask a second time about work already settled.
async function startNew() {
  shellMenu.value = null
  loadedSong.value = null
  liveSong.value = null
  editorNonce.value++
  mode.value = 'edit'
  await nextTick()
  if (route.fullPath !== '/studio') router.push('/studio')
  window.scrollTo({ top: 0 })
}
// ใบ v3/pleng#183 — สร้างเพลงใหม่จากทำนองนี้ (from แก้ไข › จัดการ): like startNew, but the new editor opens on the
// melody of the song that was open, every word box empty. The editor already asked about unsaved work.
async function startFromMelody(src) {
  shellMenu.value = null
  loadedSong.value = songFromMelody(src)
  liveSong.value = null
  editorNonce.value++
  mode.value = 'edit'
  await nextTick()
  if (route.fullPath !== '/studio') router.push('/studio')
  window.scrollTo({ top: 0 })
}
// ---------- print (US-06 / US-I3) ----------
// Just open the print dialog. The filename comes from document.title (set to the song
// on load, above); the page layout — centered title + running footer — is owned by
// SongSheet + lib/printChrome.js. Tell users to switch off the browser's own headers.
function printSheet() {
  // the browser suggests document.title as the PDF's name — the song's (see the liveSong watcher)
  window.print()
}

// ---------- the ONE shared dock (dock-core / N1) ----------
// ฝึกร้อง (SongViewer) and แก้ไข (EditorMode) each mount their OWN DockKey (ITEMS_SING · ITEMS_EDIT);
// ก่อนพิมพ์ has a settings panel instead of a bar (ใบ v3/pleng#146). They share the DockKey ENGINE (one file),
// so the bar and its Setting page feel identical across modes while each keeps its own
// descriptor list. The old single shared <StudioDock> has been removed.
</script>

<template>
  <div>
    <!-- ===== ดู — reading / sing-along view (WT-A owns SongViewer) ===== -->
    <!-- ใบ v3/pleng#160 — also under แผ่นเพลง opened from ฝึกร้อง: the page itself hides (`sheet`), its bottom bar stays -->
    <div v-show="mode === 'view' || (mode === 'sheet' && previewFrom === 'view')">
      <SongViewer
        v-if="viewerSong"
        :song="viewerSong"
        :zh-trad="zhTrad"
        :fav-id="route.params.id || ''"
        :sheet="mode === 'sheet'"
        @dock="viewDock = $event"
        @set="viewSet = $event"
        @edit="openEditor"
        @print="openPreview"
        @view-mode="setViewMode"
        @key="onViewKey"
      />
      <p v-else class="muted" style="padding: 16px">ยังไม่มีเพลงให้แสดง — ไปที่ “แก้” เพื่อเริ่มสร้างเพลง</p>
    </div>

    <!-- ===== ก่อนพิมพ์ (ใบ v3/pleng#146) — the A4 sheet as it will print + its settings. Opened from ฝึกร้อง's
         ดาวน์โหลด › พิมพ์. Desktop: paper left, settings right · phone: paper on top, settings below. ===== -->
    <div v-show="mode === 'sheet'" class="sheet-workspace">
      <div class="pv-top no-print">
        <!-- ใบ#160 — from ฝึกร้อง the way back is the switch on the bottom bar; ← stays for แก้ไข's ดูแผ่นเพลง -->
        <button v-if="previewFrom === 'edit'" type="button" class="ed-back-btn pv-back" :aria-label="previewBackLabel" :title="previewBackLabel" @click="mode = previewFrom">
          <Icon name="arrow-left" :size="20" /> ก่อนพิมพ์
        </button>
        <div class="pv-zoom" role="group" :aria-label="t('ซูมแผ่นเพลง')">
          <button type="button" class="pv-zbtn" :aria-label="t('ย่อ')" :disabled="!canZoomOut" @click="zoomOut"><Icon name="minus" :size="18" /></button>
          <span class="pv-zval" aria-live="polite"><NumberEntry :value="Math.round(scale * 100)" :min="25" :max="200" suffix="%" :label="t('ซูมแผ่นเพลง')" @set="(v) => (zoom = v / 100)" /></span>
          <button type="button" class="pv-zbtn" :aria-label="t('ขยาย')" :disabled="!canZoomIn" @click="zoomIn"><Icon name="plus" :size="18" /></button>
          <button type="button" class="pv-zfit" :aria-pressed="zoom === null ? 'true' : 'false'" @click="zoom = null">{{ t('เต็มแผ่น') }}</button>
        </div>
      </div>
      <!-- ใบ v1#158 — ไทย · English · 中文 (only for a song with words in more than one language) -->
      <LangToggle :has="sheetLangList" :marks="sheetLangMarks" :zh-trad="zhTrad" center />
      <div class="pv-body">
        <!-- the paper: A4 to scale on screen; on paper the same rules as ever (print pins the sheet to 1rem) -->
        <div ref="frameEl" class="pv-frame">
          <!-- the sizer takes the room the SHRUNK picture needs; the paper inside is real size -->
          <div class="pv-sizer" :style="{ width: PAPER_PX * scale + 'px', height: paperH * scale + 'px' }">
          <div ref="paperEl" class="card pv-paper" data-layout-scale :style="{ transform: `scale(${scale})`, '--k': scale }">
            <!-- ใบ v3/pleng#105 — ตามต้นฉบับ: say plainly when the book has no phrasing for this
                 song, so the reader knows the spacing fell back to the tune. Never printed. -->
            <p v-if="sheetBookNote" class="book-note no-print" role="status">{{ t(sheetBookNote) }}</p>
            <!-- B059: แผ่นเพลง prints like a hymn book — each melody once, reused verses as
                 lyrics only (songbook). The settings beside it tune what prints. -->
            <SongSheet v-bind="paperSheetProps" song-head screen-title fit-lines @measured="schedulePages" />
            <!-- ใบ#146 ข้อ 6 — where each new page starts (screen only) -->
            <div v-for="(y, i) in breaks" :key="i" class="pv-break no-print" :style="{ top: y + 'px' }" aria-hidden="true">
              <span>{{ t('หน้า {n}', { n: i + 2 }) }}</span>
            </div>
          </div>
          </div>
        </div>
        <aside class="pv-set no-print" :aria-label="t('ตั้งค่าแผ่นเพลง')">
          <label v-for="s in printSettings" :key="s.id" class="pv-row" :data-setting="s.id">
            <span class="pv-lbl">{{ t(s.name) }}</span>
            <select class="pv-sel" :value="s.value" @change="s.set($event.target.value)">
              <option v-for="o in s.options" :key="o.value" :value="o.value">{{ t(o.label) }}</option>
            </select>
          </label>
          <p class="pv-pages" role="status">{{ pageCount === 1 ? t('ทั้งหมด 1 หน้า A4') : t('ทั้งหมด {n} หน้า A4', { n: pageCount }) }}</p>
          <button type="button" class="pv-print" @click="printSheet">
            <Icon name="printer" :size="20" /> {{ t('พิมพ์ / บันทึก PDF') }}
          </button>
        </aside>
      </div>
    </div>

    <!-- ===== แก้ — the editor (WT-D owns EditorMode). v-show keeps it mounted so its
         in-progress state survives every mode switch. -->
    <!-- ใบ v3/pleng#145 — ← กลับไปฝึกร้อง, top left of แก้ไข (ข้อเสนอ ก). Only when there IS a song to go back
         to — a saved song, or a draft opened from รอตรวจ: a brand-new song (/studio) has no ฝึกร้อง page yet.
         ใบ v3/pleng#141 — ดูแผ่นเพลง, top right: one tap to see the edit as it will print, unsaved work included,
         and ← there comes back here. Shown for a new song too. -->
    <div v-if="mode === 'edit'" class="ed-back no-print">
      <button v-if="hasSingPage" ref="backBtn" type="button" class="ed-back-btn" @click="backToSing">
        <Icon name="arrow-left" :size="20" /> กลับไปฝึกร้อง
      </button>
      <!-- ใบ#148 ข้อ 4 — on a wide screen ดูแผ่นเพลง opens and closes the sheet beside the editor (remembered),
           พี่เอม 3 พ.ย. 2569; ก่อนพิมพ์ is then the พิมพ์ button on the sheet. Narrower: it opens ก่อนพิมพ์ as before. -->
      <button v-if="sideReady" type="button" class="ed-sheet-btn" :class="{ on: sideOpen }" :aria-pressed="sideOpen ? 'true' : 'false'" @click="sideOpen = !sideOpen">
        <Icon :name="sideOpen ? 'panel-right-close' : 'panel-right-open'" :size="18" /> ดูแผ่นเพลง
      </button>
      <button v-else type="button" class="ed-sheet-btn" @click="openPreview">
        <Icon name="file-text" :size="18" /> ดูแผ่นเพลง
      </button>
    </div>
    <div v-if="leaveAsk" class="ed-leave-scrim no-print" @click.self="keepEditing" @keydown.esc="keepEditing">
      <div class="ed-leave" role="alertdialog" aria-modal="true" aria-labelledby="ed-leave-t" aria-describedby="ed-leave-d">
        <b id="ed-leave-t" class="ed-leave-t">ยังไม่ได้บันทึก</b>
        <p id="ed-leave-d" class="ed-leave-d">{{ LEAVE_TEXT[leaveAsk].what }}</p>
        <div class="ed-leave-btns">
          <button type="button" class="ed-leave-b" @click="discardAndGo">{{ LEAVE_TEXT[leaveAsk].go }}</button>
          <button ref="keepBtn" type="button" class="ed-leave-b primary" @click="keepEditing">แก้ต่อ</button>
        </div>
      </div>
    </div>
    <div class="ed-split" :class="{ on: showSide }">
      <EditorMode
        ref="editorRef"
        v-show="mode === 'edit'"
        :key="editorNonce"
        class="ed-split-main"
        :song="loadedSong"
        :tier="tier"
        :active="mode === 'edit'"
        :initial-set="viewSet"
        :side-paper="sideReady"
        :play-content="showSide ? sideSheetProps?.content : null"
        @change="onChange"
        @save="onSave"
        @from-melody="startFromMelody"
      />
      <!-- ใบ v3/pleng#148 — the sheet beside แก้ไข on a wide screen: the ก่อนพิมพ์ paper, following every edit -->
      <aside
        v-if="showSide"
        ref="sideScrollEl"
        class="ed-side no-print"
        aria-label="แผ่นเพลง (เปลี่ยนตามที่แก้)"
        @wheel.passive="onSideTouched"
        @touchstart.passive="onSideTouched"
        @pointerdown="onSideTouched"
      >
        <div class="ed-side-top">
          <button type="button" class="ed-side-print" @click="openPreview">
            <Icon name="printer" :size="16" /> ก่อนพิมพ์
          </button>
        </div>
        <div ref="sideFrameEl" class="pv-frame ed-side-frame">
          <div class="pv-sizer" :style="{ width: PAPER_PX * sideScale + 'px', height: sidePaperH * sideScale + 'px' }">
            <div ref="sidePaperEl" class="card pv-paper" data-layout-scale :style="{ transform: `scale(${sideScale})`, '--k': sideScale }">
              <SongSheet v-bind="sideSheetProps" song-head screen-title fit-lines :playing-seg="editorRef?.sungSeg" :playing-syl="editorRef?.sungSyl" @measured="measureSide" />
            </div>
          </div>
        </div>
      </aside>
    </div>
    <!-- ฝึกร้อง (SongViewer) and แก้ไข (EditorMode) mount their OWN DockKey; ก่อนพิมพ์ has its settings
         panel (ใบ#146). The shared StudioDock is retired. -->
  </div>
</template>

<style scoped>
/* ใบ#145 — ← กลับไปฝึกร้อง: a plain text button at the top left, like ใบ#146's "← ก่อนพิมพ์" */
.ed-back { display: flex; align-items: center; gap: var(--sp-2); margin: 0 0 var(--sp-2); }
/* ใบ#141 — ดูแผ่นเพลง sits at the right end of the same row */
.ed-sheet-btn {
  display: inline-flex; align-items: center; gap: 6px; margin-left: auto;
  min-height: var(--touch-min); padding: 0 14px;
  border: 1px solid var(--line); border-radius: 10px; background: #fff;
  color: var(--brand); font: inherit; font-weight: 700; font-size: var(--fs-sm); cursor: pointer;
}
@media (hover: hover) { .ed-sheet-btn:hover { background: var(--cream); } }
.ed-back-btn {
  display: inline-flex; align-items: center; gap: 8px;
  min-height: var(--touch-min); padding: 0 12px 0 6px;
  border: 1px solid transparent; border-radius: 10px; background: transparent;
  color: var(--brand); font: inherit; font-weight: 700; font-size: var(--fs-md); cursor: pointer;
}
@media (hover: hover) { .ed-back-btn:hover { border-color: var(--line); background: var(--cream); } }
/* ใบ#148 — ดูแผ่นเพลง as an on/off switch for the sheet beside the editor: lit while it is open */
.ed-sheet-btn.on { background: var(--cream); border-color: var(--brand); }
/* ใบ#148 — ก่อนพิมพ์ on the sheet's own top edge, stays put while the sheet scrolls */
.ed-side-top {
  position: sticky; top: -10px; z-index: 1; display: flex; justify-content: flex-end;
  margin: -10px -10px 8px; padding: 6px 10px; background: var(--cream, #faf7f2); border-bottom: 1px solid var(--line);
}
.ed-side-print {
  display: inline-flex; align-items: center; gap: 6px; min-height: 36px; padding: 0 12px;
  border: 1px solid var(--line); border-radius: 8px; background: #fff;
  color: var(--brand); font: inherit; font-weight: 700; font-size: var(--fs-sm); cursor: pointer;
}
@media (hover: hover) { .ed-side-print:hover { background: var(--cream); } }
/* ใบ#148 — editor left, sheet right. The page widens to the window for it (the studio column caps at
   1160px, which would leave the editor too narrow beside the paper). The sheet stays in view while the
   editor scrolls: sticky under the top bar, ending above the editor's bar at the bottom (--dock-clear). */
.ed-split.on { display: flex; align-items: flex-start; gap: var(--sp-4); }
.ed-split.on > .ed-split-main { flex: 1 1 0; min-width: 0; }
.ed-side {
  flex: 0 0 38%; max-width: 640px; min-width: 0;
  position: sticky; top: 72px;
  max-height: calc(100vh - 72px - var(--dock-clear, 160px) - 8px);
  overflow-y: auto; overflow-x: hidden;
  overscroll-behavior: contain; /* the wheel at the sheet's end stays in the sheet, never rolls the page under it */
  border: 1px solid var(--line); border-radius: 12px; background: var(--cream, #faf7f2); padding: 10px;
}
.ed-side-frame { overflow: visible; }
:global(main.container.studio-wide:has(.ed-split.on)) { max-width: 100%; }

/* the "ยังไม่ได้บันทึก" question — a small centered card over a dimmed page */
.ed-leave-scrim {
  position: fixed; inset: 0; z-index: 200; background: rgba(0, 0, 0, 0.42);
  display: flex; align-items: center; justify-content: center; padding: 16px;
}
.ed-leave { width: 100%; max-width: 340px; background: #fff; border-radius: 14px; padding: 18px; box-shadow: 0 12px 32px rgba(0, 0, 0, 0.25); }
.ed-leave-t { font-size: var(--fs-md); }
.ed-leave-d { margin: 6px 0 0; color: var(--ink); line-height: 1.5; }
.ed-leave-btns { display: flex; justify-content: flex-end; gap: 8px; margin-top: 16px; flex-wrap: wrap; }
.ed-leave-b {
  min-height: var(--touch-min); padding: 0 16px; border-radius: 10px; font: inherit; font-weight: 700; cursor: pointer;
  border: 1px solid var(--line); background: #fff; color: var(--ink);
}
.ed-leave-b.primary { background: var(--brand); border-color: var(--brand); color: #fff; }

/* โหมดแผ่น (US-06): พิมพ์ is now the shared dock's print tool (N1). Leave room so the
   fixed dock never covers the last staff line. */
.sheet-workspace {
  padding-bottom: 88px;
}
/* ใบ v3/pleng#108 — on a phone the dock is a bar glued to the bottom and the footer sits right
   on top of it (App.vue measures the bar), so only a small gap is needed below the sheet.
   (Kept as it was: printing reads these rules too, so the printed page count stays the same.) */
@media (max-width: 760px) {
  .sheet-workspace { padding-bottom: 24px; }
}
/* ใบ v3/pleng#111 — on screen the bar is glued to the bottom at EVERY width, so the same small
   gap applies everywhere. Screen only: print keeps the rules above, page count unchanged. */
@media screen {
  .sheet-workspace { padding-bottom: 24px; }
}
/* ใบ v3/pleng#146 — ก่อนพิมพ์: the sheet on the A4 page it will print on.
   ใบ#130 found that where lines break depends only on how many font-sizes wide the text box is: on paper
   that is 178mm (A4 210mm − 16mm margins each side) at the print size 1rem. So the paper here IS that
   page — 210mm wide, the @page margins as padding, 1rem type — laid out at real size on every screen, and
   only its picture is scaled (the inline transform, worked out in the script) to เต็มแผ่น or the zoom.
   The sizer around it takes the room the scaled picture needs. The top-bar Aa does not enlarge it: this
   page shows the paper, and the paper's size is fixed (ใบ#140). Print ignores the picture (see below). */
.pv-top { display: flex; align-items: center; flex-wrap: wrap; gap: var(--sp-2); margin: 0 0 var(--sp-2); }
.pv-zoom { display: inline-flex; align-items: center; gap: 4px; margin-left: auto; }
.pv-zbtn, .pv-zfit {
  display: inline-flex; align-items: center; justify-content: center;
  min-width: var(--touch-min); min-height: var(--touch-min); padding: 0 10px;
  border: 1px solid var(--line); border-radius: 10px; background: #fff; color: var(--ink);
  font: inherit; font-size: var(--fs-sm); cursor: pointer;
}
.pv-zbtn:disabled { opacity: 0.4; cursor: default; }
.pv-zfit[aria-pressed='true'] { border-color: var(--brand); color: var(--brand); font-weight: 700; }
.pv-zval { min-width: 3.2em; text-align: center; font-size: var(--fs-sm); font-variant-numeric: tabular-nums; color: var(--muted); }
.pv-body { display: flex; gap: var(--sp-4); align-items: flex-start; }
.pv-frame { flex: 1 1 auto; min-width: 0; }
.pv-set {
  flex: 0 0 300px; position: sticky; top: calc(var(--sp-4) + 64px);
  display: flex; flex-direction: column; gap: 10px;
  border: 1px solid var(--line); border-radius: 12px; background: #fff; padding: 14px;
}
.pv-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; min-height: var(--touch-min); border-bottom: 1px solid var(--line); }
.pv-lbl { font-size: var(--fs-sm); color: var(--ink); flex: 0 0 auto; }
.pv-sel {
  min-width: 0; max-width: 62%; min-height: 36px; border: 1px solid var(--line); border-radius: 8px;
  background: #fff; color: var(--brand); font: inherit; font-size: var(--fs-sm); font-weight: 700; padding: 0 6px;
}
.pv-pages { margin: 2px 0 0; font-size: var(--fs-xs); color: var(--muted); text-align: center; }
.pv-print {
  display: inline-flex; align-items: center; justify-content: center; gap: 8px;
  min-height: 48px; border: 0; border-radius: 12px; background: var(--brand); color: #fff;
  font: inherit; font-weight: 700; font-size: var(--fs-md); cursor: pointer;
}
@media (hover: hover) { .pv-print:hover { filter: brightness(1.06); } }
/* phone (ใบ#146 ข้อ 4): paper on top, settings below */
@media (max-width: 760px) {
  .pv-body { flex-direction: column; gap: var(--sp-3); }
  .pv-frame { width: 100%; }
  .pv-set { flex: 0 0 auto; width: 100%; position: static; }
}
@media screen {
  .pv-frame { overflow-x: auto; }
  .pv-sizer { position: relative; margin: 0 auto; }
  .pv-paper {
    position: absolute; top: 0; left: 0;
    box-sizing: border-box; width: 210mm; min-height: 297mm;
    margin: 0; padding: 15mm 16mm 16mm; /* the @page margins, 15mm 16mm 16mm */
    transform-origin: 0 0;
    background: #fff; border: 0; border-radius: 2px;
    /* the paper's edge is a shadow, not a border: a border would take width from the text box */
    box-shadow: 0 0 0 calc(1px / var(--k, 1)) var(--line), 0 2px 10px rgba(0, 0, 0, 0.12);
    font-size: 1rem; /* the print size */
  }
  .pv-paper :deep(.sheet-root) { width: 100%; font-size: inherit; }
  /* title and head exactly as print draws them (SongHead's @media print) */
  .pv-paper :deep(.sheet-print-title.on-screen) {
    display: block; text-align: center; color: #000; line-height: normal;
    font-size: 16pt; font-weight: 700; margin: 0 0 6mm;
  }
  .pv-paper :deep(.sheet-print-title.on-screen.has-head) { margin-bottom: 0.5mm; }
  /* ใบ v3/pleng#190 — the English title under the Thai one: smaller and not bold, as print draws it */
  .pv-paper :deep(.sheet-print-title.sheet-subtitle.on-screen) { font-size: 12pt; font-weight: 400; margin-top: -5mm; }
  .pv-paper :deep(.sheet-head) {
    font-size: 10pt; line-height: 4mm; height: 4mm;
    white-space: nowrap; color: #000; margin: 0 0 1.5mm;
  }
  /* the page-start line and its label keep their on-screen size whatever the picture's scale */
  .pv-break {
    position: absolute; left: 0; right: 0; height: 0;
    border-top: calc(2px / var(--k, 1)) dashed var(--red, #c0392b); pointer-events: none;
  }
  .pv-break span {
    position: absolute; right: calc(6px / var(--k, 1)); bottom: 0;
    transform: scale(calc(1 / var(--k, 1))); transform-origin: right bottom;
    font-size: 12px; font-weight: 700; white-space: nowrap;
    color: var(--red, #c0392b); background: #fff; padding: 0 6px; border-radius: 6px;
  }
}
/* ใบ#105 — the "the book has no phrasing for this song" notice above the sheet (screen only) */
.book-note {
  margin: 0 auto 0.6rem; max-width: 42rem; padding: 0.4rem 0.7rem; border-radius: 8px;
  font-size: 0.8rem; line-height: 1.5; text-align: center;
  color: var(--muted, #6b7280); background: var(--surface-2, rgba(127, 127, 127, 0.08));
}
@media print {
  .pv-body, .pv-frame, .pv-sizer { display: block; }
  /* the picture's size and scale are screen-only (inline styles, hence !important) */
  .pv-sizer { width: auto !important; height: auto !important; }
  .pv-paper { transform: none !important; }
  /* the paper's font is 1rem whatever the screen did (ใบ#130 · ใบ#140), so the page count never moves */
  .pv-paper { font-size: 1rem !important; }
}


</style>
