<script setup>
import { shownTitle } from '../lib/songTitle.js'
import { scriptureText } from '../lib/scripture.js'
import { ref, computed, onMounted, onUnmounted, watch, nextTick } from 'vue'
import { useRouter, useRoute } from 'vue-router'
import { supabase } from '../supabase.js'
import { fetchCatalog, peekCatalog } from '../lib/catalogSource.js'
import { SAMPLE_SONGS } from '../data/sample-songs.js'
import { filterSongs, searchSnippet, normalize } from '../lib/songSearch.js'
import { lyricSetName, altTitles } from '../lib/songModel.js'
import { hasHan, loadT2S, t2sReady, toSimp } from '../lib/zhScript.js'
import { zhScript } from '../store.js'
import { songRefLabels } from '../lib/bookCodes.js'
import {
  orderedBooks,
  songsInBook,
  visibleSongs,
  showVerifiedBadge,
  showUnverifiedBadge,
  verifiedProgress,
  unfinishedCount,
  FALLBACK_KEY,
  songBookName,
} from '../lib/bookshelf.js'
import { pendingReview } from '../lib/reviewQueue.js'
import { PICKABLE_SORTS, DESC, dirLabel, flipDir } from '../lib/songSort.js'
import { bookSortState, chooseSort } from '../lib/sortPref.js'
import { WORK_WORDS } from '../i18n/workWords.js'
import { session, canApprove, pageShare } from '../store.js'
import { readCatalog, saveCatalog, offlineSince, savedDateLabel } from '../lib/offlineSongs.js'
import { favorites, favoriteSongs, storageOk, addFavorites, favOrder, moveFavorite, toggleFavorite } from '../lib/favorites.js'
import { favListLink, parseFavParam } from '../lib/favLink.js'
import { isPicked, setPicked, setAllPicked, skipped, bookSongPicks, bookPicks, startQueue, updateQueue, queueSource, setSoundOptions, setLauncher, current as qCurrent, status as qStatus, prepPct, prep, keyFor } from '../lib/favQueue.js'
import { stored } from '../lib/favAudioStore.js'
import { queueSoundFor } from '../lib/favQueueSound.js'
import PrepareAll from '../components/PrepareAll.vue'
import Icon from '../components/Icon.vue'
import { siteRoot } from '../lib/share.js'
import InstallCard from '../components/InstallCard.vue'
import { SITE_NAME } from '../lib/songName.js'
import FavStar from '../components/FavStar.vue'
import SongRow from '../components/SongRow.vue'
import { songLangNames, lacksUiLang } from '../lib/songLangNames.js'
import { t, uiLang } from '../lib/i18n.js'
import { currentBook, noteBook } from '../lib/currentBook.js'
import { trackSearch, trackSearchSelect, noteOpenFrom, trackAction } from '../lib/analytics.js'

const router = useRouter()
const route = useRoute()

// public (anon) vs logged-in team. Drives the verified-only gate + the QA badge visibility.
const loggedIn = computed(() => !!session.value)

const songs = ref([])
// The search text lives in the address too (`#/?q=…`), so ← from a song (the phone's back button,
// or the browser's) comes back to the same results — พี่เปา via พี่เอม 7 ธ.ค. 2569.
const query = ref(typeof route.query?.q === 'string' ? route.query.q : '')
const loading = ref(true)
const dbError = ref(false)

// B087 — the home is now a 2-level "bookshelf": land on a grid of เล่ม (real books =
// `category`) → tap one → its songs by number → tap a song → the existing /song/:id page.
// `book_refs` are demoted to reference TAGS on each song (taxonomy revised 11 ก.ค. — one
// song lives in one category). A non-empty search box OVERRIDES both levels and shows flat
// results across every book (US-AC5), so the search path (songSearch.js) is untouched.
// `level` tracks which drill state we're in when NOT searching; `activeBook` is the
// selected category code (or the fallback sentinel).
const level = ref(route.query?.fav != null ? 'import' : route.query?.v === 'fav' ? 'fav' : route.query?.book ? 'songs' : 'books') // 'books' | 'songs' | 'fav' | 'import'

// ★ เพลงที่ชอบ (ใบ v3/pleng#152) — a third view beside the shelf: only the songs this device starred.
// Kept in the URL (`#/?v=fav`) so ← from a song comes back HERE, not to the shelf.
const favList = computed(() => favoriteSongs(shownSongs.value, favorites.value, favOrder.value))
const favCount = computed(() => favList.value.length)
// ▶ เล่นเพลงที่ชอบ — the ticked favorites, in the list's own order (lib/favQueue.js)
const pickedSongs = computed(() => { void skipped.value; return favList.value.filter((s) => isPicked(s.id)) })
function pickAll(on) { setAllPicked(favList.value.map((s) => s.id), on) }
// ↕ จัดลำดับ (พี่เอม 13 ธ.ค. 2569) — ▲ ▼ beside each row while ordering. Keyboard and screen readers get the
// same buttons (no drag needed, WCAG 2.5.7); focus stays on the button just pressed as the row moves.
const ordering = ref(false)
const moveNote = ref('')
function moveSong(i, d) {
  const ids = favList.value.map((s) => s.id)
  const to = moveFavorite(ids, i, d)
  if (to === i) return
  const s = favList.value[to]
  moveNote.value = t('ย้าย {title} ไปลำดับที่ {n}', { title: shownTitle(s), n: to + 1 })
  const want = d < 0 && to > 0 ? 'up' : d > 0 && to < ids.length - 1 ? 'down' : d < 0 ? 'down' : 'up'
  nextTick(() => document.querySelector(`[data-move="${want}-${ids[i]}"]`)?.focus())
}
// ⊖ in แก้ไข mode — the row goes at once; focus moves to the next row's ⊖ (or the previous at the end)
function removeSong(s) {
  const i = favList.value.findIndex((x) => x.id === s.id)
  toggleFavorite(s.id)
  moveNote.value = t('เอา {title} ออกจากเพลงที่ชอบแล้ว', { title: shownTitle(s) })
  nextTick(() => {
    const btns = document.querySelectorAll('[data-test="fq-remove"]')
    ;(btns[Math.min(i, btns.length - 1)] || document.querySelector('[data-test="fq-order"]'))?.focus()
  })
}
// the row of the song the player is on — highlighted in the list, so the bottom bar need not repeat it
function nowOf(s) {
  if (!qCurrent.value || qCurrent.value.id !== s.id || qStatus.value === 'idle') return ''
  return qStatus.value
}
// "กำลังเตรียมเพลง 45%" on the song being made — the one about to play, or one prepared ahead
function noteOf(s) {
  if (nowOf(s) === 'preparing') return t('กำลังเตรียมเพลง {n}%', { n: prepPct.value })
  if (keptIds.value.has(String(s.id)) || qStatus.value === 'idle') return ''
  const f = prep.value[String(s.id)]
  return f > 0 && f < 1 ? t('กำลังเตรียมเพลง {n}%', { n: Math.round(f * 100) }) : ''
}
// ✓ อยู่ในเครื่อง — the songs whose sound, with the instrument chosen now, is kept on this device
// (a computed: the fingerprints are worked out again only when the kept list or the sound choice changes)
const keptIds = computed(() => {
  const have = stored.value
  const list = level.value === 'songs' ? inBook.value : favList.value
  return new Set(list.filter((s) => s?.content && have[keyFor(s)]).map((s) => String(s.id)))
})
function playPicked() {
  if (!pickedSongs.value.length) return
  trackAction('fav_play') // หน้าสถิติ
  setSoundOptions(queueSoundFor)
  startQueue(pickedSongs.value, '', 'fav')
}
// the address can change under a mounted page (← / → in the browser, or a link opened in this tab) — follow it
// A เล่ม is in the URL too (`#/?book=<code>`), so แชร์ inside a เล่ม sends THAT เล่ม and ← from a song
// comes back into it (พี่เอม 5 พ.ย. 2569 — อยู่หน้าไหนส่งหน้านั้น).
watch(() => [route.query?.v, route.query?.fav, route.query?.book], ([v, fav, book]) => {
  if (fav != null) { level.value = 'import'; importDone.value = null }
  else if (v === 'fav') level.value = 'fav'
  else if (book) { activeBook.value = String(book); level.value = 'songs' }
  else if (level.value === 'fav' || level.value === 'import' || (level.value === 'songs' && !onlyUnverified.value)) {
    level.value = 'books'
    activeBook.value = null
  }
})

// ===== ส่งรายการ / รับรายการ — m1.wpa.24.fav.02 (ใบ v3/pleng#153) =====
// RECEIVE: `#/?fav=…` opens a list someone sent. It is shown first; nothing is stored until the
// person presses เก็บเข้าเพลงที่ชอบ, and then it is ADDED to what they have (never replaces it).
const incoming = computed(() => parseFavParam(route.query?.fav))
const incomingSongs = computed(() => {
  const byId = new Map(shownSongs.value.map((s) => [String(s.id), s]))
  return incoming.value.ids.map((id) => byId.get(id)).filter(Boolean)
})
// ids in the link that are not on the site (removed, or not open to this reader) — skipped and
// COUNTED, never swapped for a guess (AC 6). Only known once the catalog has loaded.
const incomingMissing = computed(() => (loading.value ? 0 : incoming.value.ids.length - incomingSongs.value.length))
const importDone = ref(null) // null · how many songs the press put in เพลงที่ชอบ
function takeIn() {
  addFavorites(incomingSongs.value.map((s) => s.id))
  trackAction('fav_take') // หน้าสถิติ — someone kept a list that was sent to them
  importDone.value = incomingSongs.value.length
}
function openFav() {
  query.value = ''
  onlyUnverified.value = false
  showDrafts.value = false
  activeBook.value = null
  level.value = 'fav'
  router.push({ path: '/', query: { v: 'fav' } }) // a step of its own — the phone's back returns to the shelf
  window.scrollTo(0, 0)
}
const activeBook = ref(route.query?.book ? String(route.query.book) : null)

// searching = query has content → search view overrides the drill (mockup behaviour).
const searching = computed(() => normalize(query.value) !== '')

// ใบ v3/pleng#167 · #169 · #173 (หน้าสถิติ) — a search is counted once the typing settles, found or not;
// tapping a result says which term led there and whether it was a number or words.
const SEARCH_SETTLE_MS = 1500
let searchTimer = null
watch(query, (q) => {
  clearTimeout(searchTimer)
  if (!normalize(q)) return
  searchTimer = setTimeout(() => trackSearch(q, results.value.length), SEARCH_SETTLE_MS)
})
// keep `q` in the address while typing — REPLACE, so typing never adds back-steps
let qTimer = null
const Q_URL_MS = 300
watch(query, (q) => {
  clearTimeout(qTimer)
  qTimer = setTimeout(() => {
    const cur = route.query || {}
    const want = normalize(q) ? q : undefined
    if ((cur.q || undefined) === want) return
    const next = { ...cur }
    // `pb` = the book listed first when this search began (ใบ #189). Kept with the search so going back
    // shows the SAME order — opening a song from another book must not reshuffle the list behind it.
    if (want) { next.q = want; if (!next.pb && currentBook.value) next.pb = currentBook.value }
    else { delete next.q; delete next.pb }
    router.replace({ path: '/', query: next })
  }, Q_URL_MS)
})
// ← / → between list states: follow the address
watch(() => route.query?.q, (q) => {
  const v = typeof q === 'string' ? q : ''
  if (v !== query.value) query.value = v
})
onUnmounted(() => { clearTimeout(searchTimer); clearTimeout(qTimer) })
// Leaving a list state the reader went INTO (a เล่ม, เพลงที่ชอบ): step back if that is where they came
// from, so the phone's back button and the on-page ‹ agree and history gets no duplicate shelf.
function leaveTo(query) {
  const back = typeof window !== 'undefined' ? window.history.state?.back : null
  if (back === '/' && !Object.keys(query).length) router.back()
  else router.replace({ path: '/', query })
}
function pickFromSearch() {
  clearTimeout(searchTimer)
  trackSearch(query.value, results.value.length)
  trackSearchSelect(query.value)
  noteOpenFrom(/^\s*\d+\s*$/.test(query.value) ? 'number' : 'text')
}


// review facets (B053/B054) narrow the flat search results; they only make sense over a
// list, so they ride ALONG with the search view (the clean landing has no facets — the
// approved mockup shows search + book grid only). `onlyUnverified` powers "ยังไม่ตรวจ";
// `theme` filters by the imported อนุชน theme.
const onlyUnverified = ref(false)
const theme = ref('')

// ⭐ พี่เปาขอเพิ่มเอง 30 ก.ค. ("กด 'ยังทำไม่เสร็จ' แล้วคัดมาให้ด้วย แค่นั้น"):
// รายการแบนราบข้ามเล่มของ v1 เปิดได้เฉพาะตอน "พิมพ์" ค้นหา ⇒ สวิตช์คัดกรอง `onlyUnverified`
// ที่ v1 มีอยู่แล้วจึงเอื้อมไม่ถึงเลยถ้าไม่พิมพ์อะไร · เปิดประตูที่สองให้มันแค่บานเดียว คือ
// เปิดรายการเมื่อ "พิมพ์ค้นหา" *หรือ* "สวิตช์คัดกรองถูกเปิด"
// ⛔ ไม่ได้เขียนตัวคัดกรองใหม่ ⛔ ไม่ได้สร้างหน้าใหม่ — ทั้งตัวคัดกรอง (`results`) และการ
// จำกัดขอบเขตตามเล่ม (`searchBase`) เป็นของ v1 เดิม ไม่แตะแม้บรรทัดเดียว · และ `filterSongs`
// คืนรายการทั้งหมดเมื่อคำค้นว่างอยู่แล้ว (`src/lib/songSearch.js` → `if (!q) return songs`)
// ⇒ ได้ "เฉพาะที่ยังทำไม่เสร็จ" ฟรี ๆ โดยไม่ต้องเพิ่มตรรกะการคัดใด ๆ
const showList = computed(() => searching.value || onlyUnverified.value)

