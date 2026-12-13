<script setup>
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
import { computed, watch, onBeforeUnmount } from 'vue'
import { useRouter } from 'vue-router'
import Icon from './Icon.vue'
import {
  active, current, status, position, duration, errorText, prepPct, launcher,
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
// the % next to the title only away from เพลงที่ชอบ — there it is on the song's own row
const onFavPage = computed(() => !!launcher.value)
const prepText = computed(() => {
  if (idle.value) return ''
  if (errorText.value) return ` · ${errorText.value}` // a song that could not be made (skipped) — rare, says so here
  return status.value === 'preparing' && !onFavPage.value ? ` · ${prepPct.value}%` : ''
})
const playingNow = computed(() => status.value === 'playing')
const mainLabel = computed(() => (idle.value ? `เล่น ${launcher.value?.picked || 0} เพลง` : playingNow.value ? 'หยุดชั่วคราว' : 'เล่นต่อ'))
const mainDisabled = computed(() => (idle.value ? !launcher.value?.picked : status.value === 'preparing'))
function onMain() { if (idle.value) launcher.value?.play(); else togglePause() }

const H = computed(() => (idle.value ? 62 : 110)) // measured at 360px: 60.7 · 109.7
watch([show, H], ([v, h]) => document.documentElement.style.setProperty('--fq-mini-h', v ? h + 'px' : '0px'), { immediate: true })
onBeforeUnmount(() => document.documentElement.style.setProperty('--fq-mini-h', '0px'))

function openSong() { if (!idle.value && current.value) router.push(`/song/${current.value.id}`) }
</script>

<template>
  <div v-if="show" class="fq-spacer" :style="{ height: H + 'px' }" aria-hidden="true" />
  <div v-if="show" class="fq-mini" :class="{ prep: status === 'preparing' }" :data-idle="idle || null" role="region" aria-label="ตัวเล่นเพลงที่ชอบ" data-test="fq-mini">
    <div v-if="!idle" class="fq-prog" aria-hidden="true"><div :style="{ width: pct + '%' }" /></div>
    <div v-if="!idle" class="fq-top">
      <button type="button" class="fq-info" :title="`เปิดเพลง ${title}`" data-test="fq-info" @click="openSong">
        <span class="fq-title">{{ title }}<span v-if="prepText" class="fq-prep">{{ prepText }}</span></span>
      </button>
      <button type="button" class="fq-btn" aria-label="ปิดตัวเล่น" data-test="fq-close" @click="stop"><Icon name="x" :size="20" /></button>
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
      ><Icon :name="repeatMode === 'one' ? 'repeat-1' : repeatMode === 'all' ? 'repeat-a' : 'repeat'" :size="22" /></button>
    </div>
  </div>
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
.fq-ctrls { display: flex; align-items: center; justify-content: center; gap: 14px; max-width: var(--container); margin: 0 auto; padding: 4px 8px 4px; }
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
@media print { .fq-mini, .fq-spacer { display: none; } }
</style>
