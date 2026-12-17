// เปลี่ยนคีย์แล้วคอร์ดย้ายตาม (ไฟล์เสียง "เปลี่ยน key default" 17 ธ.ค. 2569) — the chords are in and right;
// changing the song key asks once whether every chord (and each ท่อน key) moves with it.
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'

vi.mock('../lib/midi.js', () => ({ songOctave: () => 0, playSong: () => Promise.resolve(true), playEnsemble: () => Promise.resolve(true), stopPlayback: () => {} }))
vi.mock('../supabase.js', () => {
  const makeQuery = () => {
    const q = {}
    for (const m of ['select', 'order', 'is', 'not', 'eq', 'in', 'insert', 'update', 'delete', 'limit']) q[m] = () => q
    q.single = () => Promise.resolve({ data: null, error: null })
    q.then = (res) => Promise.resolve({ data: [], error: null }).then(res)
    return q
  }
  return {
    supabase: {
      from: () => makeQuery(),
      auth: { onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) },
    },
  }
})

import EditorMode from './EditorMode.vue'

const song = (stanzas) => ({
  id: 's-key',
  number: 1,
  title_th: 'ลองย้ายคีย์',
  title_en: '',
  content: {
    version: 2,
    key: 'C',
    timeSignature: '4/4',
    stanzas,
    arrangement: [
      { stanza: 'A', label: 'ข้อ 1', syllables: [] },
      { stanza: 'A', label: 'รับ', syllables: [], key: 'A' },
    ],
  },
})
const WITH_CHORDS = [{ id: 'A', lines: [[{ type: 'segment', chord: 'C', note: '1 2' }, { type: 'segment', chord: 'G/B', note: '3 4' }], [{ type: 'segment', chord: 'Am7', note: '5 5' }]] }]
const NO_CHORDS = [{ id: 'A', lines: [[{ type: 'segment', chord: '', note: '1 2 3 4' }]] }]

beforeEach(() => {
  document.body.innerHTML = '<div id="shell-title"></div><div id="shell-menus"></div>'
  Element.prototype.scrollIntoView = () => {}
})

async function mountEd(stanzas = WITH_CHORDS) {
  const w = mount(EditorMode, {
    props: { song: song(stanzas), tier: 'approver', active: true },
    attachTo: document.body,
    global: { stubs: { Icon: true, 'router-link': true, ExportTool: true, DockKey: true, ComboSelect: true, SongSheet: true, StudioDock: true } },
  })
  await nextTick()
  await nextTick()
  w.vm.settingsOpen = true
  await nextTick()
  return w
}
const chords = (w) => w.vm.stanzas[0].lines.flatMap((l) => l.bars.flatMap((b) => b.segments.map((s) => s.chord)))
const askBox = (w) => w.find('.ed-key-ask')
const btn = (w, re) => askBox(w).findAll('button').find((b) => re.test(b.text()))

describe('เปลี่ยนคีย์แล้วคอร์ดย้ายตาม', () => {
  it('C → D asks, and ย้าย moves every chord (slash bass too) and the ท่อน key', async () => {
    const w = await mountEd()
    w.vm.setSongKey('D')
    await nextTick()
    expect(w.vm.opts.key).toBe('D')
    expect(chords(w)).toEqual(['C', 'G/B', 'Am7']) // nothing moved until asked
    expect(askBox(w).text()).toContain('C')
    expect(askBox(w).text()).toContain('D')
    await btn(w, /ย้ายคอร์ด/).trigger('click')
    expect(chords(w)).toEqual(['D', 'A/C#', 'Bm7'])
    expect(w.vm.arrangement[1].key).toBe('B')
    expect(w.vm.arrangement[0].key || '').toBe('')
    expect(askBox(w).exists()).toBe(false)
  })

  it('ไม่ต้องย้าย keeps the chords and the new key name', async () => {
    const w = await mountEd()
    w.vm.setSongKey('D')
    await nextTick()
    await btn(w, /ไม่ต้องย้าย/).trigger('click')
    expect(w.vm.opts.key).toBe('D')
    expect(chords(w)).toEqual(['C', 'G/B', 'Am7'])
    expect(askBox(w).exists()).toBe(false)
  })

  it('picking twice before answering moves from the key the chords are in (C → D → F = up 5)', async () => {
    const w = await mountEd()
    w.vm.setSongKey('D')
    w.vm.setSongKey('F')
    await nextTick()
    await btn(w, /ย้ายคอร์ด/).trigger('click')
    expect(chords(w)).toEqual(['F', 'C/E', 'Dm7'])
  })

  it('back to the old key before answering → no question', async () => {
    const w = await mountEd()
    w.vm.setSongKey('D')
    w.vm.setSongKey('C')
    await nextTick()
    expect(askBox(w).exists()).toBe(false)
  })

  it('a song without chords just changes the key, no question', async () => {
    const w = await mountEd(NO_CHORDS)
    w.vm.setSongKey('G')
    await nextTick()
    expect(w.vm.opts.key).toBe('G')
    expect(askBox(w).exists()).toBe(false)
  })

  it('the move is saved: the published content carries the moved chords', async () => {
    const w = await mountEd()
    w.vm.setSongKey('Eb')
    await nextTick()
    await btn(w, /ย้ายคอร์ด/).trigger('click')
    expect(chords(w)).toEqual(['Eb', 'Bb/D', 'Cm7'])
    const c = w.vm.previewContent
    expect(c.key).toBe('Eb')
    expect(JSON.stringify(c.stanzas)).toContain('Bb/D')
    expect(c.arrangement[1].key).toBe('C') // A moved up 3 = C
  })
})
