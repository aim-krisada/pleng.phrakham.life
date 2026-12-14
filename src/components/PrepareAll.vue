<script setup>
// เตรียมเสียงทุกเพลงในรายการ ทีเดียว (พี่เอม 13 ธ.ค. 2569 "คนใช้บ่นว่ากว่าจะเริ่มเพลงใหม่มานาน")
// อยู่ในแถบเล่นล่างจอ ข้างปุ่มเลือกเครื่องดนตรี (พี่เอม 14 ธ.ค. 2569 "ควรมาอยู่ข้าง ๆ เปียโน แล้วควรเลือกได้ว่าจะเอา
// เปียโนหรือกีตาร์หรือทั้งสอง") · แบบจาก N + G: กดแล้วถามก่อนเริ่ม เลือกเครื่องดนตรี บอกจำนวนเพลง ขนาด เวลา
// พื้นที่ว่างตอนนี้ และที่จะเหลือ ให้คนใช้ตัดสินใจเอง · เกินที่จำกัดไว้ ⇒ เสนอขยายที่จำกัด หรือเตรียมแค่ท่อน 1 + ท่อนรับ
// · ระหว่างเตรียม ปุ่มบอกความคืบหน้า กดแล้วหยุดได้ (เพลงที่เสร็จแล้วยังเก็บอยู่) · ความยาวตามที่เลือกไว้
import { ref, computed, watch, nextTick } from 'vue'
import Icon from './Icon.vue'
import { t } from '../lib/i18n.js'
import { estimateList, roomNow, prepareList, pendingPrepare, stopPrepare, bulk, playLength, setPlayLength, setSoundOptions } from '../lib/favQueue.js'
import { LIMITS, setLimit, fmtSize, storedBytes } from '../lib/favAudioStore.js'
import { INSTRUMENT_OPTS } from '../lib/soundOptions.js'
import { leadInstrument } from '../store.js'

const props = defineProps({
  songs: { type: Array, default: () => [] },
  soundFor: { type: Function, default: null },
  slim: { type: Boolean, default: false }, // a song is playing: the bar is tight — icon (and progress) only
})

const est = ref(null) // for the current instrument — says on the button when every song is ready
let timer = null
function refresh() {
  clearTimeout(timer)
  timer = setTimeout(async () => {
    if (props.soundFor) setSoundOptions(props.soundFor)
    est.value = await estimateList(props.songs)
  }, 300)
}
// one string, so it fires only when one of these really changes (an array here is new every time, so the
// count over every song ran again after each song prepared and held up the page — 14 ธ.ค. 2569)
watch(() => [props.songs.map((s) => s.id).join(','), playLength.value, leadInstrument.value, !!bulk.value?.finished].join('|'), refresh, { immediate: true })
const running = computed(() => !!bulk.value && !bulk.value.finished)
// the page was closed mid-way (the phone needed the memory) → carry on by itself, no tap needed
watch(() => props.songs.map((s) => s.id).join(','), () => {
  if (running.value) return
  const p = pendingPrepare()
  if (!p) return
  const want = new Set(p.ids)
  const songs = props.songs.filter((s) => want.has(String(s.id)))
  if (songs.length) prepareList(songs, p.insts)
}, { immediate: true })
const allReady = computed(() => !running.value && est.value && !est.value.n && est.value.ready > 0)

const mins = (sec) => Math.max(1, Math.round(sec / 60))
const instOpts = INSTRUMENT_OPTS.filter((o) => !o.disabled)
const instShort = (o) => `${o.label.split(' ')[0]} ${t(o.short)}` // "🎸 กีตาร์"
const lenName = computed(() => (playLength.value === 'v1' ? t('ท่อน 1 + ท่อนรับ') : t('ทั้งเพลง')))
// เปียโน · กีตาร์ · เปียโน + กีตาร์ — the one chosen now first (made first)
const instChoices = computed(() => {
  const now = instOpts.find((o) => o.value === leadInstrument.value) || instOpts[0]
  const rest = instOpts.filter((o) => o !== now)
  const out = [now, ...rest].map((o) => ({ v: o.value, label: instShort(o), insts: [o.value] }))
  if (instOpts.length > 1) out.push({ v: 'all', label: [now, ...rest].map((o) => t(o.short)).join(' + '), insts: [now.value, ...rest.map((o) => o.value)] }) // "เปียโน + กีตาร์" (N · G said เปียโนและกีตาร์ — the same, shorter, like ท่อน 1 + ท่อนรับ)
  return out
})
const pick = ref('')

