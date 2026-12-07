// @vitest-environment node
// 025 — runs the REAL db/004 + 014 + 018 + 024 + 025 against an in-process Postgres (pglite) and proves the
// AI key can now set content.titles.zh (the Chinese title) — ใบ v3/pleng#190 — and still nothing else:
//   * titles.zh (and titles.en) may be added or changed with the Chinese words
//   * Thai words, any other key inside titles, and the rest of content are still refused
//   * an old content without titles is checked exactly as before
import { describe, it, expect, beforeEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { createHash } from 'node:crypto'
import { PGlite } from '@electric-sql/pglite'

const HERE = dirname(fileURLToPath(import.meta.url))
const strip = (s) => s.replace(/^begin;\s*$/m, '').replace(/^commit;\s*$/m, '')
const verifyless = (s) => s.split('-- ── Verify')[0]
const M004 = readFileSync(join(HERE, '004-audit-log-events.sql'), 'utf8')
const M014 = strip(readFileSync(join(HERE, '014-import-api.sql'), 'utf8'))
const M018 = verifyless(strip(readFileSync(join(HERE, '018-import-publish-langs.sql'), 'utf8')))
const M024 = verifyless(strip(readFileSync(join(HERE, '024-import-publish-langs-limit-3000.sql'), 'utf8')))
const M025 = verifyless(strip(readFileSync(join(HERE, '025-alt-lang-titles.sql'), 'utf8')))

const IMPORTER = '33333333-3333-3333-3333-333333333333'
const SONG = '44444444-4444-4444-4444-444444444444'
const KEY = 'a'.repeat(64)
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

let db
beforeEach(async () => {
  db = await PGlite.create()
  await db.exec(BOOTSTRAP)
  await db.exec(M004)
  await db.exec(M014)
  await db.query(`insert into auth.users (id, email) values ($1, 'import-ai@phrakham.life')`, [IMPORTER])
  await db.query(`insert into public.profiles (id, display_name, role) values ($1, 'AI นำเข้า', 'editor')`, [IMPORTER])
  await db.query(`insert into public.import_keys (name, key_hash, author_id) values ('AI นำเข้า', $1, $2)`, [sha(KEY), IMPORTER])
  await db.query(`insert into public.songs (id, number, title_th, content, category) values ($1, 39, 'พระบิดา', $2::jsonb, 'lem-yai')`,
    [SONG, JSON.stringify(CONTENT)])
  await db.exec(M018)
  await db.exec(M024)
  await db.exec(M025)
  await db.exec(`update public.import_keys set can_publish_langs = true`)
}, 60_000)

const asAnon = () => db.exec(`reset role; set request.jwt.claims = '{"role":"anon"}'; set role anon;`)
const asOwner = () => db.exec(`reset role; reset request.jwt.claims;`)
const publish = (content) => db.query(`select public.import_publish_langs($1, $2::uuid, $3::jsonb) as id`, [KEY, SONG, JSON.stringify(content)])
const content = async () => (await db.query(`select content from public.songs where id = $1`, [SONG])).rows[0].content

describe('ใบ v3/pleng#190 — db/025 Chinese title in content.titles.zh', { timeout: 60_000 }, () => {
  it('the Chinese words and title go up together', async () => {
    const c = clone(CONTENT)
    c.arrangement[0].lyrics = { zh: ['讚', '美', '主'] }
    c.titles = { zh: '讚美主' }
    await asAnon()
    await publish(c)
    await asOwner()
    expect(await content()).toEqual(c)
  })
  it('the title can change again, and English may sit beside it', async () => {
    await asAnon()
    await publish({ ...clone(CONTENT), titles: { zh: '一' } })
    await publish({ ...clone(CONTENT), titles: { zh: '二', en: 'Two' } })
    await asOwner()
    expect((await content()).titles).toEqual({ zh: '二', en: 'Two' })
  })
  it('any other key in titles, or a Thai change, is still refused', async () => {
    await asAnon()
    await expect(publish({ ...clone(CONTENT), titles: { zh: '一', th: 'ไทย' } })).rejects.toThrow(/only English \/ Chinese/)
    const t = clone(CONTENT)
    t.arrangement[0].syllables[0] = 'แก้'
    await expect(publish({ ...t, titles: { zh: '一' } })).rejects.toThrow(/only English \/ Chinese/)
    await asOwner()
    expect(await content()).toEqual(CONTENT)
  })
  it('content without titles is compared exactly as 018 did', async () => {
    const r = (await db.query(`select public.content_without_alt_langs($1::jsonb) as v`, [JSON.stringify({ ...CONTENT, arrangement: [{ ...CONTENT.arrangement[0], lyrics: { en: ['a'] } }] })])).rows[0].v
    expect(r).toEqual(CONTENT)
  })
  it('the verify line at the end of the file is true', async () => {
    const line = readFileSync(join(HERE, '025-alt-lang-titles.sql'), 'utf8').split('-- ── Verify')[1].split('\n').slice(1).join('\n')
    const res = await db.query(line)
    expect(res.rows[0].titles_ok).toBe(true)
  })
})
