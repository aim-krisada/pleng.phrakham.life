// ROUND 2 — the user-facing "ปรับละเอียด" technique menu (P'Aim 14 ก.ค.: "ผมจะเลือกเปิดปิดได้ และ
// รู้ว่าอะไรเป็นปัญหาจริง"). ONE SSOT list of the arranger techniques a listener can switch on/off (and
// dial), used by BOTH the UI (renders these rows) and the cfg merge (applies the overrides). Each
// entry knows how to READ its current value out of an arrangeCfg and APPLY a new value into one, so
// the menu and the engine never drift.
//
//   key     : stable id (also the localStorage override key)
//   label   : Thai label shown in the menu
//   hint    : one-line plain-language explanation (so a non-musician can learn what it does)
//   type    : 'toggle' | 'slider' | 'choice'
//   read(cfg): the current EFFECTIVE value (for the control's displayed state)
//   apply(cfg,v): mutate cfg to reflect value v (cfg is a private copy — see buildArrangeCfg)
//   slider  : { min, max, step } for type 'slider' (value is a %; 0 = off)
//   options : [{ value, label }] for type 'choice'

const dyn = (c) => (c.dynamics = c.dynamics || {})
function toggleEmb(c, name, on) {
  let list = Array.isArray(c.embellish) ? c.embellish.slice() : (c.embellish ? [name] : [])
  list = list.filter((n) => n !== name)
  if (on) list.push(name)
  c.embellish = list
}
const hasEmb = (c, name) => Array.isArray(c.embellish) && c.embellish.includes(name)

export const TECHNIQUES = [
  {
    key: 'pattern', label: 'ลีลามือซ้าย', hint: 'วิธีเล่นคอร์ด: ลื่นไหล / แตกคอร์ด / ค้างเสียง', type: 'choice',
    options: [
      { value: 'flowing', label: 'ลื่นไหล' },
      { value: 'arpeggio', label: 'แตกคอร์ด' },
      { value: 'sustained', label: 'ค้างเสียง' },
    ],
    read: (c) => c.pattern || 'flowing', apply: (c, v) => { c.pattern = v },
  },
  {
    key: 'bass', label: 'เบสมือซ้าย', hint: 'ลาก+เชื่อมคอร์ด / ลากอุ้ม / เดินเบส / ตอกราก', type: 'choice',
    options: [
      { value: 'pedalWalk', label: 'ลาก+เชื่อม' },
      { value: 'pedal', label: 'ลากอุ้ม' },
      { value: 'walking', label: 'เดินเบส' },
      { value: 'root', label: 'ตอกราก' },
    ],
    read: (c) => c.bass || 'pedal', apply: (c, v) => { c.bass = v },
  },
  {
    key: 'fills', label: 'ลูกรับส่ง', hint: 'มือซ้ายตอบทำนองตอนโน้ตลากยาว (0 = ปิด)', type: 'slider',
    slider: { min: 0, max: 100, step: 10 },
    read: (c) => (c.fills ? Math.round((c.fillLevel ?? 0.4) * 100) : 0),
    apply: (c, v) => { c.fills = v > 0; c.fillLevel = v / 100 },
  },
  {
    key: 'sus', label: 'แขวนคอร์ดก่อนลง', hint: 'หน่วงคอร์ด (sus4) แล้วคลี่คลายที่คอร์ดพัก', type: 'toggle',
    read: (c) => !!c.susCadence, apply: (c, v) => { c.susCadence = v },
  },
  {
    key: 'sparkle', label: 'ประกายเสียงสูง', hint: 'ประกายอ็อกเทฟสูงเป็นระยะ', type: 'toggle',
    read: (c) => hasEmb(c, 'sparkle'), apply: (c, v) => toggleEmb(c, 'sparkle', v),
  },
  {
    key: 'gapFill', label: 'หยอดโน้ตช่องยาว', hint: 'เติมโน้ตในคอร์ดที่ค้างนาน', type: 'toggle',
    read: (c) => hasEmb(c, 'gapFill'), apply: (c, v) => toggleEmb(c, 'gapFill', v),
  },
  // "เน้นจังหวะแรก" (metric accent) is NOT a user control (P'Aim 16 ก.ค.): the full-strength accent is
  // what gives the piano its human dynamic shape — exposing it as a knob only invited "why is it thumpy /
  // organ-y" confusion. It stays ON at full by default via the preset (dynamics.accent), just with no menu
  // row, so listeners can't dial it. (Re-add an entry here if a future need to tune it ever surfaces.)
  {
    key: 'contour', label: 'ไล่ระดับตามทำนอง', hint: 'ทำนองไต่ขึ้นดังขึ้น ปลายวรรคผ่อน', type: 'toggle',
    read: (c) => (c.dynamics?.contour !== false), apply: (c, v) => { dyn(c).contour = v },
  },
  {
    key: 'rubato', label: 'ยืดหายใจปลายวรรค', hint: 'โน้ตท้ายท่อนยืดขึ้นนิด แล้วหายใจเข้าท่อนใหม่', type: 'toggle',
    read: (c) => (c.dynamics?.rubato !== false), apply: (c, v) => { dyn(c).rubato = v },
  },
  {
    key: 'holdPulse', label: 'เต้นเบาใต้โน้ตค้าง', hint: 'มือซ้ายเต้นกลางห้องกันเสียงโหวง', type: 'toggle',
    read: (c) => (c.holdPulse !== false), apply: (c, v) => { c.holdPulse = v },
  },
  {
    key: 'easeUnderHold', label: 'ผ่อนมือซ้ายใต้โน้ตค้าง', hint: 'ทำนองลากยาว → มือซ้ายบางลง', type: 'toggle',
    read: (c) => (c.easeUnderHold !== false), apply: (c, v) => { c.easeUnderHold = v },
  },
  {
    key: 'humanize', label: 'ความเป็นมนุษย์', hint: 'สุ่มน้ำหนัก+เวลาเล็กน้อยให้พริ้วเหมือนคนเล่น', type: 'toggle',
    read: (c) => (c.humanize !== false), apply: (c, v) => { c.humanize = v },
  },
]

