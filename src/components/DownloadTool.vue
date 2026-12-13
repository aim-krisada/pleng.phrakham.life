<script setup>
import { ref, computed } from 'vue'
import { currentSong, soundMode } from '../store.js'
import { downloadSong } from '../lib/jsonIO.js'
import { songBasename } from '../lib/songName.js'
import { t } from '../lib/i18n.js'

// Top-right navbar download tool (like phrakham.life2's) — shown only while a
// song is open in the viewer.
const open = ref(false)

// MP3 export state. Encoding a whole song can take several seconds, so — per de-facto
// long-task UX — we (1) show an up-front estimate (length + size) so the wait has an
// expectation, (2) report staged, near-real-time progress with a bar + ETA so nobody
// thinks it hung and hits refresh, and (3) surface a plain-Thai reason on failure.
const mp3Stage = ref('') // '' | 'render' | 'encode' | 'done'
const mp3Pct = ref(0) // 0–100, meaningful during 'encode'
const mp3Est = ref(null) // { seconds, bytes } computed before the slow work starts
const mp3Eta = ref(null) // seconds remaining during 'encode' (null until we can estimate)
const mp3Error = ref('')
const mp3Busy = computed(() => mp3Stage.value !== '')

function fmtDur(s) {
  s = Math.max(0, Math.round(s))
  const m = Math.floor(s / 60)
  const sec = s % 60
  return m ? t('{m} นาที {s} วิ', { m, s: sec }) : t('{s} วิ', { s: sec })
}
function fmtSize(bytes) {
  return bytes >= 1024 * 1024
    ? (bytes / 1024 / 1024).toFixed(1) + ' MB'
    : Math.round(bytes / 1024) + ' KB'
}

// Build the melody MP3 in the browser and trigger a download. audioExport (and the
// lamejs encoder it pulls in) is imported on demand so it stays out of the initial
// bundle — the cost is paid only when someone actually downloads audio.
async function downloadMp3() {
  if (mp3Busy.value || !currentSong.value) return
  mp3Error.value = ''
  mp3Eta.value = null
  mp3Pct.value = 0
  const content = currentSong.value.content
  try {
    const { songToMp3Blob, mp3Filename, estimateMp3 } = await import('../lib/audioExport.js')
    mp3Est.value = estimateMp3(content) // up-front "≈ length · ~size"
    mp3Stage.value = 'render'
    let encodeStart = 0
    const { blob } = await songToMp3Blob(content, {
      voices: soundMode.value, // B104: match the chosen sound mode (melody / chords / both)
      onProgress: ({ stage, fraction }) => {
        mp3Stage.value = stage
        if (stage === 'encode') {
          mp3Pct.value = Math.round(fraction * 100)
          if (!encodeStart) encodeStart = performance.now()
          else if (fraction > 0.02) {
            const elapsed = (performance.now() - encodeStart) / 1000
            mp3Eta.value = (elapsed * (1 - fraction)) / fraction
          }
        }
      },
    })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = mp3Filename(currentSong.value)
    a.click()
    URL.revokeObjectURL(url)
    open.value = false
  } catch (e) {
    mp3Error.value = e?.message || 'สร้างไฟล์เสียงไม่สำเร็จ'
  } finally {
    mp3Stage.value = ''
    mp3Eta.value = null
  }
}

// Save-as-PDF: the browser's print dialog suggests document.title as the filename,
// so set it to the shared song basename first (same name the JSON download uses),
// then restore the site title once the dialog is done.
function printPdf() {
  open.value = false
  const prev = document.title
  document.title = songBasename(currentSong.value)
  const restore = () => {
    document.title = prev
    window.removeEventListener('afterprint', restore)
  }
  window.addEventListener('afterprint', restore)
  window.print()
}

function downloadJson() {
  open.value = false
  downloadSong(currentSong.value)
}
</script>

