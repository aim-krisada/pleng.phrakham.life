// ใบ v3/pleng#156 — FIRST: drop LINE's ?openExternalBrowser=1 before the router reads the address.
import './lib/cleanUrl.js'
import { createApp } from 'vue'
import App from './App.vue'
import router from './router.js'
import { installPageTracking } from './lib/analytics.js'
import './styles.css'
// B001 — floating scroll ↑/↓ buttons. The SAME vanilla file phrakham.life uses
// (self-mounts to <body>, portable by design). It listens on window scroll/resize.
import './lib/pk-scrollnav.js'
// The ONE shared off-canvas drawer core (also vanilla, verbatim from phrakham.life —
// edit-once, no second copy). Registers window.PKDrawer; ShellBar consumes it for the
// mobile ☰ menu so pleng's drawer = phrakham's drawer (left slide + scrim + a11y).
import './lib/pk-drawer.js'
// pwa-install: register the beforeinstallprompt/appinstalled listeners at startup (before the
// Vue app mounts) so the one-shot install event isn't missed. The ☰ drawer's InstallAppTool
// reads this module's reactive state to show a visible "ติดตั้งแอพ" button (Android/desktop)
// or an iOS Safari Share→Add-to-Home-Screen hint. Does NOT touch the manifest or the SW.
import './lib/pwaInstall.js'

// SPA route changes swap page content without a scroll/resize event, so the shared
// script (which re-checks on those events) wouldn't notice the new page height. Nudge it
// with a resize after each navigation so ↑/↓ reflect the new page.
router.afterEach(() => {
  requestAnimationFrame(() => window.dispatchEvent(new Event('resize')))
})

// ใบ v3/pleng#154 — page counting (Google Analytics). Asleep until lib/analytics.js has a GA_ID, and
// even then nothing goes to Google before the visitor says yes on the bar.
installPageTracking(router)

// ใบ v3/pleng#184 — the home-shelf books come from the database (จัดการเล่ม). Until the read answers,
// or if it fails, the site shows the 3 built-in books.
import { loadBooks } from './lib/books.js'
loadBooks()

createApp(App).use(router).mount('#app')

// B107 step 9 — PWA service worker: precache the self-hosted instrument samples + app shell so the
// site loads and plays offline (a church with no signal). Registered in PRODUCTION only — a SW
// intercepting the Vite dev server's on-the-fly modules fights HMR, so offline is tested against a
// real build (`vite build` + `vite preview`). base is './', deployed at the domain root → /sw.js.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    // ?v=<build>: a new script URL on every deploy, so the browser installs the worker again and
    // it precaches THIS build's files. sw.js itself rarely changes, so with a fixed URL the worker
    // was never reinstalled after a deploy and the new hashed chunks (the sound engine, the MP3
    // exporter, the songbook phrasing) were only saved if someone happened to open them online —
    // offline they were missing. The query never changes the scope (scope comes from the path).
    navigator.serviceWorker.register('sw.js?v=' + encodeURIComponent(__BUILD_COMMIT__ + '-' + __BUILD_TIME__)).catch(() => { /* SW optional — app still works online */ })
  })
}
