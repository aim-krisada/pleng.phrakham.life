<script setup>
// หน้า "เก็บไว้ในเครื่อง" (พี่เอม 13 ธ.ค. 2569: "ควรมีอีกหน้านึงสำหรับจัดการ … ถ้าเครื่อง storage ไม่เยอะ เครื่องไม่แรง
// ควรมีสิทธิ์จัดการได้" · แบบที่ปรึกษา G + N แล้วพี่เอมอนุมัติ). What this site keeps on the phone, in plain words:
//   · how much it uses, made of what (one bar), and whether the phone may clear it by itself
//   · เสียงเพลงที่เตรียมไว้ — per instrument → its list (remove one, or all with a confirm saying the space freed)
//   · เตรียมเพลงล่วงหน้า (all / next / none) · เก็บไว้ไม่เกิน (100 MB / 300 MB / 1 GB)
//   · เสียงเครื่องดนตรี · เนื้อเพลงและโน้ต — needed for playing / opening songs without the internet, so shown
//     with their size but not removable (the site would fetch them straight back to stay ready offline)
// A future pack (e.g. the Bible) gets a section like these when it exists — no empty placeholder now.
// /storage/:inst = the list of one instrument's kept songs.
import { ref, computed, onMounted, nextTick } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import Icon from '../components/Icon.vue'
import {
  stored, storedBytes, byInstrument, limitBytes, LIMITS, setLimit, removeStored, keysOfInstrument, reconcile, fmtSize,
} from '../lib/favAudioStore.js'
import { aheadMode, setAheadMode, aheadPaused, lowSpec, keyFor, current, active } from '../lib/favQueue.js'
import { INSTRUMENT_OPTS } from '../lib/soundOptions.js'
import { leadInstrument } from '../store.js'
import { offlineStatus, shortDate } from '../lib/offlineReady.js'

const route = useRoute()
const router = useRouter()
const inst = computed(() => route.params.inst || '')
const instOpts = INSTRUMENT_OPTS.filter((o) => !o.disabled)
const instName = (v) => { const o = instOpts.find((x) => x.value === v) || { label: v, short: v }; return `${o.label.split(' ')[0]} ${o.short}` }


// ---- what the phone says ----
const usage = ref(0)
const quota = ref(0)
const idb = ref(null)
const persisted = ref(null)
const samples = ref({}) // inst → bytes
async function measure() {
  try {
    const st = navigator.storage
    if (st?.estimate) {
      const e = await st.estimate()
      usage.value = e.usage || 0
      quota.value = e.quota || 0
      idb.value = e.usageDetails?.indexedDB ?? null
    }
    if (st?.persisted) persisted.value = await st.persisted()
  } catch { /* nothing to show */ }
  try {
    if (typeof caches === 'undefined') return
    const out = {}
    for (const name of await caches.keys()) {
      if (!name.startsWith('pleng-samples')) continue
      const c = await caches.open(name)
      for (const r of await c.keys()) {
        const k = /\/splendid-grand\//.test(r.url) ? 'grand' : /\/nylon\//.test(r.url) ? 'nylon' : 'other'
        const res = await c.match(r)
        out[k] = (out[k] || 0) + (res ? (await res.blob()).size : 0)
      }
    }
    samples.value = out
  } catch { /* ignore */ }
}
onMounted(async () => { await reconcile(); measure() })

const samplesBytes = computed(() => Object.values(samples.value).reduce((a, b) => a + b, 0))
const total = computed(() => Math.max(usage.value, storedBytes.value + samplesBytes.value))
const restBytes = computed(() => Math.max(0, total.value - storedBytes.value - samplesBytes.value))
const pct = (b) => (total.value > 0 ? `${Math.max(b > 0 ? 1 : 0, (b / total.value) * 100)}%` : '0%')
const freeBytes = computed(() => Math.max(0, quota.value - usage.value))

// ---- settings ----
const AHEAD = [
  { v: 'all', t: 'ทุกเพลง' }, // short: three fit on one line at 360 px
  { v: 'next', t: 'เพลงถัดไป' },
  { v: 'off', t: 'ไม่เตรียม' },
]
const weak = lowSpec()
const protect = () => (active.value && current.value ? [keyFor(current.value)] : [])

// ---- confirm before anything is removed in bulk ----
const ask = ref(null) // { title, text, ok, run }
const dlg = ref(null)
let opener = null
function confirm(o, e) {
  opener = e?.currentTarget || null
  ask.value = o
  nextTick(() => dlg.value?.querySelector('[data-test="dlg-cancel"]')?.focus())
}
function closeAsk() { ask.value = null; nextTick(() => opener?.focus?.()) }
async function runAsk() { const a = ask.value; ask.value = null; await a.run() }

