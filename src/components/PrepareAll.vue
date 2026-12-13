<script setup>
// เตรียมเสียงทุกเพลงในรายการ ทีเดียว (พี่เอม 13 ธ.ค. 2569 "คนใช้บ่นว่ากว่าจะเริ่มเพลงใหม่มานาน")
// แบบจาก N + G: ปุ่มอยู่บนหน้ารายการ ใต้ปุ่มบอกขนาดคร่าว ๆ ไว้ก่อนกด · กดแล้วถามก่อนเริ่ม บอกจำนวนเพลง ขนาด เวลา
// พื้นที่ว่างตอนนี้ และที่จะเหลือ ให้คนใช้ตัดสินใจเอง · เกินที่จำกัดไว้ ⇒ เสนอขยายที่จำกัด หรือเตรียมแค่ท่อน 1 + ท่อนรับ
// · ระหว่างเตรียมบอกความคืบหน้า + ปุ่มหยุด (เพลงที่เสร็จแล้วยังเก็บอยู่) · เตรียมตามเครื่องดนตรีและความยาวที่เลือกไว้
import { ref, computed, watch, nextTick } from 'vue'
import Icon from './Icon.vue'
import { t } from '../lib/i18n.js'
import { estimateList, roomNow, prepareList, stopPrepare, bulk, playLength, setPlayLength, setSoundOptions } from '../lib/favQueue.js'
import { LIMITS, setLimit, fmtSize, storedBytes } from '../lib/favAudioStore.js'
import { INSTRUMENT_OPTS } from '../lib/soundOptions.js'
import { leadInstrument } from '../store.js'

const props = defineProps({
  songs: { type: Array, default: () => [] },
  soundFor: { type: Function, default: null },
})

const est = ref(null)
let timer = null
function refresh() {
  clearTimeout(timer)
  timer = setTimeout(async () => {
    if (props.soundFor) setSoundOptions(props.soundFor)
    est.value = await estimateList(props.songs)
  }, 300)
}
watch(() => [props.songs.map((s) => s.id).join(','), playLength.value, leadInstrument.value, bulk.value?.finished], refresh, { immediate: true })

const mins = (sec) => Math.max(1, Math.round(sec / 60))
const instName = computed(() => {
  const o = INSTRUMENT_OPTS.find((x) => x.value === leadInstrument.value) || INSTRUMENT_OPTS[0]
  return t(o.short)
})
const lenName = computed(() => (playLength.value === 'v1' ? t('ท่อน 1 + ท่อนรับ') : t('ทั้งเพลง')))

// ---- the question before starting ----
const ask = ref(null) // { est, room, v1 }
const dlg = ref(null)
let opener = null
async function open(e) {
  opener = e?.currentTarget || null
  if (props.soundFor) setSoundOptions(props.soundFor)
  const [e1, room] = await Promise.all([estimateList(props.songs), roomNow()])
  const v1 = playLength.value === 'full' ? await estimateList(props.songs, 'v1') : null
  ask.value = { est: e1, room, v1 }
  nextTick(() => dlg.value?.querySelector('button.primary, button')?.focus())
}
function close() { ask.value = null; nextTick(() => opener?.focus?.()) }

const overLimit = computed(() => ask.value && ask.value.est.bytes > ask.value.room.underLimit)
const phoneShort = computed(() => ask.value && ask.value.room.free != null && ask.value.est.bytes > ask.value.room.free)
// the smallest limit that fits what is kept already plus this list (and the phone has room for)
const raiseTo = computed(() => {
  if (!ask.value) return null
  const need = storedBytes.value + ask.value.est.bytes
  const b = LIMITS.find((x) => x >= need)
  return b && !phoneShort.value ? b : null
})
const leftAfter = computed(() => (ask.value?.room.free != null ? Math.max(0, ask.value.room.free - ask.value.est.bytes) : null))

function start() {
  const songs = props.songs
  close()
  prepareList(songs)
}
function raiseAndStart() { setLimit(raiseTo.value); start() }
function shortAndStart() { setPlayLength('v1'); start() }
</script>