// กดเลข "ยังทำไม่เสร็จ" แล้วคัดมาให้ — code = null คือทุกเล่ม · code = รหัสเล่ม คือเฉพาะเล่มนั้น
// เคลียร์คำค้นทิ้งด้วย เพราะถ้ามีคำค้นค้างอยู่ รายการจะถูกคัดสองชั้นแล้วเลขไม่ตรงกับที่กด
function showUnfinished(code) {
  query.value = ''
  theme.value = ''            // ธีมที่ค้างอยู่ก็คัดซ้อนได้เหมือนกัน
  showDrafts.value = false    // อีกกองหนึ่งต้องปิด ไม่ให้ 2 มุมมองทับกัน
  activeBook.value = code || null
  // ตั้งชั้นไว้ให้ "ปิดสวิตช์แล้วกลับไปที่ที่ควรกลับ": เฉพาะเล่ม → กลับเข้าเล่มนั้น · ทุกเล่ม → กลับหน้าแรก
  level.value = code ? 'songs' : 'books'
  onlyUnverified.value = true
  window.scrollTo(0, 0)
}

// ปิดการคัดกรอง แล้วกลับไปที่ชั้นที่ showUnfinished ตั้งไว้ (เข้าเล่มนั้น หรือหน้าแรก)
function clearUnfinished() {
  onlyUnverified.value = false
  window.scrollTo(0, 0)
}

const themes = computed(() =>
  [...new Set(songs.value.map((s) => s.theme).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'th')),
)

// a song is "flagged" when DA's review_flags array has entries (repeat / lint / words).
const FLAG_LABEL = { repeat: 'ตั้งจุดซ้ำ (repeat)', lint: 'โน้ตอาจผิด (lint)', words: 'เนื้อ≠โน้ต' }
// the language label lives in ONE place (lib/songLangNames.js) — the card and every row read it
const langNames = songLangNames
function flagCount(s) {
  return Array.isArray(s.review_flags) ? s.review_flags.length : 0
}
function flagTitle(s) {
  const kinds = (s.review_flags || []).map((f) => FLAG_LABEL[f] || f)
  return kinds.length ? 'ต้องตรวจ: ' + kinds.join(' · ') : ''
}

// 717 multi-lyric — this song has more than one set of words under one melody, so the card's
// single preview line cannot be the whole story.
//
// A COUNT, not a list of names (26 ก.ค.): the sets are captioned by position now, so listing them
// would print "เนื้อร้องที่ 1 · เนื้อร้องที่ 2" and tell the reader nothing they can act on. The
// count is the same fact the reader's collapsed switcher already leads with ("2 ชุด").
function lyricSetCount(s) {
  const sets = s?.content?.lyricSets
  return Array.isArray(sets) && sets.length > 1 ? sets.length : 0
}

// public visibility gate — the whole page derives from THIS, so counts, in-book lists and
// search all agree (public sees only verified songs; team sees all). Separate layer from
// the grouping (can ship independently).
const shownSongs = computed(() => visibleSongs(songs.value, loggedIn.value))

// review progress (team only) — "ตรวจแล้ว X / ทั้งหมด Y". Overall across the library for the
// landing; per-book for the in-book view. Public never sees these (they see only verified),
// so the templates gate the display on loggedIn.
const progress = computed(() => verifiedProgress(shownSongs.value))
const bookProgress = computed(() => verifiedProgress(inBook.value))

// ---- approver review queue (พี่เปา) — "มีอะไรเข้ามารอให้ฉันอนุมัติ" from the landing ----
// The question this chip answers is a WORK question: someone pressed "ส่งตรวจ" and is waiting
// for an answer. That inbox is `song_drafts` with status `pending` — not `songs.verified`, which
// answers the unrelated "which songs in the library has nobody ticked yet" and cannot even
// shrink when a draft is approved (see lib/reviewQueue.js). So the chip reads the drafts table.
//
// APPROVER ONLY — bound to `canApprove` (store.js, the permission SSOT), never to a name or to
// "logged in": publishing is the approver's gate, so the queue that feeds it is too. An editor
// or an anon visitor sees nothing at all, and RLS (db/002:58) would not hand them the rows
// anyway. When the queue reaches 0 the chip disappears entirely rather than saying "(0)".
const reviewQueue = ref([])

// ---- แถบ "งานของฉัน" (พี่เปา 30 ก.ค. บรรทัด 227) — เห็นเฉพาะเมื่อล็อกอินแล้ว ----
//
// เขาขอไว้ 3 อย่างพอดี: พิมพ์ค้นหาได้ทันที · เข้าหลังบ้านได้เลยจากหน้าแรก · และ "ควรจะโชว์ว่า
// มันมีงานรอตรวจอยู่เท่าไหร่ แล้วก็ในแต่ละเล่มอ่ะ มีที่ยังไม่เสร็จอ่ะ ... เท่าไหร่".
//
// ⚠️ สองเลขนี้เป็นคนละกอง เขายืนยันเอง (บรรทัด 198-211) ⛔ ห้ามบวกรวมกัน:
//   รอตรวจ        = งานที่คนอื่นส่งมาให้เขาอนุมัติ → ตาราง song_drafts แถวที่ status='pending'
//   ยังทำไม่เสร็จ  = เพลงของเขาเองที่ยังไม่เสร็จ    → ตาราง songs แถวที่ verified=false
// คำที่ใช้มาจากรายการคำกลางไฟล์เดียว `src/i18n/workWords.js` (มาตรฐาน ฌ-04 · ก-04).
//
// ⛔ อ่านอย่างเดียวทั้งแถบ — ไม่มีปุ่มไหนในนี้แตะธง verified (ธงนั้นคือประตูเปิดสู่สาธารณะ
// `lib/bookshelf.js` visibleSongs ⇒ ติ๊กให้อัตโนมัติ = ปล่อยเพลงที่ยังไม่เสร็จออกสาธารณะ)
const W = WORK_WORDS
const unfinishedTotal = computed(() => unfinishedCount(shownSongs.value))

// เลข "รอตรวจ" ยังผูกกับ canApprove เหมือนเดิม (คิวของผู้อนุมัติ · RLS db/002 ก็ไม่ส่งแถวให้คนอื่นอยู่แล้ว)
// เลข "ยังทำไม่เสร็จ" นับจากรายการเพลงที่ผู้ใช้คนนี้มองเห็นจริง ๆ (shownSongs) จึงตรงกับสิ่งที่เขาเห็นเสมอ
const showWorkBar = computed(() => loggedIn.value)

// เดิมชิปหายไปเลยเมื่อคิวเป็น 0 ⇒ แยกไม่ออกว่า "ไม่มีงานค้าง" หรือ "โหลดไม่ขึ้น".
// ตอนนี้โชว์เลขเสมอรวมทั้งเลข 0 ตามมาตรฐาน ก-01 (ทุกช่องต้องแสดงจำนวนเป็นเลข เห็นได้ไม่ต้องกดเข้าไปนับ)
// + ก-08 (ช่องที่ว่างต้องบอกว่าว่าง ⛔ ห้ามปล่อยเป็นที่โล่ง)
const reviewCount = computed(() => reviewQueue.value.length)

// ทางเข้าหลังบ้าน 1 คลิกจากหน้าแรก — ปลายทางเดียวกับชิปเดิม (แผง "งานร่าง / รอตรวจ" ในหน้าแก้ไข)
// ⛔ ไม่ทำรายการงานร่างซ้ำอีกชุดที่หน้านี้ เพราะแผงนั้นเป็นเจ้าของการเปิด/ส่งกลับ/อนุมัติอยู่แล้ว
function openManage() {
  router.push('/studio?panel=drafts')
}

// ✏️ ที่ท้ายแถวเพลง → เปิดเพลงนั้นในหน้าแก้ไขทันที (ไม่ต้องแวะหน้าฝึกร้องแล้วกดแก้ไขอีกที)
function openEdit(id) {
  router.push(`/song/${id}?mode=edit`)
}

// ---- ① ช่องค้นหาพร้อมพิมพ์ทันที (พี่เปา บรรทัด 227: "กดเว็บปุ๊บ ถ้ามันไปลอยอยู่ตรง search ก็ดี") ----
//
// จำกัดขอบเขตไว้ 2 ชั้น เพราะการย้ายโฟกัสเองมีราคาที่ต้องจ่าย:
//   ก) เฉพาะจอกว้าง ≥768px — บนมือถือคีย์บอร์ดจะเด้งขึ้นมาบังครึ่งจอทันทีที่เปิดเว็บ
//      คนที่เข้ามาแค่จะ "เปิดดูเพลง" ต้องกดปิดคีย์บอร์ดก่อนทุกครั้ง
//   ข) เฉพาะคนที่ล็อกอินแล้ว — คนทั่วไปที่เข้ามาอ่านเพลงไม่ได้มาพิมพ์ค้นหาเสมอไป
//      และหน้าของคนที่ยังไม่ล็อกอินต้องเหมือนเดิมทุกตัวอักษร
// preventScroll: true = ไม่ให้หน้าเลื่อนตามโฟกัส · ทำครั้งเดียวต่อการเปิดหน้า (autoFocused)
// และทำเฉพาะตอนที่ยังไม่มีอะไรถูกโฟกัส (ผู้ใช้อาจกดช่องอื่นไปแล้วระหว่างรอ session โหลด)
const searchEl = ref(null)
const FOCUS_MIN_WIDTH = 768
let autoFocused = false
// ⚠️ วัดจริงแล้วเจอ: การสั่งโฟกัสด้วยโค้ด "ไม่" ทำให้กรอบโฟกัสของเบราว์เซอร์ขึ้น
// (:focus-visible เป็นเท็จ · outline-style = none) ⇒ ช่องถูกโฟกัสอยู่แต่ไม่มีอะไรบอกสายตาเลย
// พี่เปาจะไม่รู้ว่าพิมพ์ได้แล้ว และเป็นข้อบังคับ WCAG 2.2 · 2.4.7 (ต้องเห็นว่าโฟกัสอยู่ตรงไหน)
// จึงติดคลาสเองเพื่อวาดกรอบชุดเดียวกับที่ทั้งเว็บใช้ (styles.css:117) แล้วเอาออกเมื่อ
// ผู้ใช้เริ่มพิมพ์หรือย้ายไปที่อื่น — กรอบมีหน้าที่บอกว่า "เราย้ายโฟกัสมาให้" เท่านั้น
const autoRing = ref(false)
function dropRing() { autoRing.value = false }
function focusSearchOnce() {
  if (autoFocused || !loggedIn.value) return
  if (typeof window === 'undefined' || window.innerWidth < FOCUS_MIN_WIDTH) return
  const el = searchEl.value
  if (!el) return
  const active = document.activeElement
  if (active && active !== document.body && active !== el) return
  autoFocused = true
  el.focus({ preventScroll: true })
  autoRing.value = document.activeElement === el
}
// session ถูกโหลดแบบไม่พร้อมกัน (App.vue เรียก initAuth()) ⇒ ตอนหน้านี้ mount อาจยังไม่รู้ว่าล็อกอินอยู่
// จึงต้องรอค่าเปลี่ยนด้วย ไม่ใช่เช็คแค่ตอน mount
watch(loggedIn, () => nextTick(focusSearchOnce))

// Fetched, not derived: drafts live in their own table, so this is a second query — run only
// for an approver (nobody else may see the chip) and re-run on login/logout so the count is
// right for whoever is actually signed in.
async function loadReviewQueue() {
  if (!canApprove.value) {
    reviewQueue.value = []
    return
  }
  const { data, error } = await supabase
    .from('song_drafts')
    // '*' so a trashed draft's deleted_at (db/015, ใบ#162) comes along whether or not that column exists yet
    .select('*')
    .order('updated_at', { ascending: false })
  // a missing drafts table (a bare Supabase) or any error must leave the landing page alone —
  // no chip is the honest answer when we cannot read the queue.
  reviewQueue.value = error ? [] : pendingReview(data)
}
watch(canApprove, loadReviewQueue)

// ---- รายการ "รอตรวจ" อยู่ในหน้าแรกแล้ว (PM สั่ง 30 ก.ค. รอบที่ 4) ----
//
// เดิมกดชิป "รอตรวจ" แล้ว *กระเด็นออก* จากหน้าแรกไปหน้าแก้ไข ขณะที่ชิป "ยังทำไม่เสร็จ" ที่วาง
// ติดกันและหน้าตาเหมือนกันเป๊ะ กดแล้ว *คัดรายการในหน้าเดิม* ⇒ ปุ่มหน้าตาเดียวกันทำงานคนละแบบ
// ซึ่งเป็นความสับสนที่ "เราสร้างขึ้นเองวันนี้" (เดิมเลขกองสองเป็นข้อความเฉย ๆ ไม่ใช่ปุ่ม)
// ตอนนี้ทั้งสองชิปทำงานเหมือนกัน: กด → รายการโผล่ในหน้าเดิม → เลือกจากรายการ → ค่อยเข้าไปทำงาน
//
// ⛔ ไม่ได้ยิงคิวรีใหม่ — ใช้ `reviewQueue` ที่หน้านี้โหลดไว้อยู่แล้วเพื่อนับเลขบนชิป
// (`loadReviewQueue()` ข้างบน) ⇒ เลขบนชิปกับจำนวนแถวในรายการมาจากก้อนเดียวกัน เพี้ยนกันไม่ได้
const showDrafts = ref(false)

