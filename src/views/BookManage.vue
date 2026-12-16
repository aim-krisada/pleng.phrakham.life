<script setup>
// จัดการเล่ม (ใบ v3/pleng#184 · m1.wpa.24.book.01) — the approver adds, renames, reorders and deletes
// the books on the home shelf herself, with no code change. The list lives in table book_categories
// (db/019); reads and writes go through lib/books.js.
//
// Delete (พี่เอม 29 พ.ย. 2569 "ควรลบเล่มได้ แต่ย้ายไปไม่มีเล่ม"): the songs of a deleted book are NOT
// deleted — they move to ยังไม่จัดเล่ม in the same database step, and the page asks first, saying how many.
//
// ย้ายเพลง (ใบ v3/pleng#185 · m1.wpa.24.book.02): tick many songs of one book and move them all to another
// book in one database step (move_songs_to_book, db/020), instead of editing each song.
import { ref, computed, watch } from 'vue'
import { session, canApprove } from '../store.js'
import { fetchFullCatalog } from '../lib/catalogSource.js'
import { bookList, tallyCategories, songsInBook, FALLBACK_KEY } from '../lib/bookshelf.js'
import {
  booksInstalled, loadBooks, addBook, renameBook, moveBook, deleteBook, moveSongs, MAX_BOOK_NAME,
} from '../lib/books.js'
import AccessPicker from '../components/AccessPicker.vue'
import { loadAccess, ruleFor, saveBookAccess, saveGroup, deleteGroup, choiceValid, sameChoice } from '../lib/access.js'

const loggedIn = computed(() => !!session.value)
const books = computed(() => bookList())

const songs = ref([])
async function loadCounts() {
  const { data, error } = await fetchFullCatalog()
  if (!error) songs.value = data || []
}
const tally = computed(() => tallyCategories(songs.value))
const counts = computed(() => tally.value.counts)
watch(canApprove, (ok) => { if (ok) { loadBooks({ force: true }); loadCounts() } }, { immediate: true })

// ── ใครดูเล่มนี้ได้ + จัดการกลุ่ม (db/030 · พี่เอม 16 ธ.ค. 2569). Shown only once the database has db/030
// (loadAccess succeeds). Words from N + G.
const access = ref(null)
const accessOn = computed(() => !!access.value && !access.value.error)
async function refreshAccess() { access.value = await loadAccess() }
watch(canApprove, (ok) => { if (ok) refreshAccess() }, { immediate: true })
const openAccess = ref('') // book code whose picker is open
const bookChoice = ref(null)
function toggleAccess(b) {
  if (openAccess.value === b.code) { openAccess.value = ''; return }
  const c = ruleFor(access.value.bookRules, b.code)
  bookChoice.value = { ...c, users: [...c.users], groups: [...c.groups] }
  openAccess.value = b.code
}
const isClosed = (code) => !!access.value?.bookRules?.has(code)
const accessChanged = computed(() => !!openAccess.value && !sameChoice(bookChoice.value, ruleFor(access.value?.bookRules, openAccess.value)))
async function saveAccess(b) {
  if (!choiceValid(bookChoice.value) || busy.value) return
  busy.value = true
  msg.value = null
  const { error } = await saveBookAccess(b.code, bookChoice.value)
  busy.value = false
  if (error) { msg.value = { ok: false, text: say('refused') }; return }
  await refreshAccess()
  openAccess.value = ''
  msg.value = { ok: true, text: bookChoice.value.closed ? `เล่ม "${b.name}" ดูได้เฉพาะคนที่เลือกแล้ว` : `เล่ม "${b.name}" ทุกคนดูได้แล้ว` }
}

