import { numberFootnoteStars } from './footnotes.js'
import { t } from './i18n.js'
import { syllableSlots, attackSlots, noteBoxKinds, parseNotes, beatCount, expectedBeats } from './notation.js'

export function isV2(content) {
  return !!(content && Array.isArray(content.stanzas))
}

// 717 multi-lyric — the SEQUENTIAL caption of a lyric set: เนื้อร้องที่ 1 · เนื้อร้องที่ 2 · …
//
// Positional, never a name (P'Aim, 26 ก.ค., relaying พี่เปา after he used the shipped feature:
// "ในส่วนของชื่อ ให้เขียนว่า เนื้อร้องที่ 1 เนื้อร้องที่ 2 เนื้อร้องที่ 3 ไปเรื่อยๆ ไม่ต้องใส่ชื่อ").
// A set's stored name is its own FIRST LINE, not a title, so the tabs read as two long Thai
// phrases the singer has to parse before choosing; a number is one glance and matches how the
// rest of the app labels things it counts (ท่อน 1 · ข้อ 1 · the completion steps).
//
// ARABIC digits: every other number the app puts on screen is Arabic, and the retired Thai form
// even changed base mid-list ("ทำนอง ๑๐" at i=9 but "ทำนอง 11" at i=10).
export function setCaption(i) {
  return t('เนื้อร้องที่ {n}', { n: i + 1 })
}

// Is this stored text merely a caption the APP wrote, rather than something a person named?
// Covers the current shape and both retired ones — "ทำนอง 1" and its Thai-digit ancestor
// "ทำนอง ๑" — because earlier editors saved the caption of the day into `label`. We never
// rewrite the database to clean that up, so the shapes are recognised at read time instead.
// Search uses this to keep app chrome out of the index (songSearch.lyricSetNames).
const CAPTION_SHAPES = [/^เนื้อร้องที่\s*[0-9๐-๙]+$/, /^ทำนอง\s*[0-9๐-๙]+$/]
export function isSetCaption(s) {
  const t = (s || '').trim()
  return !!t && CAPTION_SHAPES.some((re) => re.test(t))
}

// What ONE lyric set is CALLED ON SCREEN — the single source of truth for reader tabs, the
// collapsed switcher, the editor tabs, the catalog card and the printed heading, so a set is
// never captioned two different things in two places.
//
// Always the positional caption; the stored `name`/`label` is deliberately NOT displayed
// (P'Aim, 26 ก.ค. — see setCaption). The stored wording is not deleted either: it stays on the
// row and stays SEARCHABLE as hidden search text (songSearch.lyricSetNames), so a church that
// knows a set by its own first line still finds the song even though no screen shows that line
// as a title. Findability does not DEPEND on it — every set's words are indexed syllable by
// syllable — it only keeps the remembered wording ranked like a title.
//
// `set` is unused on purpose: it stays in the signature because it is what every call site
// already holds, and it is the seam a future "named sets" feature would need back.
export function lyricSetName(set, i) {
  return setCaption(i)
}

// Read an arrangement entry's `set` as an index. Anything that isn't a whole number —
// absent, blank, junk — reads as null = SHARED by every set.
//
// Numeric STRINGS count. "1" is what any tool that stringifies its JSON writes (an import
// script, a hand-edited row, a SQL cast). Compared with `===` against a number a string set
// would match NO set at all, so that entry would vanish from every tab — an EMPTY or
// half-missing sheet, which is a worse failure than any wrong-words case the feature exists
// to prevent. The library is safe today only because the merge SQL happened to write ints;
// this makes the CODE safe instead of relying on that.
export function lyricSetIndex(v) {
  // Only a number or a numeric string is a set. Coercing anything else would invent one:
  // Number([]) is 0 and Number(true) is 1, so an empty array or a stray boolean would quietly
  // claim membership of a real set instead of reading as shared.
  if (typeof v !== 'number' && typeof v !== 'string') return null
  if (v === '') return null
  const n = Number(v)
  return Number.isInteger(n) ? n : null
}