function toggleDrafts() {
  // คนที่ล็อกอินแต่ไม่ใช่ผู้อนุมัติไม่มีคิวของตัวเอง (RLS db/002 ไม่ส่งแถวให้) — ชิปของเขาอ่านว่า
  // "จัดการงาน" และยังพาไปที่แผงงานร่างเหมือนเดิม เพราะไม่มีรายการจะกางให้ดูในหน้าแรก
  if (!canApprove.value) {
    router.push('/studio?panel=drafts')
    return
  }
  showDrafts.value = !showDrafts.value
  if (showDrafts.value) {
    query.value = ''          // เคลียร์ของอีกกองทิ้ง ไม่ให้ 2 มุมมองทับกัน
    onlyUnverified.value = false
  }
  window.scrollTo(0, 0)
}

// เลือกงานร่าง 1 ใบจากรายการ → เข้าหน้าแก้ไขพร้อมใบนั้นเปิดรออยู่ (EditorMode รับ `?draft=`)
function openDraft(id) {
  router.push(`/studio?draft=${encodeURIComponent(id)}`)
}

// วันที่แบบไทยสั้น ๆ สำหรับแถวงานร่าง ("ส่งมาเมื่อไหร่") — ใช้ตัวจัดรูปแบบของเบราว์เซอร์
// ⛔ ไม่เพิ่มไลบรารี · ไม่มีวันที่ = เว้นไว้ ⛔ ไม่เดา
function draftDate(d) {
  const raw = d && d.updated_at
  if (!raw) return ''
  const t = new Date(raw)
  if (Number.isNaN(t.getTime())) return ''
  return t.toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: '2-digit' })
}

// ---- bookshelf derivations (pure logic in lib/bookshelf.js, unit-tested there) ----
// grouped by `category` (real books); each entry = { code, name, count, fallback }.
// ordered เล่ม · the public sees only books with songs; the team also sees an empty book (ใบ v3/pleng#184)
const shelf = computed(() => orderedBooks(shownSongs.value, { includeEmpty: loggedIn.value }))
// m1.wpa.24.us01 — วิธีเรียงและทิศทางของ "เล่มที่เปิดอยู่" อ่านจากค่าที่จำแยกทีละเล่ม
// (lib/sortPref.js) ⇒ สลับเล่มแล้วลำดับกลับไปเป็นแบบที่เล่มนั้นถูกทิ้งไว้ · เล่มที่ยังไม่เคยแตะ
// ตกไปใช้ เลขข้อ น้อยไปมาก · การเรียงจริงยังเป็นหน้าที่ของ songSort.js ที่นี่แค่ส่งค่าที่เลือกต่อไป
const sortState = computed(() => bookSortState(activeBook.value))
const inBook = computed(() =>
  activeBook.value
    ? songsInBook(shownSongs.value, activeBook.value, sortState.value.by, sortState.value.dir)
    : [],
)

// กดแล้วเปลี่ยนทันทีในหน้าเดิม: เขียนค่าที่จำ → computed ข้างบนคำนวณใหม่ → รายการวาดใหม่
// ⛔ ไม่โหลดหน้าใหม่ ⛔ ไม่กระโดดออกจากเล่ม
// กฎ 2 สถานะ (กดตัวที่ใช้อยู่ = กลับทิศ · กดตัวอื่น = ย้ายไปวิธีนั้น) อยู่ที่ sortPref.chooseSort
// ที่เดียว หน้าจอจะได้ไม่คิดกฎเอง
function pickSort(id) {
  chooseSort(activeBook.value, id)
}

// ▲/▼ ขึ้นบนปุ่มที่ "ใช้อยู่" เท่านั้น ลูกศรจึงชี้ชัดว่าเป็นทิศของวิธีเรียงไหน
// เป็นแค่ของประดับ — ทิศทางพูดไว้ในป้ายชื่อปุ่มด้วย ⛔ ไม่ผูกความเข้าใจไว้กับรูปลูกศรอย่างเดียว
function sortArrow(id) {
  return sortState.value.by === id && sortState.value.dir === DESC ? '▼' : '▲'
}

// ป้ายชื่อที่ตัวช่วยอ่านจอจะอ่าน และที่ขึ้นตอนเอาเมาส์ชี้
// ปุ่มที่ใช้อยู่ → "เรียงตาม เลขข้อ น้อยไปมาก — กดเพื่อสลับเป็น มากไปน้อย"
// ปุ่มอีกอัน   → "เรียงตาม ชื่อเพลง" เฉย ๆ (กดแล้วเริ่มที่น้อยไปมาก ไม่ใช่กลับทิศ จะสัญญาว่ากลับทิศไม่ได้)
// คำบอกทิศมาจาก songSort.js แยกตามวิธีเรียง — "น้อยไปมาก" ใช้กับเลข "ก ไป ฮ" ใช้กับชื่อ
function sortAria(o) {
  if (sortState.value.by !== o.id) return t('เรียงตาม {sort}', { sort: t(o.label) })
  const dir = sortState.value.dir
  return t('เรียงตาม {sort} {dir} — กดเพื่อสลับเป็น {other}', { sort: t(o.label), dir: dirLabel(o.id, dir), other: dirLabel(o.id, flipDir(dir)) })
}
const activeBookMeta = computed(() => shelf.value.find((b) => b.code === activeBook.value) || null)

// empty landing message: distinguish "no songs at all" from "songs exist but the public
// gate hid them all (none verified yet)" — else a public visitor sees "ยังไม่มีเพลงในระบบ"
// while 100+ songs sit unverified. (Wording is a suggestion — PM/P'Aim can adjust.)
const booksEmptyMsg = computed(() =>
  !loggedIn.value && songs.value.length
    ? t('เพลงกำลังอยู่ระหว่างตรวจทาน จะเปิดให้ชมเร็วๆ นี้')
    : t('ยังไม่มีเพลงในระบบ'),
)

// ---- search results (existing flat list, narrowed by the review facets) ----
// Scope-by-book (พี่เปา): while a เล่ม is open, search stays INSIDE it — the base list is that
// book's songs, not the whole catalog, so typing a title that also exists in another book no
// longer surfaces the other book's copy. On the landing (no book open) the base is the whole
// catalog, so an un-drilled search is unchanged; leaving a book (backToBooks nulls activeBook)
// restores the full-catalog scope automatically. `inBook` is already songsInBook(shown, active).
const searchBase = computed(() => (activeBook.value ? inBook.value : shownSongs.value))
// ใบ v3/pleng#190 — Chinese typed: fetch the traditional/simplified table, then search again (t2sReady)
watch(query, (q) => { if (hasHan(q)) loadT2S() }, { immediate: true })
// the Chinese title under a song follows 繁/简 too
watch(zhScript, (v) => { if (v === 'simp') loadT2S() }, { immediate: true })
function zhShow(t) { void t2sReady.value; return zhScript.value === 'simp' ? toSimp(t) : t }
const results = computed(() => {
  void t2sReady.value // re-run once the Chinese table has loaded
  // ใบ v3/pleng#189 — across every book, the เล่ม the reader is singing from comes first
  const pb = typeof route.query?.pb === 'string' && route.query.pb ? route.query.pb : currentBook.value
  let list = filterSongs(searchBase.value, query.value, { preferBook: activeBook.value ? null : pb })
  if (onlyUnverified.value) list = list.filter((s) => !s.verified)
  if (theme.value) list = list.filter((s) => s.theme === theme.value)
  return list
})

// The search box announces its scope: inside the open เล่ม (so a reader is not puzzled when a
// song from another book does not come up), or the whole catalog on the landing.
const searchPlaceholder = computed(() =>
  activeBook.value && activeBookMeta.value
    ? t('ค้นในเล่ม {book}…', { book: activeBookMeta.value.name })
    : t('ค้นหา: ชื่อเพลง หมายเลข เนื้อร้อง คีย์ หรือโน้ตตัวเลข (เช่น 5 5 6 1)'),
)

// 717 — the preview line, and WHICH set of words it was taken from.
//
// The card used to preview the FIRST set always, while search reads EVERY set — so typing a
// line from set 2 returned a card containing none of the words typed, and nothing on it to
// explain why. searchSnippet previews the set that actually carries the query; `set > 0` is
// what earns the "พบใน เนื้อร้องที่ N" label.
//
// Computed once per song per query rather than once per template mention: the template needs
// the text and the set index in three places, and this keeps those call sites plain.
const snips = computed(() => {
  const q = query.value
  const m = new Map()
  for (const s of results.value) m.set(s.id, searchSnippet(s.content, q))
  return m
})
const EMPTY_SNIP = { text: '', set: 0, sets: 0 }
function snip(s) {
  return snips.value.get(s.id) || EMPTY_SNIP
}

// "พบใน เนื้อร้องที่ 2". The caption comes from lyricSetName — the ONE place that names a set —
// so the card can never disagree with the reader tabs, the print heading or the editor.
function foundInLabel(s) {
  const i = snip(s).set
  return t('พบใน {name}', { name: lyricSetName(s.content?.lyricSets?.[i], i) })
}

function openBook(code) {
  noteBook(code)
  activeBook.value = code
  level.value = 'songs'
  router.push({ path: '/', query: { book: code } }) // a step of its own — the phone's back returns to the shelf
  window.scrollTo(0, 0)
}
function backToBooks() {
  const q = route.query || {}
  if (q.v != null || q.fav != null || q.book != null) leaveTo({})
  level.value = 'books'
  activeBook.value = null
  onlyUnverified.value = false // leaving the queue drops its filter (else a later search stays narrowed)
  window.scrollTo(0, 0)
}

// แชร์ (top bar) — อยู่หน้าไหนส่งหน้านั้น (พี่เอม 5 พ.ย. 2569). Replaces the old ส่งรายการนี้ button:
//   เพลงที่ชอบ → ONE link with the starred songs (lib/favLink.js), opened as รายการที่ส่งมา elsewhere ·
//   none starred → the site · a เล่ม → that เล่ม · a list someone sent → the same list · else → the site.
watch(
  () => [level.value, activeBook.value, favList.value, route.query?.fav, searching.value, showList.value, uiLang.value],
  () => {
    const root = siteRoot()
    let share = null
    if (searching.value || showList.value) share = null
    else if (level.value === 'fav' && favCount.value) {
      share = { url: favListLink(favList.value.map((s) => s.id), root), title: t('เพลงที่ชอบ {n} เพลง · {site}', { n: favCount.value, site: SITE_NAME }) }
    } else if (level.value === 'import' && incoming.value.ok) {
      share = { url: favListLink(incoming.value.ids, root), title: t('รายการเพลง {n} เพลง · {site}', { n: incoming.value.ids.length, site: SITE_NAME }) }
    } else if (level.value === 'songs' && activeBook.value) {
      const name = activeBookMeta.value?.name
      share = { url: `${root.endsWith('/') ? root : root + '/'}#/?book=${encodeURIComponent(activeBook.value)}`, title: name ? `${name} · ${SITE_NAME}` : SITE_NAME }
    }
    pageShare.value = share
  },
  { immediate: true, flush: 'post' },
)
watch(favCount, (n) => { if (!n) ordering.value = false }) // the last song taken out ends แก้ไข mode
// the bottom play bar's ▶ starts the ticked songs (components/QueueBar.vue) — only while this list is on screen
// (same test as the template's view chain: the fav <section> shows only when no search / drafts list is up)
const favOnScreen = computed(() => level.value === 'fav' && !showDrafts.value && !showList.value)
// พี่เปา · พี่เอม 13 ธ.ค. 2569 — แถบเดียวกันทุกหน้า: ในเล่มเล่นเพลงที่ติ๊กของเล่มนั้น · หน้าแรกเล่นทุกเพลงของเล่มที่ติ๊ก
const bookOnScreen = computed(() => level.value === 'songs' && !!activeBook.value && !showDrafts.value && !showList.value)
const shelfOnScreen = computed(() => level.value === 'books' && !showDrafts.value && !showList.value)
const pickedInBook = computed(() => { void bookSongPicks.off.value; return inBook.value.filter((s) => bookSongPicks.isPicked(s.id)) })
function pickAllInBook(on) { bookSongPicks.setAllPicked(inBook.value.map((s) => s.id), on) }
// เล่มที่ติ๊กบนหน้าแรก เรียงตามชั้น · เพลงในแต่ละเล่มเรียงแบบที่เล่มนั้นเรียงไว้ และข้ามเพลงที่เอาติ๊กออกในเล่ม
const shelfBooks = computed(() => { void bookPicks.off.value; return shelf.value.filter((b) => b.count && bookPicks.isPicked(b.code)) })
const shelfSongs = computed(() => {
  void bookSongPicks.off.value
  return shelfBooks.value.flatMap((b) => {
    const st = bookSortState(b.code)
    return songsInBook(shownSongs.value, b.code, st.by, st.dir).filter((s) => bookSongPicks.isPicked(s.id))
  })
})
function playList(songs, album, what, source) {
  if (!songs.length) return
  trackAction(what) // หน้าสถิติ
  setSoundOptions(queueSoundFor)
  startQueue(songs, album, source)
}
const launcherNow = computed(() => {
  if (favOnScreen.value && favCount.value) return { picked: pickedSongs.value.length, total: favCount.value, play: playPicked, source: 'fav', list: pickedSongs.value }
  if (bookOnScreen.value && inBook.value.length) {
    return { picked: pickedInBook.value.length, total: inBook.value.length, play: () => playList(pickedInBook.value, activeBookMeta.value?.name || '', 'book_play', 'book:' + activeBook.value), source: 'book:' + activeBook.value, list: pickedInBook.value }
  }
  if (shelfOnScreen.value && shelf.value.length) {
    return { picked: shelfSongs.value.length, total: shelfSongs.value.length, play: () => playList(shelfSongs.value, shelfBooks.value.map((b) => b.name).join(' · '), 'shelf_play', 'shelf'), source: 'shelf', list: shelfSongs.value }
  }
  return null
})
watch(launcherNow, (v) => setLauncher(v), { immediate: true })
// ติ๊กเปลี่ยนบนหน้าที่กำลังเล่นรายการนั้นอยู่ ⇒ รายการที่เล่นเปลี่ยนตาม (lib/favQueue.js updateQueue)
watch(() => { const v = launcherNow.value; return v && v.source === queueSource.value ? v.list.map((s) => s.id).join(',') : null }, (ids, old) => {
  if (ids == null || old == null || ids === old) return
  updateQueue(launcherNow.value.list)
})
onUnmounted(() => setLauncher(null))
onUnmounted(() => { pageShare.value = null })
// a เล่ม link whose เล่ม is not on this site (renamed, emptied, or not open to this reader) → the shelf,
// never an empty page titled with nothing. Only judged once the catalog has loaded.
watch(
  () => [loading.value, level.value, activeBook.value, activeBookMeta.value],
  () => {
    if (!loading.value && level.value === 'songs' && activeBook.value && !activeBookMeta.value && !onlyUnverified.value) backToBooks()
  },
  { immediate: true },
)

