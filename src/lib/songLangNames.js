// พี่เอม 17 พ.ย. 2569 — "ไทย · English · 中文" when a song has more than one language, '' otherwise
// (a Thai-only song shows nothing, like the language buttons on the song page · ใบ v3/pleng#158 AC 2).
// ONE place for this label: the search card and every song row (SongRow.vue) read it from here.
// Kept per content object so a long list does not re-scan every song on each render.
import { songLangs, LANG_LABEL } from './songModel.js'
import { uiLang } from './i18n.js'

export const LANG_SHORT = { th: 'ไทย', en: 'EN', zh: '中' }
const cache = new WeakMap()

export function songLangNames(s, short = false) {
  const c = s && s.content
  if (!c || typeof c !== 'object') return ''
  if (!cache.has(c)) cache.set(c, songLangs(c))
  const has = cache.get(c)
  return has.length > 1 ? has.map((l) => (short ? LANG_SHORT : LANG_LABEL)[l]).join(' · ') : ''
}

// พี่เอม 13 ธ.ค. 2569 (N + G): การ์ดเพลงไม่บอกภาษาทุกเพลง ⇒ บอกเฉพาะเพลงที่ไม่มีเนื้อภาษาหน้าจอ
// หน้าจอ English / 中文 + เพลงไม่มีเนื้อภาษานั้น ⇒ true (ป้ายเทา "Thai only") · หน้าจอไทยไม่ขึ้นเลย
export function lacksUiLang(s) {
  const l = uiLang.value
  const c = s && s.content
  if (l === 'th' || !c || typeof c !== 'object') return false
  if (!cache.has(c)) cache.set(c, songLangs(c))
  return !cache.get(c).includes(l)
}