// ---- the question before starting (or, while preparing, how far it has got) ----
const ask = ref(null) // { est, room, v1, insts } for the instruments picked
const open_ = ref(false)
const dlg = ref(null)
let opener = null
let askGen = 0
async function measure() {
  const my = ++askGen
  const insts = instChoices.value.find((c) => c.v === pick.value)?.insts || null
  const [e1, room] = await Promise.all([estimateList(props.songs, playLength.value, insts), roomNow()])
  const v1 = playLength.value === 'full' ? await estimateList(props.songs, 'v1', insts) : null
  if (my === askGen) ask.value = { est: e1, room, v1, insts: insts || [leadInstrument.value] }
}
async function open(e) {
  opener = e?.currentTarget || null
  if (props.soundFor) setSoundOptions(props.soundFor)
  if (!instChoices.value.some((c) => c.v === pick.value)) pick.value = instChoices.value[0].v
  ask.value = null
  open_.value = true
  if (!running.value) await measure()
  nextTick(() => dlg.value?.querySelector('input:checked, button.primary, button')?.focus())
}
watch(pick, () => { if (open_.value && !running.value) measure() })
function close() { open_.value = false; ask.value = null; nextTick(() => opener?.focus?.()) }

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
  const insts = ask.value?.insts
  close()
  prepareList(songs, insts)
}
function raiseAndStart() { setLimit(raiseTo.value); start() }
function shortAndStart() { setPlayLength('v1'); start() }
function stop() { stopPrepare(); close() }
</script>

