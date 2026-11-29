// @vitest-environment node
// 019 — runs the REAL db/019 migration against an in-process Postgres (pglite) and proves
// จัดการเล่ม (ใบ v3/pleng#184):
//   * anyone reads the books; only an approver adds or renames one (RLS, not just the page)
//   * the 3 current books are seeded in shelf order, and re-running keeps edited names
//   * a blank or duplicate name is refused
//   * delete_book moves the book's songs (and drafts) to ยังไม่จัดเล่ม, then removes the book;
//     an editor or anon caller is refused
import { describe, it, expect, beforeEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'

const HERE = dirname(fileURLToPath(import.meta.url))
const SQL = readFileSync(join(HERE, '019-book-categories.sql'), 'utf8')
// the migration ships as a dry run (begin; … rollback;) — strip the wrapper, as `commit;` would
const load = () => SQL.replace(/^begin;\s*$/m, '').replace(/^rollback;\s*$/m, '')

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
create table public.songs (id uuid primary key default gen_random_uuid(), title_th text, category text);
create table public.song_drafts (id uuid primary key default gen_random_uuid(), title_th text, category text);
grant select, insert, update, delete on public.songs, public.song_drafts to authenticated;
grant usage on schema public to authenticated, anon;
`

let db
const rows = async (sql) => (await db.query(sql)).rows
// act as a signed-in user through RLS: switch to the `authenticated` role like PostgREST does
async function as(uid, fn) {
  await db.exec(`set test.uid = '${uid}'; set role authenticated;`)
  try {
    return await fn()
  } finally {
    await db.exec(`reset role; set test.uid = '';`)
  }
}

beforeEach(async () => {
  db = await PGlite.create()
  await db.exec(BOOTSTRAP)
  await db.exec(load())
  await db.exec(`insert into public.profiles values ('${EDITOR}', 'น้องเอ', 'editor'), ('${APPROVER}', 'พี่เปา', 'approver');`)
})

describe('book_categories — seed', () => {
  it('has the 3 current books in shelf order', async () => {
    const r = await rows(`select code, name_th from public.book_categories order by sort_order`)
    expect(r).toEqual([
      { code: 'lem-yai', name_th: 'เล่มใหญ่' },
      { code: 'anuchon', name_th: 'อนุชน' },
      { code: 'dek-lek', name_th: 'เด็กเล็ก' },
    ])
  })

  it('re-running the migration keeps a renamed book', async () => {
    await db.exec(`update public.book_categories set name_th = 'เพลงเด็ก' where code = 'dek-lek'`)
    await db.exec(load())
    const [r] = await rows(`select name_th from public.book_categories where code = 'dek-lek'`)
    expect(r.name_th).toBe('เพลงเด็ก')
  })
})

describe('book_categories — who may write', () => {
  it('an approver adds and renames a book', async () => {
    await as(APPROVER, async () => {
      await db.exec(`insert into public.book_categories (code, name_th, sort_order) values ('b-x1', '  เพลงคริสต์มาส ', 40)`)
      await db.exec(`update public.book_categories set name_th = 'คริสต์มาส' where code = 'b-x1'`)
    })
    const [r] = await rows(`select name_th, updated_by from public.book_categories where code = 'b-x1'`)
    expect(r).toEqual({ name_th: 'คริสต์มาส', updated_by: APPROVER })
  })

  it('an editor cannot add a book', async () => {
    await expect(
      as(EDITOR, () => db.exec(`insert into public.book_categories (code, name_th) values ('b-x2', 'แอบเพิ่ม')`))
    ).rejects.toThrow(/row-level security/i)
  })

  it('an editor rename changes nothing', async () => {
    await as(EDITOR, () => db.exec(`update public.book_categories set name_th = 'แอบแก้' where code = 'anuchon'`))
    const [r] = await rows(`select name_th from public.book_categories where code = 'anuchon'`)
    expect(r.name_th).toBe('อนุชน')
  })

  it('nobody deletes a row directly, not even an approver', async () => {
    await as(APPROVER, () => db.exec(`delete from public.book_categories where code = 'anuchon'`)).catch(() => {})
    expect(await rows(`select 1 from public.book_categories where code = 'anuchon'`)).toHaveLength(1)
  })

  it('a blank or duplicate name is refused', async () => {
    await expect(db.exec(`insert into public.book_categories (code, name_th) values ('b-x3', '   ')`)).rejects.toThrow()
    await expect(db.exec(`insert into public.book_categories (code, name_th) values ('b-x4', ' อนุชน')`)).rejects.toThrow(
      /unique|duplicate/i
    )
  })
})

describe('delete_book', () => {
  beforeEach(async () => {
    await db.exec(`
      insert into public.songs (title_th, category) values ('เพลงเด็ก 1', 'dek-lek'), ('เพลงเด็ก 2', 'dek-lek'), ('เพลงอนุชน', 'anuchon');
      insert into public.song_drafts (title_th, category) values ('ร่างเพลงเด็ก', 'dek-lek');`)
  })

  it('moves the songs and drafts to no book, then removes the book', async () => {
    const [{ n }] = await as(APPROVER, () => rows(`select public.delete_book('dek-lek') as n`))
    expect(n).toBe(2)
    expect(await rows(`select title_th from public.songs where category is null order by title_th`)).toEqual([
      { title_th: 'เพลงเด็ก 1' },
      { title_th: 'เพลงเด็ก 2' },
    ])
    expect(await rows(`select category from public.songs where title_th = 'เพลงอนุชน'`)).toEqual([{ category: 'anuchon' }])
    expect(await rows(`select category from public.song_drafts`)).toEqual([{ category: null }])
    expect(await rows(`select 1 from public.book_categories where code = 'dek-lek'`)).toHaveLength(0)
  })

  it('an editor is refused and nothing moves', async () => {
    await expect(as(EDITOR, () => rows(`select public.delete_book('dek-lek')`))).rejects.toThrow(/only approvers/i)
    expect(await rows(`select 1 from public.songs where category = 'dek-lek'`)).toHaveLength(2)
  })

  it('an anon caller is refused', async () => {
    await expect(rows(`select public.delete_book('dek-lek')`)).rejects.toThrow(/only approvers/i)
  })

  it('an unknown book is an error, not a silent no-op', async () => {
    await expect(as(APPROVER, () => rows(`select public.delete_book('nope')`))).rejects.toThrow(/no such book/i)
  })
})
