<script setup>
// แถบเล่นเพลงที่ชอบ ล่างจอ (พี่เอม 13 ธ.ค. 2569) — shows while a เพลงที่ชอบ list is playing (lib/favQueue.js),
// so the listener can move round the site and still pause / skip. Not on a song page: that page has its
// own play bar, and two players stacked at the bottom would be confusing — the lock screen / notification
// controls still work there.
import { computed, watch, onBeforeUnmount } from 'vue'
import { useRouter } from 'vue-router'
import Icon from './Icon.vue'
import { active, current, index, queue, status, position, duration, errorText, prepPct, repeatMode, REPEAT_LABEL, cycleRepeat, togglePause, next, prev, stop } from '../lib/favQueue.js'

const props = defineProps({ hidden: { type: Boolean, default: false } })
const router = useRouter()
const show = computed(() => active.value && !props.hidden)
// while a song is being made the line fills with how far that has got, then with how far the song has played
const pct = computed(() => (status.value === 'preparing' ? prepPct.value : duration.value > 0 ? Math.min(100, (position.value / duration.value) * 100) : 0))
const title = computed(() => [current.value?.number, current.value?.title_th].filter((x) => x != null && x !== '').join(' '))
const playingNow = computed(() => status.value === 'playing')

// the favorites page's own play bar sits just above this one
const H = 76
watch(show, (v) => document.documentElement.style.setProperty('--fq-mini-h', v ? H + 'px' : '0px'), { immediate: true })
onBeforeUnmount(() => document.documentElement.style.setProperty('--fq-mini-h', '0px'))

function openSong() { if (current.value) router.push(`/song/${current.value.id}`) }
</script>

<template>
  <div v-if="show" class="fq-spacer" aria-hidden="true" />
  <div v-if="show" class="fq-mini" :class="{ prep: status === 'preparing' }" role="region" aria-label="กำลังเล่นเพลงที่ชอบ" data-test="fq-mini">
    <div class="fq-prog" aria-hidden="true"><div :style="{ width: pct + '%' }" /></div>
    <div class="fq-row">
      <button type="button" class="fq-info" :title="`เปิดเพลง ${title}`" @click="openSong">
        <span class="fq-title">{{ title }}</span>
        <span class="fq-sub">
          เพลง {{ index + 1 }}/{{ queue.length }}<template v-if="status === 'preparing'"> · กำลังเตรียมเพลง {{ prepPct }}%</template>
          <template v-if="errorText"> · {{ errorText }}</template>
        </span>
      </button>
      <button type="button" class="fq-btn" aria-label="เพลงก่อนหน้า" data-test="fq-prev" @click="prev"><Icon name="skip-back" :size="20" class="solid" /></button>
      <button
        type="button" class="fq-btn fq-main" :aria-label="playingNow ? 'หยุดชั่วคราว' : 'เล่นต่อ'"
        :disabled="status === 'preparing'" data-test="fq-toggle" @click="togglePause"
      ><Icon :name="playingNow || status === 'preparing' ? 'pause' : 'play-c'" :size="20" class="solid" /></button>
      <button type="button" class="fq-btn" aria-label="เพลงถัดไป" data-test="fq-next" @click="next"><Icon name="skip-forward" :size="20" class="solid" /></button>
      <button
        type="button" class="fq-btn fq-rep" :class="{ on: repeatMode !== 'off' }" :aria-label="`โหมดวน: ${REPEAT_LABEL[repeatMode]} (กดเพื่อเปลี่ยน)`"
        :title="REPEAT_LABEL[repeatMode]" data-test="fq-mini-repeat" @click="cycleRepeat"
      ><Icon :name="repeatMode === 'one' ? 'repeat-1' : 'repeat'" :size="20" /></button>
      <button type="button" class="fq-btn" aria-label="ปิดตัวเล่น" data-test="fq-close" @click="stop"><Icon name="x" :size="20" /></button>
    </div>
  </div>
</template>

<style scoped>
.fq-spacer { height: 76px; }
.fq-mini {
  position: fixed; left: 0; right: 0; bottom: 0; z-index: 40;
  background: var(--cream); border-top: 1px solid var(--line);
  padding-bottom: env(safe-area-inset-bottom, 0px);
}
.fq-prog { height: 3px; background: var(--line); }
.fq-prog > div { height: 3px; background: var(--brand); transition: width 0.3s; }
.fq-mini.prep .fq-prog > div { background: var(--muted); }
.fq-row { display: flex; align-items: center; gap: 2px; max-width: var(--container); margin: 0 auto; padding: 4px 8px; }
.fq-info {
  flex: 1 1 auto; min-width: 0; min-height: var(--touch-min); text-align: left; font: inherit;
  background: none; border: none; color: var(--ink); cursor: pointer; padding: 2px 4px;
  display: flex; flex-direction: column; justify-content: center;
}
.fq-title { font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.fq-sub { font-size: var(--fs-sm); color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.fq-btn {
  flex: 0 0 auto; width: var(--touch-min); height: var(--touch-min); padding: 0;
  display: inline-flex; align-items: center; justify-content: center;
  background: none; border: none; border-radius: 50%; color: var(--ink); cursor: pointer;
}
.fq-btn :deep(.solid) { fill: currentColor; }
.fq-btn.fq-main { background: var(--brand); color: #fff; }
.fq-btn.on { color: var(--brand); }
/* โหมด "เล่นจบแล้วหยุด" = ปุ่มวนจาง (แบบแอปเพลงทั่วไป) — ชื่อโหมดเต็มอยู่ในป้ายของปุ่ม */
.fq-btn.fq-rep:not(.on) { color: var(--muted); }
.fq-btn:disabled { opacity: 0.6; cursor: default; }
@media print { .fq-mini, .fq-spacer { display: none; } }
</style>
