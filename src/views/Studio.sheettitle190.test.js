// ใบ v3/pleng#190 — พี่เอม 6 ธ.ค. 2569: แผ่นเพลง "ไม่มีชื่อภาษาอังกฤษ". The paper's title follows the language
// buttons the same way ฝึกร้อง does: Thai + English ⇒ the English title under the Thai one; English only ⇒
// the English title; Thai only ⇒ as before.
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { nextTick } from 'vue'

let ROUTE = { params: {}, query: {} }
let ROW = null

vi.mock('vue-router', () => ({ useRoute: () => ROUTE, useRouter: () => ({ push() {} }) }))
vi.mock('../supabase.js', () => {
  const makeQuery = () => {
    const q = {}
    for (const m of ['select', 'order', 'is', 'not', 'eq', 'in', 'insert', 'update', 'delete', 'limit']) q[m] = () => q
    q.single = () => Promise.resolve({ data: ROW, error: null })
    q.then = (res) => Promise.resolve({ data: [], error: null }).then(res)
    return q
  }
  return { supabase: { from: () => makeQuery(), auth: { getSession: () => Promise.resolve({ data: { session: null } }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) } } }
})

import Studio from './Studio.vue'
import SongSheet from '../components/SongSheet.vue'
import { songLangChoice } from '../store.js'

const stubs = {
  SongViewer: { name: 'SongViewer', props: ['song'], template: '<div class="stub-viewer" />' },
  SongSheet: { name: 'SongSheet', props: ['content', 'songTitle', 'songSubtitle', 'songHead', 'bookRefs', 'langs'], template: '<div class="stub-sheet" />' },
  EditorMode: { name: 'EditorMode', props: ['song', 'tier', 'active'], emits: ['change', 'save'], template: '<div class="stub-editor" />' },
  Icon: true,
}
const CONTENT = {
  version: 2, key: 'C', timeSignature: '3/4',
  stanzas: [{ id: 'A', lines: [[{ type: 'segment', note: '1 2' }]] }],
  arrangement: [{ stanza: 'A', syllables: ['พระ', 'บิดา'], lyrics: { en: ['Ab', '-ba'] } }],
}

beforeEach(() => {
  document.body.innerHTML = '<div id="shell-title"></div><div id="shell-menus"></div>'
  ROUTE = { params: { id: 's39' }, query: {} }
  ROW = { id: 's39', number: 39, title_th: 'พระบิดาเจ้าเราขอเข้าเฝ้า', title_en: 'Abba, We Come', category: 'big', content: CONTENT }
})
async function open(langs) {
  songLangChoice.value = langs
  const w = mount(Studio, { global: { stubs } })
  await flushPromises()
  await nextTick()
  return w.findComponent(SongSheet)
}

describe('ใบ#190 — the English title on the paper', () => {
  it('Thai + English: Thai title, English title under it', async () => {
    const s = await open(['th', 'en'])
    expect(s.props('songTitle')).toBe('39. พระบิดาเจ้าเราขอเข้าเฝ้า')
    expect(s.props('songSubtitle')).toBe('Abba, We Come')
  })
  it('English only: the English title alone', async () => {
    const s = await open(['en'])
    expect(s.props('songTitle')).toBe('39. Abba, We Come')
    expect(s.props('songSubtitle')).toBe('')
  })
  it('Thai only: as before', async () => {
    const s = await open(['th'])
    expect(s.props('songTitle')).toBe('39. พระบิดาเจ้าเราขอเข้าเฝ้า')
    expect(s.props('songSubtitle')).toBe('')
  })
})
