// จีนเต็ม / จีนย่อ (ใบ v3/pleng#190, พี่เอม 7 ธ.ค. 2569). James: most of the church reads traditional (the older
// members), the youth book (อนุชน) is in simplified. เล่มใหญ่ is stored in traditional, as in the source.
//   * search: both the text and what is typed are turned into simplified, so either form finds the song
//   * reading: a 繁/简 switch shows traditional words in simplified. Only that way round — one traditional
//     character has one simplified form, but one simplified character can come from several traditional
//     ones (发 = 發 or 髮), so simplified songs are never turned into traditional.
// The table (src/data/zhT2S.js, ~15 KB zipped) loads only when Chinese is on screen or typed.
import { ref } from 'vue'

let map = null
let loading = null
export const t2sReady = ref(false)

const HAN = /[㐀-鿿豈-﫿]/
export const hasHan = (s) => typeof s === 'string' && HAN.test(s)

export function loadT2S() {
  if (!loading) {
    loading = import('../data/zhT2S.js').then(({ T, S }) => {
      const t = Array.from(T)
      const s = Array.from(S)
      const m = new Map()
      t.forEach((c, i) => m.set(c, s[i]))
      map = m
      t2sReady.value = true
    }).catch(() => { loading = null })
  }
  return loading
}
// tests only
export function _setT2S(pairs) { map = pairs ? new Map(pairs) : null; t2sReady.value = !!pairs }

// Traditional → simplified, character by character. Unchanged until the table has loaded.
export function toSimp(s) {
  if (!map || !hasHan(s)) return s
  let out = ''
  for (const ch of s) out += map.get(ch) ?? ch
  return out
}

// Does this text have any character that simplified writes differently? (= it is traditional)
export function isTrad(s) {
  return !!map && hasHan(s) && toSimp(s) !== s
}

// Every Chinese word and title of a song, as one string (to tell whether it is traditional).
export function zhTextOf(content) {
  const c = content && typeof content === 'object' ? content : {}
  const parts = []
  for (const row of Array.isArray(c.arrangement) ? c.arrangement : []) {
    const zh = row && row.lyrics && row.lyrics.zh
    if (Array.isArray(zh)) parts.push(zh.join(''))
  }
  if (c.titles && typeof c.titles.zh === 'string') parts.push(c.titles.zh)
  return parts.join('')
}

// The song's content with its Chinese words and title in simplified — the same object when nothing changes.
export function simpContent(content) {
  if (!map || !content || typeof content !== 'object') return content
  let changed = false
  const rows = Array.isArray(content.arrangement)
    ? content.arrangement.map((row) => {
      const zh = row && row.lyrics && row.lyrics.zh
      if (!Array.isArray(zh)) return row
      const nz = zh.map((t) => (typeof t === 'string' ? toSimp(t) : t))
      if (nz.every((t, i) => t === zh[i])) return row
      changed = true
      return { ...row, lyrics: { ...row.lyrics, zh: nz } }
    })
    : content.arrangement
  let titles = content.titles
  if (titles && typeof titles.zh === 'string') {
    const z = toSimp(titles.zh)
    if (z !== titles.zh) { titles = { ...titles, zh: z }; changed = true }
  }
  return changed ? { ...content, arrangement: rows, titles } : content
}
