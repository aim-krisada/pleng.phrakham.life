// Shared song-search logic used by the catalog page and the Studio song picker.
//
// Searches title, number, key, lyrics and (v1) notes. Lyrics come from either the
// v1 flat lines or the v2 arrangement syllables, so the 120-song v2 import batch is
// searchable by the words people actually remember. Matching is forgiving: it
// normalises Thai/whitespace and falls back to fuzzy (edit-distance) matching so a
// half-remembered line with a typo or two still finds the song.

import { toSimp, t2sReady } from './zhScript.js'
import { bookName, parseBookRefQuery, songBookRefs } from './bookCodes.js'
import { isSetCaption, lyricSetIndex } from './songModel.js'

// A melody-sequence hit is exact (contiguous substring, no fuzzing) but ranks just after
// an exact number/title/lyric hit (score 0). Small positive so that for a union query
// like "100" the song numbered 100 stays above songs whose melody merely contains 1-0-0.
const NOTE_SEQ_SCORE = 0.5

// Normalise for search: canonical composition (Thai combining marks), lower-case,
// collapse runs of whitespace. Latin case-folds; Thai is unaffected by toLowerCase.
// Chinese: traditional and simplified both become simplified (lib/zhScript.js, once its table has loaded),
// so typing either form finds a song written in the other (ใบ v3/pleng#190).
export function normalize(s) {
  return toSimp((s || '').normalize('NFC'))
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

// Space-free form for fuzzy matching. Thai has no word spaces, so people type a
// remembered phrase with arbitrary spacing — dropping spaces makes the match
// spacing-insensitive instead of charging an edit per space difference.
function compact(s) {
  return normalize(s).replace(/\s+/g, '')
}

// Join syllable tokens into plain search text. A leading '-' means "continue the
// previous word" (e.g. 'ส','-ถิตย์' -> 'สถิตย์'); the hyphen is dropped so the word
// is searchable as a whole. Blank slots (held/rest note boxes) are skipped.
function syllablesToText(syls) {
  let out = ''
  for (const t of syls || []) {
    if (!t) continue
    if (!out) out = t
    else if (t.startsWith('-')) out += t.slice(1)
    else out += ' ' + t
  }
  return out
}

export function lyricsText(content) {
  // v2: lyrics live in the arrangement (one syllable per syllable-bearing note).
  if (content && Array.isArray(content.arrangement)) {
    return content.arrangement.map((a) => syllablesToText(a.syllables)).join(' ')
  }
  // v1: flat lines carry the lyric on each segment.
  return (content?.lines || [])
    .flat()
    .filter((i) => i.type === 'segment')
    .map((i) => i.lyric)
    .join(' ')
}

// 717 multi-lyric — a song's stored lyric-set names, as HIDDEN SEARCH TEXT.
//
// A song row stores only ONE title (`title_th`, the first set's), so without this the second
// set's name — a name people know the song by — is unfindable in the catalog.
//
// Since 26 ก.ค. no screen shows those names any more (the tabs read "เนื้อร้องที่ N"), which
// makes this the one place the stored wording still earns its keep: invisible in the UI, still
// findable in search. It is a RANKING aid, not the safety net — every set's words are indexed
// syllable by syllable via lyricsText, so a set's first line finds its song even when the set
// carries no name at all.
//
// The positional CAPTION is deliberately not emitted. It is app chrome, byte-identical on every
// multi-set song, so indexing it would make "เนื้อร้อง" a title-prefix hit on all of them and
// bury the songs whose actual words somebody typed. Caption-shaped stored values are skipped for
// the same reason: earlier editors saved the caption of the day into `label`, and after a middle
// set is deleted those captions no longer even match the position they sit at.
export function lyricSetNames(content) {
  const sets = content?.lyricSets
  if (!Array.isArray(sets) || sets.length < 2) return []
  const out = []
  for (const s of sets) {
    for (const raw of [s?.name, s?.label]) {
      const t = (raw || '').trim()
      if (t && !isSetCaption(t) && !out.includes(t)) out.push(t)
    }
  }
  return out
}

export function lyricSetsText(content) {
  return lyricSetNames(content).join(' ')
}

export function notesText(content) {
  // v2: melody lives in stanzas (each stanza's lines are v1-shaped item arrays);
  // v1: melody is on the flat top-level lines. Both are arrays of lines of items.
  const lines = Array.isArray(content?.stanzas)
    ? content.stanzas.flatMap((s) => s.lines || [])
    : content?.lines || []
  return lines
    .flat()
    .filter((i) => i.type === 'segment')
    .map((i) => i.note)
    .join(' ')
    .replace(/[.\-_'(){}#b]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

// Notes reduced to a bare scale-degree string (spaces and all decoration removed):
// '5 5 6 1 3' -> '55613'. This is the space-insensitive form matched against a note
// query so "5561", "55 61" and "5 5 6 1" all hit the same song.
export function notesCompact(content) {
  return notesText(content).replace(/[^0-7]/g, '')
}

// Is this query a search *by melody notes* (possibly ALSO by song number)?
// True only when the query is made entirely of note glyphs (scale degrees 0-7, octave
// dots, holds, beams, bars, accidentals, slurs) AND carries at least one pitched degree.
// A *bare* run of digits (no space, no decoration) counts as notes from length 3 up:
// "555" finds the song whose melody opens 5-5-5 (B074). Song numbers are <= 3 digits and
// stay findable because scoreSong treats a bare-digit note query as a UNION — the song
// with that exact NUMBER still ranks first, melody-sequence hits follow. A 1-2 digit run
// ("1", "42") stays a pure number lookup: a 1-2 note melody query would match every song.
export function isNoteQuery(q) {
  if (!/[1-7]/.test(q)) return false
  if (!/^[0-7\s.'’_|~#b()♮{}-]+$/.test(q)) return false
  const hasSpace = /\s/.test(q)
  const hasDecoration = /[.'’_|~#b()♮{}-]/.test(q)
  return hasSpace || hasDecoration || q.replace(/[^0-7]/g, '').length >= 3
}

export function snippet(content, len = 60) {
  return lyricsText(content).replace(/\s+/g, ' ').slice(0, len)
}

// ---------- 717 — WHICH lyric set did this search match? ----------
//
// A song can carry several sets of WORDS under one melody. Every set's words are indexed
// (lyricsText walks the WHOLE arrangement), so typing a line from set 2 has always found the
// song. The CARD, though, has always previewed the FIRST set — so the reader got a result
// whose visible text does not contain a single word they typed, with nothing on it to explain
// why the song came up.
//
// Until 26 ก.ค. the card also printed each set's stored name, which happens to BE that set's
// own first line, so the gap was hidden by coincidence. Sets are captioned by position now
// ("เนื้อร้องที่ N"), the coincidence is gone, and the confusion is what a reader actually sees.
//
// Fix in two halves, both below: preview the set whose own words carry the query, and let the
// card say which set that was.

// One lyric set's words as plain search text. Each arrangement entry tags its set with `set`
// (an index); an entry with NO set is SHARED — a common refrain — and so belongs to every
// set's text. v1-shaped content (no arrangement) has no sets at all: its whole lyric is the
// answer, which keeps every caller below inert for an ordinary song.
export function lyricSetText(content, i) {
  const arr = content?.arrangement
  if (!Array.isArray(arr)) return lyricsText(content)
  return arr
    .filter((e) => {
      const s = lyricSetIndex(e?.set)
      return s == null || s === i
    })
    .map((e) => syllablesToText(e.syllables))
    .join(' ')
}

// How many lyric SETS a song declares — 0 unless it declares more than one. Every set-aware
// branch here is dead code for a song that does not opt in (which is all ~120 but 717).
function setCount(content) {
  const ls = content?.lyricSets
  return Array.isArray(ls) && ls.length > 1 ? ls.length : 0
}

// The index of the lyric set whose OWN words carry `query`; 0 when none of them do.
//
// Three passes, cheapest first, mirroring scoreSong so the card agrees with the ranking that
// put the song on screen: exact substring → space-insensitive substring (Thai has no word
// spaces, so a remembered line gets typed with arbitrary spacing) → fuzzy. The fuzzy pass
// takes the CLOSEST set, not the first one inside the budget: two sets of one hymn share a
// melody and a lot of vocabulary, so with a 3-edit budget both can qualify and only the
// nearest is the one that was actually typed.
//
// Returns 0 whenever the query matched something that is not a set's words — the number, the
// title, the key, the melody, a book reference, a set's stored name — so those searches keep
// the first set's preview exactly as before.
//
// The positional CAPTION is never consulted, for the same reason lyricSetNames keeps it out of
// the index: it is byte-identical app chrome on every multi-set song, so matching against it
// would badge all of them with whatever set happened to be checked first.
export function matchedLyricSet(content, query) {
  const n = setCount(content)
  if (n < 2) return 0
  const q = normalize(query)
  if (!q) return 0
  const texts = []
  for (let i = 0; i < n; i++) texts.push(normalize(lyricSetText(content, i)))
  for (let i = 0; i < n; i++) if (texts[i].includes(q)) return i
  const qc = compact(q)
  if (!qc) return 0
  const compacted = texts.map(compact)
  for (let i = 0; i < n; i++) if (compacted[i].includes(qc)) return i
  const maxErr = fuzzyBudget(qc)
  if (maxErr === 0) return 0
  let best = 0
  let bestD = maxErr + 1
  for (let i = 0; i < n; i++) {
    const d = fuzzyDistance(compacted[i], qc, maxErr)
    if (d < bestD) {
      bestD = d
      best = i
    }
  }
  return bestD <= maxErr ? best : 0
}

// The catalog card's preview line, taken from the set the query actually matched.
//
// Returns { text, set, sets }: `sets` is 0 for every single-set song and `set` is that set's
// index. The card shows its "พบใน …" label only when `set > 0`, so an ordinary card never
// grows a chip, and a multi-set card carries one only when it says something the preview
// itself does not (progressive disclosure).
//
// A single-set song is routed straight through the untouched `snippet` — byte-identical to
// before, deliberately: this changes what a MULTI-set card previews, nothing else.
export function searchSnippet(content, query, len = 60) {
  const sets = setCount(content)
  if (!sets) return { text: snippet(content, len), set: 0, sets: 0 }
  const set = matchedLyricSet(content, query)
  return { text: lyricSetText(content, set).replace(/\s+/g, ' ').trim().slice(0, len), set, sets }
}

// Searchable text for a song's book references (B053): people look a song up by the
// number it had in the paper book they know. Emit every form so "ล.282", "ล 282",
// "ล282", "เล่มเล็ก 282" and the bare "282" all hit the song. normalize() collapses the
// spacing; Thai codes are case-neutral. Songs without book_refs contribute nothing.
export function bookRefsText(book_refs) {
  const out = []
  for (const r of Array.isArray(book_refs) ? book_refs : []) {
    if (!r || !r.book) continue
    const name = bookName(r.book)
    if (r.no != null) {
      out.push(`${r.book}.${r.no}`, `${r.book} ${r.no}`, `${r.book}${r.no}`, `${name} ${r.no}`, String(r.no))
    } else {
      out.push(r.book, name)
    }
  }
  return out.join(' ')
}

// The titles kept in content.titles ({ zh: '…' }, db/025) — searched and ranked like the Thai title.
function altTitleList(song) {
  const t = song && song.content && song.content.titles
  return t && typeof t === 'object' ? Object.values(t).filter((v) => typeof v === 'string' && v.trim()) : []
}
function altTitleText(song) { return altTitleList(song).join(' ') }

// Built once per song object and kept (พี่เปา 7 ธ.ค. 2569 "เว็บช้า"): every letter typed in ค้นหา used to
// rebuild the text of all ~1,000 songs. A changed song arrives as a new object, so it is never stale.
const hayCache = new WeakMap()
export function songHaystack(song) {
  if (song && typeof song === 'object') {
    // rebuilt once when the Chinese table arrives (the text before it kept traditional characters)
    const ready = t2sReady.value
    let h = hayCache.get(song)
    if (h === undefined || h[0] !== ready) { h = [ready, buildHaystack(song)]; hayCache.set(song, h) }
    return h[1]
  }
  return buildHaystack(song)
}
function buildHaystack(song) {
  return normalize(
    [
      String(song.number ?? ''),
      song.title_th,
      song.title_en ?? '',
      altTitleText(song), // ใบ v3/pleng#190 — the Chinese title (content.titles.zh) finds the song too
      lyricSetsText(song.content ?? {}),
      song.content?.key ?? '',
      lyricsText(song.content ?? {}),
      notesText(song.content ?? {}),
      bookRefsText(songBookRefs(song)),
      song.scripture ?? '',
    ].join(' '),
  )
}

// Fuzzy budget: how many typos we tolerate, scaled to query length. Short queries
// stay exact (fuzzing 2-3 chars matches almost anything); longer phrases get up to 3.
export function fuzzyBudget(q) {
  const len = q.length
  if (len < 4) return 0
  return Math.min(3, Math.floor(len / 4))
}

// Minimum edit distance between `pat` and any substring of `text` (approximate
// substring match). Returns that distance, or a number > maxErr if it exceeds the
// budget (callers only care whether it's <= maxErr). O(text * pat); early-exits.
export function fuzzyDistance(text, pat, maxErr) {
  const n = text.length
  const m = pat.length
  if (m === 0) return 0
  if (m > n + maxErr) return maxErr + 1
  // dp[j] = edits to match pat[0..j) ending at the current text position.
  // Row 0 (empty text prefix) needs j insertions; column 0 is free so the match
  // may start anywhere in the text.
  let prev = new Array(m + 1)
  for (let j = 0; j <= m; j++) prev[j] = j
  let best = m
  for (let i = 1; i <= n; i++) {
    const cur = new Array(m + 1)
    cur[0] = 0
    let rowMin = 0
    const ti = text[i - 1]
    for (let j = 1; j <= m; j++) {
      const cost = ti === pat[j - 1] ? 0 : 1
      const v = Math.min(prev[j - 1] + cost, prev[j] + 1, cur[j - 1] + 1)
      cur[j] = v
      if (v < rowMin) rowMin = v
    }
    if (cur[m] < best) best = cur[m]
    if (best === 0) break
    if (rowMin > maxErr) {
      // No cell in this row is within budget; a match ending later can only cost
      // more, so nothing more to find. (Safe: costs never decrease across rows.)
      return best
    }
    prev = cur
  }
  return best
}

// Score a song against a query. Returns null for no match, else a smaller-is-better
// score (0 = exact substring; fuzzy hits score as their edit distance).
export function scoreSong(song, query) {
  const q = normalize(query)
  if (!q) return 0
  // Book-reference lookup (B053): "ล.282" / "ล 282" / "เล่มเล็ก 282" is a precise request
  // for the song that carried that number in a paper book. Match book_refs EXACTLY and
  // bypass the fuzzy path — a one-edit budget would otherwise drag in ล.281/ล.262 neighbours.
  const bref = parseBookRefQuery(query)
  if (bref) {
    const refs = songBookRefs(song)
    return refs.some((r) => r && r.book === bref.book && r.no === bref.no) ? 0 : null
  }
  // ใบ v3/pleng#189 — a bare number that IS this song's number outranks every other hit. Without
  // this "45" listed song 20 (whose words contain 45) above song 45 itself: every substring hit
  // scored 0 and kept catalog order.
  if (/^\d+$/.test(q) && String(song.number ?? '') === q) return -3
  const hay = songHaystack(song)
  if (hay.includes(q)) {
    // Phrase-first ranking (title-boost): among exact-substring hits, a song whose TITLE
    // carries the typed phrase outranks one that only has it deep in the lyrics/notes, and
    // a title that STARTS with the phrase (prefix) outranks a mid-title match. All three
    // are still exact hits — the negative tiers just order them ahead of the plain
    // lyric/number/notes hit (0), so a typed phrase surfaces the song people mean first.
    //
    // A lyric-set NAME ranks as a title (717): to the people who sing the second set of
    // words, that name IS the song's title — it just can't live in `title_th`, which
    // holds the first set's. Typing it must surface this song, not bury it under songs
    // that merely happen to contain the phrase somewhere in their lyrics. Still true now
    // that the tabs no longer display those names: what a church calls the words it sings
    // does not stop being this song's title just because the screen shows a number.
    const titles = [normalize(song.title_th ?? ''), normalize(song.title_en ?? '')]
      .concat(altTitleList(song).map(normalize))
      .concat(lyricSetNames(song.content ?? {}).map(normalize))
    if (titles.some((t) => t && t.startsWith(q))) return -2
    if (titles.some((t) => t && t.includes(q))) return -1
    return 0
  }
  // Note path: a melody query matches space-insensitively. Reduce both the query and
  // the song's notes to bare scale degrees and test substring — so "5561", "55 61" and
  // "5 5 6 1" all find the song whose notes are "5 5 6 1 3". Only runs for note-shaped
  // queries so lyric/title/number search is untouched.
  //
  // UNION with number search (B074): a bare short run like "555" is *both* a possible
  // song number and a melody query, so it searches both — the exact-number/text hit above
  // already returned 0 (ranks first), and a melody-sequence hit returns NOTE_SEQ_SCORE
  // here (ranks just after). That keeps song 100/117 findable while "555" (no such number)
  // still finds the song whose melody opens 5-5-5.
  //
  // A melody query is an EXACT-SEQUENCE request and is decided here — it must NOT fall
  // through to the fuzzy path below. Edit-distance matching would admit near-miss
  // sequences (a note or two off), which is exactly the "fake match" P'Aim flagged: for
  // "5 5 5 6 1 6 1 2 2 2 2" only song 1 truly contains the run, but songs 29 & 43 were
  // being returned at fuzzy distance 2 (55561_1_1_2322 / …5556110222…). So return the
  // note verdict directly: contiguous substring → NOTE_SEQ_SCORE, otherwise no match.
  if (isNoteQuery(q)) {
    const nc = notesCompact(song.content ?? {})
    return nc && nc.includes(q.replace(/[^0-7]/g, '')) ? NOTE_SEQ_SCORE : null
  }
  const maxErr = fuzzyBudget(compact(q))
  if (maxErr === 0) return null
  const d = fuzzyDistance(compact(hay), compact(q), maxErr)
  return d <= maxErr ? d : null
}

// Filter to matching songs, ranked best-first. Reuses searchSongs so the catalog page
// and the Studio picker get phrase-first ordering (exact title-prefix → title → lyric →
// melody → fuzzy) with no call-site change; ties keep catalog order (stable). Empty query
// returns the full catalog untouched. Fuzzy + lyrics aware.
//
// `preferBook` (ใบ v3/pleng#189): among equally good matches, songs of that เล่ม come first — the
// book the reader is singing from. A better match in another book still ranks above.
export function filterSongs(songs, query, { preferBook = null } = {}) {
  const q = normalize(query)
  if (!q) return songs
  return searchSongs(songs, q, { preferBook }).map((r) => r.song)
}

// Ranked search for a picker UI: best matches first, then the preferred เล่ม, then catalog order.
export function searchSongs(songs, query, { preferBook = null } = {}) {
  const q = normalize(query)
  if (!q) return songs.map((song) => ({ song, score: 0 }))
  const other = (song) => (preferBook && String(song.category ?? '') === preferBook ? 0 : 1)
  return songs
    .map((song, i) => ({ song, score: scoreSong(song, q), i, o: other(song) }))
    .filter((r) => r.score !== null)
    .sort((a, b) => a.score - b.score || a.o - b.o || a.i - b.i)
    .map(({ song, score }) => ({ song, score }))
}
