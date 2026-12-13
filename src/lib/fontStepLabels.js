// Text on the two size-step buttons in the Aa popup (ใบ#159). They follow the screen language
// (src/lib/i18n.js): Thai → ก− / ก+, English or Chinese → A− / A+ (Chinese apps use the Latin A too).
// The sign is the real minus U+2212, not a hyphen.
export function fontStepLabels(lang) {
  const th = String(lang || '').trim().toLowerCase().startsWith('th') || !lang
  const ch = th ? 'ก' : 'A'
  return { smaller: ch + '−', bigger: ch + '+' }
}