<template>
  <div v-if="currentSong" class="pk-tool no-print">
    <button
      class="pk-tool-btn"
      :aria-expanded="open"
      :aria-label="t('ดาวน์โหลดเพลงนี้')"
      @click="open = !open"
      @keydown.esc="open = false"
    >
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
        <polyline points="7 10 12 15 17 10" />
        <line x1="12" y1="15" x2="12" y2="3" />
      </svg>
    </button>
    <div v-if="open" class="pk-tool-menu" role="menu">
      <button role="menuitem" @click="printPdf">🖨️ {{ t('พิมพ์ / บันทึกเป็น PDF (A4)') }}</button>
      <button role="menuitem" @click="downloadJson">⬇️ {{ t('ดาวน์โหลดข้อมูลเพลง (JSON)') }}</button>
      <button role="menuitem" :disabled="mp3Busy" @click="downloadMp3">
        <template v-if="!mp3Busy">⬇️ {{ t('ดาวน์โหลดเสียง (MP3)') }}</template>
        <template v-else-if="mp3Stage === 'encode'">⏳ {{ t('กำลังบีบอัด MP3 · {pct}%', { pct: mp3Pct }) }}</template>
        <template v-else>⏳ {{ t('กำลังเตรียมเสียง…') }}</template>
      </button>
      <!-- staged progress: up-front estimate → determinate bar + ETA while encoding -->
      <div v-if="mp3Busy" class="pk-mp3-prog" role="status" aria-live="polite">
        <p v-if="mp3Est" class="pk-mp3-est">
          {{ t('ไฟล์เสียง ~{size} · ยาว {dur}', { size: fmtSize(mp3Est.bytes), dur: fmtDur(mp3Est.seconds) }) }}
        </p>
        <progress
          v-if="mp3Stage === 'encode'"
          :value="mp3Pct"
          max="100"
          :aria-label="t('บีบอัด MP3 {pct}%', { pct: mp3Pct })"
        ></progress>
        <progress v-else :aria-label="t('กำลังเรนเดอร์เสียง')"></progress>
        <p class="pk-mp3-step">
          <template v-if="mp3Stage === 'encode'">
            <template v-if="mp3Eta != null">{{ t('บีบอัด MP3 · {pct}% · เหลือ ~{eta}', { pct: mp3Pct, eta: fmtDur(mp3Eta) }) }}</template>
            <template v-else>{{ t('บีบอัด MP3 · {pct}%', { pct: mp3Pct }) }}</template>
          </template>
          <template v-else>{{ t('กำลังเรนเดอร์เสียง…') }}</template>
        </p>
      </div>
      <p v-if="mp3Error" class="pk-tool-err" role="alert">{{ t(mp3Error) }}</p>
    </div>
  </div>
</template>

<style scoped>
/* Base look lives in styles.css (.pk-tool*, shared with the navbar). Scoped here:
   responsive polish only — no styles.css edits (S4). */
/* menu items are tap targets → meet the 44 floor (global padding gives ~40) */
.pk-tool-menu button {
  min-height: var(--touch-min);
  display: flex;
  align-items: center;
}
/* never let the right-anchored dropdown exceed a narrow viewport (it opens from the
   top-right tool button, so cap its width and let long labels wrap instead of overflow) */
.pk-tool-menu {
  max-width: calc(100vw - var(--sp-4));
}
/* MP3 export: dim the item while encoding; show any failure reason below the menu */
.pk-tool-menu button[disabled] {
  opacity: 0.6;
  cursor: progress;
}
/* staged progress block under the MP3 item — estimate line, bar, step + ETA */
.pk-mp3-prog {
  padding: var(--sp-1) var(--sp-2);
  max-width: 15rem;
}
.pk-mp3-prog progress {
  width: 100%;
  height: 0.5rem;
  display: block;
}
.pk-mp3-est {
  margin: 0 0 var(--sp-1);
  font-size: 0.85em;
  opacity: 0.75;
}
.pk-mp3-step {
  margin: var(--sp-1) 0 0;
  font-size: 0.8em;
  opacity: 0.9;
}
.pk-tool-err {
  margin: var(--sp-1) var(--sp-2) 0;
  color: var(--danger, #c0392b);
  font-size: 0.85em;
  max-width: 15rem;
}
</style>
