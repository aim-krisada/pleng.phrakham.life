<script setup>
// ใบ v1#158 — the ONE row of language buttons (ไทย · English · 中文) used by แผ่นเพลง, ฝึกร้อง and แก้ไข.
// Each button turns a language's line of words on or off; several can be on at once. The choice is one
// setting for all three pages and carries on to the next song (store.songLangChoice). Only languages the
// song HAS get a button, and a song in one language shows no row at all — it looks exactly as before.
// In the editor (`editor`) the row also offers "+ English" / "+ 中文" to start a language the song lacks.
import { computed } from 'vue'
import { songLangChoice, setSongLangChoice, zhScript } from '../store.js'
import { LANG_LABEL, EXTRA_LANGS, orderLangs, shownLangs, toggleLangChoice, missingLangText } from '../lib/songModel.js'
import { trackFeature } from '../lib/analytics.js'
import { t } from '../lib/i18n.js'

const props = defineProps({
  has: { type: Array, default: () => ['th'] }, // the languages this song has (songModel.songLangs)
  editor: { type: Boolean, default: false },
  // small marks under a language's name (songModel.langMarks): { en: ['ยังไม่ได้ตรวจ'] }
  marks: { type: Object, default: () => ({}) },
  // ใบ v3/pleng#190 — the song's Chinese is traditional ⇒ offer 繁 (as printed) / 简 (simplified) while 中文 is on
  zhTrad: { type: Boolean, default: false },
  // พี่เอม 7 ธ.ค. 2569: on the song page the row sits flush left, in line with the title and the words
  // (the eye starts there). The sheet view centres it over its centred paper.
  center: { type: Boolean, default: false },
})
const emit = defineEmits(['add'])

const hasList = computed(() => orderLangs(props.has))
const shown = computed(() => shownLangs(songLangChoice.value, hasList.value).shown)
const note = computed(() => missingLangText(songLangChoice.value, hasList.value))
const addable = computed(() => (props.editor ? EXTRA_LANGS.filter((l) => !hasList.value.includes(l)) : []))
const showRow = computed(() => hasList.value.length > 1 || addable.value.length > 0)

function tap(l) {
  // หน้าสถิติ (พี่เอม 18 พ.ย. 2569) — a reader switching English / Chinese ON; the editor is not a reader
  if (!props.editor && l !== 'th' && !shown.value.includes(l)) trackFeature('lang_' + l)
  setSongLangChoice(toggleLangChoice(songLangChoice.value, hasList.value, l))
}
function add(l) {
  // a new language is switched on straight away, so its boxes appear to type into
  setSongLangChoice([...songLangChoice.value, ...shown.value, l])
  emit('add', l)
}
const showScript = computed(() => !props.editor && props.zhTrad && shown.value.includes('zh'))
function pickScript(v) {
  if (zhScript.value === v) return
  zhScript.value = v
  trackFeature('zh_' + v)
}
const isLast = (l) => shown.value.length === 1 && shown.value[0] === l
const markText = (l) => (Array.isArray(props.marks?.[l]) ? props.marks[l].join(' · ') : '')
</script>

