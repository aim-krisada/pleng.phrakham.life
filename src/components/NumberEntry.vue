<script setup>
// NumberEntry — a number you can TAP AND TYPE (ใบ v3/pleng#188, พี่เอม 6 ธ.ค. 2569: "กดที่เลขแล้วพิมพ์ค่าได้เลย").
// It sits between − and + wherever a value is stepped (ความเร็ว · ขนาดตัวอักษร · ซูมแผ่นเพลง). The − / +
// buttons stay for small moves; for a big jump, tap the number, type it, press Enter (or tap away).
// Esc puts the old value back. Out of range → the nearest allowed value. Not a number → nothing changes.
// The phone shows the number pad (inputmode numeric); the box is as wide as the number, so nothing jumps.
import { ref, nextTick } from 'vue'
import { t } from '../lib/i18n.js'

const props = defineProps({
  value: { type: Number, required: true },
  min: { type: Number, default: -Infinity },
  max: { type: Number, default: Infinity },
  suffix: { type: String, default: '' }, // shown after the number, e.g. '%'
  label: { type: String, default: '' }, // what the number is, for screen readers
})
const emit = defineEmits(['set'])

const editing = ref(false)
const draft = ref('')
const inp = ref(null)

async function start() {
  draft.value = String(props.value)
  editing.value = true
  await nextTick()
  inp.value?.focus()
  inp.value?.select()
}
function commit() {
  if (!editing.value) return
  editing.value = false
  const digits = String(draft.value).replace(/[^\d.]/g, '')
  const n = Math.round(Number(digits))
  if (!/\d/.test(digits) || !Number.isFinite(n)) return
  const v = Math.min(props.max, Math.max(props.min, n))
  if (v !== props.value) emit('set', v)
}
function cancel() { editing.value = false }
</script>

<template>
  <span class="ne">
    <input
      v-if="editing"
      ref="inp"
      v-model="draft"
      class="ne-in"
      type="text"
      inputmode="numeric"
      pattern="[0-9]*"
      maxlength="3"
      :aria-label="t('พิมพ์{label} {min} ถึง {max}', { label, min, max })"
      :style="{ width: Math.max(2, String(draft).length) + 1 + 'ch' }"
      @keydown.enter.prevent="commit"
      @keydown.esc.stop.prevent="cancel"
      @blur="commit"
      @click.stop
    /><button
      v-else
      type="button"
      class="ne-val"
      :aria-label="t('{label} {value}{suffix} แตะเพื่อพิมพ์ค่า', { label, value, suffix })"
      :title="t('แตะแล้วพิมพ์ค่าได้')"
      @click.stop="start"
    >{{ value }}</button><span v-if="suffix" class="ne-suf">{{ suffix }}</span>
  </span>
</template>

<style scoped>
.ne { display: inline-flex; align-items: baseline; justify-content: center; font: inherit; }
.ne-val {
  font: inherit; color: inherit; background: transparent; cursor: text;
  border: 0; border-bottom: 1px dashed var(--line); border-radius: 0;
  padding: 0 2px; min-height: 0; height: auto; line-height: inherit; font-variant-numeric: tabular-nums;
}
@media (hover: hover) { .ne-val:hover { border-bottom-color: var(--brand); color: var(--brand); } }
.ne-in {
  font: inherit; color: inherit; text-align: center; font-variant-numeric: tabular-nums;
  border: 1px solid var(--brand); border-radius: 6px; padding: 0 2px; min-height: 0; height: auto;
  line-height: inherit; background: #fff; box-sizing: content-box;
}
.ne-suf { margin-left: 0; }
</style>
