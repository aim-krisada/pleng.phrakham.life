// พี่เปา · พี่เอม 13 ธ.ค. 2569 — เล่นแบบ "ท่อน 1 + ท่อนรับ" ในแถบเล่นรายการเพลง (N + G: ค่าเริ่มต้นคือทั้งเพลง)
// ทำนองข้ออื่นซ้ำกับท่อน 1 ⇒ ฟังท่อน 1 แล้วต่อท่อนรับ 1 รอบ (ถ้ามี) ก็รู้ทำนองทั้งเพลง
//   ท่อนรับหลังทุกข้อ (afterEachVerse) ⇒ ท่อน 1 + ท่อนรับ
//   ท่อนรับแค่ตอนท้าย (ป้าย "รับ…") ⇒ ท่อน 1 + ท่อนรับนั้น
//   ไม่มีท่อนรับ ⇒ ท่อน 1 อย่างเดียว
// เพลงที่มีท่อนเดียว เพลงแบบเก่าที่ไม่มีรายการท่อน และเพลงที่แยกชุดภาษา (set) ⇒ เล่นทั้งเพลงเหมือนเดิม
const isRefrain = (e) => !!e && (e.afterEachVerse || /^\s*(รับ|ร้องรับ|สร้อย)/.test(String(e.label || '')))

export function oneVerseContent(content) {
  const arr = content && Array.isArray(content.arrangement) ? content.arrangement : null
  if (!arr || arr.length < 2 || arr.some((e) => e && e.set)) return content
  const first = arr.findIndex((e) => e && !isRefrain(e))
  if (first < 0) return content
  const refrain = arr.find((e) => e && e.afterEachVerse) || arr.find((e, i) => i > first && isRefrain(e))
  const keep = [arr[first]]
  if (refrain) {
    const { afterEachVerse, ...r } = refrain // eslint-disable-line no-unused-vars
    keep.push(r)
  }
  if (keep.length === arr.length) return content
  return { ...content, arrangement: keep }
}
