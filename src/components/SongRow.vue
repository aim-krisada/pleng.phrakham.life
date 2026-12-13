<script setup>
import { lacksUiLang } from '../lib/songLangNames.js'
import { shownTitle } from '../lib/songTitle.js'
// ONE song row — พี่เอม 18 พ.ย. 2569: "ถ้าทำที่เดียวกันมันก็จะต้องเปลี่ยนที่เดียวและทุกที่ได้หมด".
// Every list of songs on the home page uses this: the songs in a เล่ม, เพลงที่ชอบ, and a list someone
// sent (ใบ v3/pleng#152 · #153 · #158). Change the row here and all of them change together.
//
// ★ and ✏️ are SIBLINGS of the row link, never inside it (a button inside a link is the nesting
// this list avoids — a screen reader announces both, and a tap would also open the song).
import { useRouter } from 'vue-router'
import FavStar from './FavStar.vue'
import Icon from './Icon.vue'
import { showVerifiedBadge, showUnverifiedBadge, songBookName } from '../lib/bookshelf.js'
import { songRefLabels } from '../lib/bookCodes.js'
import { WORK_WORDS as W } from '../i18n/workWords.js'
import { noteOpenFrom } from '../lib/analytics.js'
import { t } from '../lib/i18n.js'

const props = defineProps({
  song: { type: Object, required: true },
  loggedIn: { type: Boolean, default: false },
  // where the song was opened from, for the stats page ('book' | 'fav')
  from: { type: String, default: 'book' },
  // ★ on the row. Off on เพลงที่ชอบ: every song there is a favourite, so a star on each says nothing
  // (G + N review 13 ธ.ค. 2569) — taking one away is in that page's แก้ไข mode instead.
  star: { type: Boolean, default: true },
  // the song the เพลงที่ชอบ player is on: '' | 'playing' | 'paused' | 'preparing' (lib/favQueue.js)
  now: { type: String, default: '' },
  // "กำลังเตรียมเพลง 45%" — on this row, the song it is about (not in the bottom bar)
  note: { type: String, default: '' },
  // เสียงเพลงนี้ (กับเครื่องดนตรีที่เลือกอยู่) เก็บไว้ในเครื่องแล้ว — เล่นได้ทันทีไม่ใช้เน็ต (lib/favAudioStore.js).
  // Shown only when true: a song not kept has no mark (Spotify / YouTube Music: the mark means "downloaded").
  kept: { type: Boolean, default: false },
})

const router = useRouter()
// ✏️ → open this song straight in the editor (no stop at the practice page first)
function openEdit() {
  router.push(`/song/${props.song.id}?mode=edit`)
}
</script>

<template>
  <div class="song-row-wrap" :class="{ 'has-star': star }">
    <FavStar v-if="star" :id="song.id" :title="shownTitle(song)" class="in-card" />
    <router-link
      :to="`/song/${song.id}`" class="song-row" :class="now && `now-${now}`"
      :aria-current="now ? 'true' : null" @click="noteOpenFrom(from)"
    >
      <span class="no">
        <!-- the playing song: 3 moving bars in place of the number's left edge (Spotify / Apple Music
             mark the playing row this way) · still when paused, preparing, or reduce-motion -->
        <span v-if="now" class="eq" :class="{ live: now === 'playing' }" aria-hidden="true"><i /><i /><i /></span>
        {{ song.number != null ? song.number : '–' }}
      </span>
      <!-- พี่เอม 13 ธ.ค. 2569 (Android, ภาพหน้าจอ): ชื่อเพลงถูกบีบเป็นคอลัมน์แคบ ตัดคำละบรรทัด แถวเดียวสูงเกือบเต็มจอ
           ⇒ ชื่อเต็มความกว้างแถว แล้วป้ายทั้งหมด (สถานะ · เล่ม · ภาษา · คีย์) ลงไปอยู่บรรทัดใต้ชื่อ -->
      <span class="row-main">
        <span class="ttl">{{ shownTitle(song) }}</span>
        <span class="row-tags">
          <span v-if="showVerifiedBadge(song, loggedIn)" class="badge ok row-status" :title="W.done">✓ {{ W.done }}</span>
          <span v-else-if="showUnverifiedBadge(song, loggedIn)" class="badge pending row-status" :title="W.unfinished">{{ W.unfinished }}</span>
          <!-- พี่เอม 13 ธ.ค. 2569: "เหลือแค่เล่มพอ ... ที่เหลือไม่ต้องแสดง" — ใต้ชื่อมีแค่เล่ม (เล่มของเพลงเอง
               เมื่อไม่ได้อยู่ในหน้าเล่มนั้น + เล่มอื่นที่อ้างถึง) · ป้ายภาษาและคีย์เอาออก (ภาษา/คีย์ยังดูได้ในหน้าเพลง) -->
          <span v-if="from !== 'book'" class="book">{{ songBookName(song) }}</span>
          <span v-for="r in songRefLabels(song)" :key="r" class="book">{{ r }}</span>
          <!-- หน้าจอ English / 中文 แต่เพลงนี้มีแค่เนื้อไทย (N + G · พี่เอม 13 ธ.ค. 2569) -->
          <span v-if="lacksUiLang(song)" class="only-th" data-test="row-only-th">{{ t('มีแต่เนื้อไทย') }}</span>
          <!-- last: the book comes first, as on every other row -->
          <span v-if="kept" class="kept" data-test="row-kept"><Icon name="circle-arrow-down" :size="14" />{{ t('ฟังได้ไม่มีเน็ต') }}</span>
        </span>
        <span v-if="note" class="row-note" data-test="row-note">{{ note }}</span>
      </span>
    </router-link>
    <!-- เห็นเฉพาะเมื่อล็อกอิน · เปิดเพลงนี้ในหน้าแก้ไขทันที (ไม่ต้องแวะหน้าฝึกร้อง)
         ป้ายชื่อบอกชื่อเพลงด้วย เพราะในรายการมีปุ่มนี้เป็นสิบ ๆ ปุ่มที่หน้าตาเหมือนกัน
         ⛔ ไม่ซ่อนด้วย @media (hover) — เครื่องพี่เอมเป็นจอสัมผัสที่ต่อเมาส์ ปุ่มจะหายไป -->
    <button
      v-if="loggedIn"
      type="button"
      class="row-edit"
      :aria-label="`แก้ไข ${song.title_th}`"
      :title="`แก้ไข ${song.title_th}`"
      @click="openEdit"
    ><span aria-hidden="true">✏️</span></button>
  </div>