// Does this arrangement entry belong on the sheet for lyric set `active`?
// An entry with no `set` is SHARED (e.g. a common refrain) and appears on every set's sheet.
export function inLyricSet(entry, active) {
  const s = lyricSetIndex(entry?.set)
  return s == null || s === active
}

// Split a v1 lyric string into syllable tokens the v2 way: spaces = word breaks,
// hyphens = same-word syllable breaks. One syllable per token; a token keeps a
// leading '-' when it continues the previous syllable's word (so "ส-ถิตย์" round-
// trips as one word, not two).
export function splitSyllables(lyric) {
  const out = []
  for (const word of (lyric || '').split(/\s+/).filter(Boolean)) {
    word
      .split('-')
      .filter(Boolean)
      .forEach((p, i) => out.push(i === 0 ? p : '-' + p))
  }
  return out
}

// Rebuild a lyric string from syllable tokens: a token continues the same word
// (hyphen, no space) when it starts with '-', otherwise it's a new word (space).
export function joinSyllables(syls) {
  let s = ''
  for (const t of syls) {
    if (!s) s = t
    else if (t.startsWith('-')) s += '-' + t.slice(1)
    else s += ' ' + t
  }
  return s
}

// ---------- ใบ v1#158 — one melody, words in more than one language ----------
// An arrangement row keeps its Thai words in `syllables` (unchanged — every song and test
// depends on it). Other languages ride beside it in `lyrics: { en: [...], zh: [...] }`, with
// the SAME slot rules: one entry per note box, '' for a blank/held box, and a token starting
// with '-' continues the word before it ("trea-sure" = ['trea', '-sure']).
// `content.langVerified = { en: true }` is the per-language "ตรวจแล้ว" (Thai keeps `verified`).
// Order on screen is always th → en → zh, whatever order the reader tapped them in.
export const LANGS = ['th', 'en', 'zh']
export const LANG_LABEL = { th: 'ไทย', en: 'English', zh: '中文' }
export const EXTRA_LANGS = LANGS.filter((l) => l !== 'th')

// the words of one row in one language (never null)
export function rowLyrics(row, lang) {
  if (!row) return []
  if (lang === 'th') return Array.isArray(row.syllables) ? row.syllables : []
  const arr = row.lyrics && row.lyrics[lang]
  return Array.isArray(arr) ? arr : []
}
const hasWord = (arr) => arr.some((t) => String(t ?? '').trim())

// put a list of language codes in the fixed order, dropping unknown and repeated ones
export function orderLangs(list) {
  const set = new Set(list || [])
  return LANGS.filter((l) => set.has(l))
}

// The languages a song HAS: Thai when any row carries a Thai word, plus every other language
// with at least one non-empty slot. A song with no words at all reads as Thai (as today).
export function songLangs(content) {
  const rows = (content && Array.isArray(content.arrangement)) ? content.arrangement : []
  if (!rows.length) return ['th']
  const out = []
  for (const l of LANGS) if (rows.some((r) => hasWord(rowLyrics(r, l)))) out.push(l)
  return out.length ? out : ['th']
}

// Which languages to draw for a song, given what the reader chose (a list kept across songs):
// the chosen ones the song has, in fixed order. If the song has none of them, its own
// languages (Thai first). `missing` = chosen languages this song does not have yet.
export function shownLangs(chosen, has) {
  const h = orderLangs(has)
  const c = orderLangs(chosen)
  const both = c.filter((l) => h.includes(l))
  return { shown: both.length ? both : (h.length ? h : ['th']), missing: c.filter((l) => !h.includes(l)) }
}

