<script setup>
// จัดการเล่ม (ใบ v3/pleng#184 · m1.wpa.24.book.01) — the approver adds, renames, reorders and deletes
// the books on the home shelf herself, with no code change. The list lives in table book_categories
// (db/019); reads and writes go through lib/books.js.
//
// Delete (พี่เอม 29 พ.ย. 2569 "ควรลบเล่มได้ แต่ย้ายไปไม่มีเล่ม"): the songs of a deleted book are NOT
// deleted — they move to ยังไม่จัดเล่ม in the same database step, and the page asks first, saying how many.
import { ref, computed, watch } from 'vue'
import { session, canApprove } from '../store.js'
import { fetchFullCatalog } from '../lib/catalogSource.js'
import { bookList, tallyCategories } from '../lib/bookshelf.js'
import {
  booksInstalled, loadBooks, addBook, renameBook, moveBook, deleteBook, MAX_BOOK_NAME,
} from '../lib/books.js'

const loggedIn = computed(() => !!session.value)
const books = computed(() => bookList())

const counts = ref(new Map())
async function loadCounts() {
  const { data, error } = await fetchFullCatalog()
  if (!error) counts.value = tallyCategories(data).counts
}
watch(canApprove, (ok) => { if (ok) { loadBooks({ force: true }); loadCounts() } }, { immediate: true })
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
          </div>
          <div class="bm-btns">
            <button v-if="changed(b)" type="button" class="bm-btn bm-primary" :disabled="busy" data-test="bm-rename" @click="rename(b)">บันทึกชื่อ</button>
            <button type="button" class="bm-btn" :disabled="busy || i === 0 || booksInstalled !== true" :aria-label="'เลื่อน ' + b.name + ' ขึ้น'" data-test="bm-up" @click="move(b, -1)">↑ ขึ้น</button>
            <button type="button" class="bm-btn" :disabled="busy || i === books.length - 1 || booksInstalled !== true" :aria-label="'เลื่อน ' + b.name + ' ลง'" data-test="bm-down" @click="move(b, 1)">↓ ลง</button>
            <button type="button" class="bm-btn bm-danger" :disabled="busy || booksInstalled !== true" data-test="bm-delete" @click="remove(b)">ลบเล่ม</button>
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
.bm-name:focus-visible, .bm-btn:focus-visible { outline: 3px solid var(--brand, #8b4513); outline-offset: 2px; }
</style>
