// พี่เอม 20 ธ.ค. 2569 — a small name under each ท่อน on the seek bar ("1 รับ 2 รับ …"), so the refrain can be told
// apart from the verses without a colour of its own (WCAG 1.4.1 · colour-blind readers). A verse shows only its
// number; a refrain shows "รับ"; any other ท่อน its own name. A name that does not fit its ท่อน is left out
// rather than shrunk — the text never goes below 12px (a long song, or the shorter bar while a song plays).
import { t, sectionName } from './i18n.js'

const VERSE = /^(?:ข้อ|ร้อง|ท่อน)\s*(\d+)$/
const REFRAIN = /^รับ\s*\d*$/

export function seekLabel(name) {
  const s = String(name || '').trim()
  if (!s) return ''
  const v = s.match(VERSE)
  if (v) return v[1]
  if (REFRAIN.test(s)) return t('รับ')
  return sectionName(s)
}

// the px width each ท่อน gets on a rail of `railW` px (the same inset and 4px gap SingTransport draws with)
export const SEEK_INSET = 10
export function segPx(width, railW) {
  return Math.max(0, width * (railW - SEEK_INSET * 2) - 4)
}

// a label is shown only when its text (plus 2px each side) fits inside its own ท่อน, so labels never touch
export function labelFits(textW, segW) {
  return textW > 0 && textW + 4 <= segW
}
