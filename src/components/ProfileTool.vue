<script setup>
import { ref, computed, watch } from 'vue'
import {
  session, profile, legacy, recovering, inviteMode, emailChanged,
  login, logout, updatePassword, requestPasswordReset, updateDisplayName, updateEmail, changePassword,
  canApprove, siteVolume, loadSiteVolume, previewSiteVolume, saveSiteVolume, shellMenu,
} from '../store.js'
import Icon from './Icon.vue'
import { t } from '../lib/i18n.js'
import VolumePanel from './VolumePanel.vue'
import { VOL_DEFAULT, normalizeVolume } from '../lib/volume.js'

// Top-right account control, GitHub/Supabase style:
// logged out -> "เข้าสู่ระบบ" opens a small dropdown form (works from any page)
// logged in  -> letter avatar opens name + role + edit profile + logout
// recovering -> a reset/invite link opened the app; show "set password"
// ใบ v3/pleng#162 — the popup rides the shared one-open-at-a-time `shellMenu` channel (key 'profile'),
// like Aa (FontTool): ShellBar's backdrop closes it on a tap anywhere outside, and opening Aa / คู่มือ /
// the drawer closes it (and the other way round). Taps and typing inside the popup never close it.
const open = computed({
  get: () => shellMenu.value === 'profile',
  set: (v) => {
    if (v) shellMenu.value = 'profile'
    else if (shellMenu.value === 'profile') shellMenu.value = null
  },
})
const btnEl = ref(null)
function toggle() { open.value = !open.value }
function close(returnFocus) {
  open.value = false
  if (returnFocus) btnEl.value?.focus()
}
const forgot = ref(false) // login panel showing the "forgot password" email form
const editing = ref(false) // logged-in panel showing the edit-profile form
const email = ref('')
const password = ref('')
const newPassword = ref('')
const nameInput = ref('')
const emailInput = ref('')
const currentPassword = ref('')
const showPw = ref(false)
const busy = ref(false)
const errMsg = ref('')
const okMsg = ref('')
const editErr = ref('')
const editOk = ref('')
const pwErr = ref('')
const pwOk = ref('')

// ใบ v3/pleng#135 — the approver sets the SITE's default volume here, with the very same panel a listener
// sees in เสียงดนตรี. Dragging is heard at once (it applies locally while the approver has no level of
// their own); letting go saves it for everyone. Listeners who set their own keep theirs.
const siteVolOpen = ref(false)
const siteVolMsg = ref('')
const siteVolErr = ref(false)
const siteVolValue = computed(() => siteVolume.value || { ...VOL_DEFAULT })
const siteVolIsDefault = computed(() => {
  const v = siteVolValue.value
  return v.melody === VOL_DEFAULT.melody && v.chord === VOL_DEFAULT.chord && v.linked === VOL_DEFAULT.linked
})
function toggleSiteVol() {
  siteVolOpen.value = !siteVolOpen.value
  siteVolMsg.value = ''
  if (siteVolOpen.value) loadSiteVolume({ force: true })
}
async function commitSiteVol(v) {
  siteVolMsg.value = 'กำลังบันทึก…'
  siteVolErr.value = false
  const err = await saveSiteVolume(normalizeVolume(v))
  siteVolErr.value = !!err
  siteVolMsg.value = !err
    ? 'บันทึกแล้ว · คนที่ไม่ได้ตั้งเองจะได้ค่านี้'
    : err === 'no-table'
      ? 'ยังบันทึกไม่ได้ · ที่เก็บค่าบนเซิร์ฟเวอร์ยังไม่ได้ติดตั้ง'
      : 'บันทึกไม่สำเร็จ · ลองอีกครั้ง'
}

// A reset/invite/email-change link should pop the panel open automatically.
watch([recovering, emailChanged], ([r, e]) => { if (r || e) open.value = true }, { immediate: true })