// ---- โหลดรายการเพลง ----
//
// 🐛 บั๊กที่พี่เอมเจอบนเว็บจริง 30 ก.ค.: เขาล็อกอินแล้วเห็น "ยังทำไม่เสร็จ = 0" ทั้งที่พี่เปาเห็น 51
//
// เหตุ: ฐานข้อมูลจริงส่ง **เฉพาะแถวที่ตรวจแล้ว** ให้คำขอที่ยังไม่ล็อกอิน (วัดจริงด้วยคีย์สาธารณะ:
// เพลงทั้งหมด 325 แถว · verified=false = 0 · verified=null = 0 ⇒ แถวที่ยังทำไม่เสร็จถูกกั้นไว้จริง)
// แต่หน้านี้ดึงรายการเพลง **ครั้งเดียว** ตอนเปิดหน้า ⇒ ถ้าหน้าโหลดเสร็จก่อนที่ระบบจะกู้สถานะ
// ล็อกอินได้ คำขอออกไปแบบคนทั่วไป ได้แต่แถวที่ตรวจแล้ว แล้ว **ไม่มีอะไรดึงใหม่อีกเลย**
// ⇒ ทุกเลขที่คำนวณจากรายการนี้ค้างเป็น 0 ตลอดทั้งที่ล็อกอินอยู่
//
// วิธีแก้ใช้แบบเดียวกับที่ "งานร่าง" ใช้อยู่แล้วในไฟล์นี้ (`watch(canApprove, loadReviewQueue)`)
// คือเฝ้าดูสถานะแล้วดึงใหม่ ⛔ ไม่คิดวิธีใหม่
//
// ⚠️ ทำไมไม่ยิงซ้ำซ้อนตอนเปิดหน้าปกติ: `watch` ทำงานเมื่อค่า **เปลี่ยน** เท่านั้น (ไม่ใส่ immediate)
//   · คนทั่วไปเปิดหน้า → loggedIn เป็นเท็จตลอด → ไม่ยิงเพิ่ม = 1 ครั้ง
//   · ล็อกอินค้างอยู่แล้วแล้วกดกลับมาหน้าแรก → loggedIn เป็นจริงตั้งแต่ตอน mount → onMounted ยิงแบบ
//     มีสิทธิ์อยู่แล้ว และ watch ไม่ทำงานเพราะค่าไม่เปลี่ยน = 1 ครั้ง
//   · กรณีบั๊กเท่านั้น (เท็จ→จริง หลังหน้าโหลดเสร็จ) ที่ยิงครั้งที่ 2 ซึ่งเป็นการยิงที่จำเป็น
async function loadSongs() {
  // Offline (installed app in a church with no signal): the songs saved on this device the last
  // time the library loaded (lib/offlineSongs.js). Shown AT ONCE when there is a copy, so the
  // page never waits on the network; the live list then replaces it if the database answers.
  // Back from a song (พี่เปา 7 ธ.ค. 2569 "เว็บช้า"): the list this visit already has, at once.
  const seen = peekCatalog(loggedIn.value)
  if (seen && !songs.value.length) {
    songs.value = seen
    loading.value = false
  }
  const cached = await readCatalog()
  if (cached && !songs.value.length) {
    songs.value = cached.rows
    loading.value = false
  }
  if (cached && navigator.onLine === false) {
    offlineSince.value = cached.at
    return
  }
  // Readers get the list from the catalog file on GitHub plus only what changed since; the team
  // reads the full list from the database (lib/catalogSource.js — Supabase quota, 23 พ.ย. 2569).
  const { data, error } = await fetchCatalog({ signedIn: loggedIn.value, quick: !!cached })
  if (!error && data && data.length) {
    dbError.value = false
    offlineSince.value = 0
    if (songs.value !== data) songs.value = data // the same list ⇒ no redraw
    saveCatalog(data) // skips the write when this list was saved already
  } else if (error && cached) {
    dbError.value = false
    offlineSince.value = cached.at
    songs.value = cached.rows
  } else {
    dbError.value = !!error
    songs.value = SAMPLE_SONGS
  }
}

// ดึงใหม่เมื่อสถานะล็อกอินเปลี่ยน — คู่กับ `watch(canApprove, loadReviewQueue)` ข้างบน
// ⛔ ไม่แตะ `loading` ที่นี่: หน้ามีรายการให้ดูอยู่แล้ว การพลิกกลับไปเป็น "กำลังโหลด…"
// จะทำให้จอกะพริบว่างเปล่าทั้งที่ของเดิมยังใช้ได้
watch(loggedIn, loadSongs)

onMounted(async () => {
  await loadSongs()
  loading.value = false
  loadReviewQueue()
  focusSearchOnce() // session อาจพร้อมอยู่แล้วตอนนี้ (เข้าหน้าซ้ำ) — watch ข้างบนคุมกรณีที่ยังไม่พร้อม
})
</script>