// กีตาร์เสียงทอง (พี่เอม 8 ธ.ค. 2569: "ควรมีนะ … คนจะได้รู้ว่าเราใช้เทคนิคอะไรบ้าง"): the guitar's OWN list —
// every row changes what you hear on a guitar. The piano rows a guitar ignores (เบสมือซ้าย ลูกรับส่ง ประกาย …)
// are not shown for it, so no switch ever looks broken. Keys start with g so a guitar choice never moves
// the piano's (both live in the same saved overrides); ไล่ระดับ · ยืดหายใจ · ความเป็นมนุษย์ are shared.
const onUnlessOff = (k) => ({ read: (c) => c[k] !== false, apply: (c, v) => { c[k] = v } })
const SHARED = Object.fromEntries(TECHNIQUES.filter((t) => ['contour', 'rubato', 'humanize'].includes(t.key)).map((t) => [t.key, t]))
export const GUITAR_TECHNIQUES = [
  {
    key: 'gPattern', label: 'ลีลาข้อร้อง', hint: 'เกาสายทีละเส้นกับเบสสลับ / ตีคอร์ดเบา ๆ / ดีดครั้งเดียวแล้วค้าง', type: 'choice',
    options: [{ value: 'hymnPick', label: 'เกา' }, { value: 'hymnStrum', label: 'ตีเบา' }, { value: 'sustained', label: 'ค้างเสียง' }],
    read: (c) => c.pattern || 'hymnPick', apply: (c, v) => { c.pattern = v },
  },
  {
    key: 'gRefrain', label: 'ลีลาท่อนรับ', hint: 'ท่อนรับเกาถี่เป็นจังหวะ กรีดค้างทุกห้องที่ 4 / เล่นเหมือนข้อร้อง', type: 'choice',
    options: [{ value: 'hymnDrive', label: 'เป็นจังหวะ' }, { value: 'off', label: 'เหมือนข้อร้อง' }],
    read: (c) => (c.refrainPattern === 'hymnDrive' ? 'hymnDrive' : 'off'), apply: (c, v) => { c.refrainPattern = v },
  },
  {
    key: 'gCapo', label: 'คาโป้', hint: 'หนีบคอกีตาร์ให้คีย์ที่จับยากได้เสียงสายเปล่า (เลือกช่องให้เองทีละเพลง) / ไม่ใช้', type: 'choice',
    options: [{ value: 'auto', label: 'อัตโนมัติ' }, { value: 0, label: 'ไม่ใช้' }],
    read: (c) => (c.capo === 0 ? 0 : 'auto'), apply: (c, v) => { c.capo = v === 0 ? 0 : undefined },
  },
  { key: 'gAltBass', label: 'เบสสลับขึ้นลง', hint: 'นิ้วโป้งเล่นเบสตัวหลักสลับตัวที่ห้า', type: 'toggle', ...onUnlessOff('altBass') },
  { key: 'gWalk', label: 'เบสเดินหาคอร์ดถัดไป', hint: 'ปลายห้องเบสไต่ขั้นไปหาคอร์ดใหม่ เช่น ซอล ลา ที → โด', type: 'toggle', ...onUnlessOff('walkBass') },
  { key: 'gTuneClear', label: 'หลบทำนอง', hint: 'สายที่ดังทับหรือสูงกว่าทำนองไม่ดีด ทำนองจึงชัด (ใช้ตอนร้องตามด้วย)', type: 'toggle', ...onUnlessOff('tuneClear') },
  { key: 'gMute', label: 'สายหยุดเสียงเหมือนจริง', hint: 'ดีดสายเดิมซ้ำเสียงเก่าหยุด เปลี่ยนคอร์ดสายที่กดอยู่หยุด สายเปล่าก้องต่อ', type: 'toggle', ...onUnlessOff('stringMute') },
  { key: 'gSoftEnd', label: 'เพลงช้าจบนุ่ม', hint: 'เพลงช้าจบด้วยเบสหนึ่งตัวแล้วกรีดช้าค้างไว้', type: 'toggle', ...onUnlessOff('softEnd') },
  SHARED.contour, SHARED.rubato, SHARED.humanize,
]

