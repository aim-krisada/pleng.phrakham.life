<script setup>
import { shownTitle } from '../lib/songTitle.js'
// แถบเล่นเพลงที่ชอบ ล่างจอ — ที่เดียวที่มีปุ่มเล่น (พี่เอม 13 ธ.ค. 2569 "ให้ play bar อยู่ข้างล่าง เอาปุ่ม play
// ข้างบนออก เอาชัฟเฟิลมารวมข้างล่างหมด"). Laid out like a music app's player:
//   row 1  title (one line)                                              ✕   — only while a list is loaded
//   row 2              ⇄ shuffle   ⏮   ▶   ⏭   🔁 repeat   (centred)
// Nothing is said twice (พี่เอม: "ไม่ต้องแสดงซ้ำ" · reviewed with G + N 13 ธ.ค. 2569):
//   · no count / "เพลง 1/5" — the page heading has the count; the playing row is highlighted in the list
//   · the title stays: a long list scrolls the highlighted row away, and on other pages there is no list
//     (Spotify / Apple Music / YouTube Music all keep it) — one line, nothing under it
//   · "กำลังเตรียมเพลง 45%" is on that song's row in เพลงที่ชอบ; on other pages it follows the title here
// On the เพลงที่ชอบ page it is there before anything plays (lib/favQueue.js `launcher`) as the button row
// only; ▶ starts the ticked songs. Elsewhere it shows only while a list is loaded. Not on a song page:
// that page has its own play bar (the lock screen controls still work there).
// เครื่องดนตรี (พี่เอม 13 ธ.ค. 2569 "ควรมีปุ่มเลือกเครื่องดนตรี … ในแถบเล่น" · แบบที่อนุมัติ): a chip at the end of
// row 1 ("🎹 เปียโน ▾") opens a bottom sheet (Material 3) — room for instruments still to come without
// touching row 2. Row 2 keeps its five buttons (at 360 px a sixth would squeeze them). It is the SAME
// setting as the song page's (store leadInstrument). Changed mid-song: the song keeps playing, its new
// sound is made and swapped in at the same moment (lib/favQueue.js soundChanged).
import { computed, watch, onBeforeUnmount, ref, nextTick } from 'vue'
import { useRouter } from 'vue-router'
import Icon from './Icon.vue'
import { leadInstrument, setLeadInstrument } from '../store.js'
import { INSTRUMENT_OPTS } from '../lib/soundOptions.js'
import { byInstrument } from '../lib/favAudioStore.js'
import {
  active, current, status, position, duration, errorText, prepPct, launcher,
  repeatMode, REPEAT_LABEL, cycleRepeat, shuffleOn, toggleShuffle, togglePause, next, prev, stop,
  swapping, soundChanged,
  queueSource, playLength, setPlayLength,
} from '../lib/favQueue.js'
import { t } from '../lib/i18n.js'

const props = defineProps({ hidden: { type: Boolean, default: false } })
const router = useRouter()
const idle = computed(() => !active.value)
const show = computed(() => !props.hidden && (active.value || !!launcher.value))
// while a song is being made the line fills with how far that has got, then with how far the song has played
const pct = computed(() => (idle.value ? 0 : status.value === 'preparing' ? prepPct.value : duration.value > 0 ? Math.min(100, (position.value / duration.value) * 100) : 0))
// before playing there is no song title: one line only, and no repeat of the page's own heading / count
const title = computed(() => (idle.value ? '' : [current.value?.number, current.value && shownTitle(current.value)].filter((x) => x != null && x !== '').join(' ')))
// the % next to the title only away from เพลงที่ชอบ — there it is on the song's own row
const onFavPage = computed(() => !!launcher.value)
const prepText = computed(() => {
  if (idle.value) return ''
  if (errorText.value) return ` · ${errorText.value}` // a song that could not be made (skipped) — rare, says so here
  if (swapping.value) return ` · ${t('เปลี่ยนเสียง {n}%', { n: prepPct.value })}`
  return status.value === 'preparing' && !onFavPage.value ? ` · ${prepPct.value}%` : ''
})
const playingNow = computed(() => status.value === 'playing')
const startsNew = computed(() => !idle.value && !playingNow.value && status.value !== 'preparing' && !!launcher.value?.source && launcher.value.source !== queueSource.value)
const mainLabel = computed(() => (idle.value || startsNew.value ? t('เล่น {n} เพลง', { n: launcher.value?.picked || 0 }) : playingNow.value ? t('หยุดชั่วคราว') : t('เล่นต่อ')))
const mainDisabled = computed(() => (idle.value ? !launcher.value?.picked : status.value === 'preparing'))
// หยุดไว้อยู่ แล้วมาอยู่อีกหน้าที่มีรายการของตัวเอง (เช่นเล่นเพลงที่ชอบค้างไว้ แล้วมาหน้าแรกที่ติ๊กเล่มไว้)
// ⇒ ▶ เล่นรายการของหน้านี้ ไม่ใช่รายการเก่า (พี่เปา · พี่เอม 13 ธ.ค. 2569)
function onMain() {
  const l = launcher.value
  if (idle.value || startsNew.value) l?.play()
  else togglePause()
}

