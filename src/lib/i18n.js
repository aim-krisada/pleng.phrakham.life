// ภาษาของหน้าจอ (ไทย · English · 中文) — พี่เอม 13 ธ.ค. 2569: เลือกได้ในเมนู Aa.
// คำภาษาไทยเดิมคือ "กุญแจ" ของแต่ละคำ: t('รายการเพลง') ⇒ คืนคำไทยเมื่อเลือกไทย หรือคำที่แปลไว้ใน
// src/i18n/en.js · zh.js เมื่อเลือกภาษาอื่น. คำไหนยังไม่มีคำแปล ก็ขึ้นคำไทยไปก่อน (ไม่มีช่องว่าง).
// คำแปลทุกคำมาจาก N กับ G (กติกา: ห้ามตั้งคำเอง) — ดู docs ใน PR ที่เพิ่มไฟล์นี้.
// ⭐ ค่าตั้งต้นเป็นไทยเสมอ ไม่เดาจากภาษาของโทรศัพท์ — คนไทยสูงวัยจำนวนมากตั้งโทรศัพท์เป็นอังกฤษ
//    ถ้าเดาตามเครื่อง เขาจะเจอเว็บภาษาอังกฤษโดยไม่ได้เลือก.
// หน้าของทีมแก้เพลง (แก้ไข · จัดการเล่ม · สถิติ · คู่มือทำเพลง) ยังเป็นไทยอย่างเดียว.
import { ref, watch } from 'vue'
import en from '../i18n/en.js'
import zh from '../i18n/zh.js'

export const UI_LANGS = ['th', 'en', 'zh']
export const UI_LANG_NAME = { th: 'ไทย', en: 'English', zh: '中文' }
const KEY = 'pleng.uiLang'
const DICTS = { en, zh }
// what goes on <html lang> — screen readers and the browser's font choice follow it
const HTML_LANG = { th: 'th', en: 'en', zh: 'zh-Hans' }

export const uiLang = ref((() => {
  try { const v = localStorage.getItem(KEY); if (UI_LANGS.includes(v)) return v } catch { /* storage blocked */ }
  return 'th'
})())

function applyHtmlLang(v) {
  if (typeof document !== 'undefined') document.documentElement.lang = HTML_LANG[v] || 'th'
}
applyHtmlLang(uiLang.value)
watch(uiLang, (v) => {
  try { localStorage.setItem(KEY, v) } catch { /* storage blocked */ }
  applyHtmlLang(v)
})

export function setUiLang(v) {
  if (UI_LANGS.includes(v)) uiLang.value = v
}

// t('กำลังเตรียมเพลง {n}%', { n: 40 }) — {name} is filled from params in every language
export function t(th, params) {
  const d = DICTS[uiLang.value]
  let s = (d && d[th]) || th
  if (params) s = s.replace(/\{(\w+)\}/g, (m, k) => (k in params ? String(params[k]) : m))
  return s
}

// ชื่อท่อนที่ทีมพิมพ์ไว้ในเพลง ("ข้อ1" · "ข้อ 2" · "รับ" · "รับ 2" · "ร้อง 3") — แปลตอนแสดงผลเท่านั้น
// ⛔ ไม่แก้ค่าเดิม เพราะชื่อท่อนใช้เป็นตัวระบุท่อนที่เลือกฟังด้วย · ชื่อแบบอื่นแสดงตามที่พิมพ์ไว้
// คำมาจาก G (13 ธ.ค. 2569): Verse {n} / 第 {n} 节 · Refrain / 副歌 · Stanza {n} / 第 {n} 段
const SECTION_FORMS = [
  [/^ข้อ\s*(\d+)$/, 'ข้อ {n}'],
  [/^รับ$/, 'รับ'],
  [/^รับ\s*(\d+)$/, 'รับ {n}'],
  [/^ร้อง\s*(\d+)$/, 'ร้อง {n}'],
  [/^ท่อน\s*(\d+)$/, 'ท่อน {n}'],
  [/^ซ้ำต้น$/, 'ซ้ำต้น'],
]
export function sectionName(name) {
  if (uiLang.value === 'th' || !name) return name
  const s = String(name).trim()
  for (const [re, key] of SECTION_FORMS) {
    const m = s.match(re)
    if (m) return t(key, { n: m[1] })
  }
  return name
}
