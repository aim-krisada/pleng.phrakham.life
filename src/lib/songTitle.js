// ชื่อเพลงในภาษาหน้าจอ (พี่เอม 13 ธ.ค. 2569: "ชื่อเพลงก็ควรเป็นภาษานั้นๆ ด้วยถ้ามี")
// English ⇒ title_en · 中文 ⇒ content.titles.zh (ตัวเต็ม/ตัวย่อตามที่ผู้อ่านเลือกไว้ เหมือนเนื้อเพลง)
// ไม่มีชื่อจริง ⇒ ชื่อที่เว็บแปลเอง (data/titleTranslations.js) ในวงเล็บเหลี่ยม [ ] — แบบที่หนังสือและบทความใช้กับ
// ชื่อที่ผู้เขียนแปลเอง (APA · Chicago) · ไม่มีทั้งคู่ ⇒ ชื่อไทย
// ⛔ แสดงผลเท่านั้น — ค้นหา สถิติ และหน้าของทีมยังใช้ชื่อไทย
import { uiLang } from './i18n.js'
import { altTitle } from './songModel.js'
import { zhScript } from '../store.js'
import { loadT2S, t2sReady, toSimp } from './zhScript.js'
import OURS from '../data/titleTranslations.js'

// → { text, ours } · ours = ชื่อที่เว็บแปลเอง
export function titleInfo(song, ours = OURS) {
  const l = uiLang.value
  if (!song || l === 'th') return { text: '', ours: false }
  let a = altTitle(song, l)
  if (a) {
    if (l === 'zh' && zhScript.value === 'simp') {
      void t2sReady.value // วาดใหม่เมื่อตารางแปลงตัวอักษรโหลดเสร็จ
      loadT2S()
      a = toSimp(a)
    }
    return { text: a, ours: false }
  }
  const id = song.id || song.titleId // titleId = หน้าเพลงส่งมาแยก (views/Studio.vue)
  const o = id && ours[id] && ours[id][l]
  return o ? { text: o, ours: true } : { text: '', ours: false }
}

export function uiTitle(song, ours) {
  const i = titleInfo(song, ours)
  return i.ours ? `[${i.text}]` : i.text
}

export function shownTitle(song, ours) {
  return uiTitle(song, ours) || (song && song.title_th) || ''
}

// หัวหน้าเพลง/แผ่นเพลง ({ main, sub } จาก songModel.headTitles): หน้าจอภาษาอื่น ⇒ ชื่อภาษานั้นขึ้นก่อน (ถ้ามี)
// ชื่อที่ตรงกับเนื้อที่เปิดอยู่ตามมาข้างใต้ · main '' = ชื่อไทย · ours = ต้องมีหมายเหตุว่าเว็บแปลเอง
export function withUiTitle(h, song, ours) {
  const u = uiTitle(song, ours)
  if (!u || h.main === u) return { ...h, ours: false }
  const rest = [h.main || (song && song.title_th) || '', ...String(h.sub || '').split(' · ')].filter((x) => x && x !== u)
  return { main: u, sub: rest.join(' · '), ours: titleInfo(song, ours).ours }
}