<template>
  <div class="pa" data-test="prepare-all">
    <template v-if="bulk && !bulk.finished">
      <span class="pa-line" aria-live="polite">{{ t('กำลังเตรียมเสียง… {done}/{total} เพลง', { done: bulk.done, total: bulk.total }) }}</span>
      <button type="button" class="pa-btn" data-test="pa-stop" @click="stopPrepare">{{ t('หยุด') }}</button>
    </template>
    <template v-else>
      <button type="button" class="pa-btn" :disabled="!est || !est.n" data-test="pa-open" @click="open">
        <Icon name="circle-arrow-down" :size="18" /><span>{{ t('เตรียมเสียงทุกเพลง') }}</span>
      </button>
      <span v-if="bulk?.finished && bulk.full" class="pa-line">{{ t('พื้นที่ที่จำกัดไว้เต็มแล้ว') }}</span>
      <span v-else-if="est && !est.n" class="pa-line">{{ t('เตรียมไว้ครบแล้ว') }}</span>
      <span v-else-if="est" class="pa-line">{{ t('{n} เพลง · ประมาณ {size}', { n: est.n, size: fmtSize(est.bytes) }) }}</span>
    </template>
  </div>

  <Teleport to="body">
    <div v-if="ask" class="pa-scrim" @click="close" />
    <div
      v-if="ask" ref="dlg" class="pa-dlg" role="dialog" aria-modal="true" aria-labelledby="pa-h"
      data-test="pa-dialog" @keydown.esc="close"
    >
      <h2 id="pa-h">{{ t('เตรียมเสียงเพลงทั้งหมดในรายการนี้?') }}</h2>
      <p>{{ t('จะสร้างเสียงเพลงในเครื่องนี้ ({inst} · {len}) แล้วเก็บไว้ เล่นได้ทันทีแม้ไม่มีเน็ต', { inst: instName, len: lenName }) }}</p>
      <p class="pa-big">{{ t('{n} เพลง · ประมาณ {size} · ใช้เวลาประมาณ {min} นาที', { n: ask.est.n, size: fmtSize(ask.est.bytes), min: mins(ask.est.makeSec) }) }}</p>
      <p v-if="ask.room.free != null">{{ t('พื้นที่ว่างในเครื่องตอนนี้ {free} · ทำเสร็จจะเหลือประมาณ {left}', { free: fmtSize(ask.room.free), left: fmtSize(leftAfter) }) }}</p>
      <p v-if="phoneShort" class="pa-warn" data-test="pa-phone-short">{{ t('พื้นที่ในเครื่องไม่พอ') }}</p>
      <p v-else-if="overLimit" class="pa-warn" data-test="pa-over">{{ t('รายการนี้ใช้พื้นที่ประมาณ {size} เกินที่จำกัดไว้ ({limit})', { size: fmtSize(ask.est.bytes), limit: fmtSize(ask.room.limit) }) }}</p>
      <p class="pa-muted">{{ t('แนะนำให้เสียบสายชาร์จ และเปิดหน้านี้ไว้จนเสร็จ') }}</p>
      <div class="pa-btns">
        <template v-if="overLimit || phoneShort">
          <button v-if="raiseTo" type="button" class="primary" data-test="pa-raise" @click="raiseAndStart">{{ t('ขยายที่จำกัดเป็น {limit}', { limit: fmtSize(raiseTo) }) }}</button>
          <button v-if="ask.v1 && ask.v1.n" type="button" data-test="pa-short" @click="shortAndStart">{{ t('เตรียมแค่ท่อน 1 + ท่อนรับ (ประมาณ {size})', { size: fmtSize(ask.v1.bytes) }) }}</button>
        </template>
        <button v-else type="button" class="primary" data-test="pa-start" @click="start">{{ t('เริ่มเตรียมเสียง') }}</button>
        <button type="button" data-test="pa-cancel" @click="close">{{ t('ยกเลิก') }}</button>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.pa { display: flex; flex-wrap: wrap; align-items: center; gap: 4px var(--sp-2); margin: 0 0 var(--sp-2); }
.pa-btn {
  display: inline-flex; align-items: center; gap: 6px; min-height: var(--touch-min); padding: 0 14px;
  font: inherit; font-size: var(--fs-sm, 15px); color: var(--ink); background: var(--bg, #fff);
  border: 1px solid var(--line); border-radius: 22px; cursor: pointer;
}
.pa-btn:disabled { opacity: 0.55; cursor: default; }
.pa-line { color: var(--muted); font-size: var(--fs-sm, 14px); }
.pa-scrim { position: fixed; inset: 0; z-index: 70; background: rgba(0, 0, 0, 0.38); }
.pa-dlg {
  position: fixed; z-index: 71; left: 50%; top: 50%; transform: translate(-50%, -50%);
  width: min(92vw, 440px); max-height: 90vh; overflow: auto;
  background: var(--bg, #fff); border-radius: 16px; padding: 20px; box-shadow: 0 10px 40px rgba(0, 0, 0, 0.25);
}
.pa-dlg h2 { margin: 0 0 10px; font-size: 1.15rem; }
.pa-dlg p { margin: 0 0 8px; line-height: 1.55; }
.pa-big { font-weight: 600; }
.pa-warn { color: #b3261e; font-weight: 600; }
.pa-muted { color: var(--muted); font-size: var(--fs-sm, 14px); }
.pa-btns { display: flex; flex-direction: column; gap: 8px; margin-top: 14px; }
.pa-btns button {
  min-height: 48px; padding: 8px 16px; font: inherit; border-radius: 24px; cursor: pointer;
  border: 1px solid var(--line); background: var(--bg, #fff); color: var(--ink);
}
.pa-btns button.primary { background: var(--brand); border-color: var(--brand); color: #fff; }
</style>
