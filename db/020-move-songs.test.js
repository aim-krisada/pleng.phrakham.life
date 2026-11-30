// @vitest-environment node
// 020 — runs the REAL db/019 + db/020 migrations against an in-process Postgres (pglite) and proves
// ย้ายหลายเพลง (ใบ v3/pleng#185):
//   * an approver moves many songs to a book (or to ยังไม่จัดเล่ม) in one call
//   * open drafts of those songs follow, trashed songs and other songs stay put
//   * an editor or anon caller is refused; an unknown book moves nothing
import { describe, it, expect, beforeEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'

const HERE = dirname(fileURLToPath(import.meta.url))
// the migrations ship as dry runs (begin; … rollback;) — strip the wrapper, as `commit;` would
const strip = (sql) => sql.replace(/^begin;\s*$/m, '').replace(/^rollback;\s*$/m, '')
const SQL019 = strip(readFileSync(join(HERE, '019-book-categories.sql'), 'utf8'))
const SQL020 = strip(readFileSync(join(HERE, '020-move-songs.sql'), 'utf8'))

const EDITOR = '11111111-1111-1111-1111-111111111111'
const APPROVER = '22222222-2222-2222-2222-222222222222'

const BOOTSTRAP = `
do $$ begin
  if not exists (select from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
  if not exists (select from pg_roles where rolname = 'anon') then create role anon; end if;
end $$;
create schema if not exists auth;
create or replace function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('test.uid', true), '')::uuid $$;
create table public.profiles (id uuid primary key, display_name text, role text not null default 'editor');
create or replace function public.app_role() returns text language sql stable security definer as $$
  select role from public.profiles where id = auth.uid() $$;
create table public.songs (id uuid primary key default gen_random_uuid(), title_th text, category text,
  theme text, deleted_at timestamptz);
create table public.song_drafts (id uuid primary key default gen_random_uuid(), song_id uuid, title_th text,
  category text);
grant select, insert, update, delete on public.songs, public.song_drafts to authenticated;
grant usage on schema public to authenticated, anon;
`

let db
const rows = async (sql) => (await db.query(sql)).rows
async function as(uid, fn) {
  await db.exec(`set test.uid = '${uid}'; set role authenticated;`)
  try {
    return await fn()
  } finally {
    await db.exec(`reset role; set test.uid = '';`)
  }
}
const ids = async (where) => (await rows(`select id from public.songs where ${where} order by title_th`)).map((r) => r.id)
const arr = (list) => `array[${list.map((x) => `'${x}'`).join(',')}]::uuid[]`
const bookOf = async (title) => (await rows(`select category from public.songs where title_th = '${title}'`))[0].category

beforeEach(async () => {
  db = await PGlite.create()
  await db.exec(BOOTSTRAP)
  await db.exec(SQL019)
  await db.exec(SQL020)
  await db.exec(`
    insert into public.profiles values ('${EDITOR}', 'น้องเอ', 'editor'), ('${APPROVER}', 'พี่เปา', 'approver');
    insert into public.songs (title_th, category, theme) values
      ('ก1', 'lem-yai', 'สรรเสริญ'), ('ก2', 'lem-yai', null), ('ก3', 'lem-yai', null),
      ('ข1', null, null), ('ค1', 'anuchon', null);
    insert into public.songs (title_th, category, deleted_at) values ('ถังขยะ', 'lem-yai', now());
    insert into public.song_drafts (song_id, title_th, category)
      select id, title_th || ' ร่าง', category from public.songs where title_th = 'ก1';`)
})

describe('move_songs_to_book', () => {
  it('an approver moves the chosen songs to another book in one call', async () => {
    const chosen = await ids(`title_th in ('ก1', 'ก2', 'ข1')`)
    const [{ n }] = await as(APPROVER, () => rows(`select public.move_songs_to_book(${arr(chosen)}, 'dek-lek') as n`))
    expect(n).toBe(3)
    expect(await bookOf('ก1')).toBe('dek-lek')
    expect(await bookOf('ก2')).toBe('dek-lek')
    expect(await bookOf('ข1')).toBe('dek-lek')
    expect(await bookOf('ก3')).toBe('lem-yai') // not chosen
    expect(await bookOf('ค1')).toBe('anuchon')
  })

  it('changes only the book, nothing else on the song', async () => {
    const chosen = await ids(`title_th = 'ก1'`)
    await as(APPROVER, () => rows(`select public.move_songs_to_book(${arr(chosen)}, 'anuchon')`))
    expect(await rows(`select title_th, theme from public.songs where title_th = 'ก1'`)).toEqual([
      { title_th: 'ก1', theme: 'สรรเสริญ' },
    ])
  })

  it('null moves the songs to ยังไม่จัดเล่ม', async () => {
    const chosen = await ids(`title_th in ('ก1', 'ก2')`)
    const [{ n }] = await as(APPROVER, () => rows(`select public.move_songs_to_book(${arr(chosen)}, null) as n`))
    expect(n).toBe(2)
    expect(await bookOf('ก1')).toBeNull()
  })

  it('an open draft of a moved song follows it', async () => {
    const chosen = await ids(`title_th = 'ก1'`)
    await as(APPROVER, () => rows(`select public.move_songs_to_book(${arr(chosen)}, 'anuchon')`))
    expect(await rows(`select category from public.song_drafts`)).toEqual([{ category: 'anuchon' }])
  })

  it('counts only songs whose book really changed, and leaves trashed songs alone', async () => {
    const chosen = await ids(`title_th in ('ก1', 'ค1', 'ถังขยะ')`)
    const [{ n }] = await as(APPROVER, () => rows(`select public.move_songs_to_book(${arr(chosen)}, 'anuchon') as n`))
    expect(n).toBe(1) // ค1 is already in อนุชน; the trashed song is skipped
    expect(await bookOf('ถังขยะ')).toBe('lem-yai')
  })

  it('an empty list moves nothing', async () => {
    const [{ n }] = await as(APPROVER, () => rows(`select public.move_songs_to_book(array[]::uuid[], 'anuchon') as n`))
    expect(n).toBe(0)
  })

  it('an unknown book is an error and nothing moves', async () => {
    const chosen = await ids(`title_th = 'ก1'`)
    await expect(
      as(APPROVER, () => rows(`select public.move_songs_to_book(${arr(chosen)}, 'gone')`))
    ).rejects.toThrow(/no such book/i)
    expect(await bookOf('ก1')).toBe('lem-yai')
  })

  it('an editor is refused and nothing moves', async () => {
    const chosen = await ids(`title_th = 'ก1'`)
    await expect(
      as(EDITOR, () => rows(`select public.move_songs_to_book(${arr(chosen)}, 'anuchon')`))
    ).rejects.toThrow(/only approvers/i)
    expect(await bookOf('ก1')).toBe('lem-yai')
  })

  it('an anon caller is refused', async () => {
    const chosen = await ids(`title_th = 'ก1'`)
    await expect(rows(`select public.move_songs_to_book(${arr(chosen)}, 'anuchon')`)).rejects.toThrow(/only approvers/i)
  })
})
