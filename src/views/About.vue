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
    <div class="card">
      <h2 style="margin-top: 0">{{ t('เกี่ยวกับเรา') }}</h2>
      <p>
        <template v-for="(x, i) in seg('{site} คือคลังเพลงนมัสการที่ทำขึ้นเพื่อให้พี่น้อง ทุกคนเรียนรู้และร้องเพลงนมัสการได้ง่าย เปิดดูเนื้อร้อง คอร์ด และโน้ตตัวเลข ได้จากมือถือ แท็บเล็ต หรือคอมพิวเตอร์ เลือกดูแบบครบ หรือเนื้อร้องอย่างเดียวก็ได้ กดฟังทำนองเพื่อฝึกร้อง ย้ายคีย์ได้ทันที เก็บเพลงที่ชอบไว้ ส่งเพลงให้เพื่อน และพิมพ์เป็นกระดาษ A4 ได้')" :key="i"><strong v-if="x.slot === 'site'">เพลง.พระคำ.ชีวิต</strong><template v-else>{{ x.text }}</template></template>
      </p>
      <p>
        {{ t('ติดตั้งเป็นแอพบนมือถือได้ ติดตั้งแล้วเปิดเพลงได้แม้ไม่มีเน็ต เช่น ในโบสถ์ที่ไม่มีสัญญาณ เพลงที่ทีมงานเพิ่มหรือแก้ จะเข้ามาในเครื่องเองเมื่อเปิดตอนมีเน็ต ใช้ฟรีทั้งหมด ไม่มีค่าใช้จ่าย') }}
      </p>
    </div>

    <div class="card" id="license">
      <h3 style="margin-top: 0">{{ t('ซอฟต์แวร์นี้เป็นของทุกคน (Open Source)') }}</h3>
      <p>
        <template v-for="(x, i) in seg('โปรแกรมทั้งหมดของเว็บนี้เปิดเผยโค้ดภายใต้สัญญาอนุญาต {gpl} — หมายความว่าใครก็ตาม (เช่น คริสตจักรอื่น) สามารถนำโค้ดไปใช้ ปรับแก้ และสร้างคลังเพลงของตัวเองได้ฟรี โดยมีเงื่อนไขเดียวคือต้องเปิดเผยโค้ดที่แก้ต่อไป แบบเดียวกัน ดูโค้ดและวิธีติดตั้งได้ที่ {github}')" :key="i"><a v-if="x.slot === 'gpl'" :href="GH + '/blob/main/LICENSE'" target="_blank" rel="noopener">GNU GPL v3</a><a v-else-if="x.slot === 'github'" :href="GH" target="_blank" rel="noopener">GitHub</a><template v-else>{{ x.text }}</template></template>
      </p>
      <p class="muted">
        <template v-for="(x, i) in seg('สัญญาอนุญาตนี้ครอบคลุมเฉพาะ{program}เท่านั้น — เนื้อเพลงและทำนองเป็นลิขสิทธิ์ของผู้ประพันธ์และผู้แปลแต่ละท่าน เรารวบรวมไว้เพื่อการนมัสการและการศึกษาภายในคริสตจักร')" :key="i"><strong v-if="x.slot === 'program'">{{ t('ตัวโปรแกรม') }}</strong><template v-else>{{ x.text }}</template></template>
      </p>
    </div>

    <div class="card">
      <h3 class="about-h" style="margin-top: 0"><Icon name="book-open" :size="22" class="about-ico" />{{ t('ขอบคุณ & แหล่งที่มา') }}</h3>
      <p>
        {{ t('เว็บนี้เกิดขึ้นได้เพราะมีผู้จัดทำหนังสือเพลง ผู้ประพันธ์ ผู้แปล และผู้แบ่งปันเสียงเครื่องดนตรีมาก่อนหน้า ขอขอบพระคุณทุกท่านจากใจ') }}
      </p>

      <h4 style="margin-bottom: 4px">{{ t('โน้ตและเนื้อเพลง') }}</h4>
      <p style="margin-top: 0">
        <template v-for="(x, i) in seg('เพลงในเว็บจัดเป็นเล่มตามหนังสือเพลงที่คริสตจักรใช้ ได้แก่ {books} ทีมงานคีย์และตรวจทีละเพลง แล้วเทียบเคียงข้ามกับหนังสือเพลงอีกหลายเล่ม ได้แก่ เล่มเล็ก · เล่มเยอรมัน · เยอรมันอนุชน (Yuko) · เล่มมงคลสมรส · เล่มสิงคโปร์ · สิงคโปร์อนุชน · อังกฤษ Hymn · เล่มไว้อาลัย · และหนังสือบทเพลงสรรเสริญ')" :key="i"><strong v-if="x.slot === 'books'">{{ t('เล่มใหญ่ · อนุชน · เด็กเล็ก') }}</strong><template v-else>{{ x.text }}</template></template>
      </p>
      <p class="muted">
        {{ t('ขอขอบคุณผู้จัดทำหนังสือเหล่านี้ทุกท่าน ที่รวบรวมและวางรากฐานไว้ให้พี่น้อง ได้ร้องเพลงนมัสการสืบต่อกันมา') }}
      </p>

      <h4 style="margin-bottom: 4px">{{ t('เสียงเครื่องดนตรี') }}</h4>
        <p style="margin-top: 0">
          {{ t('เสียงเปียโนที่เว็บใช้เล่นมาจาก Splendid Grand Piano (AKAI) ซึ่งเป็นสาธารณสมบัติ (Public Domain) ขอขอบคุณผู้จัดทำ') }}
        </p>
        <p class="muted">
          {{ t('ในโปรแกรมยังมีไฟล์เสียงเครื่องดนตรีอื่นที่เตรียมไว้ แต่ยังไม่เปิดใช้: กีตาร์ Meta Nylon Guitar (CC0) · เชลโล Bigcat cello (CC0) · ไวโอลิน VSCO-2-CE Solo Violin (CC0) · FluidR3_GM soundfont © Frank Wen (Creative Commons Attribution 3.0)') }}
        </p>

      <h4 style="margin-bottom: 4px">{{ t('การเรียบเรียงเสียงดนตรี') }}</h4>
      <p style="margin-top: 0">
        {{ t('เว็บมี "เครื่องยนต์เปียโน" ที่เรียบเรียงเสียงให้ไพเราะเองอัตโนมัติ — มีตัวคุมจังหวะ (คล้ายวาทยกร) ไม่ให้เสียงชนกัน · เน้นทำนอง (มือขวา) ให้เด่นเสมอ · หายใจและยืดเสียงตรงปลายวรรค · ใส่ความเป็นมนุษย์ (ผ่อนหนักเบาและจังหวะสุ่มเล็กน้อย) · และเหยียบเพดัลให้เสียงต่อเนื่อง') }}
      </p>
      <p class="muted" style="margin-bottom: 0">
        <template v-for="(x, i) in seg('อยากดูรายละเอียดเชิงเทคนิคจริง ๆ เปิดดูซอร์สโค้ดได้เลย (เผยแพร่ภายใต้ GPL v3) ที่ {github}')" :key="i"><a v-if="x.slot === 'github'" :href="GH" target="_blank" rel="noopener">GitHub</a><template v-else>{{ x.text }}</template></template>
      </p>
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
      <h3 style="margin-top: 0">{{ t('อยากช่วยทำได้อย่างไร') }}</h3>
      <ul>
        <li>{{ t('อยากช่วยคีย์หรือตรวจเพลง: ติดต่อทีมงานของคริสตจักร เพื่อขอบัญชีทีมแก้เพลง') }}</li>
        <li><template v-for="(x, i) in seg('พบข้อผิดพลาดในเพลงหรือโปรแกรม: แจ้งทีมงานของคริสตจักร หรือเปิด issue ใน {github}')" :key="i"><a v-if="x.slot === 'github'" :href="GH + '/issues'" target="_blank" rel="noopener">GitHub</a><template v-else>{{ x.text }}</template></template></li>
        <li>{{ t('เป็นนักพัฒนา: fork โปรเจกต์ไปต่อยอดได้เลย') }}</li>
      </ul>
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
