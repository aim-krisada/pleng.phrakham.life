// จัดการเล่ม (ใบ v3/pleng#184) — read and write the home-shelf books in table book_categories (db/019).
//
// loadBooks() runs once per page load (main.js). It fills lib/bookshelf.js in place, so the shelf, the
// editor's หมวด list and every book name follow. Any failure — offline, or db/019 not run yet — keeps
// the 3 built-in books, and `booksInstalled` says which case we are in so จัดการเล่ม can explain it.
//
// Writes are for approvers; the database refuses anyone else (RLS + delete_book checks the role).
// Every write returns null on success, or a short reason the page turns into Thai words:
//   'no-table'  db/019 has not been run yet
//   'blank'     the name is empty            'too-long'  more than 60 letters
//   'duplicate' another book has this name   'refused'   the database said no (not an approver)
//   anything else = the database's own message
import { ref } from 'vue'
import { supabase } from '../supabase.js'
import { applyBookList, bookList } from './bookshelf.js'

export const MAX_BOOK_NAME = 60
export const booksInstalled = ref(null) // null = not read yet · true · false (no table)

const isNoTable = (e) => !!e && (e.code === '42P01' || e.code === 'PGRST205' || e.code === 'PGRST202')
function reason(error) {
  if (!error) return null
  if (isNoTable(error)) return 'no-table'
  if (error.code === '23505') return 'duplicate'
  if (error.code === '42501') return 'refused'
  if (error.code === 'P0002') return 'no-book'
  return error.message || 'error'
}

// Trim + collapse inner runs of spaces; the name as it will be stored.
export function cleanBookName(raw) {
  return String(raw ?? '').replace(/\s+/g, ' ').trim()
}

// Check a name before sending it. `exceptCode` lets a rename keep its own name.
export function checkBookName(raw, books = bookList(), exceptCode = null) {
  const name = cleanBookName(raw)
  if (!name) return 'blank'
  if (name.length > MAX_BOOK_NAME) return 'too-long'
  if (books.some((b) => b.code !== exceptCode && cleanBookName(b.name) === name)) return 'duplicate'
  return null
}

// A new code for a new book: short, unique, and inside the table's ^[a-z0-9-]{1,40}$ rule.
export function newBookCode(now = Date.now(), rand = Math.random()) {
  return `b-${now.toString(36)}${Math.floor(rand * 1296).toString(36).padStart(2, '0')}`
}

let rowsCache = [] // [{ code, name_th, sort_order }] as last read — sort_order is needed to reorder

// Remember the last list on this device, so a returning visitor sees a new book's real name on the
// first paint instead of its code. Only a convenience: the table is still read on every page load.
const CACHE_KEY = 'pleng.books'
try {
  const cached = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null')
  if (Array.isArray(cached)) applyBookList(cached)
} catch { /* private mode / bad JSON → built-in books */ }

let loading = null
export function loadBooks({ force = false } = {}) {
  if (loading && !force) return loading
  loading = (async () => {
    try {
      const { data, error } = await supabase
        .from('book_categories')
        .select('code, name_th, sort_order')
        .order('sort_order', { ascending: true })
        .order('code', { ascending: true })
      if (error) {
        if (isNoTable(error)) booksInstalled.value = false
        return
      }
      booksInstalled.value = true
      rowsCache = Array.isArray(data) ? data : []
      const list = rowsCache.map((r) => ({ code: r.code, name: r.name_th }))
      if (applyBookList(list)) {
        try { localStorage.setItem(CACHE_KEY, JSON.stringify(list)) } catch { /* ignore */ }
      }
    } catch {
      /* offline → keep the built-in books */
    }
  })()
  return loading
}

export async function addBook(rawName) {
  const bad = checkBookName(rawName)
  if (bad) return bad
  const sort = rowsCache.reduce((m, r) => Math.max(m, Number(r.sort_order) || 0), 0) + 10
  const { data, error } = await supabase
    .from('book_categories')
    .insert({ code: newBookCode(), name_th: cleanBookName(rawName), sort_order: sort })
    .select('code')
  if (error) return reason(error)
  if (!data || !data.length) return 'refused'
  await loadBooks({ force: true })
  return null
}

export async function renameBook(code, rawName) {
  const bad = checkBookName(rawName, bookList(), code)
  if (bad) return bad
  const { data, error } = await supabase
    .from('book_categories')
    .update({ name_th: cleanBookName(rawName) })
    .eq('code', code)
    .select('code')
  if (error) return reason(error)
  // an empty answer = RLS refused quietly — a failure, not a success
  if (!data || !data.length) return 'refused'
  await loadBooks({ force: true })
  return null
}

// Move one book up (-1) or down (+1) on the shelf. Rewrites sort_order as 10, 20, 30… for every book
// whose place changes, so two books can never share a place.
export async function moveBook(code, dir) {
  const order = rowsCache.map((r) => r.code)
  const i = order.indexOf(code)
  const j = i + (dir < 0 ? -1 : 1)
  if (i < 0 || j < 0 || j >= order.length) return null
  ;[order[i], order[j]] = [order[j], order[i]]
  const want = new Map(order.map((c, k) => [c, (k + 1) * 10]))
  for (const r of rowsCache) {
    const s = want.get(r.code)
    if (Number(r.sort_order) === s) continue
    const { data, error } = await supabase.from('book_categories').update({ sort_order: s }).eq('code', r.code).select('code')
    if (error) { await loadBooks({ force: true }); return reason(error) }
    if (!data || !data.length) { await loadBooks({ force: true }); return 'refused' }
  }
  await loadBooks({ force: true })
  return null
}

// Delete a book. Its songs move to ยังไม่จัดเล่ม in the same database step (delete_book, db/019).
// Returns { error: null, moved: n } or { error: reason }.
export async function deleteBook(code) {
  const { data, error } = await supabase.rpc('delete_book', { p_code: code })
  if (error) return { error: reason(error) }
  await loadBooks({ force: true })
  return { error: null, moved: Number(data) || 0 }
}

// Move many songs to one book in one database step (move_songs_to_book, db/020 · ใบ v3/pleng#185).
// `code` null/'' = ยังไม่จัดเล่ม. Only the book changes; open drafts of those songs follow.
// Returns { error: null, moved: n } or { error: reason }.
export async function moveSongs(ids, code) {
  const list = [...new Set((ids || []).filter(Boolean))]
  if (!list.length) return { error: null, moved: 0 }
  const { data, error } = await supabase.rpc('move_songs_to_book', { p_ids: list, p_code: code || null })
  if (error) return { error: reason(error) }
  return { error: null, moved: Number(data) || 0 }
}