// Tap one language button. Returns the new choice. Turning a language off can never leave the
// song with nothing shown (the last shown one stays on). Languages chosen for OTHER songs that
// this one lacks are kept, so the choice carries on to the next song.
export function toggleLangChoice(chosen, has, lang) {
  const { shown } = shownLangs(chosen, has)
  const all = new Set([...orderLangs(chosen), ...shown])
  if (shown.includes(lang)) {
    if (shown.length <= 1) return orderLangs(chosen.length ? chosen : shown) // the last one stays on
    all.delete(lang)
  } else {
    all.add(lang)
  }
  return orderLangs([...all])
}

// The short line under the buttons when the reader asked for a language this song lacks:
// "เพลงนี้ยังไม่มี 中文 · มี ไทย · English". '' when nothing is missing.
export function missingLangText(chosen, has) {
  const { missing } = shownLangs(chosen, has)
  if (!missing.length) return ''
  return t('เพลงนี้ยังไม่มี {missing} · มี {has}', {
    missing: missing.map((l) => LANG_LABEL[l]).join(' · '),
    has: orderLangs(has).map((l) => LANG_LABEL[l]).join(' · '),
  })
}

// A non-Thai line as it is shown under the notes: "trea" + "-sure" reads "trea-" · "sure",
// the way a hymnal hyphenates a word sung over two notes. Blanks stay blank.
export function displayLangTokens(tokens) {
  const arr = (tokens || []).map((t) => String(t ?? '').trim())
  return arr.map((t, i) => {
    if (!t) return ''
    let w = t.startsWith('-') ? t.slice(1) : t
    let j = i + 1
    while (j < arr.length && !arr[j]) j++
    // a word written with its own hyphen ("self-" + "-existing") keeps one hyphen, not "self--"
    if (j < arr.length && arr[j].startsWith('-') && !w.endsWith('-')) w += '-'
    return w
  })
}

// ใบ v3/pleng#190 — the same line as plain words, for a line drawn WITHOUT notes: no syllable hyphens and
// no "‿" (two syllables on one note), so it reads like a sentence. Per slot: { w, join } — `join` = the next
// word-bearing slot continues this word, so no space goes between ("trea" + "sure" = "treasure";
// "self-" + "existing" = "self-existing"). Blanks stay { w: '', join: false }.
export function plainLangTokens(tokens) {
  const arr = (tokens || []).map((t) => String(t ?? '').trim())
  return arr.map((t, i) => {
    if (!t) return { w: '', join: false }
    const w = (t.startsWith('-') ? t.slice(1) : t).replace(/\s*\u203f\s*/g, ' ')
    let j = i + 1
    while (j < arr.length && !arr[j]) j++
    return { w, join: j < arr.length && arr[j].startsWith('-') }
  })
}

// ---------- ใบ v1#158 — ตรวจแล้ว is per language ----------
// Is a non-Thai language ตรวจแล้ว? Thai is the song's own `verified` and is not asked here.
// A song's title in another language (ใบ v3/pleng#190, พี่เอม 7 ธ.ค. 2569): English has its own column
// (title_en); every other language lives in content.titles — { zh: '…' }, set by db/025. Chinese books have
// no separate titles, so the Chinese one is the song's first Chinese line. '' when there is none.
export function altTitle(song, lang) {
  if (!song) return ''
  if (lang === 'en') return String(song.title_en || '').trim()
  const t = song.content && song.content.titles
  return t && typeof t === 'object' && typeof t[lang] === 'string' ? t[lang].trim() : ''
}
// Every title of a song other than Thai, in button order (English first): [{ lang, title }]
export function altTitles(song) {
  const out = []
  const en = altTitle(song, 'en')
  if (en) out.push({ lang: 'en', title: en })
  const t = song && song.content && song.content.titles
  if (t && typeof t === 'object') {
    for (const l of Object.keys(t).sort()) {
      if (l === 'en' || l === 'th') continue
      const v = altTitle(song, l)
      if (v) out.push({ lang: l, title: v })
    }
  }
  return out
}