// ---- เครื่องดนตรี ----
const instOpts = INSTRUMENT_OPTS.filter((o) => !o.disabled)
const showInst = instOpts.length > 1
const instIcon = (o) => o.label.split(' ')[0] // "🎸"
const instShort = (o) => `${instIcon(o)} ${t(o.short)}` // "🎸 กีตาร์"
const instNow = computed(() => instOpts.find((o) => o.value === leadInstrument.value) || instOpts[0])
const sheetOpen = ref(false)
const sheetEl = ref(null)
let opener = null
function openSheet(e) {
  opener = e?.currentTarget || null
  sheetOpen.value = true
  nextTick(() => sheetEl.value?.querySelector('input:checked, input')?.focus())
}
function closeSheet() { sheetOpen.value = false; nextTick(() => opener?.focus()) }
function pick(v) { setLeadInstrument(v); closeSheet() }
function goStorage() { sheetOpen.value = false; router.push('/storage') }
watch(leadInstrument, () => soundChanged())

// row 1 is there whenever the bar is (idle on เพลงที่ชอบ it holds the instrument chip only), so the
// bar never changes height when a list starts. Without an instrument to choose, idle is the button row only.
const wideMq = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(min-width: 600px)') : null
const wide = ref(!!wideMq?.matches)
wideMq?.addEventListener?.('change', (e) => { wide.value = e.matches })
// มือถือ (พี่เอม 18 ธ.ค. 2569 "จอโปร 6 ดูแล้วมี 2 บรรทัดอีกแล้ว"): ปุ่มเครื่องดนตรีย้ายมาอยู่ท้ายแถวปุ่มเล่น
// เหลือแค่รูปเครื่องดนตรี + ลูกศร ⇒ ตอนยังไม่เล่น แถบเหลือแถวเดียว · แถวชื่อเพลงขึ้นเฉพาะตอนเล่นอยู่ (แบบแอปเพลง)
const hasTop = computed(() => !idle.value || (showInst && wide.value))
// พี่เอม 13 ธ.ค. 2569: "ถ้าจอใหญ่ toolbar ควรมี row เดียว" ⇒ จอกว้างตั้งแต่ 600px แถบเหลือแถวเดียว
// (16 ธ.ค. 2569 ลดจาก 768 ⇒ Galaxy Z Fold 6 จอในกว้าง 707px · 600 = เกณฑ์จอขนาดกลางของ Material 3)
// ชื่อเพลงซ้าย · ปุ่มเล่นกลางจอ · เครื่องดนตรี + ปิดขวา (แบบตัวเล่นเพลงบนจอคอม เช่น Spotify, YouTube Music)
const H = computed(() => (wide.value ? 64 : hasTop.value ? 110 : 62)) // measured: 360px 109.7 · 60.7 · wide 63.x
watch([show, H], ([v, h]) => document.documentElement.style.setProperty('--fq-mini-h', v ? h + 'px' : '0px'), { immediate: true })
onBeforeUnmount(() => document.documentElement.style.setProperty('--fq-mini-h', '0px'))

// เตรียมเสียงทุกเพลง (พี่เอม 14 ธ.ค. 2569 "ควรมาอยู่ข้าง ๆ เปียโน"): the list this page would play, else the one playing

function openSong() { if (!idle.value && current.value) router.push(`/song/${current.value.id}`) }
</script>

