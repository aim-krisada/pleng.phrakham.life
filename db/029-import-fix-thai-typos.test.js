// @vitest-environment node
// 029 — runs the REAL db/004 + 014 + 018 + 029 against pglite and proves the AI key can fix
// Thai SPELLING only: letters inside the syllables a live song already has, nothing else.
import { describe, it, expect, beforeEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { createHash } from 'node:crypto'
import { PGlite } from '@electric-sql/pglite'

const HERE = dirname(fileURLToPath(import.meta.url))
const strip = (s) => s.replace(/^begin;\s*$/m, '').replace(/^commit;\s*$/m, '')
const M004 = readFileSync(join(HERE, '004-audit-log-events.sql'), 'utf8')
const M014 = strip(readFileSync(join(HERE, '014-import-api.sql'), 'utf8'))
const M018 = strip(readFileSync(join(HERE, '018-import-publish-langs.sql'), 'utf8'))
const M029 = strip(readFileSync(join(HERE, '029-import-fix-thai-typos.sql'), 'utf8'))

const IMPORTER = '33333333-3333-3333-3333-333333333333'
const SONG = '44444444-4444-4444-4444-444444444444'
const TRASHED = '55555555-5555-5555-5555-555555555555'
const KEY = 'a'.repeat(64)
const DRAFT_ONLY_KEY = 'd'.repeat(64)
const OLD_KEY = 'c'.repeat(64)
const sha = (s) => createHash('sha256').update(s, 'utf8').digest('hex')

const BOOTSTRAP = `
do $$ begin
  if not exists (select from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
  if not exists (select from pg_roles where rolname = 'anon') then create role anon; end if;
  if not exists (select from pg_roles where rolname = 'nobody') then create role nobody; end if;
end $$;

create schema if not exists auth;
create table auth.users (id uuid primary key, email text);
create or replace function auth.uid() returns uuid language sql stable as $$
  select coalesce(
    nullif(current_setting('request.jwt.claim.sub', true), ''),
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')
  )::uuid $$;
grant usage on schema auth to anon, authenticated, nobody;
grant execute on function auth.uid() to anon, authenticated, nobody;

create table public.profiles (id uuid primary key, display_name text, role text not null default 'editor');
create or replace function public.app_role() returns text language sql stable security definer as $$
  select role from public.profiles where id = auth.uid() $$;

create table public.songs (
  id uuid primary key default gen_random_uuid(),
  number int, title_th text, title_en text, content jsonb,
  category text, theme text, review_flags jsonb, verified boolean default false,
  author_id uuid, created_at timestamptz default now(), updated_at timestamptz default now(),
  deleted_at timestamptz
);
create table public.song_drafts (
  id uuid primary key default gen_random_uuid(),
  song_id uuid, number int, title_th text not null, title_en text,
  content jsonb not null, status text not null default 'draft'
    check (status in ('draft', 'pending', 'approved', 'rejected')),
  review_comment text, author_id uuid not null, category text, theme text,
  created_at timestamptz default now(), updated_at timestamptz default now()
);
create table public.song_revisions (
  id bigint generated always as identity primary key,
  song_id uuid, action text not null, editor_id uuid,
  old_row jsonb, new_row jsonb, created_at timestamptz default now()
);
`

const CONTENT = {
  version: 2, key: 'C', timeSignature: '4/4',
  stanzas: [{ id: 'A', lines: [[{ type: 'segment', chord: 'C', note: '1 2 3 4 5' }]] }],
  arrangement: [{ stanza: 'A', label: 'ร้อง 1', syllables: ['พร', 'ะองค์', 'ทรง', 'นํ้า', ''], lyrics: { en: ['Lord', '-', 'gives', 'wa-', 'ter'] } }],
}
const clone = (o) => JSON.parse(JSON.stringify(o))
const fixed = (f) => { const c = clone(CONTENT); f(c.arrangement[0].syllables, c); return c }
const GOOD = fixed((s) => { s[0] = 'พระ'; s[1] = 'องค์'; s[3] = 'น้ำ' })

let db
beforeEach(async () => {
  db = await PGlite.create()
  await db.exec(BOOTSTRAP)
  await db.exec(M004)
  await db.exec(M014)
  await db.query(`insert into auth.users (id, email) values ($1, 'import-ai@phrakham.life')`, [IMPORTER])
  await db.query(`insert into public.profiles (id, display_name, role) values ($1, 'AI นำเข้า', 'editor')`, [IMPORTER])
  for (const [name, key] of [['AI นำเข้า', KEY], ['ร่างอย่างเดียว', DRAFT_ONLY_KEY], ['old', OLD_KEY]]) {
    await db.query(`insert into public.import_keys (name, key_hash, author_id) values ($1, $2, $3)`, [name, sha(key), IMPORTER])
  }
  await db.query(`insert into public.songs (id, number, title_th, content, category) values ($1, 31, 'พระเยซุทรงบังเกิด', $2::jsonb, 'dek-lek')`, [SONG, JSON.stringify(CONTENT)])
  await db.query(`insert into public.songs (id, number, title_th, content, category, deleted_at) values ($1, 3, 'ถังขยะ', $2::jsonb, 'anuchon', now())`, [TRASHED, JSON.stringify(CONTENT)])
  await db.exec(M018)
  await db.exec(`update public.import_keys set revoked_at = now() where name = 'old';`)
  await db.exec(M029)
  await db.exec(`update public.import_keys set can_fix_thai = true where name = 'old';`)
}, 60_000)

const asAnon = () => db.exec(`reset role; set request.jwt.claims = '{"role":"anon"}'; set role anon;`)
const asOwner = () => db.exec(`reset role; reset request.jwt.claims;`)
const fix = (key, content, note = 'แก้คำสะกดผิด', titleTh = null, id = SONG) =>
  db.query(`select public.import_fix_thai($1, $2::uuid, $3::jsonb, $4, $5) as id`, [key, id, JSON.stringify(content), note, titleTh])
const song = async (id = SONG) => (await db.query(`select title_th, content from public.songs where id = $1`, [id])).rows[0]

describe('db/029 import_fix_thai — the AI key may fix Thai spelling only', { timeout: 60_000 }, () => {
  it('turns the flag on for the AI key only', async () => {
    const rows = (await db.query(`select name, can_fix_thai from public.import_keys`)).rows
    expect(rows.find((r) => r.name === 'AI นำเข้า').can_fix_thai).toBe(true)
    expect(rows.find((r) => r.name === 'ร่างอย่างเดียว').can_fix_thai).toBe(false)
  })

  it('a spelling fix and a title fix go live; the history names AI นำเข้า; the note is kept', async () => {
    await asAnon()
    const [{ id }] = (await fix(KEY, GOOD, 'นํ้า → น้ำ, พร|ะองค์ → พระ|องค์', 'พระเยซูทรงบังเกิด')).rows
    expect(id).toBe(SONG)
    await asOwner()
    const s = await song()
    expect(s.content).toEqual(GOOD)
    expect(s.title_th).toBe('พระเยซูทรงบังเกิด')
    const [rev] = (await db.query(`select actor_id, actor_name from public.song_revisions where song_ref = $1 order by id desc limit 1`, [SONG])).rows
    expect(rev).toEqual({ actor_id: IMPORTER, actor_name: 'AI นำเข้า' })
    const [log] = (await db.query(`select note, changed from public.import_thai_fixes`)).rows
    expect(log).toEqual({ note: 'นํ้า → น้ำ, พร|ะองค์ → พระ|องค์', changed: 4 })
    expect((await db.query(`select auth.uid() as u`)).rows[0].u).toBeNull()
  })

  const refused = [
    ['an extra syllable', (s) => { s.push('ไป') }, /only Thai letters/],
    ['a sung slot made empty', (s) => { s[2] = '' }, /only Thai letters/],
    ['an empty slot filled', (s) => { s[4] = 'ไป' }, /only Thai letters/],
    ['a non-Thai mark', (s) => { s[2] = 'ทรง,' }, /only Thai letters/],
    ['a note', (s, c) => { c.stanzas[0].lines[0][0].note = '1 2 3 4 6' }, /only Thai letters/],
    ['English words', (s, c) => { c.arrangement[0].lyrics.en[0] = 'God' }, /only Thai letters/],
    ['a syllable rewritten', (s) => { s[2] = 'ประทานให้' }, /at most 3 letters/],
    ['nothing at all', () => {}, /nothing to fix/],
  ]
  for (const [what, change, msg] of refused) {
    it(`refuses ${what} — the song stays as it was`, async () => {
      const c = clone(CONTENT)
      change(c.arrangement[0].syllables, c)
      await asAnon()
      await expect(fix(KEY, c)).rejects.toThrow(msg)
      await asOwner()
      expect((await song()).content).toEqual(CONTENT)
    })
  }

  it('refuses more than 20 changed syllables', async () => {
    const c = clone(CONTENT)
    c.arrangement[0].syllables = Array(21).fill('ก')
    const now = clone(CONTENT)
    now.arrangement[0].syllables = Array(21).fill('ข')
    await asOwner()
    await db.query(`update public.songs set content = $2::jsonb where id = $1`, [SONG, JSON.stringify(now)])
    await asAnon()
    await expect(fix(KEY, c)).rejects.toThrow(/too many changes/)
  })

  it('refuses a title rewrite, and a missing note', async () => {
    await asAnon()
    await expect(fix(KEY, GOOD, 'แก้คำสะกดผิด', 'เพลงใหม่ทั้งชื่อเลยนะ')).rejects.toThrow(/title_th may only/)
    await expect(fix(KEY, GOOD, '')).rejects.toThrow(/note must say/)
    await asOwner()
    expect(await song()).toEqual({ title_th: 'พระเยซุทรงบังเกิด', content: CONTENT })
  })

  it('a key without the flag, a revoked key or a wrong key gets the same refusal', async () => {
    await asAnon()
    for (const key of [DRAFT_ONLY_KEY, OLD_KEY, 'x'.repeat(64), '', null]) {
      await expect(fix(key, GOOD)).rejects.toThrow(/^invalid import key$/)
    }
  })

  it('a song in the trash cannot be fixed', async () => {
    await asAnon()
    await expect(fix(KEY, GOOD, 'แก้คำ', null, TRASHED)).rejects.toThrow(/does not match a song/)
  })

  it('switching the flag off stops it at once', async () => {
    await asOwner()
    await db.exec(`update public.import_keys set can_fix_thai = false where name = 'AI นำเข้า'`)
    await asAnon()
    await expect(fix(KEY, GOOD)).rejects.toThrow(/^invalid import key$/)
  })

  it('anon cannot read the fix log', async () => {
    await asAnon()
    await expect(db.query(`select note from public.import_thai_fixes`)).rejects.toThrow()
  })
})
