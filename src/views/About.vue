<script setup>
import { computed } from 'vue'
import Icon from '../components/Icon.vue'
import { analyticsOn, consent, setConsent } from '../lib/analytics.js'
import { t } from '../lib/i18n.js'

// ใบ v3/pleng#154 — what the visitor chose on the counting bar, and a way to change it
const choiceText = computed(() =>
  consent.value === 'granted' ? t('ยอมให้นับ') : consent.value === 'denied' ? t('ไม่ให้นับ') : t('ยังไม่ได้เลือก'),
)

// One paragraph = one translation key. A link or bold word inside it is a {name} mark, so each language
// can put it where its own sentence needs it: seg('ดูที่ {github}') ⇒ [{ text: 'ดูที่ ' }, { slot: 'github' }]
function seg(th) {
  return t(th).split(/(\{\w+\})/).filter(Boolean).map((x) => {
    const m = /^\{(\w+)\}$/.exec(x)
    return m ? { slot: m[1] } : { text: x }
  })
}
const GH = 'https://github.com/aim-krisada/pleng.phrakham.life'
</script>

<template>
  <div class="reading-page">
    <!-- พี่เอม 16 ธ.ค. 2569: เขียนให้น้อยที่สุด จะได้ผิดน้อยที่สุด · ภาษาตรวจกับ N + G แล้ว -->
    <div class="card">
      <h2 style="margin-top: 0">{{ t('เกี่ยวกับเรา') }}</h2>
      <p>
        <template v-for="(x, i) in seg('{site} คือคลังเพลงนมัสการ ดูเนื้อร้อง คอร์ด และโน้ตตัวเลขได้ กดฟังทำนองเพื่อฝึกร้องได้ ใช้ฟรี ไม่มีโฆษณา')" :key="i"><strong v-if="x.slot === 'site'">เพลง.พระคำ.ชีวิต</strong><template v-else>{{ x.text }}</template></template>
      </p>
      <p style="margin-bottom: 0">{{ t('ติดตั้งเป็นแอพบนมือถือได้ และใช้ได้แม้ไม่มีเน็ต') }}</p>
    </div>

    <div class="card" id="license">
      <h3 style="margin-top: 0">{{ t('ซอฟต์แวร์นี้เป็นของทุกคน (Open Source)') }}</h3>
      <p>
        <template v-for="(x, i) in seg('โปรแกรมของเว็บนี้ให้ทุกคนนำไปใช้หรือแก้ไขได้ฟรี ตามสัญญา {gpl} แต่ต้องเปิดโค้ดที่แก้ให้คนอื่นใช้ต่อได้ ดูได้ที่ {github}')" :key="i"><a v-if="x.slot === 'gpl'" :href="GH + '/blob/main/LICENSE'" target="_blank" rel="noopener">GNU GPL v3</a><a v-else-if="x.slot === 'github'" :href="GH" target="_blank" rel="noopener">GitHub</a><template v-else>{{ x.text }}</template></template>
      </p>
      <p class="muted" style="margin-bottom: 0">{{ t('เนื้อเพลงและทำนองเป็นลิขสิทธิ์ของผู้แต่งและผู้แปลแต่ละท่าน เรารวบรวมไว้เพื่อการนมัสการ') }}</p>
    </div>

    <div class="card">
      <h3 class="about-h" style="margin-top: 0"><Icon name="book-open" :size="22" class="about-ico" />{{ t('ขอบคุณ') }}</h3>
      <p>{{ t('ขอบคุณผู้จัดทำหนังสือเพลง ผู้แต่ง และผู้แปลทุกท่าน') }}</p>
      <p>{{ t('เสียงเปียโนมาจาก Splendid Grand Piano (Public Domain) · เสียงกีตาร์มาจาก Meta Nylon Guitar (CC0)') }}</p>
      <p class="muted" style="margin-bottom: 0">{{ t('ไฟล์เสียงอื่นในโปรแกรมที่ยังไม่ได้ใช้: เชลโล Bigcat cello (CC0) · ไวโอลิน VSCO-2-CE (CC0) · FluidR3_GM © Frank Wen (CC BY 3.0)') }}</p>
    </div>

    <!-- ใบ v3/pleng#154 — shown only when page counting is switched on (lib/analytics.js GA_ID) -->
    <div v-if="analyticsOn" class="card" id="stats">
      <h3 style="margin-top: 0">{{ t('การนับคนเปิดเพลง') }}</h3>
      <p>
        {{ t('ถ้าคุณยอม เว็บจะใช้ Google Analytics นับว่าแต่ละเพลงมีคนเปิดกี่ครั้ง และกี่คน คำที่พิมพ์ค้น ปุ่มที่กดใช้ เช่น เล่นเพลง เปลี่ยนคีย์ เปิดเนื้ออังกฤษ กดดาว ส่งลิงก์ หรือพิมพ์ และเปิดจากเว็บหรือจากแอปที่ติดตั้ง รวมถึงเครื่องนี้เคยเข้ามาก่อนหรือไม่ (เว็บจดแค่วันที่เข้ามาครั้งแรกไว้ในเครื่องนี้) เพื่อให้ทีมงานรู้ว่าเพลงไหนมีคนใช้มาก และควรปรับปรุงตรงไหน เราไม่ส่งชื่อ อีเมล หรือเนื้อเพลงของคุณไป Google จะเก็บเลขสุ่มหนึ่งตัวไว้ในเครื่องนี้ และเห็นคร่าว ๆ ว่าคนเปิดอยู่จังหวัดหรือประเทศไหน เปลี่ยนใจได้ทุกเมื่อที่นี่') }}
      </p>
      <p class="stats-now" aria-live="polite"><template v-for="(x, i) in seg('ตอนนี้: {choice}')" :key="i"><strong v-if="x.slot === 'choice'">{{ choiceText }}</strong><template v-else>{{ x.text }}</template></template></p>
      <div class="stats-btns" role="group" :aria-label="t('ยอมให้นับการเปิดเพลงไหม')">
        <button type="button" class="secondary" :aria-pressed="consent === 'granted'" @click="setConsent('granted')">{{ t('ยอมรับ') }}</button>
        <button type="button" class="secondary" :aria-pressed="consent === 'denied'" @click="setConsent('denied')">{{ t('ไม่ยอมรับ') }}</button>
      </div>
    </div>

    <div class="card">
      <h3 style="margin-top: 0">{{ t('อยากช่วย') }}</h3>
      <p style="margin-bottom: 0">
        <template v-for="(x, i) in seg('พบเพลงผิด หรืออยากช่วยพิมพ์เพลง ส่งอีเมลมาที่ {email}')" :key="i"><a v-if="x.slot === 'email'" href="mailto:pleng@phrakham.life">pleng@phrakham.life</a><template v-else>{{ x.text }}</template></template>
      </p>
    </div>
  </div>
</template>

<style scoped>
/* card heading with a leading overview icon — icon inherits the heading's --brand colour
   via currentColor and is decorative (aria-hidden baked into <Icon>). */
.about-h { display: flex; align-items: center; gap: 8px; }
.about-ico { flex: 0 0 auto; }
.stats-btns { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; max-width: 360px; }
/* the chosen answer gets a brown edge — both buttons stay the same size and colour */
.stats-btns button[aria-pressed='true'] { border: 2px solid var(--brand); font-weight: 700; }
</style>