// how many songs a smaller limit would drop (the ones not played for the longest time)
function droppedBy(bytes) {
  let t = storedBytes.value
  let n = 0
  for (const e of Object.values(stored.value).sort((a, b) => (a.at || 0) - (b.at || 0))) {
    if (t <= bytes) break
    t -= e.size || 0; n++
  }
  return n
}
function chooseLimit(b, e) {
  const n = droppedBy(b)
  if (!n) return setLimit(b, protect())
  confirm({
    title: `เก็บไว้ไม่เกิน ${fmtSize(b)}?`,
    text: `ต้องลบเสียงเพลงที่ไม่ได้ฟังนานที่สุด ${n} เพลง · ฟังครั้งหน้าจะเตรียมให้ใหม่เอง`,
    ok: 'ลบ',
    run: () => setLimit(b, protect()),
  }, e)
}

// ---- one instrument's list ----
const items = computed(() => Object.entries(stored.value)
  .filter(([, e]) => e.inst === inst.value)
  .map(([k, e]) => ({ k, ...e }))
  .sort((a, b) => (b.at || 0) - (a.at || 0)))
const instBytes = computed(() => items.value.reduce((a, e) => a + (e.size || 0), 0))
function ago(at) {
  if (!at) return ''
  const day = (t) => Math.floor((t - new Date(t).getTimezoneOffset() * 60000) / 86400000)
  const d = day(Date.now()) - day(at)
  return d <= 0 ? 'ฟังล่าสุด วันนี้' : d === 1 ? 'ฟังล่าสุด เมื่อวาน' : `ฟังล่าสุด ${d} วันก่อน`
}
const live = ref('') // said to a screen reader after a remove
function removeOne(e) {
  removeStored([e.k])
  live.value = `ลบเสียงเพลง ${e.title || ''} แล้ว`
}
function removeAll(ev) {
  const n = items.value.length
  confirm({
    title: `ลบเสียง${instOpts.find((o) => o.value === inst.value)?.short || ''}ทั้ง ${n} เพลง?`,
    text: `ได้ที่ในเครื่องคืน ${fmtSize(instBytes.value)} · เนื้อเพลงและโน้ตยังอยู่ครบ · ฟังครั้งหน้าจะเตรียมเสียงใหม่ให้เอง`,
    ok: 'ลบ',
    run: async () => { await removeStored(keysOfInstrument(inst.value)); router.replace('/storage') },
  }, ev)
}
</script>