// groups: one open at a time for editing (id, or 'new')
const groupEdit = ref(null) // { id, name, members: [] }
function editGroup(g) { groupEdit.value = g ? { id: g.id, name: g.name, members: [...g.members] } : { id: null, name: '', members: [] } }
function toggleMember(uid) {
  const m = new Set(groupEdit.value.members)
  m.has(uid) ? m.delete(uid) : m.add(uid)
  groupEdit.value.members = [...m]
}
async function saveGroupEdit() {
  const g = groupEdit.value
  if (!g.name.trim() || busy.value) return
  busy.value = true
  msg.value = null
  const { error } = await saveGroup(g.id, g.name.trim(), g.members)
  busy.value = false
  if (error) { msg.value = { ok: false, text: say('refused') }; return }
  groupEdit.value = null
  await refreshAccess()
  msg.value = { ok: true, text: `บันทึกกลุ่ม "${g.name.trim()}" แล้ว` }
}
async function removeGroup(g) {
  if (!window.confirm(`ลบกลุ่ม "${g.name}" ไหม?\n\nเพลงและเล่มที่ตั้งไว้ให้กลุ่มนี้ จะยังซ่อนอยู่ตามเดิม`)) return
  busy.value = true
  msg.value = null
  const { error } = await deleteGroup(g.id)
  busy.value = false
  if (error) { msg.value = { ok: false, text: say('refused') }; return }
  groupEdit.value = null
  await refreshAccess()
  msg.value = { ok: true, text: `ลบกลุ่ม "${g.name}" แล้ว` }
}
const countOf = (code) => counts.value.get(code) || 0

// names being edited, by code — a row whose box differs from the saved name shows its save button.
// When the list is re-read after a write, a box the person had already changed keeps its words.
const drafts = ref({})
let savedNames = {}
watch(books, (list) => {
  const next = {}
  for (const b of list) {
    const prev = drafts.value[b.code]
    next[b.code] = prev !== undefined && prev !== savedNames[b.code] ? prev : b.name
  }
  savedNames = Object.fromEntries(list.map((b) => [b.code, b.name]))
  drafts.value = next
}, { immediate: true })
const changed = (b) => (drafts.value[b.code] ?? b.name).trim() !== b.name

const newName = ref('')
const busy = ref(false)
const msg = ref(null) // { ok: boolean, text }

const WORDS = {
  blank: 'ใส่ชื่อเล่มก่อน',
  'too-long': `ชื่อเล่มยาวเกินไป ใส่ได้ไม่เกิน ${MAX_BOOK_NAME} ตัวอักษร`,
  duplicate: 'มีเล่มชื่อนี้อยู่แล้ว ตั้งชื่ออื่น',
  refused: 'ระบบไม่ยอมให้บันทึก หน้านี้ใช้ได้เฉพาะผู้อนุมัติ',
  'no-table': 'ระบบยังไม่พร้อม ต้องให้พี่เอมตั้งค่าในฐานข้อมูลก่อน',
  'no-book': 'เล่มปลายทางถูกลบไปแล้ว ไม่มีเพลงไหนย้าย เลือกเล่มใหม่อีกครั้ง',
}
const say = (r) => WORDS[r] || `บันทึกไม่ได้ (${r}) ลองอีกครั้ง`

async function run(fn, okText) {
  if (busy.value) return
  busy.value = true
  msg.value = null
  const r = await fn()
  busy.value = false
  msg.value = r ? { ok: false, text: say(r) } : { ok: true, text: okText }
  return !r
}

async function add() {
  const name = newName.value.trim()
  if (await run(() => addBook(name), `เพิ่มเล่ม "${name}" แล้ว`)) newName.value = ''
}
function rename(b) {
  const name = (drafts.value[b.code] ?? '').trim()
  return run(() => renameBook(b.code, name), `เปลี่ยนชื่อเป็น "${name}" แล้ว`)
}
function move(b, dir) {
  return run(() => moveBook(b.code, dir), `เลื่อนเล่ม "${b.name}" แล้ว`)
}
async function remove(b) {
  const n = countOf(b.code)
  const q = n
    ? `ลบเล่ม "${b.name}" ไหม\n\nเพลง ${n} เพลงในเล่มนี้จะไม่หาย แต่จะย้ายไปอยู่ "ยังไม่จัดเล่ม"`
    : `ลบเล่ม "${b.name}" ไหม\n\nเล่มนี้ยังไม่มีเพลง`
  if (!window.confirm(q)) return
  if (busy.value) return
  busy.value = true
  msg.value = null
  const r = await deleteBook(b.code)
  busy.value = false
  if (r.error) { msg.value = { ok: false, text: say(r.error) }; return }
  msg.value = { ok: true, text: r.moved ? `ลบเล่ม "${b.name}" แล้ว เพลง ${r.moved} เพลงย้ายไปอยู่ "ยังไม่จัดเล่ม"` : `ลบเล่ม "${b.name}" แล้ว` }
  loadCounts()
}

