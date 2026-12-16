<script setup>
// ใครดูเพลงนี้ได้ / ใครดูเล่มนี้ได้ (db/030 · พี่เอม 16 ธ.ค. 2569) — approvers only.
// v-model = { closed, users: [uid], groups: [gid] } (lib/access.js). Words from N + G.
import { computed } from 'vue'
import { choiceValid } from '../lib/access.js'

const props = defineProps({
  modelValue: { type: Object, required: true },
  label: { type: String, required: true },
  people: { type: Array, default: () => [] },
  groups: { type: Array, default: () => [] },
  note: { type: String, default: '' }, // e.g. the เล่ม is already closed
})
const emit = defineEmits(['update:modelValue'])
const uid = Math.random().toString(36).slice(2, 8)

const v = computed(() => props.modelValue || { closed: false, users: [], groups: [] })
const set = (patch) => emit('update:modelValue', { ...v.value, ...patch })
function toggle(kind, id) {
  const list = new Set(v.value[kind] || [])
  list.has(id) ? list.delete(id) : list.add(id)
  set({ [kind]: [...list] })
}
const invalid = computed(() => !choiceValid(v.value))
</script>

<template>
  <fieldset class="ap" data-test="access-picker">
    <legend class="ap-label">{{ label }}</legend>
    <label class="ap-opt"><input type="radio" :name="'ap-' + uid" :checked="!v.closed" data-test="ap-everyone" @change="set({ closed: false })" /> ทุกคน</label>
    <label class="ap-opt"><input type="radio" :name="'ap-' + uid" :checked="v.closed" data-test="ap-chosen" @change="set({ closed: true })" /> เฉพาะคนที่เลือก</label>
    <p v-if="note" class="muted ap-note">{{ note }}</p>
    <template v-if="v.closed">
      <p class="muted ap-hint">คนที่เลือกต้องเข้าสู่ระบบก่อน จึงจะเห็นและฟังได้ คนอื่นจะไม่เห็นเลย</p>
      <div v-if="groups.length" class="ap-list">
        <div class="ap-list-h">กลุ่ม</div>
        <label v-for="g in groups" :key="g.id" class="ap-check">
          <input type="checkbox" :checked="(v.groups || []).includes(g.id)" :data-test="'ap-group-' + g.id" @change="toggle('groups', g.id)" />
          {{ g.name }} <span class="muted">({{ g.members.length }})</span>
        </label>
      </div>
      <div class="ap-list">
        <div class="ap-list-h">รายคน</div>
        <label v-for="p in people" :key="p.id" class="ap-check">
          <input type="checkbox" :checked="(v.users || []).includes(p.id)" :data-test="'ap-user-' + p.id" @change="toggle('users', p.id)" />
          {{ p.name }} <span v-if="p.approver" class="muted">(ผู้อนุมัติ)</span>
        </label>
      </div>
      <p v-if="invalid" class="ap-warn" role="alert">กรุณาเลือกอย่างน้อย 1 คน</p>
    </template>
  </fieldset>
</template>

<style scoped>
.ap { border: 1px solid var(--line); border-radius: 10px; padding: 8px 12px 10px; margin: 0; min-width: 0; }
.ap-label { font-weight: 600; color: var(--ink); padding: 0 4px; }
.ap-opt, .ap-check { display: flex; align-items: center; gap: 10px; min-height: 44px; color: var(--ink); cursor: pointer; }
.ap-opt input, .ap-check input { width: 20px; height: 20px; margin: 0; accent-color: var(--brand); flex: 0 0 auto; }
.ap-hint, .ap-note { margin: 2px 0 6px; font-size: var(--fs-sm, 14px); line-height: 1.5; }
.ap-list { margin-top: 6px; }
.ap-list-h { font-size: var(--fs-sm, 14px); color: var(--muted); margin-top: 4px; }
.ap-warn { margin: 6px 0 0; color: #b3261e; font-size: var(--fs-sm, 14px); }
</style>
