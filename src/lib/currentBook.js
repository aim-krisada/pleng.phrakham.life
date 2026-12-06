// พี่เอม 6 ธ.ค. 2569 (ใบ v3/pleng#189) — "the book I am singing from".
//
// On Sunday morning most songs come from เล่มใหญ่. A reader opens a song from that book, sings,
// then presses 🔍 and types the next number — but 🔍 searches every book, and song numbers repeat
// across books, so the เล่มใหญ่ copy could sit below the others and the reader had to scroll.
//
// This remembers the เล่ม of the song last opened (or the เล่ม last entered) on THIS device, so the
// catalog-wide search can list that book's matches first. Other books still show, after it — a
// reader who really wants another book's song still finds it.
import { ref } from 'vue'

export const CURRENT_BOOK_KEY = 'pleng.lastBook'

function read() {
  try { return localStorage.getItem(CURRENT_BOOK_KEY) || null } catch { return null }
}

export const currentBook = ref(read())

export function noteBook(code) {
  const c = (code == null ? '' : String(code)).trim()
  if (!c || c === currentBook.value) return
  currentBook.value = c
  try { localStorage.setItem(CURRENT_BOOK_KEY, c) } catch { /* storage blocked — remember for this visit only */ }
}
