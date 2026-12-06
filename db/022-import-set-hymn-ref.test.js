// @vitest-environment node
// 022 — runs the REAL db/004 + 014 + 018 + 022 against an in-process Postgres (pglite) and proves the
// AI key can set ONLY a song's English Hymns number (อ.) — ใบ v3/pleng#190:
//   * { book: 'อ', no } goes into book_refs, replacing an old อ.; other refs stay; null removes it
//   * a typed list in content.bookRefs (which wins on the site) gets the same change; nothing else changes
//   * a key without can_publish_langs, a wrong key, a trashed song or a bad number is refused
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
const M022 = strip(readFileSync(join(HERE, '022-import-set-hymn-ref.sql'), 'utf8'))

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
  stanzas: [{ id: 'A', lines: [[{ type: 'segment', chord: 'C', note: '1 2 3' }]] }],
  arrangement: [{ stanza: 'A', label: 'ร้อง 1', syllables: ['พระ', 'เจ้า', 'รัก'] }],
}
const clone = (o) => JSON.parse(JSON.stringify(o))
const withLyrics = (lyrics, base = CONTENT) => {
  const c = clone(base)
  c.arrangement[0].lyrics = lyrics
  return c
}

let db
beforeEach(async () => {
  db = await PGlite.create()
  await db.exec(BOOTSTRAP)
  await db.exec(M004)
  await db.exec(M014)
  await db.query(`insert into auth.users (id, email) values ($1, 'import-ai@phrakham.life')`, [IMPORTER])
  await db.query(`insert into public.profiles (id, display_name, role) values ($1, 'AI นำเข้า', 'editor')`, [IMPORTER])
  for (const [name, key] of [['AI นำเข้า', KEY], ['ร่างอย่างเดียว', DRAFT_ONLY_KEY]]) {
    await db.query(`insert into public.import_keys (name, key_hash, author_id) values ($1, $2, $3)`, [name, sha(key), IMPORTER])
  }
  await db.exec(`alter table public.songs add column book_refs jsonb`)
  await db.query(`insert into public.songs (id, number, title_th, content, category, book_refs) values ($1, 39, 'พระบิดา', $2::jsonb, 'lem-yai', $3::jsonb)`,
    [SONG, JSON.stringify(CONTENT), JSON.stringify([{ book: 'ล', no: 305 }])])
  await db.query(`insert into public.songs (id, number, title_th, content, category, deleted_at) values ($1, 3, 'ถังขยะ', $2::jsonb, 'lem-yai', now())`, [TRASHED, JSON.stringify(CONTENT)])
  await db.exec(M018)
  await db.exec(M022)
}, 60_000)

const asAnon = () => db.exec(`reset role; set request.jwt.claims = '{"role":"anon"}'; set role anon;`)
const asOwner = () => db.exec(`reset role; reset request.jwt.claims;`)
const setRef = (key, no, id = SONG) => db.query(`select public.import_set_hymn_ref($1, $2::uuid, $3) as id`, [key, id, no])
const row = async (id = SONG) => (await db.query(`select title_th, title_en, content, book_refs from public.songs where id = $1`, [id])).rows[0]

describe('ใบ v3/pleng#190 — db/022 import_set_hymn_ref', { timeout: 60_000 }, () => {
  it('adds อ. after the refs the song has; the history names the import account', async () => {
    await asAnon()
    await setRef(KEY, 127)
    await asOwner()
    const r = await row()
    expect(r.book_refs).toEqual([{ book: 'ล', no: 305 }, { book: 'อ', no: 127 }])
    expect(r.content).toEqual(CONTENT)
    const [rev] = (await db.query(`select actor_name from public.song_revisions where song_ref = $1 order by id desc limit 1`, [SONG])).rows
    expect(rev.actor_name).toBe('AI นำเข้า')
  })

  it('a second number replaces the first; null takes it away', async () => {
    await asAnon()
    await setRef(KEY, 127)
    await setRef(KEY, 128)
    await asOwner()
    expect((await row()).book_refs).toEqual([{ book: 'ล', no: 305 }, { book: 'อ', no: 128 }])
    await asAnon()
    await setRef(KEY, null)
    await asOwner()
    expect((await row()).book_refs).toEqual([{ book: 'ล', no: 305 }])
  })

  it('a list typed in the editor (content.bookRefs) gets the same change, and nothing else in content moves', async () => {
    await asOwner()
    const typed = { ...clone(CONTENT), bookRefs: [{ book: 'ย', no: 274 }] }
    await db.query(`update public.songs set content = $2::jsonb where id = $1`, [SONG, JSON.stringify(typed)])
    await asAnon()
    await setRef(KEY, 127)
    await asOwner()
    const r = await row()
    expect(r.content).toEqual({ ...typed, bookRefs: [{ book: 'ย', no: 274 }, { book: 'อ', no: 127 }] })
  })

  it('setting the number it already has writes nothing', async () => {
    await asAnon()
    await setRef(KEY, 127)
    await asOwner()
    const n = (await db.query(`select count(*)::int as n from public.song_revisions`)).rows[0].n
    await asAnon()
    await setRef(KEY, 127)
    await asOwner()
    expect((await db.query(`select count(*)::int as n from public.song_revisions`)).rows[0].n).toBe(n)
  })

  it('refuses a wrong key, a key without the flag, a trashed song and a bad number', async () => {
    await asAnon()
    for (const key of [DRAFT_ONLY_KEY, 'x'.repeat(64), null]) await expect(setRef(key, 1)).rejects.toThrow(/^invalid import key$/)
    await expect(setRef(KEY, 1, TRASHED)).rejects.toThrow(/does not match a song/)
    await expect(setRef(KEY, 0)).rejects.toThrow(/1 to 9999/)
    await asOwner()
    expect((await row()).book_refs).toEqual([{ book: 'ล', no: 305 }])
  })

  it('the function takes only the key, the song and the number — no content goes in', async () => {
    const fns = (await db.query(`select pg_get_function_arguments(oid) as a from pg_proc where proname = 'import_set_hymn_ref'`)).rows
    expect(fns).toEqual([{ a: 'p_key text, p_song_id uuid, p_no integer' }])
  })
})