</template>

<style>
.song-row .only-th { color: var(--muted); font-size: var(--fs-xs); align-self: center; }
/* NOT scoped on purpose: the รอตรวจ draft rows on the home page (SongList .draft-pick) reuse
   .song-row so they look the same — one look for every row of songs, defined here only. */
/* ★ sits on the left edge of the row, inside its frame (พี่เอม 5 พ.ย. 2569) — still a sibling of the link */
.song-row-wrap > .in-card { position: absolute; left: 2px; top: 5px; z-index: 1; }
.song-row-wrap.has-star > .song-row { padding-left: calc(var(--touch-min) + 2px); }
/* ห่อ "ลิงก์แถว + ปุ่มแก้ไข" ให้เป็นพี่น้องกัน ⛔ ไม่ใช่ปุ่มซ้อนในลิงก์ (โครงที่ผิดกติกา).
   ตัวห่อไม่มีหน้าตาของตัวเอง — กรอบและพื้นยังเป็นของ .song-row เหมือนเดิมทุกประการ */
.song-row-wrap { position: relative; display: flex; align-items: center; gap: var(--sp-2); width: 100%; min-width: 0; }
/* แถวเรียบ ไม่มีกรอบการ์ด (พี่เอม 13 ธ.ค. 2569 "ทำ" · ตรวจกับ G: Material 3 Lists / Divider) —
   เส้นบางคั่นใต้แถว เริ่มที่ตัวแถว ⇒ ในเพลงที่ชอบเส้นเริ่มหลังช่องติ๊ก (inset divider) · กดแล้วพื้นเข้มขึ้น (pressed state) */
.song-row {
  display: flex;
  align-items: flex-start;
  gap: var(--sp-3);
  flex: 1 1 auto;
  min-width: 0;
  background: transparent;
  border: none;
  border-bottom: 1px solid var(--line);
  border-radius: 0;
  padding: var(--sp-3) var(--sp-2);
  cursor: pointer;
  color: var(--ink);
  text-decoration: none;
  min-height: var(--touch-min);
}
.song-row:hover { background: var(--cream-hover); }
.song-row:active { background: var(--cream); }
/* the song now playing (เพลงที่ชอบ): tinted row + title in the brand colour + moving bars — three cues, no frame,
   so it never rests on colour alone (WCAG 1.4.1) */