<template>
  <button
    type="button" class="pa-chip" :class="{ slim }" aria-haspopup="dialog" :aria-expanded="open_"
    :aria-label="running ? t('กำลังเตรียมเสียง… {done}/{total} เพลง', { done: bulk.done, total: bulk.total }) : t('เตรียมเสียงทุกเพลง')"
    :disabled="!running && !songs.length" data-test="pa-open" @click="open"
  >
    <Icon :name="allReady ? 'check' : 'circle-arrow-down'" :size="18" />
    <span v-if="running" class="pa-n">{{ bulk.done }}/{{ bulk.total }}</span>
    <span v-else-if="!slim">{{ allReady ? t('พร้อมแล้ว') : t('เตรียมเสียง') }}</span>
  </button>

  <Teleport to="body">
    <div v-if="open_" class="pa-scrim" @click="close" />
    <div
      v-if="open_" ref="dlg" class="pa-dlg" role="dialog" aria-modal="true" aria-labelledby="pa-h"
      data-test="pa-dialog" @keydown.esc="close"
    >
      <template v-if="running">
        <h2 id="pa-h">{{ t('กำลังเตรียมเสียง… {done}/{total} เพลง', { done: bulk.done, total: bulk.total }) }}</h2>
        <p class="pa-muted">{{ t('ใช้เว็บต่อได้เลย ถ้าสลับไปแอพอื่น จะพักไว้ แล้วทำต่อเองเมื่อกลับมา') }}</p>
        <div class="pa-btns">
          <button type="button" data-test="pa-stop" @click="stop">{{ t('หยุด') }}</button>
          <button type="button" class="primary" data-test="pa-close" @click="close">{{ t('ปิด') }}</button>
        </div>
      </template>
      <template v-else>
        <h2 id="pa-h">{{ t('เตรียมเสียงเพลงทั้งหมดในรายการนี้?') }}</h2>
        <p>{{ t('จะสร้างเสียงเพลงในเครื่องนี้ ({len}) แล้วเก็บไว้ เล่นได้ทันทีแม้ไม่มีเน็ต', { len: lenName }) }}</p>
        <fieldset v-if="instChoices.length > 1" class="pa-inst" data-test="pa-inst">
          <legend>{{ t('เครื่องดนตรี') }}</legend>
          <label v-for="c in instChoices" :key="c.v" class="pa-opt" :data-test="`pa-inst-${c.v}`">
            <input v-model="pick" type="radio" name="pa-inst" :value="c.v" />{{ c.label }}
          </label>
        </fieldset>
        <template v-if="ask">
          <p v-if="!ask.est.n" class="pa-big" data-test="pa-ready">{{ t('เตรียมไว้ครบแล้ว') }}</p>
          <template v-else>
            <p v-if="ask.insts.length > 1" class="pa-big">{{ t('{n} เพลง · {k} เครื่องดนตรี · ประมาณ {size} · ใช้เวลาประมาณ {min} นาที', { n: ask.est.songs, k: ask.insts.length, size: fmtSize(ask.est.bytes), min: mins(ask.est.makeSec) }) }}</p>
            <p v-else class="pa-big">{{ t('{n} เพลง · ประมาณ {size} · ใช้เวลาประมาณ {min} นาที', { n: ask.est.n, size: fmtSize(ask.est.bytes), min: mins(ask.est.makeSec) }) }}</p>
            <p v-if="ask.room.free != null">{{ t('พื้นที่ว่างในเครื่องตอนนี้ {free} · ทำเสร็จจะเหลือประมาณ {left}', { free: fmtSize(ask.room.free), left: fmtSize(leftAfter) }) }}</p>
            <p v-if="phoneShort" class="pa-warn" data-test="pa-phone-short">{{ t('พื้นที่ในเครื่องไม่พอ') }}</p>
            <p v-else-if="overLimit" class="pa-warn" data-test="pa-over">{{ t('รายการนี้ใช้พื้นที่ประมาณ {size} เกินที่จำกัดไว้ ({limit})', { size: fmtSize(ask.est.bytes), limit: fmtSize(ask.room.limit) }) }}</p>
            <p class="pa-muted">{{ t('ใช้เว็บต่อได้เลย ถ้าสลับไปแอพอื่น จะพักไว้ แล้วทำต่อเองเมื่อกลับมา') }}</p>
          </template>
        </template>
        <div class="pa-btns">
          <template v-if="ask && ask.est.n">
            <template v-if="overLimit || phoneShort">
              <button v-if="raiseTo" type="button" class="primary" data-test="pa-raise" @click="raiseAndStart">{{ t('ขยายที่จำกัดเป็น {limit}', { limit: fmtSize(raiseTo) }) }}</button>
              <button v-if="ask.v1 && ask.v1.n" type="button" data-test="pa-short" @click="shortAndStart">{{ t('เตรียมแค่ท่อน 1 + ท่อนรับ (ประมาณ {size})', { size: fmtSize(ask.v1.bytes) }) }}</button>
            </template>
            <button v-else type="button" class="primary" data-test="pa-start" @click="start">{{ t('เริ่มเตรียมเสียง') }}</button>
          </template>
          <button type="button" data-test="pa-cancel" @click="close">{{ ask && !ask.est.n ? t('ปิด') : t('ยกเลิก') }}</button>
        </div>
      </template>
    </div>
  </Teleport>
</template>

<style scoped>
/* แบบเดียวกับปุ่มเลือกเครื่องดนตรีข้าง ๆ (QueueBar .fq-inst) */
.pa-chip {
  flex: 0 0 auto; min-height: 36px; min-width: 36px; margin: 4px 2px; padding: 0 10px; display: inline-flex; align-items: center; justify-content: center; gap: 4px;
  font: inherit; font-size: var(--fs-sm, 14px); color: var(--ink); background: var(--bg, #fff);
  border: 1px solid var(--line); border-radius: 18px; cursor: pointer; white-space: nowrap;
}
.pa-chip.slim { padding: 0 8px; }
.pa-chip:disabled { opacity: 0.5; cursor: default; }
.pa-n { font-variant-numeric: tabular-nums; }
.pa-inst { border: 0; margin: 4px 0 10px; padding: 0; }
.pa-inst legend { padding: 0; margin-bottom: 2px; font-weight: 600; }
.pa-opt { display: flex; align-items: center; gap: 12px; min-height: 44px; cursor: pointer; }
.pa-opt input { width: 20px; height: 20px; margin: 0; accent-color: var(--brand); }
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
