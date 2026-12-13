/* pwaInstall.js — the ONE install logic behind every "ติดตั้งแอพ" button (ใบ v3/pleng#156).
 *
 * WHY THIS FILE EXISTS
 *   pleng already ships a full PWA (public/site.webmanifest + public/sw.js precache the
 *   samples for offline; registered in main.js). What was missing is a VISIBLE way to install
 *   that works the same on every device. The home page card (InstallCard.vue) and the ☰ drawer
 *   row (InstallAppTool.vue) both call startInstall(); this module decides what one tap does:
 *
 *     1. in-app browsers (LINE · Facebook · Messenger · Instagram) cannot install at all →
 *        a sheet that sends the page to the real browser (LINE: ?openExternalBrowser=1 ·
 *        Android Meta apps: a Chrome intent:// link · iOS Meta apps: text steps only).
 *        Samsung Internet on Android gets the same Chrome hand-off (ใบ #157 — see samsungSheet).
 *     2. the browser gave us beforeinstallprompt → its own install dialog, at once.
 *     3. no such event → a sheet of numbered steps (max 3) for THIS browser:
 *        iOS Safari · iOS Chrome/Edge/Firefox · Android (Firefox, Chrome before its
 *        engagement check) · anything else (generic).
 *   When beforeinstallprompt arrives later, the same button turns into step 2 by itself,
 *   because the decision is made at tap time, never cached.
 *
 *   Design: install-design.html (owner-approved 8 พ.ย. 2569). Thai menu labels of each
 *   browser come from the browsers' docs — they still need checking on real phones.
 *
 * WHY A MODULE, NOT COMPONENT-LOCAL STATE
 *   `beforeinstallprompt` fires ONCE, early, on window — often before any Vue component
 *   mounts. main.js imports this module at startup, so the listener is registered before
 *   createApp().mount() and the captured event survives until a button is tapped.
 */
import { ref, watch } from 'vue'
import { t, uiLang } from './i18n.js'

// Android/Chrome/Edge/desktop captured a beforeinstallprompt we can replay via a button.
export const canInstall = ref(false)
// The app is running as an installed PWA (Android/desktop standalone, or iOS home-screen).
export const isStandalone = ref(detectStandalone())

// The stashed BeforeInstallPromptEvent — replayed once when the user taps "ติดตั้งแอพ".
let deferredPrompt = null

function detectStandalone() {
  if (typeof window === 'undefined') return false
  const mm = typeof window.matchMedia === 'function'
    && window.matchMedia('(display-mode: standalone)').matches
  // iOS Safari doesn't support the display-mode media query; it exposes navigator.standalone.
  const iosStandalone = window.navigator && window.navigator.standalone === true
  return Boolean(mm || iosStandalone)
}

