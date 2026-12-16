<script setup>
// คู่มือใช้งานโปรแกรม (/#/guide) — for people who OPEN the site to read / sing / print.
// Plain primary-school Thai · cut to the minimum 16 ธ.ค. 2569 (พี่เอม: เขียนให้น้อยที่สุด)
// It keeps ② "ใช้เว็บนี้ยังไง" (full) + a SHORT note-reading intro (just enough to sing along).
// The detailed writing rules (symbol tables, accidentals trap, tie/slur, combos, references)
// moved to the song-makers' page "มาตรฐานการเขียนโน้ต" (/#/notation) — a bridge box links there.
import NoteRow from '../components/NoteRow.vue'
import Icon from '../components/Icon.vue'
</script>

<template>
  <div class="reading-page">
    <div class="card">
      <h2 style="margin-top: 0">คู่มือใช้งานโปรแกรม</h2>
      <p style="margin-bottom: 0">
        มี 2 เรื่อง: <a href="#/guide#notation">① อ่านโน้ตตัวเลข</a> ·
        <a href="#/guide#howto">② ใช้เว็บนี้ยังไง</a>
      </p>
    </div>

    <!-- ① SHORT note intro — just enough to sing along. The full writing standard lives on
         /#/notation. #notation anchor kept so old links still land here. -->
    <div class="card" id="notation">
      <h2 style="margin-top: 0">① อ่านโน้ตตัวเลข</h2>
      <p>
        เพลงในเว็บนี้ใช้<strong>โน้ตตัวเลข</strong> อ่านง่ายกว่าโน้ตห้าเส้น จำแค่นี้ก็ร้องตามได้:
      </p>
      <ul>
        <li><strong>1 2 3 4 5 6 7</strong> คือ <strong>โด เร มี ฟา ซอล ลา ที</strong></li>
        <li>หัวเพลงเขียนว่า <strong>E 4/4</strong> แปลว่า โด คือเสียง E และห้องหนึ่งมี 4 จังหวะ</li>
        <li><strong>จุดใต้</strong>ตัวเลข = เสียงต่ำลง · <strong>จุดบน</strong>ตัวเลข = เสียงสูงขึ้น</li>
        <li><strong>ขีด <code>-</code></strong> = ลากเสียงยาวต่อ · <strong>เส้นใต้</strong>ตัวเลข = ร้องเร็วขึ้น</li>
        <li><strong>𝄐</strong> เหนือตัวเลข = ลากเสียงตัวนั้นให้ยาว ยาวแค่ไหนแล้วแต่ผู้นำเพลง</li>
        <li><strong><code>|</code></strong> = เส้นกั้นห้อง</li>
      </ul>
      <p class="muted" style="margin-bottom: 4px">ลองอ่านดู:</p>
      <p class="intro-demo"><NoteRow notes="5 5 6 5 1' 7" /><span class="bar-line demo-bar" aria-hidden="true"></span><NoteRow notes="5 - - -" /></p>

      <p class="bridge-box">
        <Icon name="pencil" :size="20" class="bridge-ico" />
        <span>
          <strong>อยากเขียนเพลงเอง?</strong> วิธีเขียนโน้ตให้เหมือนกันทั้งคลัง อยู่ที่
          <a href="#/notation">คู่มือทำเพลง →</a>
        </span>
      </p>
    </div>

    <!-- พี่เอม 16 ธ.ค. 2569: เขียนให้น้อยที่สุด จะได้ผิดน้อยที่สุด · ภาษาตรวจกับ N + G แล้ว
         ชื่อปุ่มในตัวหนาต้องตรงกับบนจอ -->
    <div class="card" id="howto">
      <h2 style="margin-top: 0">② ใช้เว็บนี้ยังไง</h2>
      <ul style="margin-bottom: 0">
        <li><strong>หาเพลง</strong> — พิมพ์ชื่อเพลง เลขเพลง คำในเนื้อร้อง หรือตัวเลขโน้ตในช่องค้นหา หรือกดเปิดเล่ม</li>
        <li><strong>เพลงที่ชอบ</strong> — กด ☆ ที่เพลง เพื่อเก็บไว้ใน <strong>★ เพลงที่ชอบ</strong> บนหน้าแรก</li>
        <li><strong>ฟังต่อกันหลายเพลง</strong> — ติ๊กเล่มหรือเพลงที่อยากฟัง แล้วกด ▶ ที่แถบล่างจอ
          เลือกเสียงเปียโนหรือกีตาร์ได้ที่ปุ่มขวาของแถบ</li>
        <li><strong>ฝึกร้อง</strong> — เปิดเพลงแล้วกด ▶ คำที่กำลังร้องจะเปลี่ยนสี ปรับคีย์และความเร็วได้ที่แถบล่าง</li>
        <li><strong>ตัวหนังสือและภาษา</strong> — กด <strong>Aa</strong> เพื่อขยายตัวหนังสือ หรือเปลี่ยนภาษาหน้าจอ</li>
        <li><strong>ส่งให้เพื่อน</strong> — กด <strong>แชร์</strong> เพื่อส่งหน้านี้ให้เพื่อน</li>
        <li><strong>พิมพ์</strong> — กดปุ่มดาวน์โหลดในหน้าเพลง แล้วเลือก <strong>พิมพ์ / บันทึกเป็น PDF (A4)</strong></li>
        <li><strong>ใช้แบบไม่มีเน็ต</strong> — กด <strong>ติดตั้งแอพ</strong> ที่หน้าแรก หรือในเมนู ☰</li>
        <li><strong>เขียนเพลงหรือแก้เพลง</strong> — ทีมงานต้องเข้าสู่ระบบ หากไม่มีบัญชี ให้เขียนเสร็จแล้วกดดาวน์โหลด
          เลือก <strong>ดาวน์โหลดข้อมูลเพลง (JSON)</strong> แล้วส่งไฟล์มาที่
          <a href="mailto:pleng@phrakham.life">pleng@phrakham.life</a> ·
          ดูวิธีเขียนโน้ตที่ <a href="#/notation">คู่มือทำเพลง</a></li>
      </ul>
    </div>
  </div>
</template>

<style scoped>
.intro-demo { font-size: 20px; display: flex; align-items: stretch; flex-wrap: wrap; color: var(--note-blue); }
.intro-demo .demo-bar { height: auto; align-self: stretch; margin: 0 10px; }
/* bridge to the song-makers' standard page — a soft brand-tinted well (Gestalt common region,
   not a hard box), with the pencil glyph marking "this is for authoring". */
.bridge-box {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  margin: 18px 0 0;
  padding: 12px 14px;
  border-radius: 10px;
  background: #f6f3ee;
  border: 1px solid #e2d8c8;
  border-left: 4px solid var(--brand);
}
.bridge-ico { flex: 0 0 auto; color: var(--brand); margin-top: 2px; }
</style>
