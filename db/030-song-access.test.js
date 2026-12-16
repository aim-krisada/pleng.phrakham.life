// @vitest-environment node
// 030 — runs the REAL db/030 migration against an in-process Postgres (pglite) and proves a song or
// a เล่ม closed to chosen people (one by one or as a group) is seen only by them, approvers and the
// song's author — never by anon (the public catalog file is built with the anon key) or any other
// account, not even its history copies or the เล่ม's name — and only approvers change the rules.
import { describe, it, expect, beforeEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'

const HERE = dirname(fileURLToPath(import.meta.url))
const load = (f) =>
  readFileSync(join(HERE, f), 'utf8').replace(/^begin;\s*$/m, '').replace(/^commit;\s*$/m, '')

const PAO = '22222222-2222-2222-2222-222222222222' // approver
const A = '33333333-3333-3333-3333-333333333333' // chosen one by one
const B = '44444444-4444-4444-4444-444444444444' // in the group
const C = '55555555-5555-5555-5555-555555555555' // logged in, never chosen

const BOOTSTRAP = `
do $$ begin
  if not exists (select from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
  if not exists (select from pg_roles where rolname = 'anon') then create role anon; end if;
end $$;
create schema if not exists auth;
create or replace function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('test.uid', true), '')::uuid $$;
create or replace function auth.role() returns text language sql stable as $$
  select coalesce(nullif(current_setting('test.role', true), ''), 'authenticated')::text $$;
create table public.profiles (id uuid primary key, display_name text, role text not null default 'editor');
create or replace function public.app_role() returns text language sql stable security definer as $$
  select role from public.profiles where id = auth.uid() $$;
create table public.songs (
  id uuid primary key default gen_random_uuid(),
  number int, title_th text, category text, content jsonb, verified boolean, deleted_at timestamptz,
  author_id uuid, updated_at timestamptz default now()
);
alter table public.songs enable row level security;
create policy "public_reads_songs" on public.songs for select using (true);
create policy "team_writes_songs" on public.songs for all to authenticated using (true) with check (true);
grant select on public.songs to anon, authenticated;
grant insert, update on public.songs to authenticated;
create table public.book_categories (code text primary key, name_th text);
alter table public.book_categories enable row level security;
create policy "anyone_reads_books" on public.book_categories for select using (true);
grant select on public.book_categories to anon, authenticated;
create table public.song_revisions (
  id bigint generated always as identity primary key, song_id uuid, action text,
  editor_id uuid, old_row jsonb, new_row jsonb
);
alter table public.song_revisions enable row level security;
create policy "Authenticated can read revisions" on public.song_revisions for select using (auth.role() = 'authenticated');
grant select on public.song_revisions to authenticated;
create table public.song_purge_log (id bigint generated always as identity primary key, song_id uuid, snapshot jsonb);
alter table public.song_purge_log enable row level security;
create policy "authenticated_reads_purge_log" on public.song_purge_log for select using (auth.role() = 'authenticated');
grant select on public.song_purge_log to authenticated;
`

let db
const rows = async (sql) => (await db.query(sql)).rows
const as = (role, uid = '') => db.exec(`reset role; set test.uid = '${uid}'; set test.role = '${role}'; set role ${role};`)
const asOwner = () => db.exec(`reset role; set test.uid = ''; set test.role = 'authenticated';`)
const songTitles = async () => (await rows(`select title_th as t from public.songs order by t`)).map((r) => r.t)
const bookCodes = async () => (await rows(`select code from public.book_categories order by code`)).map((r) => r.code)

let open, oneSong, yg1, group
beforeEach(async () => {
  db = await PGlite.create()
  await db.exec(BOOTSTRAP)
  await db.exec(load('030-song-access.sql'))
  await db.exec(load('031-song-access-quota.sql'))
  await db.exec(`insert into public.profiles values ('${PAO}', 'พี่เปา', 'approver'), ('${A}', 'เอ', 'editor'), ('${B}', 'บี', 'editor'), ('${C}', 'ซี', 'editor');
    insert into public.book_categories values ('anuchon', 'อนุชน'), ('young-grace', 'Young Grace');`)
  ;[{ id: open }] = await rows(`insert into public.songs (title_th, category) values ('1 ทุกคน', 'anuchon') returning id`)
  ;[{ id: oneSong }] = await rows(`insert into public.songs (title_th, category) values ('2 เฉพาะเอ', 'anuchon') returning id`)
  ;[{ id: yg1 }] = await rows(`insert into public.songs (title_th, category) values ('3 เล่ม YG', 'young-grace') returning id`)
  await db.exec(`insert into public.song_revisions (song_id, action, new_row) values
    ('${open}', 'insert', '{"category":"anuchon"}'), ('${oneSong}', 'insert', '{"category":"anuchon"}'), ('${yg1}', 'insert', '{"category":"young-grace"}');
    insert into public.song_purge_log (song_id, snapshot) values (gen_random_uuid(), '{"title_th":"ลบแล้ว YG","category":"young-grace"}');`)
  // พี่เปา: song 2 → เอ only; เล่ม Young Grace → the group (บี)
  await as('authenticated', PAO)
  ;[{ id: group }] = await rows(`select public.save_access_group(null, 'อนุชนนำนมัสการ', array['${B}']::uuid[]) as id`)
  await db.exec(`select public.set_song_access('${oneSong}', array['${A}']::uuid[], '{}');
    select public.set_book_access('young-grace', '{}', array['${group}']::uuid[]);`)
})

describe('who sees what', () => {
  it('anon (the public file) sees only open songs, and not the closed เล่ม name', async () => {
    await as('anon')
    expect(await songTitles()).toEqual(['1 ทุกคน'])
    expect(await bookCodes()).toEqual(['anuchon'])
  })
  it('an account never chosen sees only open songs — no history copies, no purge copy', async () => {
    await as('authenticated', C)
    expect(await songTitles()).toEqual(['1 ทุกคน'])
    expect(await bookCodes()).toEqual(['anuchon'])
    expect((await rows(`select song_id from public.song_revisions`)).map((r) => r.song_id)).toEqual([open])
    expect((await rows(`select * from public.song_purge_log`))).toEqual([])
  })
  it('a person chosen one by one sees that song only', async () => {
    await as('authenticated', A)
    expect(await songTitles()).toEqual(['1 ทุกคน', '2 เฉพาะเอ'])
  })
  it('a group member sees the whole closed เล่ม, its name and its history', async () => {
    await as('authenticated', B)
    expect(await songTitles()).toEqual(['1 ทุกคน', '3 เล่ม YG'])
    expect(await bookCodes()).toEqual(['anuchon', 'young-grace'])
    expect((await rows(`select count(*)::int as n from public.song_purge_log`))[0].n).toBe(1)
  })
  it('a song added to the closed เล่ม later is closed from its first moment', async () => {
    await asOwner()
    await db.exec(`insert into public.songs (title_th, category) values ('4 ใหม่ใน YG', 'young-grace')`)
    await as('anon')
    expect(await songTitles()).toEqual(['1 ทุกคน'])
  })
  it('an approver sees everything; the author sees their own song', async () => {
    await as('authenticated', PAO)
    expect((await songTitles()).length).toBe(3)
    await asOwner()
    await db.exec(`insert into public.songs (title_th, category, author_id) values ('5 ของซี', 'young-grace', '${C}')`)
    await as('authenticated', C)
    expect(await songTitles()).toContain('5 ของซี')
  })
  it('closed_songs_for_me lists only the closed songs the caller may see', async () => {
    await as('authenticated', B)
    expect((await rows(`select title_th from public.closed_songs_for_me()`)).map((r) => r.title_th)).toEqual(['3 เล่ม YG'])
    await as('authenticated', C)
    expect(await rows(`select title_th from public.closed_songs_for_me()`)).toEqual([])
  })
})

describe('only approvers change it', () => {
  it('an editor cannot open, close or regroup', async () => {
    await as('authenticated', A)
    await expect(db.exec(`select public.set_song_access('${oneSong}', '{}', '{}')`)).rejects.toThrow(/only an approver/)
    await expect(db.exec(`select public.set_book_access('anuchon', array['${A}']::uuid[], '{}')`)).rejects.toThrow(/only an approver/)
    await expect(db.exec(`select public.save_access_group('${group}', 'x', array['${A}']::uuid[])`)).rejects.toThrow(/only an approver/)
    await expect(db.exec(`select public.delete_access_group('${group}')`)).rejects.toThrow(/only an approver/)
    await expect(db.exec(`insert into public.access_rules (song_id, user_id) values ('${open}', '${A}')`)).rejects.toThrow()
  })
  it('an editor cannot read the rules or groups', async () => {
    await as('authenticated', A)
    expect(await rows(`select * from public.access_rules`)).toEqual([])
    expect(await rows(`select * from public.access_groups`)).toEqual([])
  })
  it('both lists empty opens it to everyone again', async () => {
    await as('authenticated', PAO)
    await db.exec(`select public.set_book_access('young-grace', '{}', '{}')`)
    await as('anon')
    expect(await songTitles()).toEqual(['1 ทุกคน', '3 เล่ม YG'])
  })
  it('deleting the only group of a เล่ม keeps the เล่ม closed, never open to all', async () => {
    await as('authenticated', PAO)
    await db.exec(`select public.delete_access_group('${group}')`)
    await as('anon')
    expect(await songTitles()).toEqual(['1 ทุกคน'])
    await as('authenticated', B)
    expect(await songTitles()).toEqual(['1 ทุกคน'])
  })
  it('a group member removed from the group loses the เล่ม', async () => {
    await as('authenticated', PAO)
    await db.exec(`select public.save_access_group('${group}', 'อนุชนนำนมัสการ', array['${A}']::uuid[])`)
    await as('authenticated', B)
    expect(await songTitles()).toEqual(['1 ทุกคน'])
    await as('authenticated', A)
    expect(await songTitles()).toEqual(['1 ทุกคน', '2 เฉพาะเอ', '3 เล่ม YG'])
  })
})

// 031 — Supabase quota: closing stamps nothing (no song looks "just changed" to every team visit);
// opening stamps, so the public file picks the songs up again without a full read
describe('031 stamps only on opening', () => {
  const stamp = async (id) => (await rows(`select updated_at::text as u from public.songs where id = '${id}'`))[0].u
  it('closing a song or a เล่ม leaves updated_at alone; opening moves it', async () => {
    await asOwner()
    await db.exec(`update public.songs set updated_at = '2020-01-01' where id in ('${open}', '${yg1}')`)
    await as('authenticated', PAO)
    await db.exec(`select public.set_song_access('${open}', array['${A}']::uuid[], '{}')`)
    await db.exec(`select public.set_book_access('young-grace', array['${A}']::uuid[], '{}')`)
    expect(await stamp(open)).toMatch(/^2020-01-01/)
    expect(await stamp(yg1)).toMatch(/^2020-01-01/)
    await db.exec(`select public.set_song_access('${open}', '{}', '{}')`)
    await db.exec(`select public.set_book_access('young-grace', '{}', '{}')`)
    expect(await stamp(open)).not.toMatch(/^2020/)
    expect(await stamp(yg1)).not.toMatch(/^2020/)
  })
})