<template>
  <div v-if="show" class="fq-spacer" :style="{ height: H + 'px' }" aria-hidden="true" />
  <div v-if="show" class="fq-mini" :class="{ prep: status === 'preparing' }" :data-idle="idle || null" role="region" :aria-label="t('ตัวเล่นเพลง')" data-test="fq-mini">
    <div v-if="!idle" class="fq-prog" aria-hidden="true"><div :style="{ width: pct + '%' }" /></div>
    <div v-if="hasTop" class="fq-top">
      <button v-if="!idle" type="button" class="fq-info" :title="t('เปิดเพลง {title}', { title })" data-test="fq-info" @click="openSong">
        <span class="fq-title">{{ title }}<span v-if="prepText" class="fq-prep">{{ prepText }}</span></span>
      </button>
      <span v-else class="fq-info" aria-hidden="true" />
      <span class="fq-right">
      <button
        v-if="showInst && wide" type="button" class="fq-inst" aria-haspopup="dialog" :aria-expanded="sheetOpen"
        :aria-label="t('เครื่องดนตรี: {inst} (กดเพื่อเปลี่ยน)', { inst: t(instNow.short) })" data-test="fq-inst" @click="openSheet"
      >{{ instShort(instNow) }}<Icon name="chevron-down" :size="16" /></button>
      <button v-if="!idle" type="button" class="fq-btn" :aria-label="t('ปิดตัวเล่น')" data-test="fq-close" @click="stop"><Icon name="x" :size="20" /></button>
      </span>
    </div>
    <div class="fq-ctrls">
      <button
        type="button" class="fq-btn fq-mode" :class="{ on: shuffleOn }" :aria-pressed="shuffleOn"
        :aria-label="t('สลับลำดับเพลง')" :title="shuffleOn ? t('สลับลำดับ: เปิด') : t('สลับลำดับ: ปิด')" data-test="fq-shuffle" @click="toggleShuffle"
      ><Icon name="shuffle" :size="22" /></button>
      <button type="button" class="fq-btn" :disabled="idle" :aria-label="t('เพลงก่อนหน้า')" data-test="fq-prev" @click="prev"><Icon name="skip-back" :size="22" class="solid" /></button>
      <button type="button" class="fq-btn fq-main" :aria-label="mainLabel" :disabled="mainDisabled" data-test="fq-toggle" @click="onMain">
        <Icon :name="!idle && (playingNow || status === 'preparing') ? 'pause' : 'play-c'" :size="24" class="solid" />
      </button>
      <button type="button" class="fq-btn" :disabled="idle" :aria-label="t('เพลงถัดไป')" data-test="fq-next" @click="next"><Icon name="skip-forward" :size="22" class="solid" /></button>
      <button
        type="button" class="fq-btn fq-mode" :class="{ on: repeatMode !== 'off' }" :aria-label="t('โหมดวน: {mode} (กดเพื่อเปลี่ยน)', { mode: t(REPEAT_LABEL[repeatMode]) })"
        :title="t(REPEAT_LABEL[repeatMode])" data-test="fq-repeat" @click="cycleRepeat"
      ><Icon :name="repeatMode === 'one' ? 'repeat-1' : repeatMode === 'all' ? 'repeat-a' : 'repeat'" :size="22" /></button>
      <button
        v-if="showInst && !wide" type="button" class="fq-inst fq-inst-c" aria-haspopup="dialog" :aria-expanded="sheetOpen"
        :aria-label="t('เครื่องดนตรี: {inst} (กดเพื่อเปลี่ยน)', { inst: t(instNow.short) })" :title="t(instNow.short)" data-test="fq-inst" @click="openSheet"
      ><span aria-hidden="true">{{ instIcon(instNow) }}</span><Icon name="chevron-down" :size="16" /></button>
    </div>
  </div>
  <Teleport to="body">
    <div v-if="sheetOpen" class="fq-scrim" data-test="fq-inst-scrim" @click="closeSheet" />
    <div
      v-if="sheetOpen" ref="sheetEl" class="fq-sheet" role="dialog" aria-modal="true" aria-labelledby="fq-sheet-h"
      data-test="fq-inst-sheet" @keydown.esc="closeSheet"
    >
      <div class="fq-grab" aria-hidden="true" />
      <!-- พี่เอม 18 ธ.ค. 2569 "ถ้าไม่เลือกอะไร กดปิดไม่ได้ ช่วยใส่ x ปิด" ⇒ ปุ่ม ✕ มุมขวาบน (Material 3 bottom sheet) -->
      <div class="fq-sheet-top">
        <h2 id="fq-sheet-h" class="fq-sheet-h">{{ t('เลือกเครื่องดนตรี') }}</h2>
        <button type="button" class="fq-btn fq-sheet-x" :aria-label="t('ปิด')" data-test="fq-inst-close" @click="closeSheet"><Icon name="x" :size="22" /></button>
      </div>
      <label v-for="o in instOpts" :key="o.value" class="fq-opt" :data-test="`fq-inst-${o.value}`">
        <input type="radio" name="fq-inst" :value="o.value" :checked="o.value === leadInstrument" @change="pick(o.value)" />
        <span class="fq-opt-t">{{ instShort(o) }}
          <small v-if="byInstrument[o.value]?.count">{{ t('บันทึกไว้แล้ว {n} เพลง', { n: byInstrument[o.value].count }) }}</small>
        </span>
      </label>
      <p class="fq-hint">{{ t('เปลี่ยนแล้ว เพลงที่กำลังเล่นจะเปลี่ยนเสียงเมื่อเตรียมเสร็จ โดยเล่นต่อจากจุดเดิม · ใช้กับหน้าเพลงด้วย') }}</p>
      <!-- พี่เปา · พี่เอม 13 ธ.ค. 2569 — ความยาวการเล่น (คำและค่าเริ่มต้นจาก N + G): ใช้กับแถบเล่นรายการเท่านั้น -->
      <h2 id="fq-len-h" class="fq-sheet-h fq-sheet-h2">{{ t('ความยาวการเล่น') }}</h2>
      <div role="radiogroup" aria-labelledby="fq-len-h">
        <label class="fq-opt" data-test="fq-len-full">
          <input type="radio" name="fq-len" value="full" :checked="playLength === 'full'" @change="setPlayLength('full')" />
          <span class="fq-opt-t">{{ t('ทั้งเพลง') }}</span>
        </label>
        <label class="fq-opt" data-test="fq-len-v1">
          <input type="radio" name="fq-len" value="v1" :checked="playLength === 'v1'" @change="setPlayLength('v1')" />
          <span class="fq-opt-t">{{ t('ท่อน 1 + ท่อนรับ') }}<small>{{ t('ท่อนรับเล่น 1 รอบ (ถ้ามี) แล้วไปเพลงถัดไป') }}</small></span>
        </label>
      </div>
      <button type="button" class="fq-link" data-test="fq-storage" @click="goStorage">{{ t('จัดการพื้นที่ในเครื่อง') }}<Icon name="chevron-down" :size="18" class="right" /></button>
    </div>
  </Teleport>
