<script setup>
// แถบเล่นเพลงที่ชอบ ล่างจอ — ที่เดียวที่มีปุ่มเล่น (พี่เอม 13 ธ.ค. 2569 "ให้ play bar อยู่ข้างล่าง เอาปุ่ม play
// ข้างบนออก เอาชัฟเฟิลมารวมข้างล่างหมด"). Laid out like a music app's player:
//   row 1  title · "เพลง 1/5 · กำลังเตรียมเพลง 45%"                        ✕ (while a list is loaded)
//   row 2              ⇄ shuffle   ⏮   ▶   ⏭   🔁 repeat   (centred)
// On the เพลงที่ชอบ page it is there before anything plays (lib/favQueue.js `launcher`): row 1 then says
// how many songs are ticked, ▶ starts them. Elsewhere it shows only while a list is loaded. Not on a song
// page: that page has its own play bar (the lock screen controls still work there).
import { computed, watch, onBeforeUnmount } from 'vue'
import { useRouter } from 'vue-router'
import Icon from './Icon.vue'
import {
  active, current, index, queue, status, position, duration, errorText, prepPct, launcher,
  repeatMode, REPEAT_LABEL, cycleRepeat, shuffleOn, toggleShuffle, togglePause, next, prev, stop,
} from '../lib/favQueue.js'

const props = defineProps({ hidden: { type: Boolean, default: false } })
const router = useRouter()
const idle = computed(() => !active.value)
const show = computed(() => !props.hidden && (active.value || !!launcher.value))
// while a song is being made the line fills with how far that has got, then with how far the song has played
const pct = computed(() => (idle.value ? 0 : status.value === 'preparing' ? prepPct.value : duration.value > 0 ? Math.min(100, (position.value / duration.value) * 100) : 0))
// before playing there is no song title: one line only, and no repeat of the page's own heading / count
const title = computed(() => (idle.value ? '' : [current.value?.number, current.value?.title_th].filter((x) => x != null && x !== '').join(' ')))
const sub = computed(() => {
  if (idle.value) {
    const l = launcher.value
    return l?.picked ? `เลือกไว้ ${l.picked} เพลง` : 'ติ๊กเพลงที่อยากเล่น'
  }
  let t = `เพลง ${index.value + 1}/${queue.value.length}`
  if (status.value === 'preparing') t += ` · กำลังเตรียมเพลง ${prepPct.value}%`
  if (errorText.value) t += ` · ${errorText.value}`
  return t
})
const playingNow = computed(() => status.value === 'playing')
const mainLabel = computed(() => (idle.value ? `เล่น ${launcher.value?.picked || 0} เพลง` : playingNow.value ? 'หยุดชั่วคราว' : 'เล่นต่อ'))
const mainDisabled = computed(() => (idle.value ? !launcher.value?.picked : status.value === 'preparing'))
function onMain() { if (idle.value) launcher.value?.play(); else togglePause() }

const H = 108
watch(show, (v) => document.documentElement.style.setProperty('--fq-mini-h', v ? H + 'px' : '0px'), { immediate: true })
onBeforeUnmount(() => document.documentElement.style.setProperty('--fq-mini-h', '0px'))

function openSong() { if (!idle.value && current.value) router.push(`/song/${current.value.id}`) }
</script>

<template>
  <div v-if="show" class="fq-spacer" aria-hidden="true" />
  <div v-if="show" class="fq-mini" :class="{ prep: status === 'preparing' }" role="region" aria-label="ตัวเล่นเพลงที่ชอบ" data-test="fq-mini">
    <div class="fq-prog" aria-hidden="true"><div :style="{ width: pct + '%' }" /></div>
    <div class="fq-top">
      <button type="button" class="fq-info" :disabled="idle" :title="idle ? '' : `เปิดเพลง ${title}`" @click="openSong">
        <span v-if="title" class="fq-title">{{ title }}</span>
        <span class="fq-sub" data-test="fq-sub">{{ sub }}</span>
      </button>
      <button v-if="!idle" type="button" class="fq-btn" aria-label="ปิดตัวเล่น" data-test="fq-close" @click="stop"><Icon name="x" :size="20" /></button>
    </div>
    <div class="fq-ctrls">
      <button
        type="button" class="fq-btn fq-mode" :class="{ on: shuffleOn }" :aria-pressed="shuffleOn"
        aria-label="สลับลำดับเพลง" :title="shuffleOn ? 'สลับลำดับ: เปิด' : 'สลับลำดับ: ปิด'" data-test="fq-shuffle" @click="toggleShuffle"
      ><Icon name="shuffle" :size="22" /></button>
      <button type="button" class="fq-btn" :disabled="idle" aria-label="เพลงก่อนหน้า" data-test="fq-prev" @click="prev"><Icon name="skip-back" :size="22" class="solid" /></button>
      <button type="button" class="fq-btn fq-main" :aria-label="mainLabel" :disabled="mainDisabled" data-test="fq-toggle" @click="onMain">
        <Icon :name="!idle && (playingNow || status === 'preparing') ? 'pause' : 'play-c'" :size="24" class="solid" />
      </button>
      <button type="button" class="fq-btn" :disabled="idle" aria-label="เพลงถัดไป" data-test="fq-next" @click="next"><Icon name="skip-forward" :size="22" class="solid" /></button>
      <button
        type="button" class="fq-btn fq-mode" :class="{ on: repeatMode !== 'off' }" :aria-label="`โหมดวน: ${REPEAT_LABEL[repeatMode]} (กดเพื่อเปลี่ยน)`"
        :title="REPEAT_LABEL[repeatMode]" data-test="fq-repeat" @click="cycleRepeat"
      ><Icon :name="repeatMode === 'one' ? 'repeat-1' : 'repeat'" :size="22" /></button>
    </div>
  </div>
</template>

<style scoped>
.fq-spacer { height: 108px; }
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
.fq-info:disabled { cursor: default; color: var(--ink); }
.fq-title { font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; line-height: 1.3; }
.fq-sub { font-size: var(--fs-sm); color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; line-height: 1.3; }
/* ปุ่มเรียงกลางจอ ระยะเท่ากัน แบบตัวเล่นของแอปเพลง */
.fq-ctrls { display: flex; align-items: center; justify-content: center; gap: 14px; max-width: var(--container); margin: 0 auto; padding: 0 8px 6px; }
.fq-btn {
  flex: 0 0 auto; width: 44px; height: 44px; padding: 0;
  display: inline-flex; align-items: center; justify-content: center;
  background: none; border: none; border-radius: 50%; color: var(--ink); cursor: pointer;
}
.fq-btn :deep(.solid) { fill: currentColor; }
.fq-btn.fq-main { width: 52px; height: 52px; background: var(--brand); color: #fff; }
/* โหมดปิด = ไอคอนจาง · เปิด = สีหลัก + จุดใต้ไอคอน (แบบแอปเพลงทั่วไป) — ชื่อโหมดเต็มอยู่ในป้ายของปุ่ม */
.fq-btn.fq-mode { position: relative; color: var(--muted); }
.fq-btn.fq-mode.on { color: var(--brand); }
.fq-btn.fq-mode.on::after { content: ''; position: absolute; bottom: 4px; left: 50%; width: 4px; height: 4px; margin-left: -2px; border-radius: 50%; background: currentColor; }
.fq-btn:disabled { opacity: 0.4; cursor: default; }
.fq-btn.fq-main:disabled { opacity: 0.5; }
@media print { .fq-mini, .fq-spacer { display: none; } }
</style>