<template>
  <div v-if="showRow" class="lang-row no-print" :class="{ center }" role="group" :aria-label="t('ภาษาของเนื้อร้อง')">
    <div class="lang-btns">
      <template v-if="hasList.length > 1">
        <button
          v-for="l in hasList"
          :key="l"
          type="button"
          class="lang-btn"
          :class="{ on: shown.includes(l) }"
          :lang="l"
          :data-lang="l"
          :aria-pressed="shown.includes(l) ? 'true' : 'false'"
          :aria-disabled="isLast(l) ? 'true' : null"
          :title="isLast(l) ? t('ต้องเปิดไว้อย่างน้อย 1 ภาษา') : (shown.includes(l) ? t('ซ่อนเนื้อ {lang}', { lang: LANG_LABEL[l] }) : t('แสดงเนื้อ {lang}', { lang: LANG_LABEL[l] }))"
          @click="tap(l)"
        >{{ LANG_LABEL[l] }}<small v-if="markText(l)" class="lang-mark" :data-mark-lang="l" lang="th">{{ markText(l) }}</small></button>
      </template>
      <!-- ใบ v3/pleng#190 — จีนย่อ: one more button on the same row (พี่เอม 7 ธ.ค. 2569 — a second row took too much
           room; 7 ธ.ค. again — just 简, as narrow as it can be, never wrapping). The name read aloud starts with
           the visible 简 (WCAG 2.5.3). On = filled brown, white 简 (7:1) = simplified, off = traditional as printed. Only for a song whose Chinese is traditional. -->
      <button
        v-if="showScript"
        type="button"
        class="lang-btn zh-simp"
        :class="{ on: zhScript === 'simp' }"
        data-zh-simp
        :aria-pressed="zhScript === 'simp' ? 'true' : 'false'"
        :aria-label="t('简 จีนตัวย่อ')"
        :title="zhScript === 'simp' ? t('กลับเป็นจีนเต็ม (ตามต้นฉบับ)') : t('แสดงเป็นจีนตัวย่อ')"
        @click="pickScript(zhScript === 'simp' ? 'trad' : 'simp')"
      ><span lang="zh" aria-hidden="true">简</span></button>
      <button
        v-for="l in addable"
        :key="'add-' + l"
        type="button"
        class="lang-btn lang-add"
        :data-add-lang="l"
        :title="'เพิ่มเนื้อร้อง ' + LANG_LABEL[l] + ' ใต้โน้ตเดิม'"
        @click="add(l)"
      >+ {{ LANG_LABEL[l] }}</button>
    </div>
    <p v-if="note" class="lang-note" role="status">{{ note }}</p>
  </div>
</template>

<style scoped>
/* 简: a circle as tall as its row (38px, 44px on touch ≥ WCAG 2.5.8's 24px). On = filled, no ✓, so it stays narrow. */
.lang-btn.zh-simp { min-width: 38px; width: 38px; padding: 0; font-size: 1.05rem; flex: none; }
.lang-btn.zh-simp.on { background: var(--brand); border-color: var(--brand); color: #fff; }
.lang-btn.zh-simp.on::before { content: none; }
@media (pointer: coarse) { .lang-btn.zh-simp { width: var(--touch-min, 44px); min-width: var(--touch-min, 44px); } }
.lang-row { display: flex; flex-direction: column; align-items: flex-start; gap: 4px; margin: 0 0 var(--sp-2, 8px); max-width: 100%; }
.lang-btns { display: flex; flex-wrap: wrap; justify-content: flex-start; gap: 6px; }
.lang-row.center { align-items: center; }
.lang-row.center .lang-btns { justify-content: center; }
.lang-btn {
  min-height: 38px;
  min-width: 64px;
  padding: 0 14px;
  border: 1px solid var(--line);
  border-radius: 999px;
  background: #fff;
  color: var(--ink, #333);
  font: inherit;
  font-size: 1rem;
  cursor: pointer;
}
.lang-btn.on { background: var(--cream, #faf7f2); border-color: var(--brand); color: var(--brand); font-weight: 700; }
.lang-btn.on::before { content: '✓ '; }
.lang-btn[aria-disabled='true'] { cursor: default; }
.lang-add { border-style: dashed; color: var(--brand); }
.lang-mark { display: block; margin-top: -2px; font-size: 0.72rem; font-weight: 400; line-height: 1.2; color: var(--warn-ink, #8a5a00); }
.lang-btn:has(.lang-mark) { padding-top: 3px; padding-bottom: 3px; border-radius: 14px; }
@media (hover: hover) { .lang-btn:hover { border-color: var(--brand); } }
@media (pointer: coarse) { .lang-btn { min-height: var(--touch-min, 44px); } }
.lang-note { margin: 0; font-size: 0.9rem; color: var(--muted); }
.lang-row.center .lang-note { text-align: center; }
</style>