.song-row[class*="now-"] { background: var(--cream); }
.song-row[class*="now-"] .ttl { color: var(--brand); } /* colour only ⛔ not bold — bold is wider, the title rewraps and the row jumps when a song starts */
.song-row .no { display: inline-flex; align-items: baseline; justify-content: flex-end; gap: 6px; }
.song-row .eq { display: inline-flex; align-items: flex-end; gap: 2px; height: 0.8em; }
.song-row .eq i { display: block; width: 3px; height: 40%; background: var(--brand); border-radius: 1px; }
.song-row .eq i:nth-child(2) { height: 100%; }
.song-row .eq i:nth-child(3) { height: 65%; }
.song-row .eq.live i { animation: eq-bounce 0.9s ease-in-out infinite; }
.song-row .eq.live i:nth-child(2) { animation-delay: -0.3s; }
.song-row .eq.live i:nth-child(3) { animation-delay: -0.6s; }
@keyframes eq-bounce { 0%, 100% { height: 30%; } 50% { height: 100%; } }
@media (prefers-reduced-motion: reduce) { .song-row .eq.live i { animation: none; } }
.song-row .kept { display: inline-flex; align-items: center; gap: 3px; font-size: var(--fs-sm); color: #2e7d32; /* 5.1:1 on white / cream */ }
.song-row .row-note { font-size: var(--fs-sm); color: var(--muted); }
/* ✏️ เปิดเพลงนี้ในหน้าแก้ไขทันที (ล็อกอินแล้วเท่านั้น).
   กว้าง 44px สูงเท่าแถว — เกินขั้นบังคับ WCAG 2.2 · 2.5.8 (AA = 24px · 44px คือขั้น AAA).
   ⛔ ไม่ซ่อนด้วย @media (hover: hover) — เครื่องพี่เอมเป็นจอสัมผัสที่ต่อเมาส์แล้วรายงานว่า
   hover:none ⇒ ปุ่มจะหายไปทั้งที่มีเมาส์อยู่ (บทเรียนเดิมของโปรเจกต์นี้) */
.row-edit {
  flex: 0 0 auto;
  width: var(--touch-min);
  /* ความสูงคงที่ ⛔ ไม่ยืดตามความสูงแถว — แถวที่ชื่อยาวจะสูงถึง 400px ที่จอ 360px และปุ่มดินสอ
     ที่สูง 400px อ่านไม่ออกว่าเป็นปุ่ม (G ท้วงข้อเดียวกันนี้ไว้รอบก่อน) · วัดจริงแล้วที่ 360px:
     ยืดได้ = สูง 84-400px · ล็อกไว้ = 44px ทุกแถว */
  height: var(--touch-min);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: var(--cream);
  border: 1px solid var(--line);
  border-radius: 8px;
  color: var(--ink);
  font: inherit;
  font-size: var(--fs-base);
  cursor: pointer;
}
.row-edit:hover { background: var(--cream-hover); border-color: var(--brand); }
/* number/key/status hold the FIRST line when a long title wraps (2c) */
.song-row .no,
.song-row .key,
.song-row .row-status { align-self: flex-start; }
/* ชื่อเต็มบรรทัด · ป้ายอยู่ใต้ชื่อ (พี่เอม 13 ธ.ค. 2569) — the title takes the whole row width, so it
   wraps only where a real phrase is long; the tags wrap among themselves on the line below */
.song-row .row-main { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: 4px; }
.song-row .row-tags { display: flex; flex-wrap: wrap; align-items: center; gap: 4px var(--sp-2); }
.song-row .row-tags:empty { display: none; }
.song-row .no {
  min-width: 2.4em;
  text-align: right;
  color: var(--brand);
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  flex: 0 0 auto;
}
.song-row .ttl {
  flex: 1 1 auto;
  min-width: 0;
  white-space: normal;      /* was nowrap — show the whole name, wrap instead of clip (2c) */
  overflow-wrap: anywhere;  /* an over-long unbroken token wraps rather than pushing width */
}
/* ป้ายเล่ม ใต้ชื่อเพลง ("เล่มใหญ่" · "เล่มเล็ก 282") · .key = ป้ายวันที่ของแถวงานร่าง "รอตรวจ" (SongList .draft-pick) */
.song-row .book,
.song-row .key {
  color: var(--muted);
  font-size: var(--fs-xs);
  border: 1px solid var(--line);
  border-radius: 12px;
  padding: 1px var(--sp-2);
  white-space: nowrap;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
}
/* ป้ายสถานะในแถวเพลง (ทีมเท่านั้น · v-if loggedIn) — เคยซ่อนบนจอแคบเพราะบีบชื่อเพลง
   (วัด 360px เล่มใหญ่: ใส่ป้ายข้างชื่อ = รายการยาวเกือบเท่าตัว). ตอนนี้ป้ายอยู่บรรทัดใต้ชื่อแล้ว
   แต่พี่เอม 13 ธ.ค. 2569 ขอให้ใต้ชื่อเหลือแค่เล่ม ⇒ บนจอแคบซ่อนเหมือนเดิม แสดงตั้งแต่ 640px */
.song-row .row-status { display: none; }
@media (min-width: 640px) { .song-row .row-status { display: inline; flex: 0 0 auto; } }
/* ป้าย "✓ ตรวจแล้ว" สีเขียว · "ยังทำไม่เสร็จ" สีเทา — ต้องอยู่ที่นี่ ⛔ ไม่ใช่ที่หน้าแรกอย่างเดียว:
   สีของป้ายในหน้าแรกเป็นแบบ scoped จึงไม่ถึงแถวที่ย้ายมาเป็นชิ้นนี้ (ใบ v3/pleng#158, 18 พ.ย. 2569)
   ⇒ ป้ายในแถวขึ้นเป็นตัวดำไม่มีพื้น พี่เปาทัก 20 พ.ย. 2569 ว่าอยากได้สีเขียวเหมือนเดิม.
   สีชุดเดียวกับป้ายบนการ์ดค้นหาในหน้าแรก (.badge.ok / .badge.pending) */
.song-row .badge {
  border-radius: 12px;
  padding: 1px var(--sp-2);
  font-size: var(--fs-xs);
  white-space: nowrap;
}
.song-row .badge.ok { background: #e7f4e9; color: #2e6b3b; border: 1px solid #b7ddbf; }
.song-row .badge.pending { background: #eef0f2; color: #4a4f57; border: 1px solid #cfd4da; }

</style>