<template>
  <div class="reading-page st-page">
    <!-- ======== one instrument ======== -->
    <template v-if="inst">
      <router-link to="/storage" class="st-back"><Icon name="arrow-left" :size="18" />เก็บไว้ในเครื่อง</router-link>
      <h1 class="st-h1">เสียงเพลง · {{ instOpts.find((o) => o.value === inst)?.short || inst }}</h1>
      <p v-if="!items.length" class="st-muted" data-test="st-empty">ยังไม่มีเพลงที่เตรียมไว้</p>
      <ul v-else class="st-list" data-test="st-items">
        <li v-for="e in items" :key="e.k" class="st-li">
          <span class="st-t">{{ [e.number, e.title].filter((x) => x !== '' && x != null).join(' ') || 'เพลงที่เก็บไว้' }}<small v-if="ago(e.at)">{{ ago(e.at) }}</small></span>
          <span class="st-sz">{{ fmtSize(e.size) }}</span>
          <button type="button" class="st-icon" :aria-label="`ลบเสียงเพลง ${e.title || ''}`" data-test="st-remove" @click="removeOne(e)"><Icon name="minus-circle" :size="22" /></button>
        </li>
      </ul>
      <button v-if="items.length" type="button" class="st-danger" data-test="st-remove-all" @click="removeAll">
        ลบเสียง{{ instOpts.find((o) => o.value === inst)?.short }}ทั้งหมด (ได้ที่คืน {{ fmtSize(instBytes) }})
      </button>
      <p class="sr-only" aria-live="polite">{{ live }}</p>
    </template>

    <!-- ======== overview ======== -->
    <template v-else>
      <h1 class="st-h1">เก็บไว้ในเครื่อง</h1>
      <section class="st-card" data-test="st-summary">
        <div class="st-big">ใช้ที่ในเครื่อง {{ fmtSize(total) }}</div>
        <div class="st-meter" aria-hidden="true">
          <i :style="{ width: pct(restBytes), background: '#c9b79c' }" />
          <i :style="{ width: pct(samplesBytes), background: '#d9a066' }" />
          <i :style="{ width: pct(storedBytes), background: 'var(--brand)' }" />
        </div>
        <div class="st-legend">
          <span><b style="background:#c9b79c" />ตัวเว็บ เนื้อเพลงและโน้ต</span>
          <span><b style="background:#d9a066" />เสียงเครื่องดนตรี</span>
          <span><b style="background:var(--brand)" />เสียงเพลง</span>
        </div>
        <p v-if="persisted === true" class="st-ok">✓ เครื่องจะไม่ลบของเหล่านี้เอง<template v-if="freeBytes"> · ยังใช้ได้อีก {{ fmtSize(freeBytes) }}</template></p>
        <p v-else class="st-muted">ถ้าที่ในเครื่องเหลือน้อย เครื่องอาจลบของเหล่านี้เอง · ติดตั้งเป็นแอปจะช่วยกันไว้<template v-if="freeBytes"> · ยังใช้ได้อีก {{ fmtSize(freeBytes) }}</template></p>
      </section>

      <section class="st-sec">
        <h2>เสียงเพลงที่เตรียมไว้</h2>
        <router-link v-for="o in instOpts" :key="o.value" :to="`/storage/${o.value}`" class="st-li st-row" :data-test="`st-inst-${o.value}`">
          <span class="st-t">{{ instName(o.value) }}<small>{{ byInstrument[o.value]?.count || 0 }} เพลง</small></span>
          <span class="st-sz">{{ fmtSize(byInstrument[o.value]?.bytes || 0) }}</span>
          <Icon name="chevron-down" :size="18" class="st-chev" />
        </router-link>

        <fieldset class="st-field">
          <legend>เตรียมเพลงล่วงหน้า</legend>
          <div class="st-seg" data-test="st-ahead">
            <label v-for="a in AHEAD" :key="a.v" :class="{ on: aheadMode === a.v }">
              <input type="radio" name="st-ahead" :value="a.v" :checked="aheadMode === a.v" @change="setAheadMode(a.v)" />{{ a.t }}
            </label>
          </div>
        </fieldset>
        <fieldset class="st-field">
          <legend>เก็บไว้ไม่เกิน</legend>
          <div class="st-seg" data-test="st-limit">
            <label v-for="b in LIMITS" :key="b" :class="{ on: limitBytes === b }">
              <input type="radio" name="st-limit" :value="b" :checked="limitBytes === b" @click.prevent="limitBytes !== b && chooseLimit(b, $event)" />{{ fmtSize(b) }}
            </label>
          </div>
        </fieldset>
        <p class="st-hint">
          ทุกเพลง = ทุกเพลงที่ติ๊กไว้ในรายการ · เต็มแล้วจะลบเพลงที่ไม่ได้ฟังนานที่สุดออกเอง · หยุดเตรียมเองเมื่อแบตเหลือน้อยและไม่ได้ชาร์จ หรือเปิดโหมดประหยัดเน็ต
          <template v-if="weak"><br>เครื่องนี้หน่วยความจำน้อย จะเตรียมแค่เพลงถัดไป</template>
          <template v-if="aheadPaused"><br><b data-test="st-paused">ตอนนี้หยุดเตรียมไว้ก่อน เพราะ{{ aheadPaused }}</b></template>
        </p>
      </section>

      <section class="st-sec">
        <h2>เสียงเครื่องดนตรี</h2>
        <div v-for="o in instOpts" :key="o.value" class="st-li">
          <span class="st-t">{{ instName(o.value) }}<small v-if="o.value === leadInstrument">ใช้อยู่</small></span>
          <span class="st-sz">{{ samples[o.value] ? fmtSize(samples[o.value]) : '–' }}</span>
        </div>
        <p class="st-hint">จำเป็น ใช้เล่นเพลงตอนไม่มีเน็ต</p>
      </section>

      <section class="st-sec">
        <h2>เนื้อเพลงและโน้ต</h2>
        <div class="st-li">
          <span class="st-t">{{ offlineStatus.count ? `${offlineStatus.count.toLocaleString('th-TH')} เพลง` : 'รายการเพลง' }}<small v-if="offlineStatus.at">บันทึกล่าสุด {{ shortDate(offlineStatus.at) }}</small></span>
          <span class="st-sz">{{ idb != null ? fmtSize(idb) : '' }}</span>
        </div>
        <p class="st-hint">จำเป็น ใช้เปิดเพลงตอนไม่มีเน็ต</p>
      </section>
    </template>

    <Teleport to="body">
      <div v-if="ask" class="st-scrim" @click="closeAsk" />
      <div v-if="ask" ref="dlg" class="st-dlg" role="alertdialog" aria-modal="true" aria-labelledby="st-dlg-h" aria-describedby="st-dlg-p" data-test="st-dialog" @keydown.esc="closeAsk">
        <h2 id="st-dlg-h">{{ ask.title }}</h2>
        <p id="st-dlg-p">{{ ask.text }}</p>
        <div class="st-btns">
          <button type="button" data-test="dlg-cancel" @click="closeAsk">ไม่ลบ</button>
          <button type="button" class="red" data-test="dlg-ok" @click="runAsk">{{ ask.ok }}</button>
        </div>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.st-page { padding-bottom: var(--sp-8); }