// The head of a song page / paper follows the language buttons (ใบ v3/pleng#190): Thai shown ⇒ the Thai
// title, with the other shown languages' titles under it · Thai hidden ⇒ the first shown language's title,
// the rest under it. → { main: '' (= keep the Thai title) | title, sub: '' | 'a · b' }
export function headTitles(song, shown) {
  const langs = Array.isArray(shown) ? shown : []
  const alts = langs.filter((l) => l !== 'th').map((l) => altTitle(song, l)).filter(Boolean)
  if (langs.includes('th') || !alts.length) return { main: '', sub: langs.includes('th') ? alts.join(' · ') : '' }
  return { main: alts[0], sub: alts.slice(1).join(' · ') }
}

export function langApproved(content, lang) {
  const lv = content && content.langVerified
  return !!(lv && typeof lv === 'object' && lv[lang] === true)
}

// The song as a reader sees it. พี่เอม 17 พ.ย. 2569 (ใบ v3/pleng#177): everyone sees every language —
// a language that is not ตรวจแล้ว yet still shows, with the "ยังไม่ได้ตรวจ" mark on its button
// (langMarks), because waiting for a reviewer could take indefinitely. So this now returns the content
// as it is for the public too. HIDE_UNCHECKED_LANGS = true brings back the old rule of ใบ v1#158 AC 10
// (the public sees Thai plus only the ตรวจแล้ว languages; the team sees all).
export const HIDE_UNCHECKED_LANGS = false
export function readerContent(content, team) {
  if (!HIDE_UNCHECKED_LANGS || team || !content || !Array.isArray(content.arrangement)) return content
  const rows = content.arrangement
  let arr = null
  rows.forEach((row, i) => {
    if (!row || !row.lyrics || typeof row.lyrics !== 'object') return
    const keep = {}
    let changed = false
    for (const [l, words] of Object.entries(row.lyrics)) {
      if (langApproved(content, l)) keep[l] = words
      else changed = true
    }
    if (!changed) return
    if (!arr) arr = rows.slice()
    const { lyrics, ...rest } = row
    arr[i] = Object.keys(keep).length ? { ...rest, lyrics: keep } : rest
  })
  let out = arr ? { ...content, arrangement: arr } : content
  const t = content.titles
  if (t && typeof t === 'object') {
    const keepT = Object.fromEntries(Object.entries(t).filter(([l]) => langApproved(content, l)))
    if (Object.keys(keepT).length !== Object.keys(t).length) {
      const { titles, ...rest } = out
      out = Object.keys(keepT).length ? { ...rest, titles: keepT } : rest
    }
  }
  return out
}

// The small mark on a language button: "ยังไม่ได้ตรวจ" when a non-Thai language is not ตรวจแล้ว.
// { en: ['ยังไม่ได้ตรวจ'] } — an approved language is left out. Only the approvers see it
// (พี่เอม 7 ธ.ค. 2569, ใบ v3/pleng#190): `approver` is store.js canApprove; everyone else gets {}.
export const LANG_MARK_UNCHECKED = 'ยังไม่ได้ตรวจ'
export function langMarks(content, approver) {
  if (!content || !approver) return {}
  const out = {}
  for (const l of songLangs(content)) {
    if (l !== 'th' && !langApproved(content, l)) out[l] = [LANG_MARK_UNCHECKED]
  }
  return out
}

// Convert a v1 song (content.lines) into the v2 shape: all lines become one stanza
// 'A', and one arrangement entry carries the lyrics as syllables. Returns
// { content, warnings } — warnings flag segments whose syllable count != the number
// of syllable-bearing notes, so the author reviews them (never guess silently).
export function migrateToV2(content) {
  if (isV2(content)) return { content, warnings: [] }
  const warnings = []
  const syllables = []
  const stanzaLines = (content.lines || []).map((line) =>
    line.map((item) => {
      if (item.type !== 'segment') return { ...item }
      // v1 words split by syllable go onto ATTACK boxes; held/rest boxes get a blank
      // slot so every note box has its own lyric cell (words stay aligned to notes).
      const kinds = noteBoxKinds(item.note || '')
      const syls = splitSyllables(item.lyric)
      const need = attackSlots(item.note || '')
      if (syls.length !== need) {
        warnings.push({ note: item.note, lyric: item.lyric, slots: need, got: syls.length })
      }
      let w = 0
      for (const k of kinds) {
        if (k === 'struct') continue
        syllables.push(k === 'attack' ? (syls[w++] ?? '') : '')
      }
      const { lyric, ...melodyOnly } = item
      return melodyOnly
    }),
  )
  return {
    content: {
      version: 2,
      key: content.key,
      timeSignature: content.timeSignature,
      bpm: content.bpm,
      stanzas: [{ id: 'A', lines: stanzaLines }],
      arrangement: [{ stanza: 'A', label: '', syllables }],
    },
    warnings,
  }
}