// New-password strength rules — every rule must pass before saving.
const pwRules = computed(() => {
  const p = newPassword.value
  return [
    { ok: p.length >= 16, label: 'ยาวอย่างน้อย 16 ตัวอักษร' },
    { ok: /[a-z]/.test(p), label: 'มีตัวพิมพ์เล็กอังกฤษ (a–z)' },
    { ok: /[A-Z]/.test(p), label: 'มีตัวพิมพ์ใหญ่อังกฤษ (A–Z)' },
    { ok: /[0-9]/.test(p), label: 'มีตัวเลข (0–9)' },
    { ok: /[^A-Za-z0-9]/.test(p), label: 'มีอักขระพิเศษ เช่น ! @ # $ %' },
  ]
})
const pwStrong = computed(() => pwRules.value.every((r) => r.ok))

const displayName = computed(
  () => profile.value?.display_name || session.value?.user?.email || ''
)
const initial = computed(() => (displayName.value.trim()[0] || '?').toUpperCase())
const roleTh = computed(() =>
  legacy.value ? '' : profile.value?.role === 'approver' ? 'ผู้อนุมัติ' : 'ผู้ช่วยคีย์เพลง'
)

async function submit() {
  busy.value = true
  errMsg.value = ''
  const error = await login(email.value, password.value)
  busy.value = false
  if (error) {
    errMsg.value = 'เข้าสู่ระบบไม่สำเร็จ — ตรวจอีเมลและรหัสผ่านอีกครั้ง'
  } else {
    open.value = false
    email.value = ''
    password.value = ''
  }
}

async function doLogout() {
  open.value = false
  await logout()
}

async function submitNewPassword() {
  if (!pwStrong.value) {
    errMsg.value = 'รหัสผ่านยังไม่ผ่านเกณฑ์ทุกข้อ'
    return
  }
  busy.value = true
  errMsg.value = ''
  const error = await updatePassword(newPassword.value)
  busy.value = false
  if (error) {
    errMsg.value = 'ตั้งรหัสผ่านใหม่ไม่สำเร็จ — ลองกดลิงก์ในอีเมลอีกครั้ง'
  } else {
    newPassword.value = ''
    okMsg.value = 'ตั้งรหัสผ่านใหม่เรียบร้อย เข้าสู่ระบบแล้ว'
  }
}

async function submitForgot() {
  busy.value = true
  errMsg.value = ''
  okMsg.value = ''
  const error = await requestPasswordReset(email.value)
  busy.value = false
  if (error) {
    errMsg.value = 'ส่งลิงก์ไม่สำเร็จ — ตรวจอีเมลอีกครั้ง'
  } else {
    okMsg.value = 'ส่งลิงก์รีเซ็ตรหัสผ่านไปที่อีเมลแล้ว เปิดอีเมลแล้วกดลิงก์'
  }
}

function toForgot() {
  forgot.value = true
  errMsg.value = ''
  okMsg.value = ''
}
function toLogin() {
  forgot.value = false
  errMsg.value = ''
  okMsg.value = ''
}

function openEdit() {
  nameInput.value = profile.value?.display_name || ''
  emailInput.value = session.value?.user?.email || ''
  currentPassword.value = ''
  newPassword.value = ''
  showPw.value = false
  editErr.value = ''
  editOk.value = ''
  pwErr.value = ''
  pwOk.value = ''
  editing.value = true
}

async function saveName() {
  const name = nameInput.value.trim()
  if (!name) {
    editErr.value = 'กรุณาใส่ชื่อ'
    return
  }
  busy.value = true
  editErr.value = ''
  editOk.value = ''
  const error = await updateDisplayName(name)
  busy.value = false
  if (error) editErr.value = 'บันทึกชื่อไม่สำเร็จ'
  else editOk.value = 'บันทึกชื่อเรียบร้อย'
}

async function saveEmail() {
  const next = emailInput.value.trim()
  if (next === (session.value?.user?.email || '')) {
    editErr.value = 'อีเมลเดิม — ยังไม่มีการเปลี่ยน'
    return
  }
  busy.value = true
  editErr.value = ''
  editOk.value = ''
  const error = await updateEmail(next)
  busy.value = false
  if (error) editErr.value = 'เปลี่ยนอีเมลไม่สำเร็จ — ตรวจอีเมลอีกครั้ง'
  else editOk.value = 'ส่งลิงก์ยืนยันไปที่อีเมลใหม่แล้ว กดลิงก์ก่อนอีเมลจึงจะเปลี่ยนจริง'
}