// ---- which browser is this? (pure — unit-tested with real user-agent strings) ----------------
// Returns { inApp: 'line'|'meta'|null, app, ios, ipad, android, browser, safariMajor }.
//   browser: 'safari' | 'chrome-ios' | 'edge-ios' | 'firefox-ios' | 'samsung' | 'firefox'
//            | 'chrome' | 'other'
export function browserInfo(ua = '', nav = {}) {
  const s = String(ua || '')
  // iPadOS 13+ reports itself as a Mac — a Mac with a touch screen is an iPad.
  const ipad = /iPad/.test(s) || (/Macintosh/.test(s) && Number(nav.maxTouchPoints) > 1)
  const ios = ipad || /iPhone|iPod/.test(s)
  const android = !ios && /Android/i.test(s)
  let inApp = null
  let app = ''
  if (/\bLine\//.test(s)) { inApp = 'line'; app = 'LINE' }
  else if (/Instagram/.test(s)) { inApp = 'meta'; app = 'Instagram' }
  else if (/FBAN|FBAV|FB_IAB|FBIOS|FB4A|MessengerForiOS|Orca-Android/.test(s)) {
    inApp = 'meta'
    app = /Messenger|Orca/.test(s) ? 'Messenger' : 'Facebook'
  }
  let browser = 'other'
  if (ios) {
    if (/CriOS\//.test(s)) browser = 'chrome-ios'
    else if (/EdgiOS\//.test(s)) browser = 'edge-ios'
    else if (/FxiOS\//.test(s)) browser = 'firefox-ios'
    else if (/Version\/[\d.]+.*Safari\//.test(s) && !/OPiOS|GSA\/|YaBrowser|DuckDuckGo/.test(s)) browser = 'safari'
  } else if (android) {
    if (/SamsungBrowser\//.test(s)) browser = 'samsung'
    else if (/Firefox\//.test(s)) browser = 'firefox'
    else if (/Chrome\//.test(s)) browser = 'chrome' // Chrome, Edge, Opera… all have ⋮ and an install item
  }
  const m = /Version\/(\d+)/.exec(s)
  const safariMajor = browser === 'safari' && m ? Number(m[1]) : 0
  return { inApp, app, ios, ipad, android, browser, safariMajor }
}

// ---- links that leave an in-app browser ----------------------------------------------------
// LINE opens a link in the phone's real browser when the URL carries openExternalBrowser=1.
// It must go in the query BEFORE the '#': the hash is the page inside the site (hash router),
// so it is kept exactly as it was. URL() always writes search before hash.
export const LINE_PARAM = 'openExternalBrowser'
export function lineExternalUrl(href) {
  try {
    const u = new URL(href)
    u.searchParams.set(LINE_PARAM, '1')
    return u.toString()
  } catch { return href }
}

// Android only: ask the system to open this page in Chrome. If Chrome is missing, Android falls
// back to browser_fallback_url. Android splits an intent URI at its LAST '#', so the page's own
// hash route can stay inside the data part.
export function chromeIntentUrl(href) {
  try {
    const u = new URL(href)
    return `intent://${u.host}${u.pathname}${u.search}${u.hash}#Intent;scheme=${u.protocol.replace(':', '')};`
      + `package=com.android.chrome;S.browser_fallback_url=${encodeURIComponent(href)};end`
  } catch { return '' }
}

// ---- the sheets ------------------------------------------------------------------------------
// A step is a list of parts: plain text { t } or a key the reader looks for on screen { k }
// (drawn as a small box). { icon: 'share' } draws Apple's share glyph inside the key box.
const T = (text) => ({ t: text })
const K = (k, icon) => (icon ? { k, icon } : { k })
// One step = ONE whole sentence (one translation key); {a} {b} {c} mark where a key box sits.
// S('แตะ {a} มุมขวาบน', { a: K('⋯') }) ⇒ [T('แตะ '), K('⋯'), T(' มุมขวาบน')] in the chosen language.
function S(th, keys = {}) {
  const s = t(th)
  const parts = []
  let last = 0
  s.replace(/\{(\w+)\}/g, (m, k, i) => {
    if (i > last) parts.push(T(s.slice(last, i)))
    parts.push(keys[k] || T(m))
    last = i + m.length
    return m
  })
  if (last < s.length) parts.push(T(s.slice(last)))
  return parts
}

function inAppSheet(b, href) {
  if (b.inApp === 'line') {
    return {
      id: 'line',
      title: t('ติดตั้งจากใน LINE ไม่ได้'),
      intro: t('ต้องเปิดเว็บใน Chrome หรือ Safari ก่อน แล้วกด ติดตั้งแอพ อีกครั้ง'),
      action: { label: t('เปิดใน Chrome / Safari'), href: lineExternalUrl(href) },
      note: b.ios
        ? t('ถ้าไม่เปิด แตะ ⋯ มุมขวาบน แล้วเลือก "เปิดในเบราว์เซอร์"')
        : t('ถ้าไม่เปิด แตะ ⋮ มุมขวาบน แล้วเลือก "เปิดในเบราว์เซอร์"'),
      steps: [],
    }
  }
  // Facebook · Messenger · Instagram
  if (b.android) {
    return {
      id: 'meta-android',
      title: t('ติดตั้งจากใน {app} ไม่ได้', { app: b.app }),
      intro: t('ต้องเปิดเว็บใน Chrome ก่อน แล้วกด ติดตั้งแอพ อีกครั้ง'),
      action: { label: t('เปิดใน Chrome'), href: chromeIntentUrl(href) },
      note: t('ถ้าไม่เปิด แตะ ⋮ มุมขวาบน แล้วเลือก "เปิดใน Chrome"'),
      steps: [],
    }
  }
  // iPhone: a web page cannot hand itself to Safari — only words.
  return {
    id: 'meta-ios',
    title: t('ติดตั้งจากใน {app} ไม่ได้', { app: b.app }),
    intro: t('ต้องเปิดเว็บใน Safari ก่อน'),
    steps: [
      S('แตะ {a} มุมขวาบนหรือขวาล่าง', { a: K('⋯') }),
      S('แตะ {a} หรือ {b}', { a: K(t('เปิดใน Safari')), b: K(t('เปิดในเบราว์เซอร์')) }),
      S('ใน Safari แตะ {a} อีกครั้ง', { a: K(t('ติดตั้งแอพ')) }),
    ],
  }
}

function device(b) { return b.ipad ? 'iPad' : 'iPhone' }

function iosSafariSheet(b) {
  // iOS 26 Safari moved แชร์ into the ⋯ button (bottom right on iPhone). Older iPhones and iPads
  // show the share button itself (bottom bar on iPhone, top bar on iPad).
  const step1 = b.safariMajor >= 26 && !b.ipad
    ? S('แตะ {a} มุมล่างขวา แล้วแตะ {b}', { a: K('⋯'), b: K(t('แชร์'), 'share') })
    : b.ipad
      ? S('แตะปุ่มแชร์ {a} ด้านบน', { a: K('', 'share') })
      : S('แตะปุ่มแชร์ {a} ด้านล่าง', { a: K('', 'share') })
  return {
    id: 'ios-safari',
    title: t('ติดตั้งบน {device} · 3 ขั้น', { device: device(b) }),
    steps: [
      step1,
      S('เลื่อนลง แตะ {a}', { a: K(t('เพิ่มไปยังหน้าจอโฮม')) }),
      S('เปิด "เปิดเป็นเว็บแอป" ทิ้งไว้ แล้วแตะ {a}', { a: K(t('เพิ่ม')) }),
    ],
  }
}

const IOS_NAMES = { 'chrome-ios': 'Chrome', 'edge-ios': 'Edge', 'firefox-ios': 'Firefox' }
function iosOtherSheet(b) {
  return {
    id: 'ios-other',
    title: t('ติดตั้งจาก {browser} บน {device} · 2 ขั้น', { browser: IOS_NAMES[b.browser], device: device(b) }),
    steps: [
      S('แตะ {a} ปุ่มแชร์ ข้างที่อยู่เว็บด้านบน', { a: K('', 'share') }),
      S('แตะ {a} แล้วแตะ {b}', { a: K(t('เพิ่มไปยังหน้าจอโฮม')), b: K(t('เพิ่ม')) }),
    ],
  }
}

// Samsung Internet (ใบ v3/pleng#157): installing from it makes Google Play Protect warn
// "Unsafe app blocked — built for an older version of Android", because Samsung builds its own
// WebAPK with an old targetSdk. Nothing in our manifest can fix that
// (github.com/SamsungInternet/support/issues/123); Chrome's WebAPK has no such warning.
// So the button hands the page to Chrome, where ติดตั้งแอพ is the normal install.
function samsungSheet(href) {
  return {
    id: 'android-samsung-chrome',
    title: t('ติดตั้งผ่าน Chrome'),
    intro: t('ถ้าติดตั้งจาก Samsung Internet เครื่องจะขึ้นเตือนว่าแอพไม่ปลอดภัย ทั้งที่ไม่มีอันตราย ให้เปิดใน Chrome แล้วกด ติดตั้งแอพ อีกครั้ง'),
    action: { label: t('เปิดใน Chrome เพื่อติดตั้ง'), href: chromeIntentUrl(href) },
    note: t('ถ้าเครื่องยังไม่มี Chrome ให้ลง Chrome จาก Play Store ก่อน'),
    steps: [],
  }
}

function androidSheet(b) {
  if (b.browser === 'firefox') {
    return {
      id: 'android-firefox',
      title: t('ติดตั้งบน Android · 2 ขั้น'),
      steps: [
        S('แตะเมนู {a} ของเบราว์เซอร์', { a: K('⋮') }),
        S('แตะ {a} หรือ {b}', { a: K(t('ติดตั้ง')), b: K(t('เพิ่มแอปไปยังหน้าจอหลัก')) }),
      ],
    }
  }
  return {
    id: 'android',
    title: t('ติดตั้งบน Android · 2 ขั้น'),
    steps: [
      S('แตะเมนู {a} หรือ {b} ของเบราว์เซอร์', { a: K('⋮'), b: K('≡') }),
      S('แตะ {a} หรือ {b}', { a: K(t('ติดตั้งแอป')), b: K(t('เพิ่มไปยังหน้าจอหลัก')) }),
    ],
  }
}

function genericSheet() {
  return {
    id: 'generic',
    title: t('ติดตั้งเป็นแอพ · 2 ขั้น'),
    steps: [
      S('เปิดเมนูของเบราว์เซอร์ มักเป็นปุ่ม {a} {b} หรือ {c}', { a: K('⋮'), b: K('⋯'), c: K('≡') }),
      S('เลือก {a} หรือ {b}', { a: K(t('ติดตั้งแอพ')), b: K(t('เพิ่มไปยังหน้าจอหลัก')) }),
    ],
  }
}

// THE decision — what one tap on "ติดตั้งแอพ" does. Pure, so its order is unit-tested:
//   installed → nothing · in-app → leave-the-app sheet · Samsung Internet on Android → go to
//   Chrome (never Samsung's own prompt — see samsungSheet) · captured prompt → native dialog ·
//   iOS Safari → iOS Safari steps · iOS Chrome/Edge/Firefox → their steps · Android → Android
//   steps · anything else → generic steps.
export function installPlan({ ua = '', nav = {}, hasPrompt = false, standalone = false, installed = false, href = '' } = {}) {
  if (standalone || installed) return { kind: 'installed' }
  const b = browserInfo(ua, nav)
  if (b.inApp) return { kind: 'sheet', sheet: inAppSheet(b, href) }
  if (b.android && b.browser === 'samsung') return { kind: 'sheet', sheet: samsungSheet(href) }
  if (hasPrompt) return { kind: 'native' }
  if (b.ios && b.browser === 'safari') return { kind: 'sheet', sheet: iosSafariSheet(b) }
  if (b.ios && IOS_NAMES[b.browser]) return { kind: 'sheet', sheet: iosOtherSheet(b) }
  if (b.android) return { kind: 'sheet', sheet: androidSheet(b) }
  return { kind: 'sheet', sheet: genericSheet() }
}

// ---- the open sheet (one at a time, shown by InstallSheet.vue in App.vue) --------------------
export const installSheet = ref(null)
let returnFocusEl = null
// what the open sheet was built from — rebuilt in the new language if the reader switches while it is open
let sheetArgs = null
watch(uiLang, () => {
  if (!installSheet.value || !sheetArgs) return
  const plan = installPlan(sheetArgs)
  if (plan.kind === 'sheet') installSheet.value = plan.sheet
})

// Called by every "ติดตั้งแอพ" button. `trigger` = the element focus goes back to when the
// sheet closes. Resolves to what happened: 'accepted' | 'dismissed' | 'sheet' | 'installed'.
export async function startInstall(trigger) {
  const nav = typeof navigator !== 'undefined' ? navigator : {}
  const args = {
    ua: nav.userAgent,
    nav,
    hasPrompt: !!deferredPrompt,
    standalone: isStandalone.value,
    installed: appInstalled.value,
    href: typeof location !== 'undefined' ? location.href : '',
  }
  const plan = installPlan(args)
  if (plan.kind === 'installed') return 'installed'
  if (plan.kind === 'native') {
    const outcome = await promptInstall()
    // Cancel = the card simply stays; no message (design rule 2).
    return outcome || 'dismissed'
  }
  returnFocusEl = trigger || (typeof document !== 'undefined' ? document.activeElement : null)
  sheetArgs = args
  installSheet.value = plan.sheet
  return 'sheet'
}

export function closeInstallSheet() {
  installSheet.value = null
  const el = returnFocusEl
  returnFocusEl = null
  if (el && typeof el.focus === 'function' && el.isConnected !== false) {
    try { el.focus() } catch { /* element gone */ }
  }
}

// ---- the home-page card's ✕ — remembered on this device --------------------------------------
const CARD_KEY = 'pleng:install-card-dismissed'
export const installCardDismissed = ref(readFlag(CARD_KEY))
function readFlag(k) {
  try { return localStorage.getItem(k) === '1' } catch { return false }
}
export function dismissInstallCard() {
  installCardDismissed.value = true
  try { localStorage.setItem(CARD_KEY, '1') } catch { /* private mode — hidden for this visit only */ }
}

// ---- "the app is installed on this device" — seen from a normal browser tab (ใบ v3/pleng#158) --
// After installing on Android, the reader often goes back to the same Chrome tab. That tab is not
// standalone, so without this it would still offer ติดตั้งแอพ. Three sources, any one is enough:
//   • window 'appinstalled' (this page installed it) · the native dialog answered 'accepted';
//   • navigator.getInstalledRelatedApps() (Chrome on Android; site.webmanifest lists itself as a
//     "webapp" related application) — non-empty = installed, empty = uninstalled → forget;
//   • the flag remembered on this device, for browsers without that API;
//   • the app window itself (ใบ v3/pleng#165): whenever this page runs standalone it IS the
//     installed app, so it sets the flag and stamps APP_SEEN_KEY. The app window and the browser
//     tabs share localStorage (same origin), so the next normal tab sees it.
const APP_KEY = 'pleng.appInstalled'
const APP_SEEN_KEY = 'pleng.appSeenAt'
export const APP_SEEN_FRESH_MS = 30 * 24 * 60 * 60 * 1000 // 30 days
export const appInstalled = ref(readFlag(APP_KEY))
export function markAppInstalled() {
  appInstalled.value = true
  try { localStorage.setItem(APP_KEY, '1') } catch { /* private mode — this visit only */ }
}
// Called at load and when display-mode flips to standalone.
export function markAppSeenStandalone(now = Date.now()) {
  markAppInstalled()
  try { localStorage.setItem(APP_SEEN_KEY, String(now)) } catch { /* private mode */ }
}
function appSeenRecently(now = Date.now()) {
  let at = 0
  try { at = Number(localStorage.getItem(APP_SEEN_KEY)) || 0 } catch { /* private mode */ }
  return at > 0 && now - at < APP_SEEN_FRESH_MS
}
function forgetAppInstalled() {
  appInstalled.value = false
  try { localStorage.removeItem(APP_KEY) } catch { /* private mode */ }
}
export async function checkInstalledRelatedApps(nav = typeof navigator !== 'undefined' ? navigator : null) {
  if (!nav || typeof nav.getInstalledRelatedApps !== 'function') return null // trust the flag
  try {
    const apps = await nav.getInstalledRelatedApps()
    if (Array.isArray(apps) && apps.length) markAppInstalled()
    // Empty is NOT proof of uninstall: Chrome matches against the installed app's STORED
    // manifest, which updates lazily. An app installed before site.webmanifest listed
    // related_applications keeps an old copy, so the API answers [] even though the app is
    // there (seen on Windows Chrome, ใบ #165). Forget only if the app window has not been
    // opened on this device in the last 30 days.
    else if (!appSeenRecently()) forgetAppInstalled()
    return appInstalled.value
  } catch { return null }
}

// The small "already installed" line that takes the card's place — its ✕ is remembered for good.
const NOTE_KEY = 'pleng:installed-note-dismissed'
export const installedNoteDismissed = ref(readFlag(NOTE_KEY))
export function dismissInstalledNote() {
  installedNoteDismissed.value = true
  try { localStorage.setItem(NOTE_KEY, '1') } catch { /* private mode — hidden for this visit only */ }
}

// Replay the captured prompt. Resolves to 'accepted' | 'dismissed' | null (nothing to show).
export async function promptInstall() {
  if (!deferredPrompt) return null
  const evt = deferredPrompt
  deferredPrompt = null
  canInstall.value = false          // the event is single-use; it won't re-fire this session
  let outcome = null
  try {
    await evt.prompt()
    outcome = (await evt.userChoice)?.outcome ?? null
  } catch { /* user closed the dialog / prompt refused */ }
  if (outcome === 'accepted') markAppInstalled()
  return outcome
}

// tests only
export function _setDeferredPrompt(e) { deferredPrompt = e; canInstall.value = !!e }

// ---- Register listeners at module load (earliest possible — see header) ----
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => {
    // Stop Chrome's own mini-infobar; we drive our own discoverable button instead.
    e.preventDefault()
    deferredPrompt = e
    canInstall.value = !isStandalone.value
  })
  // The user installed (via our button OR the browser's own menu) — retire the affordance.
  // This tab itself is still a normal browser tab (not standalone); appInstalled says the rest.
  window.addEventListener('appinstalled', () => {
    markAppInstalled()
    canInstall.value = false
    deferredPrompt = null
    installSheet.value = null
  })
  // Launched-into-standalone can flip after install without a reload — keep state in sync.
  if (typeof window.matchMedia === 'function') {
    const mq = window.matchMedia('(display-mode: standalone)')
    const onChange = (e) => {
      isStandalone.value = e.matches
      if (e.matches) { canInstall.value = false; markAppSeenStandalone() }
    }
    if (mq && typeof mq.addEventListener === 'function') mq.addEventListener('change', onChange)
    else if (mq && typeof mq.addListener === 'function') mq.addListener(onChange) // older Safari
  }
  // This page IS the installed app — tell the browser tabs (shared localStorage).
  if (isStandalone.value) markAppSeenStandalone()
  checkInstalledRelatedApps()
}

// tests only
export function _resetAppInstalled() {
  appInstalled.value = readFlag(APP_KEY)
  installedNoteDismissed.value = readFlag(NOTE_KEY)
}