// ── ย้ายเพลง (ใบ #185) ──
const NONE_NAME = 'ยังไม่จัดเล่ม'
const fromCode = ref('')
const toCode = ref('')
const query = ref('')
const picked = ref([]) // song ids
const mvBox = ref(null)

const nameOf = (code) => (code === FALLBACK_KEY ? NONE_NAME : books.value.find((b) => b.code === code)?.name || code)
const fromOptions = computed(() => [
  ...books.value.map((b) => ({ value: b.code, label: `${b.name} (${countOf(b.code)} เพลง)` })),
  { value: FALLBACK_KEY, label: `${NONE_NAME} (${tally.value.none} เพลง)` },
])
const toOptions = computed(() =>
  [...books.value.map((b) => ({ value: b.code, label: b.name })), { value: FALLBACK_KEY, label: NONE_NAME }]
    .filter((o) => o.value !== fromCode.value)
)
const fromSongs = computed(() => (fromCode.value ? songsInBook(songs.value, fromCode.value) : []))
const norm = (t) => String(t ?? '').toLowerCase().replace(/\s+/g, '')
const shownSongs = computed(() => {
  const q = norm(query.value)
  if (!q) return fromSongs.value
  return fromSongs.value.filter((s) => String(s.number ?? '') === q || norm(s.title_th).includes(q) || norm(s.title_en).includes(q))
})
const allShownPicked = computed(() => shownSongs.value.length > 0 && shownSongs.value.every((s) => picked.value.includes(s.id)))
function toggleAll() {
  const shown = new Set(shownSongs.value.map((s) => s.id))
  picked.value = allShownPicked.value
    ? picked.value.filter((id) => !shown.has(id))
    : [...new Set([...picked.value, ...shown])]
}
watch(fromCode, () => {
  picked.value = []
  query.value = ''
  if (toCode.value === fromCode.value) toCode.value = ''
})
function pickFrom(code) {
  fromCode.value = code
  mvBox.value?.scrollIntoView?.({ behavior: 'smooth', block: 'start' })
}
const canMove = computed(() => booksInstalled.value === true && !busy.value && picked.value.length > 0 && !!toCode.value)

async function moveChosen() {
  if (!canMove.value) return
  const ids = [...picked.value]
  const target = toCode.value === FALLBACK_KEY ? null : toCode.value
  const toName = nameOf(toCode.value)
  if (!window.confirm(`ย้าย ${ids.length} เพลง จาก "${nameOf(fromCode.value)}" ไป "${toName}" ไหม`)) return
  busy.value = true
  msg.value = null
  const r = await moveSongs(ids, target)
  busy.value = false
  if (r.error) {
    msg.value = { ok: false, text: say(r.error) }
    if (r.error === 'no-book') { toCode.value = ''; loadBooks({ force: true }) }
    return
  }
  const moved = new Set(ids)
  songs.value = songs.value.map((s) => (moved.has(s.id) ? { ...s, category: target } : s))
  picked.value = []
  msg.value = { ok: true, text: `ย้าย ${r.moved} เพลงไป "${toName}" แล้ว` }
  loadCounts()
}
</script>