export const TECHNIQUE_KEYS = TECHNIQUES.map((t) => t.key)
const ALL = [...TECHNIQUES, ...GUITAR_TECHNIQUES.filter((t) => !TECHNIQUES.includes(t))]
const BY_KEY = Object.fromEntries(ALL.map((t) => [t.key, t]))
const listFor = (family) => (family === 'guitar' ? GUITAR_TECHNIQUES : TECHNIQUES)

// Merge the listener's overrides onto a preset's cfg → the cfg the arranger actually runs. Only keys
// the user explicitly set are applied; everything else stays at the preset's default. Returns a NEW
// object (never mutates the preset cfg). `overrides` = { <key>: value } from the store.
export function buildArrangeCfg(presetCfg, overrides = {}, family = 'piano') {
  const cfg = { ...presetCfg, dynamics: { ...(presetCfg.dynamics || {}) }, embellish: Array.isArray(presetCfg.embellish) ? presetCfg.embellish.slice() : presetCfg.embellish }
  for (const { key } of listFor(family)) {
    if (overrides[key] != null && BY_KEY[key]) BY_KEY[key].apply(cfg, overrides[key])
  }
  return cfg
}

// The effective value of every technique given a preset + overrides — for the UI's displayed state.
export function readTechniques(presetCfg, overrides = {}, family = 'piano') {
  const cfg = buildArrangeCfg(presetCfg, overrides, family)
  return listFor(family).map((t) => ({ key: t.key, label: t.label, hint: t.hint, type: t.type, options: t.options, slider: t.slider, value: t.read(cfg) }))
}