<template>
  <div>
    <!-- ใบ v3/pleng#156 · #155 — install card (or, once closed/installed, the offline line: amber always,
         green with a ✕ until closed, then again only when the saved song list changed · #157 #158;
         the list itself is re-saved by itself below on every online visit — saveCatalog):
         the very top of the home page, above the search and the books (owner-approved). Only on the
         bookshelf itself, not inside a เล่ม / a list / the review queue. -->
    <InstallCard v-if="level === 'books' && !showDrafts" />
    <!-- search: always on top, overrides the drill from any level (US-AC5) -->
    <div class="no-print search-block">
      <input
        ref="searchEl"
        v-model="query"
        type="search"
        class="song-search"
        :class="{ 'auto-ring': autoRing }"
        :aria-label="searchPlaceholder"
        :placeholder="searchPlaceholder"
        @input="dropRing"
        @blur="dropRing"
      />
      <p v-if="dbError" class="muted db-note">
        {{ t('ยังเชื่อมต่อฐานข้อมูลไม่ได้ — แสดงเพลงตัวอย่างไปก่อน') }}
      </p>
      <p v-else-if="offlineSince" class="muted db-note" data-test="offline-note">
        {{ t('ไม่มีอินเทอร์เน็ต — แสดงเพลงที่เก็บไว้ในเครื่อง (ล่าสุด {date})', { date: savedDateLabel(offlineSince) }) }}
      </p>
      <!-- ===== แถบ "งานของฉัน" — เห็นเฉพาะเมื่อล็อกอินแล้ว (พี่เปา 30 ก.ค. บรรทัด 227) =====
           หน้าของคนที่ยังไม่ล็อกอินไม่เปลี่ยนแม้แต่ตัวอักษรเดียว: ทั้งบล็อกนี้ v-if="showWorkBar".
           ซ่อนตอนกำลังค้นหา เพราะตอนนั้นสายตาอยู่ที่ผลการค้นหา ไม่ใช่ยอดงานค้าง.

           แยกเป็น 2 ชั้นตามที่ G ท้วงไว้รอบก่อน (ใบส่งงาน 2026-07-30-home-loggedin-mockup.md):
             ชั้นบน = ตัวเลข (ข้อมูล อ่านอย่างเดียว ⛔ ไม่ใช่ปุ่ม)
             ชั้นล่าง = ปุ่ม (การกระทำ)
           เหตุ: เลขที่กดได้กับเลขที่กดไม่ได้หน้าตาเหมือนกัน = คนกดแล้วไม่เกิดอะไร (Web Bloopers) -->
      <div v-if="showWorkBar && !searching" class="work-bar">
        <!-- กองที่ 1 · รอตรวจ — งานที่คนอื่นส่งมาให้อนุมัติ (song_drafts status='pending')
             ⭐ ใช้ชิป .review-chip ของ v1 เดิม "ตัวเดียวกัน" ⛔ ไม่สร้างหน้าตาใหม่ — v1 วางชิปนี้
             ลอยใต้ช่องค้นหาอยู่แล้ว และชิปนี้เองคือทางเข้าหลังบ้าน 1 คลิก (กดแล้วไปแผงงานร่าง)
             ⇒ เลข "รอตรวจ" กับปุ่มเข้าหลังบ้าน เป็นของชิ้นเดียวกันแบบที่ v1 เป็นอยู่.
             เดิมชิปหายไปทั้งใบเมื่อคิวเป็น 0 ⇒ แยกไม่ออกว่า "ไม่มีงานค้าง" หรือ "โหลดไม่ขึ้น"
             และพี่เปาก็จะไม่มีทางเข้าหลังบ้านเลยในวันที่ไม่มีงานค้าง · ตอนนี้อยู่เสมอเมื่อล็อกอิน
             พร้อมเลข 0 (มาตรฐาน ก-01 · ก-08) · คนที่ล็อกอินแต่ไม่ใช่ผู้อนุมัติไม่มีคิวเป็นของตัวเอง
             (RLS db/002 ไม่ส่งแถวให้) ชิปจึงอ่านว่า "จัดการงาน" แทน แต่เป็นชิปใบเดียวกันและไปที่เดียวกัน -->
        <button
          type="button"
          class="review-chip"
          :aria-pressed="canApprove ? showDrafts : undefined"
          @click="toggleDrafts"
        >
          <span aria-hidden="true">{{ canApprove ? '📨' : '⚙' }}</span>
          <span class="rc-label">{{ canApprove ? W.awaitingReview : 'จัดการงาน' }}</span>
          <span v-if="canApprove" class="rc-count">{{ reviewCount }}</span>
          <span class="sr-only">
            {{ canApprove ? `${W.awaitingReview} ${reviewCount} รายการ (งานที่คนอื่นส่งมาให้อนุมัติ) — กดเพื่อดูรายการ` : 'เปิดรายการงานร่างที่รอตรวจ' }}
          </span>
        </button>
        <!-- กองที่ 2 · ยังทำไม่เสร็จ — เพลงของเราเองที่ยังไม่เสร็จ (songs verified=false)
             หน่วยเป็น "เพลง" ⛔ ไม่ใช่ "รายการ" เหมือนกองบน — พี่เปายืนยันเองว่าคนละกองกัน
             ⭐ กดได้แล้ว (พี่เปาขอเพิ่ม) → คัดเฉพาะเพลงที่ยังทำไม่เสร็จ ทุกเล่ม
             ใช้ชิป `.facet-chip` ของ v1 เอง ซึ่งเป็นชิปที่ v1 ใช้กับสวิตช์คัดกรองตัวนี้อยู่แล้ว
             ⛔ ไม่สร้างหน้าตาใหม่ · กดอยู่ = คลาส `on` ของ v1 ทำให้เป็นสีแบรนด์เหมือนเดิม -->
        <button
          type="button"
          class="facet-chip wb-stat"
          :class="{ on: onlyUnverified && !searching }"
          :aria-pressed="onlyUnverified && !searching"
          @click="onlyUnverified && !searching ? clearUnfinished() : showUnfinished(null)"
        >
          <span aria-hidden="true">✏️</span>
          <span class="wb-lbl">{{ W.unfinished }}</span>
          <span class="wb-count">{{ unfinishedTotal }}</span>
          <span class="sr-only">เพลง — กดเพื่อดูเฉพาะเพลงที่ยังทำไม่เสร็จ ทุกเล่ม</span>
        </button>
      </div>
    </div>

    <p v-if="loading" class="muted">{{ t('กำลังโหลด…') }}</p>

    <!-- ===== รอตรวจ · รายการงานร่างที่คนอื่นส่งมา — อยู่ในหน้าแรกแล้ว ไม่กระเด็นออกไป =====
         เรียบง่ายที่สุดตามที่สั่ง: เลข + ชื่อ + วันที่ส่ง · กดแถวแล้วเข้าไปทำงานต่อในหน้าแก้ไข
         ใช้แถว `.song-row` ชุดเดียวกับรายการเพลงในเล่ม ⛔ ไม่สร้างหน้าตาแถวแบบใหม่ -->
    <section v-else-if="showDrafts">
      <button type="button" class="crumb" @click="toggleDrafts">← เล่มทั้งหมด</button>
      <div class="level-head">
        <h2>{{ W.awaitingReview }}</h2>
        <span class="count muted" aria-live="polite">{{ reviewQueue.length }} รายการ</span>
      </div>
      <div class="song-list">
        <button
          v-for="d in reviewQueue"
          :key="d.id"
          type="button"
          class="song-row draft-pick"
          @click="openDraft(d.id)"
        >
          <span class="no">{{ d.number != null ? d.number : '–' }}</span>
          <span class="ttl">{{ d.title_th }}</span>
          <span v-if="draftDate(d)" class="key">ส่งมา {{ draftDate(d) }}</span>
        </button>
      </div>
      <!-- ช่องว่างต้องบอกว่าว่างและทำอะไรต่อ ⛔ ห้ามปล่อยเป็นที่โล่ง (มาตรฐาน ก-08) -->
      <p v-if="reviewQueue.length === 0" class="muted empty" aria-live="polite">
        ยังไม่มีงานที่คนอื่นส่งมาให้ตรวจ — กด “← เล่มทั้งหมด” เพื่อกลับไปเลือกเล่ม
      </p>
    </section>

    <!-- ===== SEARCH · flat results across every book (overrides levels) =====
         เปิดได้ 2 ทางแล้ว: พิมพ์ค้นหา (เหมือนเดิม) หรือกดเลข "ยังทำไม่เสร็จ" (พี่เปาขอเพิ่ม) -->
    <section v-else-if="showList">
      <div class="level-head">
        <!-- หัวข้อบอกตรง ๆ ว่ากำลังดูอะไรอยู่: ค้นหา / เฉพาะที่ยังทำไม่เสร็จ (+ ชื่อเล่มถ้าจำกัดเล่ม)
             ⛔ ห้ามค้างคำว่า "ผลการค้นหา" ตอนที่ไม่มีใครค้นอะไร — คนจะไม่รู้ว่าทำไมได้รายการนี้มา -->
        <!-- ใบ v3/pleng#189 — inside a เล่ม the cards carry no book chip, so the heading names the เล่ม -->
        <h2 v-if="searching">{{ activeBookMeta ? t('ผลการค้นหา · {book}', { book: activeBookMeta.name }) : t('ผลการค้นหา') }}</h2>
        <h2 v-else>{{ W.unfinished }}{{ activeBookMeta ? ' · ' + activeBookMeta.name : ' · ทุกเล่ม' }}</h2>
        <span class="count muted" aria-live="polite">{{ t('{n} เพลง', { n: results.length }) }}</span>
        <!-- ทางออก: กลับไปหน้าแรก/เข้าเล่ม โดยไม่ต้องไปงมปิดสวิตช์เอง (ปิดสวิตช์ก็ยังทำได้อยู่) -->
        <button v-if="!searching" type="button" class="crumb" @click="clearUnfinished">
          ← {{ activeBookMeta ? 'ดูทั้งเล่ม' : 'เล่มทั้งหมด' }}
        </button>
      </div>
      <!-- review facets = team QA tools → logged-in only (public sees only verified songs,
           so an "unverified" filter would be meaningless for them) -->
      <div v-if="loggedIn" class="facet-row">
        <button
          type="button"
          class="facet-chip"
          :class="{ on: onlyUnverified }"
          :aria-pressed="onlyUnverified"
          @click="onlyUnverified = !onlyUnverified"
        >
          ⚠️ เฉพาะที่{{ W.unfinished }}
        </button>
        <select v-model="theme" class="facet-select" aria-label="กรองตามธีม">
          <option value="">ทุกธีม</option>
          <option v-for="t in themes" :key="t" :value="t">{{ t }}</option>
        </select>
      </div>

      <!-- ✏️ ในการ์ดด้วย (PM สั่ง 30 ก.ค. รอบที่ 4): พี่เปากดคัด "ยังทำไม่เสร็จ" มาเพื่อจะไปแก้
           ถ้าการ์ดไม่มีดินสอ เขาต้องกดเข้าเพลงก่อนแล้วกดแก้ไขอีกที = ทางตันกลางทาง
           ปุ่มเดียวกับที่ใช้ในแถวเพลงในเล่ม (`.row-edit`) ⛔ ไม่สร้างปุ่มแบบใหม่
           และวางเป็น "พี่น้อง" ของลิงก์การ์ดเหมือนกัน ⛔ ไม่ใช่ปุ่มซ้อนในลิงก์ -->
      <div class="song-grid">
        <div v-for="s in results" :key="s.id" class="song-card-wrap has-star">
        <FavStar :id="s.id" :title="shownTitle(s)" class="in-card" />
        <router-link :to="`/song/${s.id}`" class="card song-card" @click="pickFromSearch">
          <div class="song-card-head">
            <strong class="song-title">{{ s.number != null ? s.number + '. ' : '' }}{{ shownTitle(s) }}</strong>
            <span class="head-tags">
              <span v-if="loggedIn && flagCount(s)" class="badge warn" :title="flagTitle(s)">⚠️ ต้องตรวจ</span>
              <span v-if="showVerifiedBadge(s, loggedIn)" class="badge ok" :title="W.done">✓ {{ W.done }}</span>
              <span v-else-if="showUnverifiedBadge(s, loggedIn)" class="badge pending" :title="W.unfinished">{{ W.unfinished }}</span>
              <!-- พี่เอม 15 พ.ย. 2569 — which เล่ม, when the list runs across every book (inside a เล่ม it is the one open) -->
              <span v-if="!activeBook" class="key-chip book-chip">{{ songBookName(s) }}</span>
              <span v-if="lacksUiLang(s)" class="only-th muted" data-test="card-only-th">{{ t('มีแต่เนื้อไทย') }}</span>
              <!-- พี่เอม 17 พ.ย. 2569 — which languages the song has; only when it has more than one
                   (a Thai-only song shows nothing, like the language buttons on the song page · ใบ 158 AC 2) -->
              <span v-if="langNames(s)" class="key-chip lang-chip" :aria-label="t('ภาษา {langs}', { langs: langNames(s) })">{{ langNames(s) }}</span>
              <span class="key-chip">Key {{ s.content.key }}</span>
            </span>
          </div>
          <!-- ใบ v3/pleng#190 — the English and Chinese titles under the Thai one -->
          <div v-for="t in altTitles(s)" :key="t.lang" class="muted" :lang="t.lang === 'zh' ? 'zh' : t.lang">{{ t.lang === 'zh' ? zhShow(t.title) : t.title }}</div>
          <!-- 717 — the plain "this song has N sets" line, and the sharper "your words are in
               set N" label. Only one of them ever shows: the label already implies the song has
               more than one set, so printing the count beside it is noise. -->
          <div v-if="lyricSetCount(s) && !snip(s).set" class="lset-tag muted">
            {{ t('♪ ทำนองเดียวกัน · {n} ชุดเนื้อร้อง', { n: lyricSetCount(s) }) }}
          </div>
          <div v-if="snip(s).set" class="found-in">{{ foundInLabel(s) }}</div>
          <div v-if="snip(s).text" class="muted">{{ snip(s).text }}…</div>
          <div v-if="s.theme" class="theme-tag muted">{{ s.theme }}</div>
          <div v-if="songRefLabels(s).length" class="src-tag muted">
            {{ t('แหล่งเพลง: {refs}', { refs: songRefLabels(s).join(' · ') }) }}
          </div>
          <div v-if="s.scripture" class="scripture-tag muted">📖 {{ scriptureText(s.scripture) }}</div>
        </router-link>
        <button
          v-if="loggedIn"
          type="button"
          class="row-edit"
          :aria-label="`แก้ไข ${s.title_th}`"
          :title="`แก้ไข ${s.title_th}`"
          @click="openEdit(s.id)"
        ><span aria-hidden="true">✏️</span></button>
        </div>
      </div>
      <p v-if="results.length === 0" class="muted empty" aria-live="polite">{{ t('ไม่พบเพลงที่ค้นหา') }}</p>
    </section>

    <!-- The old in-catalog "ยังไม่ตรวจ" queue section lived here. It listed published songs
         whose `verified` flag was falsy — the wrong pile for an approver's inbox, and it is now
         unreachable: the chip goes to the editor's งานร่าง / รอตรวจ panel, which lists the
         actual pending drafts and can open them. The `verified` flag itself still shows as a
         per-row badge and as the "เฉพาะที่ยังไม่ตรวจ" search facet, which is where a
         library-completeness filter belongs. -->

    <!-- ===== LEVEL 2 · songs in the selected book, ordered by in-book number ===== -->
    <section v-else-if="level === 'songs'">
      <!-- แถบเดียว: ย้อนกลับ · ชื่อเล่ม · จำนวน · ปุ่มเรียง (พี่เอม 3 ส.ค. — เดิมทั้งสามอย่างนี้
           ซ้อนกันเป็น 3 บรรทัด กินที่เหนือรายการเพลงไปเปล่า ๆ) · ยังเป็นสามเรื่องแยกกันในทางความหมาย
           (h2 ยังเป็น h2 โครงหัวข้อของหน้าไม่เปลี่ยน) เปลี่ยนแค่การจัดวาง · แถบตกบรรทัดได้ จอแคบ
           ปุ่มเรียงจะลงไปบรรทัดสองแทนที่จะถูกบีบให้เล็กกว่าขนาดนิ้วกด

           m1.wpa.24.us01 — ปุ่มเรียงอยู่บนหน้า "เห็นตั้งแต่แรกโดยไม่ต้องกดหาในเมนู" ตามเกณฑ์
           ⛔ ไม่ซ่อนในเมนู · ปุ่มสร้างจากการวนลูป PICKABLE_SORTS ⛔ ห้าม hard-code รายการวิธีเรียง
           (songSort.js เป็นตัวจริงที่เดียว) · "เรียงตาม" เป็นชื่อกลุ่มให้ตัวช่วยอ่านจอ และ
           aria-pressed บอกว่าอันไหนกำลังใช้ -->
      <div class="book-bar">
        <button type="button" class="crumb" @click="backToBooks">{{ t('← เล่มทั้งหมด') }}</button>
        <h2>{{ activeBookMeta ? activeBookMeta.name : '' }}</h2>
        <span class="count muted">{{ t('{n} เพลง', { n: inBook.length }) }}</span>
        <span v-if="loggedIn" class="count progress" aria-live="polite">
          ✓ {{ W.done }} {{ bookProgress.verified }} / {{ bookProgress.total }}
        </span>
        <!-- ใบ v3/pleng#182 — ผู้อนุมัติใส่เลขเพลงทั้งเล่มในหน้าเดียว (views/BookNumbers.vue) -->
        <router-link v-if="canApprove" :to="`/numbers/${activeBook}`" class="facet-chip book-numbers" data-test="book-numbers">ใส่เลขเพลง</router-link>
        <div class="sort-row">
          <span :id="`sort-label-${activeBook}`" class="sort-label muted">{{ t('เรียงตาม') }}</span>
          <div class="sort-btns" role="group" :aria-labelledby="`sort-label-${activeBook}`">
            <button
              v-for="o in PICKABLE_SORTS"
              :key="o.id"
              type="button"
              class="facet-chip"
              :class="{ on: sortState.by === o.id }"
              :aria-pressed="sortState.by === o.id"
              :aria-label="sortAria(o)"
              :title="sortAria(o)"
              @click="pickSort(o.id)"
            >{{ t(o.label)
              }}<span v-if="sortState.by === o.id" class="sort-arrow" aria-hidden="true">{{ sortArrow(o.id) }}</span></button>
          </div>
        </div>
      </div>
      <!-- พี่เปา · พี่เอม 13 ธ.ค. 2569 — ติ๊กเลือกเพลงในเล่ม แบบเดียวกับเพลงที่ชอบ · เริ่มติ๊กไว้ทุกเพลง ·
           ☑ ทั้งหมด กดทีเดียวเอาออกทั้งเล่มแล้วค่อยติ๊กเฉพาะที่อยากฟัง · ปุ่มเล่นอยู่ที่แถบล่างจอ (QueueBar) -->
      <div v-if="inBook.length" class="fq-bar" data-test="bq-bar">
        <label class="fq-all">
          <input
            type="checkbox"
            :checked="pickedInBook.length === inBook.length"
            :indeterminate.prop="pickedInBook.length > 0 && pickedInBook.length < inBook.length"
            :aria-label="t('เลือกทุกเพลง')"
            data-test="bq-all"
            @change="pickAllInBook($event.target.checked)"
          >
          <span>{{ t('ทั้งหมด') }}</span>
        </label>
      </div>
      <!-- เตรียมเสียงทุกเพลงที่ติ๊กในเล่มนี้ทีเดียว (พี่เอม 13 ธ.ค. 2569 · N + G) -->
      <PrepareAll v-if="inBook.length" :songs="pickedInBook" :sound-for="queueSoundFor" />
      <div class="song-list">
        <!-- one row piece for every list of songs (SongRow.vue · พี่เอม 18 พ.ย. 2569) -->
        <div v-for="s in inBook" :key="s.id" class="fq-row">
          <label class="fq-tick" :title="t('เล่นเพลง {title}', { title: shownTitle(s) })">
            <input
              type="checkbox"
              :checked="bookSongPicks.isPicked(s.id)"
              :aria-label="t('เล่นเพลง {title} ในรายการ', { title: shownTitle(s) })"
              data-test="bq-tick"
              @change="bookSongPicks.setPicked(s.id, $event.target.checked)"
            >
          </label>
          <SongRow :song="s" :logged-in="loggedIn" from="book" :now="nowOf(s)" :note="noteOf(s)" :kept="keptIds.has(String(s.id))" />
        </div>
      </div>
      <p v-if="inBook.length === 0" class="muted empty">{{ t('ยังไม่มีเพลงในเล่มนี้') }}</p>
    </section>

    <!-- ===== รายการที่ส่งมา (ใบ v3/pleng#153) — a link opened on this device. Shown first, stored only on
         เก็บเข้าเพลงที่ชอบ. Broken link → say so and touch nothing (AC 7). ===== -->
    <section v-else-if="level === 'import'" data-test="fav-import">
      <div class="book-bar">
        <button type="button" class="crumb" @click="backToBooks">{{ t('← เล่มทั้งหมด') }}</button>
        <h2>{{ t('รายการเพลงที่ส่งมา') }}</h2>
        <span v-if="incoming.ok" class="count muted">{{ t('{n} เพลง', { n: incomingSongs.length }) }}</span>
      </div>
      <p v-if="!incoming.ok" class="muted empty" role="alert" data-test="fav-bad-link">
        {{ t('ลิงก์นี้เปิดรายการไม่ได้ — ลองขอลิงก์ใหม่จากคนที่ส่งมา เพลงที่ชอบในเครื่องนี้ยังอยู่ครบ') }}
      </p>
      <template v-else>
        <p v-if="incomingMissing > 0" class="muted db-note" data-test="fav-missing">
          {{ t('ไม่พบ {n} เพลงในเว็บแล้ว — ข้ามเพลงนั้นไป', { n: incomingMissing }) }}
        </p>
        <div class="fav-actions">
          <button
            v-if="importDone === null"
            type="button"
            class="fav-take"
            data-test="fav-take"
            :disabled="!incomingSongs.length"
            @click="takeIn"
          >{{ t('★ เก็บเข้าเพลงที่ชอบ') }}</button>
          <template v-else>
            <p class="fav-note" role="status" data-test="fav-taken">{{ t('เก็บแล้ว {n} เพลง', { n: importDone }) }}</p>
            <button type="button" class="facet-chip" data-test="fav-go" @click="openFav">{{ t('ไปที่เพลงที่ชอบ ›') }}</button>
          </template>
        </div>
        <div class="song-list">
          <SongRow v-for="s in incomingSongs" :key="s.id" :song="s" :logged-in="loggedIn" from="fav" />
        </div>
      </template>
    </section>

    <!-- ===== ★ เพลงที่ชอบ (ใบ v3/pleng#152) — the same .song-row list as a book, but only starred songs.
         Un-starring here takes the row away at once (AC 2). Empty → say what to do (AC 6, มาตรฐาน ก-08). -->
    <section v-else-if="level === 'fav'" data-test="fav-view">
      <div class="book-bar">
        <button type="button" class="crumb" @click="backToBooks">{{ t('← เล่มทั้งหมด') }}</button>
        <h2>{{ t('เพลงที่ชอบ') }}</h2>
        <span class="count muted" aria-live="polite">{{ t('{n} เพลง', { n: favCount }) }}</span>
      </div>
      <p class="sr-only" aria-live="polite">{{ moveNote }}</p>
      <p v-if="!storageOk" class="muted db-note" data-test="fav-nostore">
        {{ t('เครื่องนี้จำเพลงที่ชอบไว้ไม่ได้ — ดาวที่กดจะหายเมื่อปิดเว็บ') }}
      </p>
      <!-- ▶ เล่นเพลงที่ชอบต่อกัน (พี่เอม 13 ธ.ค. 2569) — ติ๊กเลือกเพลง · วน 3 แบบ · สลับ · เล่นต่อตอนปิดจอ
           (lib/favQueue.js). ช่องติ๊กเป็นพี่น้องของแถว ⛔ ไม่อยู่ในลิงก์ — กดติ๊กไม่เปิดเพลง -->
      <!-- ปุ่มเล่น สลับ วน อยู่ที่แถบเล่นล่างจอที่เดียว (components/QueueBar.vue · พี่เอม 13 ธ.ค. 2569 "เอาปุ่ม play
           ข้างบนออก เอาชัฟเฟิลมารวมข้างล่างหมด") · ข้างบนเหลือ 2 อย่างที่เป็นเรื่องของรายการเอง: ☑ เลือกทั้งหมด · ↕ จัดลำดับ
           · ☑ อยู่คอลัมน์ 32px เดียวกับช่องติ๊กของทุกแถว -->
      <div v-if="favCount" class="fq-bar" data-test="fq-bar">
        <label v-if="!ordering" class="fq-all">
          <input
            type="checkbox"
            :checked="pickedSongs.length === favCount"
            :indeterminate.prop="pickedSongs.length > 0 && pickedSongs.length < favCount"
            :aria-label="t('เลือกทุกเพลง')"
            data-test="fq-all"
            @change="pickAll($event.target.checked)"
          >
          <span>{{ t('ทั้งหมด') }}</span>
        </label>
        <button
          type="button" class="facet-chip fq-order" :class="{ on: ordering }" :aria-pressed="ordering"
          data-test="fq-order" @click="ordering = !ordering"
        ><Icon :name="ordering ? 'check' : 'pencil'" :size="16" /><span>{{ ordering ? t('เสร็จ') : t('แก้ไข') }}</span></button>
      </div>
      <PrepareAll v-if="favCount && !ordering" :songs="pickedSongs" :sound-for="queueSoundFor" />
      <div class="song-list">
        <!-- ปกติ: ☑ เลือกว่าเล่นเพลงไหน · แก้ไข: ⊖ เอาออกจากเพลงที่ชอบ + ▲ ▼ ย้าย (แบบโหมดแก้ไขของ iPhone — ระหว่างแก้ไข
             ช่องติ๊กพักไว้ ชื่อเพลงจึงยังกว้างพอ) · ไม่มี ★ ทุกแถว เพราะทุกเพลงในหน้านี้เป็นเพลงที่ชอบอยู่แล้ว -->
        <div v-for="(s, i) in favList" :key="s.id" class="fq-row">
          <button
            v-if="ordering" type="button" class="fq-remove" :aria-label="t('เอา {title} ออกจากเพลงที่ชอบ', { title: shownTitle(s) })"
            :title="t('เอาออกจากเพลงที่ชอบ')" data-test="fq-remove" @click="removeSong(s)"
          ><Icon name="minus-circle" :size="24" /></button>
          <label v-else class="fq-tick" :title="t('เล่นเพลง {title}', { title: shownTitle(s) })">
            <input
              type="checkbox"
              :checked="isPicked(s.id)"
              :aria-label="t('เล่นเพลง {title} ในรายการ', { title: shownTitle(s) })"
              data-test="fq-tick"
              @change="setPicked(s.id, $event.target.checked)"
            >
          </label>
          <SongRow :song="s" :logged-in="loggedIn" from="fav" :star="false" :now="nowOf(s)" :note="noteOf(s)" :kept="keptIds.has(String(s.id))" />
          <div v-if="ordering" class="fq-move">
            <button
              type="button" :disabled="i === 0" :aria-label="t('ย้าย {title} ขึ้น', { title: shownTitle(s) })" :data-move="`up-${s.id}`"
              data-test="fq-up" @click="moveSong(i, -1)"
            ><Icon name="chevron-up" :size="22" /></button>
            <button
              type="button" :disabled="i === favList.length - 1" :aria-label="t('ย้าย {title} ลง', { title: shownTitle(s) })" :data-move="`down-${s.id}`"
              data-test="fq-down" @click="moveSong(i, 1)"
            ><Icon name="chevron-down" :size="22" /></button>
          </div>
        </div>
      </div>
      <p v-if="favCount === 0" class="muted empty" data-test="fav-empty">
        {{ t('ยังไม่มีเพลงที่ชอบ กดดาว ☆ ที่เพลงเพื่อเก็บไว้ที่นี่') }}
      </p>
    </section>

    <!-- ===== LEVEL 1 · bookshelf (landing) — one vertical list, same as the songs ===== -->
    <section v-else>
      <!-- แถวเล่ม = การ์ด 1 ใบที่มีปุ่ม 2 ปุ่มอยู่ข้างใน "เป็นพี่น้องกัน"
           ⛔ ไม่ใช่ปุ่มซ้อนปุ่ม (ผิดกติกา + แป้นพิมพ์กดปุ่มข้างในไม่ได้เลย)
           หน้าตาไม่เปลี่ยน: ย้าย กรอบ/สันสีน้ำตาล/ความโค้ง/พื้น ไปไว้ที่ตัวการ์ด `.book-row-wrap`
           แล้วให้ปุ่มทั้งสองใสไม่มีพื้นของตัวเอง ⇒ ตายังเห็นแถวเดียวแบบ v1 เดิมทุกประการ -->
      <!-- เตรียมเสียงทุกเพลงของเล่มที่ติ๊กไว้ทีเดียว (พี่เอม 13 ธ.ค. 2569 · N + G) -->
      <PrepareAll v-if="shelf.length" :songs="shelfSongs" :sound-for="queueSoundFor" />
      <div class="book-list">
        <!-- ★ เพลงที่ชอบ — first on the shelf, styled as a book (one card language), always there so
             people find it before they have starred anything (the list itself explains how). -->
        <div v-if="shelf.length" class="book-row-wrap fav-shelf">
          <button type="button" class="book-row" data-test="fav-open" @click="openFav">
            <span class="bk-name"><span class="fav-glyph" aria-hidden="true">★</span> {{ t('เพลงที่ชอบ') }}</span>
            <span class="bk-count">{{ t('{n} เพลง', { n: favCount }) }}</span>
            <span class="chev" aria-hidden="true">›</span>
          </button>
        </div>
        <div
          v-for="b in shelf"
          :key="b.code"
          class="book-row-wrap"
          :class="{ fallback: b.fallback }"
        >
          <!-- พี่เปา · พี่เอม 13 ธ.ค. 2569 — ติ๊กเลือกเล่มที่จะเล่นจากแถบล่างจอ · ช่องติ๊กอยู่ซ้าย แยกจากปุ่มเปิดเล่ม
               ⛔ ★ เพลงที่ชอบไม่มีช่องติ๊ก เพราะเพลงในนั้นมาจากเล่มเหล่านี้อยู่แล้ว (N + G) -->
          <label v-if="b.count" class="fq-tick bk-tick">
            <input
              type="checkbox"
              :checked="bookPicks.isPicked(b.code)"
              :aria-label="t('เล่นเล่ม {book}', { book: b.name })"
              data-test="shelf-tick"
              @change="bookPicks.setPicked(b.code, $event.target.checked)"
            >
          </label>
          <button type="button" class="book-row" @click="openBook(b.code)">
            <span class="bk-name">{{ b.name }}</span>
            <span class="bk-count">{{ t('{n} เพลง', { n: b.count }) }}</span>
            <span class="chev" aria-hidden="true">›</span>
          </button>
          <!-- ③ "ในแต่ละเล่มอ่ะ มีที่ยังไม่เสร็จอ่ะ ... เท่าไหร่" (พี่เปา บรรทัด 227).
               โชว์เสมอเมื่อล็อกอิน รวมทั้งเลข 0 — เล่มที่เสร็จครบต้องอ่านออกว่า "เสร็จครบแล้ว"
               ⛔ ไม่ใช่ปล่อยว่างจนแยกไม่ออกจาก "ยังไม่ได้นับ" (มาตรฐาน ก-01 · ก-08).
               คลาส .done เปลี่ยนแค่สี ⛔ ข้อมูลยังอยู่ในตัวหนังสือ ไม่ได้อยู่ในสีอย่างเดียว
               (WCAG 2.2 · 1.4.1 Use of Color)
               ⭐ กดได้แล้ว (พี่เปาขอเพิ่ม) → คัดเฉพาะเพลงที่ยังทำไม่เสร็จ *ของเล่มนี้*
               เล่มที่เสร็จครบ (0) ปิดปุ่มไว้ เพราะกดแล้วจะได้รายการว่าง = ทางตัน -->
          <button
            v-if="loggedIn"
            type="button"
            class="bk-todo"
            :class="{ done: b.unfinished === 0 }"
            :disabled="b.unfinished === 0"
            :aria-label="`ดูเฉพาะเพลงที่${W.unfinished}ในเล่ม ${b.name} · ${b.unfinished} เพลง`"
            @click="showUnfinished(b.code)"
          >{{ W.unfinished }} {{ b.unfinished }}</button>
        </div>
      </div>
      <p v-if="shelf.length === 0" class="muted empty">{{ booksEmptyMsg }}</p>
      <!-- ใบ v3/pleng#184 — ผู้อนุมัติเพิ่ม เปลี่ยนชื่อ เลื่อน และลบเล่มเอง (views/BookManage.vue) -->
      <p v-if="canApprove" class="shelf-manage">
        <router-link to="/books" class="facet-chip book-numbers" data-test="book-manage">จัดการเล่ม</router-link>
      </p>
    </section>
  </div>
</template>

<style scoped>
/* All spacing/type/radius use the S0 design tokens (--sp-* / --fs-* / --lh-* /
   --touch-min from styles.css). No hard-coded px for rhythm; focusable form
   controls stay >= --fs-base so iOS Safari never zoom-on-focus, and every
   interactive target is >= --touch-min (44px) tall (WCAG 2.5.5 / 2.5.8). */

.search-block { margin-bottom: var(--sp-5); }
.db-note { margin: var(--sp-2) 0 0; }

/* single, full-width search field — no wrapping card */
.song-search {
  width: 100%;
  min-height: var(--touch-min);
  /* phrakham parity: cream fill (#faf6f0) + 16px text — its search box uses the cream control
     fill, not white, and 16px (was pleng white #fff + 18px). 16px = iOS zoom-safe floor. */
  font-size: 16px;
  padding: var(--sp-3) var(--sp-4);
  border-radius: 10px;
  border: 1px solid var(--line);
  background: var(--cream);
  color: var(--ink);
  font-family: inherit;
}
/* กรอบตอนที่ "เราย้ายโฟกัสมาให้เอง" — ชุดเดียวกับกรอบโฟกัสของทั้งเว็บเป๊ะ ๆ
   (src/styles.css:117 · outline 2px solid var(--brand) · offset 2px) ⛔ ไม่สร้างหน้าตาใหม่ */
.song-search.auto-ring { outline: 2px solid var(--brand); outline-offset: 2px; }

/* ---- แถบงานของทีม (ล็อกอินแล้วเท่านั้น) — ชิปของ v1 เดิม + ตัวเลขอีกกองหนึ่ง ----
   ⛔ ไม่มีกล่อง ไม่มีกรอบ ไม่มีพื้นหลัง: v1 วางชิปนี้ "ลอย" ใต้ช่องค้นหาอยู่แล้ว
   ตัวแถบจึงเป็นแค่แถวจัดเรียง ⛔ ไม่ใช่การ์ดใบใหม่. */
.work-bar {
  display: flex;
  flex-wrap: wrap;   /* จอแคบ: ตัวเลขตกลงบรรทัดใหม่เอง ⛔ ไม่ล้นขอบจอ */
  align-items: center;
  gap: var(--sp-2) var(--sp-4);
}

/* ---- ชิปของผู้อนุมัติ (พี่เปา) — ของ v1 เดิม คงไว้ทุกค่า: สีแบรนด์ที่หน้านี้ใช้กับชิปตัวกรอง
   ที่กำลังเปิดอยู่ ⛔ ไม่ใช่สีใหม่ · สูง ≥44px · ยืนได้ด้วยตัวเองไม่พึ่งรายการเล่มข้างล่าง ---- */
.review-chip {
  display: inline-flex;
  align-items: center;
  gap: var(--sp-2);
  margin-top: var(--sp-3);
  min-height: var(--touch-min);
  padding: var(--sp-2) var(--sp-4);
  border-radius: 22px;
  border: 1px solid var(--brand);
  background: var(--brand);
  color: #fff;
  font: inherit;
  font-size: var(--fs-base);
  font-weight: 600;
  cursor: pointer;
}
.review-chip:hover { filter: brightness(1.08); }
.review-chip .rc-count {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 1.6em;
  padding: 0 var(--sp-1);
  border-radius: 12px;
  background: rgba(255, 255, 255, 0.24);
  font-variant-numeric: tabular-nums;
}
/* คำอยู่ครบทุกความกว้าง — ชิปนี้ครองแถวของตัวเอง คำเต็มจึงพอแม้ที่ 320px และไม่มีอะไรถูกตัด
   ⛔ ไม่ยุบเหลือไอคอน+เลขเปล่า ซึ่งจะทำให้พี่เปาเสียความหมายไปฟรี ๆ · ไม่หักคำกลางคำ */
.review-chip .rc-label { white-space: nowrap; }

/* ตัวเลขกองที่ 2 — เป็นปุ่มแล้ว (กดเพื่อคัดเฉพาะเพลงที่ยังทำไม่เสร็จ ทุกเล่ม)
   ตัวชิปเองใช้ `.facet-chip` ของ v1 ทั้งดุ้น (สวิตช์คัดกรองตัวนี้ v1 ใช้ชิปนี้อยู่แล้ว)
   ที่นี่จึงเติมเฉพาะการจัดวางภายใน ⛔ ไม่ทับค่าหน้าตาของ `.facet-chip` */
.wb-stat {
  display: inline-flex;
  align-items: center;
  gap: var(--sp-1);
  margin-top: var(--sp-3);   /* ตรงกับ margin-top ของชิปรอตรวจ เพื่อให้อยู่แนวเดียวกัน */
  white-space: nowrap;
}
.wb-stat .wb-lbl { color: var(--muted); }
.wb-stat .wb-count {
  font-weight: 700;
  color: var(--brand);
  font-variant-numeric: tabular-nums;   /* เลขไม่ขยับเวลาค่าเปลี่ยน */
}
/* ตอนกดค้างอยู่ ชิปเป็นสีแบรนด์ (คลาส `on` ของ v1) ⇒ ตัวหนังสือข้างในต้องกลับเป็นสีขาวด้วย
   ไม่งั้นน้ำตาลบนน้ำตาลจะอ่านไม่ออก */
.wb-stat.on .wb-lbl,
.wb-stat.on .wb-count { color: #fff; }
.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
  white-space: nowrap;
  border: 0;
}

/* แถบเดียวเหนือรายการเพลงในเล่ม: ย้อนกลับ · ชื่อเล่ม · จำนวน · ปุ่มเรียง
   แทนของเดิมที่เป็น .crumb + .level-head + แถวปุ่ม ซ้อนกันสามบรรทัด
   align-items:center ให้หัวข้อกับปุ่มอยู่กลางเส้นเดียวกัน · กลุ่มปุ่มเรียงถูกผลักไปสุดขวาด้วย
   margin-left:auto · ทั้งแถบตกบรรทัดได้ ⛔ ไม่ย่อปุ่มให้เล็กกว่า --touch-min */
.book-bar {
  display: flex;
  align-items: center;
  gap: var(--sp-2) var(--sp-3);
  flex-wrap: wrap;
  margin: 0 0 var(--sp-4);
}
/* margin:0 สำคัญ — ระยะห่างค่าเริ่มต้นของ h2 ที่เบราว์เซอร์ใส่มาให้ ไม่ถูกยุบเมื่ออยู่ใน flex
   จึงดันแถบให้สูงเกินความจำเป็น (วัดได้ 18.6px ทั้งบนและล่าง) */
.book-bar h2 { margin: 0; font-size: var(--fs-xl); color: var(--brand); line-height: var(--lh-snug); }
.book-bar .count { font-size: var(--fs-sm); }
.book-bar .progress { color: #2e6b3b; font-weight: 600; }

/* m1.wpa.24.us01 — ตัวเลือกวิธีเรียง ใช้หน้าตาชิปเดียวกับ .facet-chip ของหน้านี้ (ภาษาเดียวกัน
   สำหรับ "เลือกอันใดอันหนึ่ง") · อยู่สุดปลายแถบ และตัวมันเองก็ตกบรรทัดได้ ป้าย "เรียงตาม" กับปุ่ม
   จะได้ไปด้วยกันเวลาแถบหัก */
.sort-row {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
  flex-wrap: wrap;
  margin-left: auto;
}
.sort-label { font-size: var(--fs-sm); }
.sort-btns { display: flex; gap: var(--sp-2); flex-wrap: wrap; }
/* ▲/▼ อยู่ในชิปที่ใช้อยู่ ตัวเล็กกว่าคำและเว้นห่างเล็กน้อย ให้อ่านเป็นเครื่องหมายกำกับคำ
   ไม่ใช่คำที่สอง — เป็นของประดับ ทิศทางพูดผ่าน aria-label อยู่แล้ว */
.sort-arrow { margin-left: var(--sp-1); font-size: var(--fs-sm); }

/* level heading + result/book count + breadcrumb */
.level-head {
  display: flex;
  align-items: baseline;
  gap: var(--sp-3);
  flex-wrap: wrap;
  margin: 0 0 var(--sp-4);
}
.level-head h2 { font-size: var(--fs-xl); color: var(--brand); line-height: var(--lh-snug); }
.level-head .count { font-size: var(--fs-sm); }
/* review-progress tally (team only) — green to echo the ✓ ตรวจแล้ว badge */
.level-head .progress { color: #2e6b3b; font-weight: 600; }
.crumb {
  display: inline-flex;
  align-items: center;
  gap: var(--sp-1);
  background: none;
  border: none;
  color: var(--brand);
  font: inherit;
  font-size: var(--fs-base);
  cursor: pointer;
  padding: var(--sp-2) var(--sp-2) var(--sp-2) 0;
  min-height: var(--touch-min);
}
.crumb:hover { text-decoration: underline; }

/* facet row (search view only): unverified toggle + theme picker */
.facet-row {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
  flex-wrap: wrap;
  margin: 0 0 var(--sp-4);
}
.facet-chip {
  min-height: var(--touch-min);
  padding: var(--sp-2) var(--sp-4);
  border-radius: 22px;
  border: 1px solid var(--line);
  background: var(--cream);
  color: var(--ink);
  cursor: pointer;
  font-size: var(--fs-base);
}
.facet-chip:hover { background: var(--cream-hover); }
.facet-chip.on {
  background: var(--brand);
  border-color: var(--brand);
  color: #fff;
}
.facet-select {
  min-height: var(--touch-min);
  padding: var(--sp-2) var(--sp-3);
  border-radius: 10px;
  border: 1px solid var(--line);
  background: var(--cream);
  color: var(--ink);
  font-size: var(--fs-base);
}

/* ---- LEVEL 1 · bookshelf grid: 1 col (phone) → 2 (>=480) → 3 (>=768, PC) ---- */
/* ---- LEVEL 1 · one row per book — the SAME vertical list as the songs (song-row),
   single column at every width (desktop + mobile). The 5px brown left spine stays: it
   marks the book category (P'Aim: keep). ---- */
/* full-width rows, aligned to the search box above (P'Aim: กล่องยาวเท่าช่อง search) */
.book-list { display: flex; flex-direction: column; gap: var(--sp-2); width: 100%; }
/* การ์ดของแถวเล่ม — ค่าทั้งหมด (กรอบ · สันสีน้ำตาล 5px · ความโค้ง · พื้น · ระยะขอบใน · ความสูงต่ำสุด)
   ยกมาจาก `.book-row` ของ v1 เดิมทุกค่า เพียงย้ายที่อยู่จากตัวปุ่มมาไว้ที่ตัวการ์ด
   เพื่อให้ข้างในมีปุ่มได้ 2 ปุ่มโดยไม่ต้องซ้อนปุ่มในปุ่ม ⇒ หน้าตาเหมือนเดิม โครงถูกกติกา */
.book-row-wrap {
  display: flex;
  align-items: center;
  flex-wrap: wrap;   /* 360px: "ยังทำไม่เสร็จ N" ตกลงบรรทัดใหม่ ⛔ ไม่ดันแถวจนล้นขอบจอ */
  gap: var(--sp-2) var(--sp-3);
  background: var(--bg);
  border: 1px solid var(--line);
  border-left: 5px solid var(--brand);
  border-radius: 10px;
  padding: var(--sp-3) var(--sp-4);
  min-height: var(--touch-min);
  width: 100%;
}
.book-row-wrap:hover { background: var(--cream-hover); }
/* ปุ่มเปิดเล่ม = ใส ไม่มีพื้นไม่มีกรอบของตัวเอง (การ์ดข้างบนเป็นคนวาดให้) */
.book-row {
  display: flex;
  align-items: center;
  gap: var(--sp-3);
  flex: 1 1 auto;
  min-width: 0;
  background: none;
  border: none;
  padding: 0;
  cursor: pointer;
  text-align: left;
  color: var(--ink);
  font: inherit;
  min-height: var(--touch-min);
}
.book-row .bk-name { flex: 1 1 auto; min-width: 0; font-weight: 700; color: var(--brand); }
.book-row .bk-count { flex: 0 0 auto; color: var(--muted); font-size: var(--fs-sm); }
/* "ยังทำไม่เสร็จ N" ต่อเล่ม (ล็อกอินแล้วเท่านั้น) — สีชุดเดียวกับป้าย .badge.pending
   ที่ใช้บอกสถานะเดียวกันในแถวเพลง จึงเป็นคำเดียว "และ" สีเดียวกันทั้งเว็บ (มาตรฐาน ก-04).
   เป็นปุ่มจริง (กดแล้วคัดเฉพาะเพลงที่ยังทำไม่เสร็จของเล่มนี้) จึงมีมือชี้ + สีตอบตอนชี้
   เพื่อไม่ให้เป็นปุ่มที่ซ่อนตัวว่ากดได้ · สูงอย่างน้อย 24px ตามขั้นบังคับ WCAG 2.2 · 2.5.8 (AA) */
.bk-todo {
  flex: 0 0 auto;
  border-radius: 12px;
  padding: 1px var(--sp-2);
  min-height: 24px;
  font: inherit;
  font-size: var(--fs-xs);
  white-space: nowrap;
  cursor: pointer;
  background: #eef0f2;
  color: #4a4f57;
  border: 1px solid #cfd4da;
}
.bk-todo:hover:not(:disabled) { border-color: var(--brand); }
/* เล่มที่เสร็จครบ = เขียวแบบเดียวกับป้าย ✓ ตรวจแล้ว · ปิดปุ่มเพราะกดแล้วได้รายการว่าง = ทางตัน
   ข้อมูลอยู่ที่ตัวเลข "0" ไม่ได้อยู่ที่สี ⇒ คนตาบอดสีก็ยังอ่านออก (WCAG 2.2 · 1.4.1) */
.bk-todo.done { background: #e7f4e9; color: #2e6b3b; border-color: #b7ddbf; }
.bk-todo:disabled { cursor: default; }
.book-row .chev { flex: 0 0 auto; color: var(--muted); font-size: var(--fs-lg); }
.book-row-wrap.fallback { border-left-color: var(--line); }
/* ★ เพลงที่ชอบ shelf row — a book card with an amber spine, the star in the same yellow as FavStar */
.book-row-wrap.fav-shelf { border-left-color: #a16207; }
.fav-glyph { color: #facc15; -webkit-text-stroke: 1px #a16207; }
/* ใบ#153 — send / receive a list */
.fav-actions { display: flex; flex-wrap: wrap; align-items: center; gap: var(--sp-3); margin: 0 0 var(--sp-3); }
.fav-take {
  min-height: var(--touch-min);
  padding: 0 var(--sp-4);
  border-radius: 999px;
  border: none;
  background: var(--brand);
  color: #fff;
  font: inherit;
  font-weight: 700;
  cursor: pointer;
}
.fav-take:disabled { opacity: 0.5; cursor: default; }
.fav-note { margin: 0 0 var(--sp-3); font-weight: 600; color: var(--ink); }
.book-row-wrap.fallback .bk-name { color: var(--muted); }

/* ---- LEVEL 2 · one row per song: number (tabular, right) + title (wraps) + key ---- */
/* Width = fit-content, capped at 100%. The list is exactly as wide as its longest row
   needs and every row stretches to that one width — "ยาวพออันยาวสุด · เท่ากันทุกอัน".
   (Dropped the old `contain: inline-size`, which pinned this to a thin ~306px column
   stranded in a wide screen. It existed to stop a long nowrap title pushing <main> past
   the viewport; titles now wrap — .ttl white-space:normal + overflow-wrap:anywhere — so a
   long title grows taller, never wider, and max-width:100% keeps it inside a phone: no
   horizontal scroll at any width.) */
/* fills the stable content column (same as .book-list) so every row aligns to the search
   box above and the width never reflows with title length — the Google/Material pattern of a
   fixed-width centred column (P'Aim). Was fit-content, which shrank the list to its longest
   title and left it out of line with the search box. */
.song-list { display: flex; flex-direction: column; gap: 0; width: 100%; } /* flat rows: the dividers space them */
/* ▶ เล่นเพลงที่ชอบ — แถวปุ่มบนสุด + ช่องติ๊กหน้าแถว (32px กว้าง สูง 44 — WCAG 2.5.8 ขอ 24px) */

.fq-bar { display: flex; align-items: center; justify-content: space-between; gap: var(--sp-2); margin-bottom: var(--sp-2); }
.fq-all { display: inline-flex; align-items: center; gap: 10px; min-height: var(--touch-min); cursor: pointer; }
.fq-order { display: inline-flex; align-items: center; gap: 6px; margin-left: auto; } /* stays right while ☑ rests in แก้ไข */
/* ⊖ เอาออก — same 32px column as the tick it replaces while editing, 44px tall (WCAG 2.5.8) */
.fq-remove {
  flex: 0 0 32px; width: 32px; min-height: var(--touch-min); padding: 0; align-self: center;
  display: inline-flex; align-items: center; justify-content: flex-start;
  background: none; border: none; color: var(--red); cursor: pointer;
}
.fq-all input, .fq-tick input { flex: 0 0 22px; width: 22px; height: 22px; margin: 0; accent-color: var(--brand); cursor: pointer; }
.fq-row { display: flex; align-items: stretch; gap: var(--sp-2); }
.fq-row > :last-child { flex: 1 1 auto; min-width: 0; }
/* ▲ ▼ beside the row while ordering — two 44×40 buttons stacked (WCAG 2.5.8) */
.fq-move { flex: 0 0 auto; display: flex; flex-direction: column; justify-content: center; gap: 2px; }
.fq-move button {
  width: var(--touch-min); height: 40px; padding: 0; display: inline-flex; align-items: center; justify-content: center;
  border: 1px solid var(--line); border-radius: 8px; background: var(--bg); color: var(--brand); cursor: pointer;
}
.fq-move button:disabled { color: var(--line); cursor: default; }
.book-row-wrap .bk-tick { margin: calc(-1 * var(--sp-3)) 0 calc(-1 * var(--sp-3)) calc(-1 * var(--sp-2)); width: 40px; flex-basis: 40px; justify-content: center; }
/* พี่เอม 13 ธ.ค. 2569 — ช่องติ๊กตรงกับดาว: ดาวอยู่บนสุดของแถว (SongRow .in-card top 5px สูง 44px) ⇒ ช่องติ๊กก็ชิดบนที่ระยะเดียวกัน
   ⛔ ไม่จัดกลางแถว เพราะแถวที่ชื่อยาวหรือป้ายหลายบรรทัด ช่องติ๊กจะลอยลงไปกลางแถว ไม่ตรงกับดาว */
.fq-row > .fq-tick { align-self: flex-start; margin-top: 5px; height: var(--touch-min); min-height: 0; }
.fq-tick { display: flex; align-items: center; justify-content: flex-start; width: 32px; flex: 0 0 32px; min-height: var(--touch-min); cursor: pointer; }
/* ★ หน้าชื่อเพลง ในกรอบการ์ด (พี่เอม 5 พ.ย. 2569 — ดาวนอกการ์ดทำให้การ์ดแหว่ง).
   ดาวยังเป็น "พี่น้อง" ของลิงก์ ⛔ ไม่ซ้อนในลิงก์ — แค่วางทับขอบซ้ายของการ์ด แล้วดันเนื้อในการ์ดหลบ
   ⇒ การ์ดกว้างเต็มแถว · กดดาวไม่เปิดเพลง · ปุ่มยัง 44×44 */
.has-star { position: relative; }
.has-star > .in-card { position: absolute; left: 2px; top: 5px; z-index: 1; }
.has-star > .song-card { padding-left: calc(var(--touch-min) + 4px); }
.song-card-wrap.has-star > .in-card { top: 8px; }
/* แถวงานร่างในรายการ "รอตรวจ" — ใช้ `.song-row` ชุดเดียวกับรายการเพลง แต่เป็น <button>
   (ปลายทางไม่ใช่หน้าเพลง แต่เป็นการเปิดงานร่างใบนั้น) จึงต้องรีเซ็ตค่าที่ปุ่มมีมาเองเท่านั้น */
.draft-pick {
  width: 100%;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
/* ---- SEARCH results: reuse the existing card treatment (refine, not rewrite) ---- */
.song-grid {
  display: grid;
  grid-template-columns: 1fr;
  gap: 0;
}
/* ⛔ ไม่ทำ 2 คอลัมน์อีกแล้ว — ผลค้นหาเป็นแถวเรียบแบบเดียวกับรายการเพลงในเล่ม (พี่เอม 13 ธ.ค. 2569 · M3 Lists) */
/* ห่อ "การ์ด + ปุ่มดินสอ" ให้เป็นพี่น้องกัน (แบบเดียวกับ .song-row-wrap)
   ตัวห่อไม่มีหน้าตาของตัวเอง — กรอบและพื้นยังเป็นของ .card/.song-card เหมือนเดิม
   ดินสอเกาะขอบบนของการ์ด (align-items: flex-start) เพราะการ์ดสูงไม่เท่ากันในตารางสองคอลัมน์
   ⇒ ดินสอทุกใบอยู่แนวเดียวกับชื่อเพลง ไม่ลอยอยู่กลางการ์ดสูง ๆ */
.song-card-wrap { display: flex; align-items: flex-start; gap: var(--sp-2); min-width: 0; }
.song-card {
  display: block;
  text-decoration: none;
  color: var(--ink);
  margin-bottom: 0;
  /* แถวเรียบเหมือน .song-row (SongRow.vue): ไม่มีกรอบการ์ด · เส้นบางใต้แถว */
  background: transparent;
  border: none;
  border-bottom: 1px solid var(--line);
  border-radius: 0;
  padding: var(--sp-3) var(--sp-2);
  flex: 1 1 auto;
  min-width: 0;
}
.song-card:hover { background: var(--cream-hover); }
.song-card:active { background: var(--cream); }
/* หัวการ์ด = ชื่อเพลง + ป้ายสถานะ/คีย์. ให้ป้ายตกลงบรรทัดใหม่เมื่อที่ไม่พอ
   ⭐ วัดจริงที่จอ 360px (การ์ดใบแรกของรายการที่คัดแล้ว):
      ของเดิม v1 (ไม่มีดินสอ)      → การ์ด 336px · ชื่อเพลงแตก 4 บรรทัด · ป้าย Key ขวาสุด 331 จากขอบใน 332 = **เกือบล้นอยู่แล้ว**
      ใส่ดินสอโดยไม่แก้อะไร        → การ์ด 284px · ชื่อแตก 5 บรรทัด · **ป้าย Key ล้นออกนอกการ์ดจริง (323 จาก 280)**
      ใส่ดินสอ + ให้ป้ายตกบรรทัด   → ชื่อเพลงเหลือ **1 บรรทัด** · ไม่มีอะไรล้น · การ์ดเตี้ยลงจาก 262px เหลือ 191px
   ⇒ ที่แคบจริง ๆ คือหัวการ์ดของ v1 เองซึ่งบีบชื่อเพลงอยู่ก่อนแล้ว ดินสอเป็นแค่ฟางเส้นสุดท้าย
   การให้ป้ายตกบรรทัดจึงแก้ทั้งของเดิมและของใหม่พร้อมกัน ⛔ ไม่ต้องซ่อนดินสอบนมือถือ
   พี่เอม 15 พ.ย. 2569 — "อยากให้ tag อยู่ตำแหน่งเดียวกันตลอด ไม่ขึ้นกับความยาวของชื่อ": ป้ายขึ้นบรรทัดของ
   ตัวเองใต้ชื่อเพลง ชิดซ้าย ทุกการ์ด (เดิมอยู่ขวาสุดถ้าชื่อสั้น ตกบรรทัดถ้าชื่อยาว) */
.song-card-head {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: var(--sp-1);
}
.song-title { color: var(--brand); font-size: var(--fs-lg); line-height: var(--lh-snug); }
.head-tags {
  display: flex;
  align-items: center;
  gap: var(--sp-1);
  flex: 0 0 auto;
  flex-wrap: wrap;
  justify-content: flex-start;
}
.badge {
  border-radius: 12px;
  padding: 1px var(--sp-2);
  font-size: var(--fs-xs);
  white-space: nowrap;
}
/* semantic status colours (warn/ok) — not theme tokens; kept as-is from the catalog merge */
.badge.warn { background: #fdecea; color: #9c3b2e; border: 1px solid #f0b8ae; }
.badge.ok { background: #e7f4e9; color: #2e6b3b; border: 1px solid #b7ddbf; }
/* "ยังไม่ตรวจ" = neutral grey (not alarming red — a song simply awaits review, it isn't
   broken). Slate on a light-grey chip; contrast ≥ 7:1 so it reads on the warm cream page. */
.badge.pending { background: #eef0f2; color: #4a4f57; border: 1px solid #cfd4da; }
.key-chip {
  background: var(--cream);
  border: 1px solid var(--line);
  border-radius: 12px;
  padding: 1px var(--sp-3);
  font-size: var(--fs-xs);
  color: var(--muted);
  white-space: nowrap;
  flex: 0 0 auto;
}
.book-chip { color: var(--brand); }
.theme-tag { margin-top: var(--sp-1); font-size: var(--fs-xs); display: inline-block; }
.src-tag,
.scripture-tag { margin-top: var(--sp-1); font-size: var(--fs-xs); }
.only-th { font-size: var(--fs-xs); align-self: center; }
/* 717 — the other lyric set's name; wraps rather than widening the card on a phone */
.lset-tag { margin-top: var(--sp-1); font-size: var(--fs-xs); overflow-wrap: anywhere; }
/* 717 — "พบใน เนื้อร้องที่ N": which set of words carried the phrase that was typed. Shown only
   when that is NOT the set previewed by default, so an ordinary card never grows a chip that
   says nothing. inline-block = the chip is only as wide as its text, on its own line above the
   preview it explains.
   Colour: --ink on --cream, with --brand carrying the emphasis as the OUTLINE. Brand text on
   cream was measured live at 6.59:1 here but only 4.18:1 in the /v2 theme (--brand #b45309 on
   --cream #f4e9d7) — under the 4.5:1 WCAG 2.2 AA floor for text this size. ink/cream measures
   13.3:1 and 11.0:1, and the two tokens move together in any future dark theme, so the chip
   stays AA wherever the palette goes; the brand border is decorative and still clears the 3:1
   non-text floor. Nothing is colour-only either way: the fact is in the words. */
.found-in {
  display: inline-block;
  margin-top: var(--sp-1);
  font-size: var(--fs-xs);
  color: var(--ink);
  background: var(--cream);
  border: 1px solid var(--brand);
  border-radius: 12px;
  padding: 1px var(--sp-2);
  overflow-wrap: anywhere;
}

.empty { padding: var(--sp-4) 0; }
/* ใบ v3/pleng#182 — the ใส่เลขเพลง link is a router-link: no underline, same finger size as the chips */
.book-numbers { text-decoration: none; display: inline-flex; align-items: center; min-height: 44px; }
.shelf-manage { margin: 12px 0 0; }
</style>