<template>
  <div class="bm-page">
    <h2 class="bm-title">จัดการเล่ม</h2>

    <div v-if="!loggedIn" class="card" data-test="bm-login">
      <p style="margin: 0">หน้านี้สำหรับทีมทำเพลง ต้องเข้าระบบก่อน</p>
    </div>
    <div v-else-if="!canApprove" class="card" data-test="bm-approver">
      <p style="margin: 0">หน้านี้สำหรับผู้อนุมัติ เพราะเล่มที่เพิ่มหรือแก้จะขึ้นหน้าแรกทันที</p>
    </div>

    <template v-else>
      <p class="muted bm-why">เล่มที่นี่คือเล่มบนชั้นหน้าแรก เพิ่มแล้วไปเลือกเล่มให้เพลงได้ที่ช่อง "หมวด" ตอนแก้เพลง</p>

      <p v-if="booksInstalled === false" class="card bm-warn" role="alert" data-test="bm-no-table">
        {{ WORDS['no-table'] }} ตอนนี้เว็บยังใช้ 3 เล่มเดิม
      </p>

      <ol class="card bm-list" data-test="bm-list">
        <li v-for="(b, i) in books" :key="b.code" class="bm-item" data-test="bm-row">
          <div class="bm-row">
            <input
              v-model="drafts[b.code]"
              type="text"
              class="bm-name"
              :maxlength="MAX_BOOK_NAME + 10"
              :aria-label="'ชื่อเล่ม ' + b.name"
              :disabled="booksInstalled !== true"
              data-test="bm-name"
              @keydown.enter="changed(b) && rename(b)"
            />
            <span class="bm-count muted">{{ countOf(b.code) }} เพลง</span>
            <span v-if="isClosed(b.code)" class="bm-closed" data-test="bm-closed">เฉพาะบางคน</span>
          </div>
          <div class="bm-btns">
            <button v-if="changed(b)" type="button" class="bm-btn bm-primary" :disabled="busy" data-test="bm-rename" @click="rename(b)">บันทึกชื่อ</button>
            <button type="button" class="bm-btn" :disabled="busy || i === 0 || booksInstalled !== true" :aria-label="'เลื่อน ' + b.name + ' ขึ้น'" data-test="bm-up" @click="move(b, -1)">↑ ขึ้น</button>
            <button type="button" class="bm-btn" :disabled="busy || i === books.length - 1 || booksInstalled !== true" :aria-label="'เลื่อน ' + b.name + ' ลง'" data-test="bm-down" @click="move(b, 1)">↓ ลง</button>
            <button type="button" class="bm-btn" :disabled="!countOf(b.code)" data-test="bm-pick" @click="pickFrom(b.code)">ย้ายเพลง</button>
            <button v-if="accessOn" type="button" class="bm-btn" :aria-expanded="openAccess === b.code" data-test="bm-access" @click="toggleAccess(b)">ใครดูได้</button>
            <button type="button" class="bm-btn bm-danger" :disabled="busy || booksInstalled !== true" data-test="bm-delete" @click="remove(b)">ลบเล่ม</button>
          </div>
          <div v-if="accessOn && openAccess === b.code" class="bm-access">
            <AccessPicker v-model="bookChoice" label="ใครดูเล่มนี้ได้" :people="access.people" :groups="access.groups" />
            <div class="bm-btns">
              <button type="button" class="bm-btn bm-primary" :disabled="busy || !accessChanged || !choiceValid(bookChoice)" data-test="bm-access-save" @click="saveAccess(b)">บันทึก</button>
              <button type="button" class="bm-btn" @click="openAccess = ''">ยกเลิก</button>
            </div>
          </div>
        </li>
      </ol>

      <form class="card bm-add" @submit.prevent="add">
        <label class="bm-add-label" for="bm-new">เพิ่มเล่มใหม่</label>
        <div class="bm-row">
          <input
            id="bm-new"
            v-model="newName"
            type="text"
            class="bm-name"
            :maxlength="MAX_BOOK_NAME + 10"
            placeholder="พิมพ์ชื่อเล่ม"
            :disabled="booksInstalled !== true"
            data-test="bm-new"
          />
          <button type="submit" class="bm-btn bm-primary" :disabled="busy || booksInstalled !== true || !newName.trim()" data-test="bm-add">เพิ่มเล่ม</button>
        </div>
      </form>

      <section v-if="accessOn" class="card bm-groups" aria-labelledby="bm-gr-title" data-test="bm-groups">
        <h3 id="bm-gr-title" class="bm-add-label">จัดการกลุ่ม</h3>
        <p class="muted bm-why">จัดกลุ่มไว้ เพื่อเลือกคนดูเพลงหรือเล่มได้ทีเดียวทั้งกลุ่ม</p>
        <ul class="bm-glist">
          <li v-for="g in access.groups" :key="g.id" class="bm-row">
            <span class="bm-gname">{{ g.name }} <span class="muted">({{ g.members.length }} คน)</span></span>
            <button type="button" class="bm-btn" data-test="bm-group-edit" @click="editGroup(g)">แก้</button>
            <button type="button" class="bm-btn bm-danger" :disabled="busy" data-test="bm-group-delete" @click="removeGroup(g)">ลบกลุ่ม</button>
          </li>
        </ul>
        <div v-if="groupEdit" class="bm-gedit" data-test="bm-group-form">
          <label class="bm-field" for="bm-gname">ชื่อกลุ่ม</label>
          <input id="bm-gname" v-model="groupEdit.name" type="text" class="bm-name" maxlength="60" data-test="bm-group-name" />
          <div class="bm-field">คนในกลุ่ม</div>
          <label v-for="p in access.people" :key="p.id" class="bm-song">
            <input type="checkbox" :checked="groupEdit.members.includes(p.id)" @change="toggleMember(p.id)" />
            <span>{{ p.name }}</span>
          </label>
          <div class="bm-btns">
            <button type="button" class="bm-btn bm-primary" :disabled="busy || !groupEdit.name.trim()" data-test="bm-group-save" @click="saveGroupEdit">บันทึก</button>
            <button type="button" class="bm-btn" @click="groupEdit = null">ยกเลิก</button>
          </div>
        </div>
        <button v-else type="button" class="bm-btn" data-test="bm-group-new" @click="editGroup(null)">สร้างกลุ่ม</button>
      </section>

      <section ref="mvBox" class="card bm-mv" aria-labelledby="bm-mv-title" data-test="bm-mv">
        <h3 id="bm-mv-title" class="bm-add-label">ย้ายเพลง</h3>
        <p class="muted bm-why">เลือกหลายเพลงแล้วย้ายไปเล่มอื่นได้ในครั้งเดียว</p>

        <label class="bm-field" for="bm-from">จากเล่ม</label>
        <select id="bm-from" v-model="fromCode" class="bm-name" data-test="bm-from">
          <option value="" disabled>เลือกเล่มต้นทาง</option>
          <option v-for="o in fromOptions" :key="o.value" :value="o.value">{{ o.label }}</option>
        </select>

        <template v-if="fromCode">
          <p v-if="!fromSongs.length" class="muted bm-msg" data-test="bm-empty">เล่มนี้ยังไม่มีเพลง</p>
          <template v-else>
            <div class="bm-row bm-gap">
              <input v-model="query" type="search" class="bm-name" placeholder="ค้นชื่อหรือเลขเพลง" aria-label="ค้นชื่อหรือเลขเพลง" data-test="bm-q" />
              <button type="button" class="bm-btn" :disabled="!shownSongs.length" data-test="bm-all" @click="toggleAll">
                {{ allShownPicked ? 'ไม่เลือกเลย' : `เลือกทั้งหมด (${shownSongs.length})` }}
              </button>
            </div>
            <ul class="bm-songs" data-test="bm-songs">
              <li v-for="s in shownSongs" :key="s.id">
                <label class="bm-song">
                  <input v-model="picked" type="checkbox" :value="s.id" data-test="bm-song" />
                  <span class="bm-num">{{ s.number ?? '–' }}</span>
                  <span>{{ s.title_th }}</span>
                </label>
              </li>
              <li v-if="!shownSongs.length" class="muted bm-song">ไม่เจอเพลงที่ค้น</li>
            </ul>
            <p class="bm-msg" data-test="bm-picked">เลือกไว้ {{ picked.length }} เพลง</p>

            <label class="bm-field" for="bm-to">ไปเล่ม</label>
            <div class="bm-row">
              <select id="bm-to" v-model="toCode" class="bm-name" data-test="bm-to">
                <option value="" disabled>เลือกเล่มปลายทาง</option>
                <option v-for="o in toOptions" :key="o.value" :value="o.value">{{ o.label }}</option>
              </select>
              <button type="button" class="bm-btn bm-primary" :disabled="!canMove" data-test="bm-go" @click="moveChosen">
                ย้าย {{ picked.length || '' }} เพลง
              </button>
            </div>
          </template>
        </template>
      </section>

      <p v-if="busy" class="bm-msg" aria-live="polite">กำลังบันทึก…</p>
      <p v-else-if="msg" class="bm-msg" :class="{ 'bm-warn': !msg.ok }" aria-live="polite" data-test="bm-msg">{{ msg.text }}</p>
    </template>
  </div>
