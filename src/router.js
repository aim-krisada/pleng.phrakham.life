import { createRouter, createWebHashHistory } from 'vue-router'
import { waitForHeight } from './lib/scrollRestore.js'
import SongList from './views/SongList.vue'
// พี่เปา 7 ธ.ค. 2569 "เว็บช้า" — only the home page comes in the first download; every other page is
// its own file, fetched when first opened (the service worker still keeps them all for offline).
// The song page is fetched in the background once the home page is up, so the first song opens fast.
const Studio = () => import('./views/Studio.vue')
const Guide = () => import('./views/Guide.vue')
const NotationStandard = () => import('./views/NotationStandard.vue')
const About = () => import('./views/About.vue')
const Stats = () => import('./views/Stats.vue')
const Changes = () => import('./views/Changes.vue')
const BookNumbers = () => import('./views/BookNumbers.vue')
const BookManage = () => import('./views/BookManage.vue')
const Storage = () => import('./views/Storage.vue')
import { SITE_NAME } from './lib/songName.js'
import { watch } from 'vue'
import { t, uiLang } from './lib/i18n.js'

// Hash history: works on GitHub Pages with zero server config (no 404 fallback needed)
// A song opens in Studio — the single song surface (view or edit, gated by login).
const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    { path: '/', component: SongList },
    { path: '/song/:id', component: Studio },
    { path: '/studio', component: Studio },
    { path: '/guide', component: Guide, meta: { title: 'คู่มือใช้งานโปรแกรม' } },
    { path: '/notation', component: NotationStandard, meta: { title: 'คู่มือทำเพลง' } },
    { path: '/about', component: About, meta: { title: 'เกี่ยวกับเรา' } },
    { path: '/stats', component: Stats, meta: { title: 'สถิติ' } }, // ใบ v3/pleng#163 — team only, the page itself checks the login
    { path: '/changes', component: Changes, meta: { title: 'ประวัติการแก้เพลง' } }, // ใบ v3/pleng#179 — team only, same
    { path: '/storage/:inst?', component: Storage, meta: { title: 'พื้นที่ในเครื่อง' } }, // พี่เอม 13 ธ.ค. 2569 — what this site keeps on the phone
    { path: '/books', component: BookManage, meta: { title: 'จัดการเล่ม' } }, // ใบ v3/pleng#184 — approvers only, the page itself checks
    { path: '/numbers/:book', component: BookNumbers, meta: { title: 'ใส่เลขเพลง' } }, // ใบ v3/pleng#182 — approvers only, the page itself checks
  ],
  // ← / the phone's back button: return to where the reader was. The list draws its songs a moment
  // after the page mounts, so wait (up to 2 s) until the page is tall enough to scroll there.
  scrollBehavior(to, from, saved) {
    if (to.hash) return { el: to.hash, top: 70 }
    if (saved) return waitForHeight(saved)
    return { top: 0 }
  },
})

// Name the tab after the page, so a printed PDF is called e.g. "เพลง.พระคำ.ชีวิต - สถิติ"
// (the print dialog suggests document.title). A song page names itself after the song
// (Studio.vue), so its routes are left alone here. P'Aim 18 พ.ย. 2569 (ใบ v3/pleng#163).
// The page name (meta.title) stays Thai in the route table — it is the translation key; t() picks the
// chosen language when the title is put on the tab, and a language change renames the tab at once.
const SITE_TITLE = document.title
export function pageTitle(route) {
  return route.meta?.title ? `${SITE_NAME} - ${t(route.meta.title)}` : t(SITE_TITLE)
}
function nameTab(to) {
  if (to.path === '/studio' || to.path.startsWith('/song/')) return
  document.title = pageTitle(to)
}
router.afterEach(nameTab)
watch(uiLang, () => nameTab(router.currentRoute.value))

// Warm the song page's file while the reader looks at the list (idle time, after the first page).
router.isReady().then(() => {
  const warm = () => Studio().catch(() => {})
  if (typeof window !== 'undefined' && 'requestIdleCallback' in window) window.requestIdleCallback(warm, { timeout: 4000 })
  else setTimeout(warm, 2000)
})

export default router