</template>

<style scoped>
.fq-mini {
  position: fixed; left: 0; right: 0; bottom: 0; z-index: 40;
  background: var(--cream); border-top: 1px solid var(--line);
  padding-bottom: env(safe-area-inset-bottom, 0px);
}
.fq-prog { height: 3px; background: var(--line); }
.fq-prog > div { height: 3px; background: var(--brand); transition: width 0.3s; }
.fq-mini.prep .fq-prog > div { background: var(--muted); }
.fq-top { display: flex; align-items: center; gap: 2px; max-width: var(--container); margin: 0 auto; padding: 2px 8px 0; }
.fq-info {
  flex: 1 1 auto; min-width: 0; min-height: 44px; text-align: left; font: inherit;
  background: none; border: none; color: var(--ink); cursor: pointer; padding: 0 4px;
  display: flex; flex-direction: column; justify-content: center;
}
.fq-title { font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; line-height: 1.3; }
.fq-prep { font-weight: 400; color: var(--muted); }
/* ปุ่มเรียงกลางจอ ระยะเท่ากัน แบบตัวเล่นของแอปเพลง */
.fq-ctrls { display: flex; align-items: center; justify-content: center; gap: clamp(6px, 2.5vw, 14px); max-width: var(--container); margin: 0 auto; padding: 4px 8px 4px; }
.fq-btn {
  flex: 0 0 auto; width: 44px; height: 44px; padding: 0;
  display: inline-flex; align-items: center; justify-content: center;
  background: none; border: none; border-radius: 50%; color: var(--ink); cursor: pointer;
}
.fq-btn :deep(.solid) { fill: currentColor; }
.fq-btn.fq-main { width: 52px; height: 52px; background: var(--brand); color: #fff; }
/* ปุ่มเปิด/ปิด แบบ Material 3 toggle icon button: ปิด = ไอคอนจาง ไม่มีพื้น · เปิด = สีหลัก + พื้นวงกลมสีอ่อน
   (ไม่พึ่งสีอย่างเดียว · ⛔ ไม่ใช้จุดใต้ไอคอน — พี่เอม 13 ธ.ค. 2569 "จุดข้างล่างไม่รู้ว่าแปลว่าอะไร")
   วน: ไอคอนบอกโหมดเอง — A = วนทั้งรายการ · 1 = วนเพลงเดียว · ไอคอนจาง = เล่นจบแล้วหยุด */
.fq-btn.fq-mode { color: var(--muted); }
.fq-btn.fq-mode.on { color: var(--brand); background: color-mix(in srgb, var(--brand) 14%, transparent); }
.fq-btn:disabled { opacity: 0.4; cursor: default; }
.fq-btn.fq-main:disabled { opacity: 0.5; }
.fq-inst {
  flex: 0 0 auto; min-height: 36px; margin: 4px 2px; padding: 0 8px 0 12px; display: inline-flex; align-items: center; gap: 2px;
  font: inherit; font-size: var(--fs-sm, 14px); color: var(--ink); background: var(--bg, #fff);
  border: 1px solid var(--line); border-radius: 18px; cursor: pointer; white-space: nowrap;
}
.fq-inst-c { min-height: 40px; margin: 0; padding: 0 6px 0 10px; font-size: 20px; line-height: 1; }
.fq-sheet-top { display: flex; align-items: center; justify-content: space-between; padding-right: 8px; }
.fq-sheet-top .fq-sheet-h { margin-bottom: 0; }
.fq-scrim { position: fixed; inset: 0; z-index: 60; background: rgba(0, 0, 0, 0.38); }
.fq-sheet {
  position: fixed; left: 0; right: 0; bottom: 0; z-index: 61; max-width: 560px; margin: 0 auto;
  background: var(--bg, #fff); border-radius: 20px 20px 0 0; padding: 8px 0 calc(12px + env(safe-area-inset-bottom, 0px));
}
.fq-grab { width: 36px; height: 4px; border-radius: 2px; background: #ccc; margin: 4px auto 10px; }
.fq-sheet-h { margin: 0 20px 6px; font-size: 1.1rem; }
.fq-sheet-h2 { margin-top: 16px; padding-top: 14px; border-top: 1px solid var(--line); }
.fq-opt { display: flex; align-items: center; gap: 14px; min-height: 56px; padding: 6px 20px; cursor: pointer; }
.fq-opt input { width: 22px; height: 22px; margin: 0; accent-color: var(--brand); flex: 0 0 auto; }
.fq-opt-t { display: flex; flex-direction: column; }
.fq-opt-t small { color: var(--muted); font-size: var(--fs-sm, 14px); }
.fq-hint { margin: 8px 20px 0; color: var(--muted); font-size: var(--fs-sm, 14px); line-height: 1.5; }
.fq-link {
  display: flex; align-items: center; justify-content: space-between; width: calc(100% - 40px); min-height: 52px;
  margin: 10px 20px 0; padding: 0; font: inherit; color: var(--ink); background: none; border: none;
  border-top: 1px solid var(--line); cursor: pointer; text-align: left;
}
.fq-link :deep(.right) { transform: rotate(-90deg); color: var(--muted); }
/* inst + close sit together on the right of row 1 (phone) */
.fq-right { display: inline-flex; align-items: center; flex: 0 0 auto; }
/* จอกว้าง: แถวเดียว — ชื่อเพลง | ปุ่มเล่น (กลางจอพอดี) | เครื่องดนตรี + ปิด
   ช่องขวาไม่หดต่ำกว่าของข้างใน (จอ 600 + ตัวหนังสือใหญ่) ⇒ ชื่อเพลงหดแทน ไม่ทับปุ่มเล่น */
@media (min-width: 600px) {
  .fq-mini { display: grid; grid-template-columns: minmax(0, 1fr) auto minmax(max-content, 1fr); align-items: center; column-gap: 12px; padding-left: max(8px, calc((100% - var(--container)) / 2)); padding-right: max(8px, calc((100% - var(--container)) / 2)); }
  .fq-mini:not([data-idle]) { padding-top: 3px; }
  .fq-prog { position: absolute; top: 0; left: 0; right: 0; }
  .fq-top { display: contents; }
  .fq-info { grid-column: 1; grid-row: 1; }
  .fq-ctrls { grid-column: 2; grid-row: 1; margin: 0; padding: 4px 0; }
  .fq-right { grid-column: 3; grid-row: 1; justify-self: end; }
}
/* จอเล็กกว่า 360 (เช่น 320): 6 ปุ่มยังแถวเดียว — ปุ่มเล็กลงนิด ระยะห่างแคบลง */
@media (max-width: 359px) {
  .fq-ctrls { gap: 4px; }
  .fq-ctrls .fq-btn:not(.fq-main) { width: 40px; }
}
@media print { .fq-mini, .fq-spacer { display: none; } }
</style>