</template>

<style scoped>
.bm-page { max-width: 720px; margin-inline: auto; padding: 0 16px 24px; }
.bm-title { margin: 8px 0 4px; }
.bm-why { margin: 0 0 12px; font-size: 0.92em; }
.bm-warn { color: var(--red, #b3261e); }
.bm-list { list-style: none; margin: 0 0 12px; padding: 2px 12px; }
.bm-item { padding: 10px 0; border-top: 1px solid var(--line); }
.bm-item:first-child { border-top: 0; }
.bm-row { display: flex; align-items: center; gap: 10px; min-width: 0; }
.bm-name {
  flex: 1 1 auto; min-width: 0; font: inherit; color: var(--ink); background: var(--card, #fff);
  border: 1px solid var(--line); border-radius: 8px; min-height: 44px; padding: 0 10px;
}
.bm-count { flex: 0 0 auto; font-size: 0.9em; }
.bm-btns { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 8px; }
.bm-btn {
  min-height: 44px; padding: 0 14px; border-radius: 10px; font: inherit; font-weight: 600; cursor: pointer;
  background: var(--card, #fff); color: var(--ink); border: 1px solid var(--line);
}
.bm-btn:disabled { opacity: 0.55; cursor: default; }
.bm-primary { background: var(--brand, #8b4513); color: #fff; border-color: var(--brand, #8b4513); }
.bm-danger { color: var(--red, #b3261e); border-color: var(--red, #b3261e); }
.bm-add { padding: 12px; }
.bm-add-label { display: block; font-weight: 600; margin-bottom: 6px; }
.bm-msg { margin: 10px 0 0; }
.bm-mv { padding: 12px; margin-top: 12px; }
.bm-field { display: block; font-weight: 600; margin: 10px 0 6px; }
.bm-gap { margin-top: 10px; }
.bm-songs { list-style: none; margin: 8px 0 0; padding: 0; max-height: 50vh; overflow-y: auto; border: 1px solid var(--line); border-radius: 8px; }
.bm-song { display: flex; align-items: center; gap: 10px; min-height: 44px; padding: 0 10px; cursor: pointer; border-top: 1px solid var(--line); }
.bm-songs li:first-child .bm-song { border-top: 0; }
.bm-song input { width: 20px; height: 20px; flex: 0 0 auto; }
.bm-num { flex: 0 0 3em; color: var(--muted, #666); font-variant-numeric: tabular-nums; }
.bm-name:focus-visible, .bm-btn:focus-visible { outline: 3px solid var(--brand, #8b4513); outline-offset: 2px; }
.bm-closed { font-size: var(--fs-xs, 13px); padding: 1px 8px; border-radius: 12px; background: #fff4e0; color: #7a4b00; border: 1px solid #f0cf8f; white-space: nowrap; }
.bm-access { margin-top: 8px; display: grid; gap: 8px; }
.bm-glist { list-style: none; margin: 0 0 8px; padding: 0; display: grid; gap: 6px; }
.bm-gname { flex: 1 1 auto; min-width: 0; }
.bm-gedit { display: grid; gap: 6px; }
</style>
