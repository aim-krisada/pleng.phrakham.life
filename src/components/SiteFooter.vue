<script setup>
import { computed } from 'vue'
import { t, uiLang } from '../lib/i18n.js'
// Build stamp injected by vite.config.js define() at build time.
const TH_MONTHS = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.']
const EN_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const d = new Date(__BUILD_TIME__)
const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
// วันที่ตามภาษาที่เลือก: ไทย 13 ธ.ค. 2569 · English 13 Dec 2026 · 中文 2026年12月13日
const stamp = computed(() => {
  const day = uiLang.value === 'en' ? `${d.getDate()} ${EN_MONTHS[d.getMonth()]} ${d.getFullYear()}`
    : uiLang.value === 'zh' ? `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`
      : `${d.getDate()} ${TH_MONTHS[d.getMonth()]} ${d.getFullYear() + 543}`
  return `${day} ${hm} · ${__BUILD_COMMIT__}`
})
const year = d.getFullYear()
</script>

<template>
  <footer class="site-footer no-print">
    <div>
      © {{ year }} เพลง.พระคำ.ชีวิต · pleng.phrakham.life ·
      <router-link to="/about">{{ t('ซอฟต์แวร์: GNU GPL v3') }}</router-link> ·
      <!-- ใบ v3/pleng#180 — anyone can see how much the site is used -->
      <router-link to="/stats" data-test="footer-stats">{{ t('สถิติการใช้งาน') }}</router-link>
    </div>
    <div class="pk-build">{{ stamp }}</div>
  </footer>
</template>
