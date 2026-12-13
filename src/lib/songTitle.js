// ชื่อเพลงในภาษาหน้าจอ (พี่เอม 13 ธ.ค. 2569: "ชื่อเพลงก็ควรเป็นภาษานั้นๆ ด้วยถ้ามี")
// English ⇒ title_en · 中文 ⇒ content.titles.zh (ตัวเต็ม/ตัวย่อตามที่ผู้อ่านเลือกไว้ เหมือนเนื้อเพลง) · ไม่มี ⇒ ชื่อไทย
// ⛔ แสดงผลเท่านั้น — ค้นหา สถิติ และหน้าของทีมยังใช้ชื่อไทย
import { uiLang } from './i18n.js'
import { altTitle } from './songModel.js'
import { zhScript } from '../store.js'
import { loadT2S, t2sReady, toSimp } from './zhScript.js'

export function uiTitle(song) {
  const l = uiLang.value
  if (!song || l === 'th') return ''
  let a = altTitle(song, l)
  if (a && l === 'zh' && zhScript.value === 'simp') {
    void t2sReady.value // วาดใหม่เมื่อตารางแปลงตัวอักษรโหลดเสร็จ
    loadT2S()
    a = toSimp(a)
  }
  return a
}

export function shownTitle(song) {
  return uiTitle(song) || (song && song.title_th) || ''
}

// หัวหน้าเพลง/แผ่นเพลง ({ main, sub } จาก songModel.headTitles): หน้าจอภาษาอื่น ⇒ ชื่อภาษานั้นขึ้นก่อน (ถ้ามี)
// ชื่อที่ตรงกับเนื้อที่เปิดอยู่ตามมาข้างใต้ · main '' = ชื่อไทย
export function withUiTitle(h, song) {
  const u = uiTitle(song)
  if (!u || h.main === u) return h
  const rest = [h.main || (song && song.title_th) || '', ...String(h.sub || '').split(' · ')].filter((x) => x && x !== u)
  return { main: u, sub: rest.join(' · ') }
}