async function submitChangePassword() {
  if (!currentPassword.value) {
    pwErr.value = 'กรุณาใส่รหัสผ่านปัจจุบัน'
    return
  }
  if (!pwStrong.value) {
    pwErr.value = 'รหัสผ่านใหม่ยังไม่ผ่านเกณฑ์ทุกข้อ'
    return
  }
  busy.value = true
  pwErr.value = ''
  pwOk.value = ''
  const error = await changePassword(currentPassword.value, newPassword.value)
  busy.value = false
  if (error?.message === 'wrong-current') {
    pwErr.value = 'รหัสผ่านปัจจุบันไม่ถูกต้อง'
  } else if (error) {
    pwErr.value = 'เปลี่ยนรหัสผ่านไม่สำเร็จ'
  } else {
    currentPassword.value = ''
    newPassword.value = ''
    pwOk.value = 'เปลี่ยนรหัสผ่านเรียบร้อย'
  }
}
</script>

<template>
  <div class="pk-tool no-print" @keydown.esc="close(true)">
    <!-- logged in: letter avatar -->
    <button
      v-if="session"
      ref="btnEl"
      class="pk-tool-btn avatar-btn"
      :aria-expanded="open"
      :aria-label="`บัญชีของ ${displayName}`"
      @click.stop="toggle"
    >
      <span class="avatar">{{ initial }}</span>
    </button>
    <!-- logged out: sign-in button — icon + label on desktop, icon-only on mobile (S4) -->
    <button v-else ref="btnEl" class="secondary signin-btn" :aria-expanded="open" :aria-label="t('เข้าสู่ระบบ')" @click.stop="toggle">
      <Icon name="circle-user" :size="18" /><span class="signin-label">{{ t('เข้าสู่ระบบ') }}</span>
    </button>

    <div v-if="open" class="pk-tool-menu profile-menu" @click.stop>
      <p v-if="emailChanged" class="ok" style="margin: 0 0 8px">
        ยืนยันอีเมลเรียบร้อยแล้ว ✓
      </p>
      <form v-if="recovering" class="login-form" @submit.prevent="submitNewPassword">
        <strong style="color: var(--brand)">
          {{ inviteMode ? 'ตั้งรหัสผ่านครั้งแรก' : 'ตั้งรหัสผ่านใหม่' }}
        </strong>
        <label>
          รหัสผ่านใหม่
          <input
            v-model="newPassword"
            type="password"
            autocomplete="new-password"
            required
          />
        </label>
        <ul class="pw-rules" aria-label="เกณฑ์รหัสผ่าน">
          <li v-for="r in pwRules" :key="r.label" :class="{ ok: r.ok }">
            <span aria-hidden="true">{{ r.ok ? '✓' : '○' }}</span> {{ r.label }}
          </li>
        </ul>
        <button type="submit" class="submit" :disabled="busy || !pwStrong">
          {{ busy ? 'กำลังบันทึก…' : 'บันทึกรหัสผ่าน' }}
        </button>
        <p v-if="errMsg" class="err">{{ errMsg }}</p>
        <p v-if="okMsg" class="ok">{{ okMsg }}</p>
      </form>
      <template v-else-if="session">
        <div class="who">
          <strong>{{ displayName }}</strong>
          <span v-if="roleTh" class="role-chip">{{ roleTh }}</span>
        </div>
        <template v-if="editing">
          <form class="login-form" @submit.prevent="saveName">
            <label>
              ชื่อที่แสดง
              <input v-model="nameInput" type="text" autocomplete="name" required />
            </label>
            <button type="submit" class="submit" :disabled="busy">บันทึกชื่อ</button>
          </form>
          <form class="login-form" style="margin-top: 10px" @submit.prevent="saveEmail">
            <label>
              อีเมล
              <input v-model="emailInput" type="email" autocomplete="email" required />
            </label>
            <button type="submit" class="submit" :disabled="busy">เปลี่ยนอีเมล</button>
            <p class="muted" style="margin: 2px 0 0">
              จะส่งลิงก์ยืนยันไปที่อีเมลใหม่ ต้องกดลิงก์ก่อนอีเมลจึงเปลี่ยนจริง
            </p>
          </form>
          <p v-if="editErr" class="err">{{ editErr }}</p>
          <p v-if="editOk" class="ok">{{ editOk }}</p>
          <form class="login-form" style="margin-top: 10px" @submit.prevent="submitChangePassword">
            <label>
              รหัสผ่านปัจจุบัน
              <input v-model="currentPassword" type="password" autocomplete="current-password" required />
            </label>
            <label>
              รหัสผ่านใหม่
              <span class="pw-field">
                <input
                  v-model="newPassword"
                  :type="showPw ? 'text' : 'password'"
                  autocomplete="new-password"
                  required
                />
                <button
                  type="button"
                  class="pw-eye"
                  :aria-label="showPw ? 'ซ่อนรหัสผ่าน' : 'แสดงรหัสผ่าน'"
                  :aria-pressed="showPw"
                  @click="showPw = !showPw"
                >{{ showPw ? '🙈' : '👁' }}</button>
              </span>
            </label>
            <ul class="pw-rules" aria-label="เกณฑ์รหัสผ่าน">
              <li v-for="r in pwRules" :key="r.label" :class="{ ok: r.ok }">
                <span aria-hidden="true">{{ r.ok ? '✓' : '○' }}</span> {{ r.label }}
              </li>
            </ul>
            <button type="submit" class="submit" :disabled="busy || !pwStrong">เปลี่ยนรหัสผ่าน</button>
            <p v-if="pwErr" class="err">{{ pwErr }}</p>
            <p v-if="pwOk" class="ok">{{ pwOk }}</p>
          </form>
          <button type="button" class="linkish" @click="editing = false">← กลับ</button>
        </template>
        <div v-else class="menu-actions">
          <!-- ใบ#135 — approver only: the site's default volume, same panel as the listener's -->
          <template v-if="canApprove">
            <button :aria-expanded="siteVolOpen" @click="toggleSiteVol">ระดับเสียงเริ่มต้นของเว็บ</button>
            <div v-if="siteVolOpen" class="site-vol">
              <VolumePanel
                :value="siteVolValue"
                :can-reset="!siteVolIsDefault"
                note="ค่านี้ใช้กับทุกคนที่ยังไม่ได้ตั้งเอง"
                @update="previewSiteVolume"
                @commit="commitSiteVol"
                @reset="commitSiteVol(VOL_DEFAULT)"
              />
              <p v-if="siteVolMsg" :class="siteVolErr ? 'err' : 'ok'">{{ siteVolMsg }}</p>
            </div>
          </template>
          <button @click="openEdit">แก้ไขโปรไฟล์</button>
          <button @click="doLogout">ออกจากระบบ</button>
        </div>
      </template>
      <form v-else-if="forgot" class="login-form" @submit.prevent="submitForgot">
        <strong style="color: var(--brand)">ลืมรหัสผ่าน</strong>
        <label>
          อีเมล
          <input v-model="email" type="email" autocomplete="username" required />
        </label>
        <button type="submit" class="submit" :disabled="busy">
          {{ busy ? 'กำลังส่ง…' : 'ส่งลิงก์รีเซ็ตรหัสผ่าน' }}
        </button>
        <p v-if="errMsg" class="err">{{ errMsg }}</p>
        <p v-if="okMsg" class="ok">{{ okMsg }}</p>
        <button type="button" class="linkish" @click="toLogin">← กลับไปเข้าสู่ระบบ</button>
      </form>
      <form v-else class="login-form" @submit.prevent="submit">
        <label>
          อีเมล
          <input v-model="email" type="email" autocomplete="username" required />
        </label>
        <label>
          รหัสผ่าน
          <input v-model="password" type="password" autocomplete="current-password" required />
        </label>
        <button type="submit" class="submit" :disabled="busy">
          {{ busy ? 'กำลังเข้า…' : 'เข้าสู่ระบบ' }}
        </button>
        <p v-if="errMsg" class="err">{{ errMsg }}</p>
        <button type="button" class="linkish" @click="toForgot">ลืมรหัสผ่าน?</button>
        <p class="muted" style="margin: 4px 0 0">
          สำหรับทีมงาน — คนทั่วไปใช้เว็บได้ทุกอย่างโดยไม่ต้องเข้าสู่ระบบ
        </p>
      </form>
    </div>
  </div>