// Turn a song's stored content into a flat list of renderable lines.
// v1 songs already store `content.lines` — passed through unchanged.
// v2 songs store `content.stanzas` (melodies) + `content.arrangement` (verses/
// refrains that link a stanza and carry only syllables). We expand the arrangement:
// each entry becomes the linked stanza's lines with its syllables written under the
// notes, prefixed by a {type:'section'} label — so the existing SongSheet render,
// section chips, follow-along and play-by-section all work with no changes.
// Syllables map 1:1 to the syllable-bearing notes of the stanza, consumed in order.
// Melody signature of a source stanza line, for the songbook's "print each melody once"
// (B059-refine). It is the note tokens split into bars (chords + segmentation ignored, so a
// phrase notated with a different chord-split still matches), with a leading pickup bar of
// RESTS dropped — an anacrusis that is only silence is how the same refrain phrase can be
// entered differently on its first vs later rounds, so we normalise that away before
// comparing. `expBeats` = expectedBeats(timeSignature); null skips pickup normalisation.
//
// ⛔ ใบ v3/pleng#131 — a pickup that is SUNG is not normalised away, and this reverses what
// B059-refine did. It dropped every short first bar, so song 77's รับ — line 1 on the downbeat,
// lines 2 and 3 entering on a "0 1" pickup — read as one melody sung three times. It is not:
// that pickup carries a word, so those lines have one syllable MORE than the line whose notes
// get printed, and the stacked words land under the wrong notes. พี่เปา 20 ต.ค. 2569:
// "รับโน้ตไม่ได้ร้องเหมือนกัน แต่โชว์ว่าเนื้อทั้ง 3 บรรทัดใช้โน้ตชุดเดียวกัน".
// Measured over all 692 published songs: this changes 2 songs, 4 lines (songs 5 and 77).
// A token a voice actually sings: a scale degree. `0` is a rest and `-` / `~` hold or tie the
// note before them, so none of those adds a syllable.
const isSungNote = (token) => /[1-7]/.test(token)

export function melodyLineSignature(line, expBeats) {
  const bars = []
  let cur = []
  for (const item of line || []) {
    if (item.type === 'segment') cur.push(...String(item.note || '').split(/\s+/).filter(Boolean))
    else if (item.type === 'bar') { bars.push(cur); cur = [] }
  }
  bars.push(cur)
  let groups = bars.filter((b) => b.length)
  // Drop a single leading pickup bar (shorter than a full measure) so "0 0 | 1 1 1 1 …" matches
  // the same phrase entered on the downbeat — but ONLY while that bar is silent. A pickup that
  // holds a real note is a note the singer sings, so the two lines are different melodies and
  // carry a different number of syllables (ใบ#131).
  if (groups.length > 1 && expBeats && !groups[0].some(isSungNote)) {
    const firstBeats = beatCount(parseNotes(groups[0].join(' ')))
    if (firstBeats > 0 && firstBeats < expBeats - 1e-6) groups = groups.slice(1)
  }
  return groups.map((b) => b.join(' ')).join(' | ')
}