.st-h1 { color: var(--brand); font-size: 1.4rem; margin: var(--sp-2) 0 var(--sp-3); }
.st-back { display: inline-flex; align-items: center; gap: 4px; color: var(--brand); text-decoration: none; min-height: 44px; }
.st-card { background: var(--cream); border: 1px solid var(--line); border-radius: 14px; padding: 14px; }
.st-big { font-size: 1.1rem; font-weight: 700; }
.st-meter { display: flex; height: 10px; border-radius: 5px; overflow: hidden; background: #eee5d8; margin: 10px 0 6px; }
.st-meter i { display: block; height: 10px; }
.st-legend { display: flex; flex-wrap: wrap; gap: 4px 12px; font-size: var(--fs-sm, 14px); color: var(--muted); }
.st-legend b { display: inline-block; width: 10px; height: 10px; border-radius: 2px; margin-right: 4px; vertical-align: -1px; }
.st-ok { color: #2e7d32; font-size: var(--fs-sm, 14px); margin: 8px 0 0; }
.st-muted { color: var(--muted); font-size: var(--fs-sm, 14px); margin: 8px 0 0; }
.st-sec { margin-top: var(--sp-6); }
.st-sec h2 { font-size: 1.05rem; margin: 0 0 4px; }
.st-list { list-style: none; margin: 0; padding: 0; }
.st-li { display: flex; align-items: center; gap: 10px; min-height: 56px; padding: 6px 2px; border-bottom: 1px solid var(--line); color: var(--ink); text-decoration: none; }
.st-t { flex: 1; min-width: 0; display: flex; flex-direction: column; }
.st-t small { color: var(--muted); font-size: var(--fs-sm, 14px); }
.st-sz { color: var(--muted); font-size: var(--fs-sm, 14px); white-space: nowrap; }
.st-chev { transform: rotate(-90deg); color: var(--muted); }
.st-icon { width: 44px; height: 44px; display: inline-flex; align-items: center; justify-content: center; background: none; border: none; border-radius: 50%; color: var(--red); cursor: pointer; }
.st-field { border: none; margin: var(--sp-4) 0 0; padding: 0; }
.st-field legend { padding: 0; margin-bottom: 6px; }
.st-seg { display: flex; border: 1px solid var(--line); border-radius: 20px; overflow: hidden; }
.st-seg label { flex: 1; display: flex; align-items: center; justify-content: center; min-height: 44px; padding: 0 4px; text-align: center; font-size: var(--fs-sm, 14px); border-right: 1px solid var(--line); cursor: pointer; }
.st-seg label:last-child { border-right: none; }
.st-seg label.on { background: color-mix(in srgb, var(--brand) 14%, transparent); color: var(--brand); font-weight: 700; }
.st-seg label:focus-within { outline: 2px solid var(--brand); outline-offset: -2px; }
.st-seg input { position: absolute; opacity: 0; width: 1px; height: 1px; }
.st-hint { color: var(--muted); font-size: var(--fs-sm, 14px); line-height: 1.55; margin: 8px 2px 0; }
.st-hint b { color: var(--ink); font-weight: 600; }
.st-danger { margin-top: var(--sp-4); min-height: 44px; padding: 0 16px; font: inherit; color: var(--red); background: none; border: 1px solid var(--line); border-radius: 22px; cursor: pointer; }
.st-scrim { position: fixed; inset: 0; z-index: 70; background: rgba(0, 0, 0, 0.38); }
.st-dlg { position: fixed; z-index: 71; left: 50%; top: 50%; transform: translate(-50%, -50%); width: min(340px, calc(100% - 40px)); background: var(--bg, #fff); border-radius: 20px; padding: 20px; }
.st-dlg h2 { margin: 0 0 8px; font-size: 1.1rem; }
.st-dlg p { margin: 0 0 18px; line-height: 1.55; }
.st-btns { display: flex; justify-content: flex-end; gap: 8px; }
.st-btns button { min-height: 44px; padding: 0 18px; font: inherit; border-radius: 22px; border: none; background: none; color: var(--brand); cursor: pointer; }
.st-btns .red { background: var(--red); color: #fff; }
.sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); }
</style>