</template>

<style scoped>
.avatar {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  border-radius: 50%;
  background: var(--brand);
  color: #fff;
  font-weight: 700;
  font-size: 15px;
}
.signin-btn {
  min-height: var(--touch-min);
  display: inline-flex;
  align-items: center;
  gap: var(--sp-1);
  /* Never wrap the label. When the shell bar is squeezed (a song page at tablet,
     with the mode switcher taking the width) the label was wrapping to 3 lines and
     ballooning this button to 68px, which forced the whole bar to ~85px (S0 flag). */
  white-space: nowrap;
}
/* Collapse the sign-in to a person icon on mobile AND tablet (≤1024): the shell bar
   runs nowrap above the 760px 2-row breakpoint, and the song page's mode switcher
   (S3) eats the width — a labelled button pushed the bar into horizontal overflow.
   The label returns on real desktop (>1024) where there is room. Keeps a 44×44 hit. */
@media (max-width: 1024px) {
  .signin-label { display: none; }
  .signin-btn { padding: var(--sp-2); min-width: var(--touch-min); justify-content: center; }
}
.profile-menu { padding: var(--sp-3) var(--sp-4); min-width: 250px; max-width: calc(100vw - var(--sp-4)); }
.who { display: flex; align-items: center; gap: var(--sp-2); margin-bottom: var(--sp-3); flex-wrap: wrap; }
.role-chip {
  background: var(--cream);
  color: var(--brand);
  border: 1px solid var(--line);
  border-radius: 10px;
  padding: 1px var(--sp-3);
  font-size: var(--fs-xs);
}
.profile-menu > button { width: 100%; text-align: center; }
.menu-actions { display: flex; flex-direction: column; gap: var(--sp-2); }
.menu-actions > button { width: 100%; text-align: center; }
/* ใบ#135 — the site-volume panel opens in place under its button */
.site-vol { border: 1px solid var(--line); border-radius: 10px; padding: var(--sp-2) var(--sp-3); }
.site-vol p { margin: 4px 0 0; font-size: 12px; }
.login-form { display: flex; flex-direction: column; gap: var(--sp-2); }
.login-form label { display: flex; flex-direction: column; gap: 2px; font-size: var(--fs-sm); color: var(--muted); }
.login-form .submit { width: 100%; }
.err { color: var(--red); font-size: var(--fs-sm); margin: var(--sp-1) 0 0; }
.ok { color: var(--brand); font-size: var(--fs-sm); margin: var(--sp-1) 0 0; }
.pw-field { position: relative; display: block; }
.pw-field input { width: 100%; padding-right: 40px; }
.pw-eye {
  position: absolute;
  right: 4px;
  top: 50%;
  transform: translateY(-50%);
  background: none;
  border: none;
  cursor: pointer;
  font-size: 1rem;
  line-height: 1;
  padding: 6px;
  min-width: 32px;
  min-height: 32px;
}
.pw-rules { list-style: none; margin: 2px 0 0; padding: 0; font-size: 0.8rem; }
.pw-rules li { color: var(--muted); display: flex; gap: 6px; align-items: baseline; }
.pw-rules li.ok { color: var(--brand); }
.linkish {
  background: none;
  border: none;
  color: var(--brand);
  text-decoration: underline;
  font-size: 0.82rem;
  padding: 2px 0;
  cursor: pointer;
  align-self: flex-start;
}
</style>