// ใบ v3/pleng#159 — a melody may CHANGE meter part-way, the way a hymn book prints "3/4" at the
// start of a line (song 515: ข้อ 4/4 · รับ 3/4 · back to 4/4, all one melody that every verse shares).
// A line starting with { type: 'meter', ts: '3/4' } switches the melody to that meter from that line
// on, until the next such mark IN THE SAME MELODY. Line 0 starts at the melody's own meter
// (stanza.timeSignature, else the song's). Returns one meter per line (undefined = the song meter,
// exactly what a song without any mark has always had).
export function lineMeterOf(line) {
  for (const it of line || []) if (it && it.type === 'meter' && String(it.ts || '').trim()) return String(it.ts).trim()
  return ''
}
export function stanzaLineMeters(stanza, songTs) {
  let cur = (stanza && stanza.timeSignature) || undefined
  return ((stanza && stanza.lines) || []).map((line) => {
    const m = lineMeterOf(line)
    // back to the song's own meter = no tag at all, the same as a line that never changed
    if (m) cur = m === songTs ? undefined : m
    return cur
  })
}

export function resolveContent(content) {
  // ใบ v3/pleng#178 — every `*` in the words becomes its footnote number ¹ ² ³ (only when the song has footnote lines)
  content = numberFootnoteStars(content)
  if (!content || !Array.isArray(content.stanzas)) return content?.lines || []
  const byId = {}
  for (const s of content.stanzas) byId[s.id] = s
  const out = []
  // ใบ v3/pleng#96 — a MELODY may set its own meter (stanzas[].timeSignature, e.g. song 306: ข้อ 6/8 ·
  // รับ 4/4). Unset = the song's. It belongs to the stanza (พี่เอม: "เปลี่ยนจังหวะของทำนอง"), so every
  // ท่อน on that melody shares it. `songTs` is the fallback; a song with no stanza meter gets exactly
  // the old single-meter behaviour (no `_ts` tag, no meter on any section marker).
  const songTs = content.timeSignature
  const tsOf = (stanza) => (stanza && stanza.timeSignature) || songTs
  // The songbook prints each melody line's notes ONCE; a later line renders as lyrics only
  // (stacked in place) when it repeats a melody. Two rules, both tagged here where the melody
  // is expanded (the sing view ignores the flag → notes on every line):
  //   (a) stanza reuse — a whole stanza sung again (verse 2, 3, a repeated refrain).
  //   (b) adjacent repeat — the SAME melody line twice in a row within one rendition (a
  //       refrain phrase sung with several lyric couplets). ADJACENT only, so an AABA verse
  //       whose 1st and 3rd lines share a tune (not adjacent) is never collapsed → its words
  //       stay in reading order.
  const seenStanza = new Set()
  let prevEntryTs = songTs
  // ใบ v3/pleng#123 — the same for the KEY (ใบ#95's arrangement[].key): the sheet names the new key on the
  // heading of the ท่อน where it changes, and again where the song comes back to its own key — the way a
  // printed score writes a new key signature at that point. The song's own key is stated once at the top.
  const songKey = content.key
  let prevEntryKey = songKey
  // ใบ v1#158 — languages other than Thai that this song has. Only then does a segment carry
  // `lyrics`, so a Thai-only song resolves exactly as before.
  const altLangs = songLangs(content).filter((l) => l !== 'th')
  ;(content.arrangement || []).forEach((entry, ei) => {
    const stanza = byId[entry.stanza]
    if (!stanza) return
    const stanzaFirst = !seenStanza.has(entry.stanza)
    seenStanza.add(entry.stanza)
    const syls = entry.syllables || []
    // ใบ v1#158 — the other languages of this ท่อน, slot for slot with the Thai (display form)
    const alt = {}
    const plain = {}
    for (const l of altLangs) {
      alt[l] = displayLangTokens(rowLyrics(entry, l))
      plain[l] = plainLangTokens(rowLyrics(entry, l))
    }
    let si = 0
    let prevSig = null // previous line's melody signature, within this entry only
    // ใบ#159 — the meter of every line of this melody (a mark part-way switches it from that line on)
    const ownLineTs = stanzaLineMeters(stanza, songTs) // undefined = the song's meter (no tag)
    const lineTs = ownLineTs.map((t) => t || songTs)
    const entryTs = lineTs.length ? lineTs[0] : tsOf(stanza)
    // show the meter on the sheet where it CHANGES (the book prints 4/4 before the refrain): vs the
    // previous ท่อน's, and for the first ท่อน vs the song's own meter (which the song already states)
    const meterChange = entryTs !== prevEntryTs ? entryTs : null
    prevEntryTs = lineTs.length ? lineTs[lineTs.length - 1] : entryTs
    const entryKey = entry.key || songKey
    const keyChange = entryKey && entryKey !== prevEntryKey ? entryKey : null
    prevEntryKey = entryKey
    ;(stanza.lines || []).forEach((line, li) => {
      const outLine = []
      // B102 — a section carrying the strophic "รับทุกข้อ" directive shows a one-time rubric
      // "(ร้องรับทุกข้อ)" next to its label; the refrain still prints ONCE (resolvePlayOrder,
      // not this display pass, repeats it for playback). The sheet is untouched otherwise.
      // B102-fix — an UNLABELLED verse (a common authoring shortcut for verse 1) must still
      // appear as a ท่อน everywhere sections are listed (selector · timeline · sheet), so it
      // gets a default "ข้อ N" (same convention as the editor's rowLabel). Only in a
      // MULTI-section song, so a single lyric block (incl. every v1-migrated song, whose lone
      // arrangement entry is unlabelled) stays heading-free as before.
      if (li === 0) {
        const label = (entry.label || '').trim()
        const name = label || ((content.arrangement || []).length > 1 ? `ข้อ ${ei + 1}` : '')
        // (a lone unnamed ท่อน gets no marker, as before: its meter IS the song's — set it there)
        if (name) {
          const marker = { type: 'section', name }
          if (entry.afterEachVerse) marker.rubric = 'ร้องรับทุกข้อ'
          if (keyChange) marker.key = keyChange // ใบ#123 — "♦ รับ 2 · คีย์ A"
          if (meterChange) marker.meter = meterChange // ใบ#96 — "♦ รับ · 4/4"
          outLine.push(marker)
        }
      }
      // ใบ#159 — a meter change part-way through the melody: one clean mark at the start of the line
      // where the meter really differs from the line above (the raw marks in the stanza are not copied)
      if (li > 0 && lineTs[li] !== lineTs[li - 1]) outLine.push({ type: 'meter', ts: lineTs[li] })
      const expBeats = expectedBeats(lineTs[li]) // this line's own meter — the pickup rule of melodyLineSignature
      // a line in another meter is never "the same tune as the line above", even with the same digits
      const sig = (li > 0 && lineTs[li] !== lineTs[li - 1] ? lineTs[li] + '§' : '') + melodyLineSignature(line, expBeats)
      for (const item of line) {
        if (item.type === 'meter') continue
        if (item.type === 'segment') {
          const n = syllableSlots(item.note || '')
          const slots = syls.slice(si, si + n)
          // `lyric` (joined) drives v1-style render / print / lyrics-only; `syllables`
          // (the raw per-slot tokens, blanks kept) lets SongSheet render one span per
          // syllable-bearing note for the B006 per-syllable highlight. si stays aligned
          // 1:1 with midi.js's per-segment slot count (both count every non-bracket box).
          const seg = { ...item, lyric: joinSyllables(slots), syllables: slots }
          if (altLangs.length) {
            seg.lyrics = {}
            seg.lyricsPlain = {} // ใบ#190 — the same slots as plain words, for a line drawn without notes
            for (const l of altLangs) {
              const a = alt[l].slice(si, si + n)
              while (a.length < n) a.push('')
              seg.lyrics[l] = a
              const pl = plain[l].slice(si, si + n)
              while (pl.length < n) pl.push({ w: '', join: false })
              seg.lyricsPlain[l] = pl
            }
          }
          outLine.push(seg)
          si += n
        } else {
          outLine.push({ ...item })
        }
      }
      // Show this line's melody unless the stanza is a reuse (a) or it repeats the line just
      // above it (b). Line-level metadata carried as non-index array props so every existing
      // consumer (v1 render, midi, print) still iterates the items untouched.
      const melodyFirst = stanzaFirst && sig !== prevSig
      // ใบ v3/pleng#131 (2) — rule (b) alone: the same tune as the line just above, in a ท่อน that
      // prints its notes. The songbook stacks these words under that line's notes, word by word,
      // instead of printing them as a paragraph below (a whole reused stanza (a) still does that).
      if (stanzaFirst && sig === prevSig) outLine._sameTuneAbove = true
      prevSig = sig
      outLine._stanza = entry.stanza
      outLine._stanzaLine = li // which line of its melody this is — a reused ท่อน finds the line that printed its notes
      outLine._melodyFirst = melodyFirst
      outLine._entryIndex = ei // B102 — which arrangement entry this display line belongs to
      // ใบ v3/pleng#95 — a ท่อน may set its own key (arrangement[].key, e.g. รับ 2 = A in a C
      // song). Tagged per ENTRY, not per stanza: two ท่อน sharing one melody can sit in different
      // keys. songToNotes roots this line's digits at it; unset = the song key (no tag at all).
      if (entry.key) outLine._key = entry.key
      // ใบ v3/pleng#96 — this line's meter, only when its melody sets one of its own (else no tag:
      // every consumer falls back to content.timeSignature exactly as before)
      // ใบ#159 — or when a mark part-way through the melody changed it for this line
      if (ownLineTs[li]) outLine._ts = ownLineTs[li]
      out.push(outLine)
    })
  })
  return out
}

