// พี่เอม 18 พ.ย. 2569 — "ถ้าทำที่เดียวกันมันก็จะต้องเปลี่ยนที่เดียวและทุกที่ได้หมด":
// every list of songs on the home page draws its rows with SongRow.vue, never its own copy.
import { describe, it, expect, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { mount } from '@vue/test-utils'

vi.mock('vue-router', () => ({ useRouter: () => ({ push() {} }) }))
import SongRow from './SongRow.vue'

const HERE = dirname(fileURLToPath(import.meta.url))
const LIST = readFileSync(join(HERE, '..', 'views', 'SongList.vue'), 'utf8')
const RouterLink = { name: 'RouterLink', props: ['to'], template: '<a :href="to"><slot /></a>' }
const song = (lyrics) => ({
  id: 'x', number: 7, title_th: 'ดวงตะวัน', verified: true,
  content: { version: 2, key: 'D', stanzas: [{ id: 'A', lines: [[{ type: 'segment', note: '1 2' }]] }],
    arrangement: [{ stanza: 'A', syllables: ['ดวง', 'ตะวัน'], ...(lyrics ? { lyrics } : {}) }] },
})
const row = (s, loggedIn = false) => mount(SongRow, { props: { song: s, loggedIn }, global: { stubs: { RouterLink, 'router-link': RouterLink } } })

describe('one song row for every list', () => {
  it('the book, เพลงที่ชอบ and a sent list all use SongRow — no list keeps its own row', () => {
    expect(LIST).toMatch(/<SongRow v-for="s in incomingSongs"/)
    // ในเล่ม: แต่ละแถวอยู่ข้างช่องติ๊กเลือกเล่น (พี่เปา · พี่เอม 13 ธ.ค. 2569) ยังเป็น SongRow ตัวเดียว
    expect(LIST).toMatch(/v-for="s in inBook"[^>]*class="fq-row">[\s\S]*?<SongRow :song="s"/)
    // เพลงที่ชอบ: each row sits beside its ▶ tick box (lib/favQueue.js), still the one SongRow
    expect(LIST).toMatch(/v-for="(?:s|\(s, i\)) in favList"[^>]*class="fq-row">[\s\S]*?<SongRow :song="s"/)
    expect(LIST).not.toMatch(/<router-link[^>]*class="song-row"/)
  })

  // พี่เอม 13 ธ.ค. 2569: "เหลือแค่เล่มพอ ... ที่เหลือไม่ต้องแสดง" — no language / key tags on a row
  it('a row shows number, title and only its books under the title; ✏️ only when logged in', () => {
    const w = row(song({ en: ['Sun', 'shine'] }))
    expect(w.find('.no').text()).toBe('7')
    expect(w.find('.ttl').text()).toBe('ดวงตะวัน')
    expect(w.find('.lang').exists()).toBe(false)
    expect(w.find('.key').exists()).toBe(false)
    expect(w.find('.row-edit').exists()).toBe(false)
    expect(row(song(), true).find('.row-edit').exists()).toBe(true)
  })

  it('outside its own book the row names the book; inside the book it does not repeat it', () => {
    const inFav = mount(SongRow, { props: { song: song(), from: 'fav' }, global: { stubs: { RouterLink, 'router-link': RouterLink } } })
    expect(inFav.findAll('.book').length).toBeGreaterThan(0)
    expect(row(song()).findAll('.book')).toHaveLength(0)
  })

  // พี่เปา 20 พ.ย. 2569: ป้าย ✓ ตรวจแล้ว ในแถวเพลงกลายเป็นตัวดำ — สีเขียวอยู่ในหน้าแรกแบบ scoped
  // จึงไม่ถึงแถวที่ย้ายมาเป็นชิ้นนี้. สีของป้ายต้องอยู่กับแถวเอง
  it('the ✓ ตรวจแล้ว badge in a row is green, styled by the row itself', () => {
    const w = row(song(), true)
    expect(w.find('.badge.ok').text()).toContain('ตรวจแล้ว')
    const ROW = readFileSync(join(HERE, 'SongRow.vue'), 'utf8')
    const css = ROW.slice(ROW.indexOf('<style'))
    expect(css).not.toMatch(/<style[^>]*scoped/)
    expect(css).toMatch(/\.song-row \.badge\.ok \{[^}]*background: #e7f4e9[^}]*color: #2e6b3b/)
    expect(css).toMatch(/\.song-row \.badge\.pending \{[^}]*background: #eef0f2/)
  })
})

describe('แถวเพลงที่กำลังเล่น · ไม่มีดาว (เพลงที่ชอบ · G + N 13 ธ.ค. 2569)', () => {
  const s = { id: 'x1', number: 66, title_th: 'นามพระเยซู', category: 'ก' }
  const mk = (props) => mount(SongRow, { props: { song: s, ...props }, global: { stubs: { RouterLink, 'router-link': RouterLink } } })
  it('star off → no ★ and no star padding', () => {
    const w = mk({ star: false })
    expect(w.find('[data-test="fav-star"]').exists()).toBe(false)
    expect(w.find('.song-row-wrap').classes()).not.toContain('has-star')
  })
  it('the playing song: marked current, moving bars, nothing on other rows', () => {
    const w = mk({ now: 'playing' })
    expect(w.find('.song-row').classes()).toContain('now-playing')
    expect(w.find('.song-row').attributes('aria-current')).toBe('true')
    expect(w.find('.eq.live').exists()).toBe(true)
    const other = mk({})
    expect(other.find('.eq').exists()).toBe(false)
    expect(other.find('.song-row').attributes('aria-current')).toBeUndefined()
  })
  it('preparing: still bars and the % line on the row', () => {
    const w = mk({ now: 'preparing', note: 'กำลังเตรียมเพลง 45%' })
    expect(w.find('.eq').classes()).not.toContain('live')
    expect(w.find('[data-test="row-note"]').text()).toBe('กำลังเตรียมเพลง 45%')
  })
})