// ---------- B102: play-order resolver (display order ↔ play order) ----------
// The sheet (resolveContent) writes each section ONCE; some songs SING a section more
// than the sheet shows it. resolvePlayOrder returns the PLAY order as display-line RANGES
// [{fromLi,toLi}] over resolveContent's output, so buildPlayNotes concatenates the ranges
// and a repeated section's notes replay carrying their ORIGINAL li — highlight, timeline
// dots and karaoke work exactly like the bar-level ‖: :‖ mechanism (midi.js expandRepeats).
// Returns null when the song has no directive → the caller plays the whole song in display
// order (byte-identical to today). This is the dispatch seam for Phase 2 jump symbols
// (D.C./D.S./Coda): they add more cases here; the display pass never changes.
export function resolvePlayOrder(content) {
  if (!isV2(content)) return null
  return resolveStrophicOrder(content)
}

// Strophic "ร้องรับทุกข้อ" (afterEachVerse): the refrain is sung after EVERY verse, but the
// sheet writes it once. Expand the play order to insert the refrain after each verse (unless
// the arrangement already places it there next). Returns null when no section carries the
// directive. Each arrangement entry expands to a contiguous run of display lines, so an entry
// maps to one {fromLi,toLi} range.
function resolveStrophicOrder(content) {
  const arr = content.arrangement || []
  const chorusIdx = arr.findIndex((e) => e && e.afterEachVerse)
  if (chorusIdx < 0) return null
  const lines = resolveContent(content)
  const ranges = [] // ranges[entryIndex] = {fromLi,toLi}
  lines.forEach((line, li) => {
    const e = line._entryIndex
    if (e == null) return
    if (!ranges[e]) ranges[e] = { fromLi: li, toLi: li }
    else ranges[e].toLi = li
  })
  const chorus = ranges[chorusIdx]
  if (!chorus) return null
  const order = []
  arr.forEach((entry, i) => {
    const r = ranges[i]
    if (!r) return
    order.push(r)
    if (i === chorusIdx) return // the refrain itself — never append the refrain after itself
    if (i + 1 !== chorusIdx) order.push(chorus) // after a verse → sing the refrain (unless already next)
  })
  return order
}
