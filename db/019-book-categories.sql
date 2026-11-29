-- 019 — เล่มบนชั้นหน้าแรก กลายเป็นข้อมูล ไม่ใช่โค้ด (ใบ v3/pleng#184 · m1.wpa.24.book.01).
--
-- WHY: พี่เปา (approver) asked, through P'Aim on 29 พ.ย. 2569, to add books to the home shelf herself.
-- Until now the 3 books (เล่มใหญ่ · อนุชน · เด็กเล็ก) were written into the web code, so every new book
-- needed a code change. This is the B096 design from 12 ก.ค. (docs/backlog.md), plus delete:
-- P'Aim 29 พ.ย. 2569 — "ควรลบเล่มได้ แต่ย้ายไปไม่มีเล่ม" (songs in a deleted book become ยังไม่จัดเล่ม).
--
-- HOW TO RUN: paste into the Supabase SQL Editor and run. It ends with ROLLBACK, so BY DEFAULT it is a
-- DRY RUN — it changes nothing, but any error still surfaces. Then change the final `rollback;` to
-- `commit;` and run once more to apply. Idempotent: re-running the committed version is a no-op
-- (the 3 seed books are inserted only if missing; names already edited are kept).
--
-- ORDER: before OR after the code goes live — either is safe. Until the table exists the site shows the
-- 3 books it always had (lib/bookshelf.js defaults) and จัดการเล่ม says the table is not installed yet.
--
-- ─────────────────────────────────────────────────────────────────────────────
-- WHAT THIS MIGRATION DOES
--   1. public.book_categories (code pk · name_th · sort_order · updated_at · updated_by)
--      `code` is what songs.category already stores ('lem-yai' …). songs are NOT changed.
--   2. RLS: anyone reads (every visitor's shelf needs the names); only an approver inserts or updates.
--      No delete policy — deleting goes through delete_book() below, so songs are moved in the same
--      transaction and a book can never vanish while songs still point at it.
--   3. delete_book(p_code text) returns integer (how many songs moved to ยังไม่จัดเล่ม)
--      • approver only — checked here, not just in the page
--      • sets songs.category and song_drafts.category to null for that code, then deletes the row
--      • each song change is logged by the db/004 audit trigger like any other edit
--   4. Seed the 3 current books in today's shelf order.
-- ─────────────────────────────────────────────────────────────────────────────

begin;

create table if not exists public.book_categories (
  code       text primary key check (code ~ '^[a-z0-9-]{1,40}$'),
  name_th    text not null check (length(btrim(name_th)) between 1 and 60),
  sort_order integer not null default 0,
  updated_at timestamptz not null default now(),
  updated_by uuid
);

-- one name = one book (ignoring spaces at the ends) so two shelves can never look the same
create unique index if not exists book_categories_name_uniq on public.book_categories (btrim(name_th));

alter table public.book_categories enable row level security;

drop policy if exists "anyone_reads_books" on public.book_categories;
create policy "anyone_reads_books" on public.book_categories
  for select using (true);

drop policy if exists "approver_inserts_books" on public.book_categories;
create policy "approver_inserts_books" on public.book_categories
  for insert with check (public.app_role() = 'approver');

drop policy if exists "approver_updates_books" on public.book_categories;
create policy "approver_updates_books" on public.book_categories
  for update using (public.app_role() = 'approver') with check (public.app_role() = 'approver');

grant select on public.book_categories to anon, authenticated;
grant insert, update on public.book_categories to authenticated;

create or replace function public.stamp_book_categories() returns trigger
language plpgsql as $$
begin
  new.name_th := btrim(new.name_th);
  new.updated_at := now();
  new.updated_by := auth.uid();
  return new;
end $$;

drop trigger if exists stamp_book_categories on public.book_categories;
create trigger stamp_book_categories before insert or update on public.book_categories
  for each row execute function public.stamp_book_categories();

create or replace function public.delete_book(p_code text)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare v_moved int;
begin
  if public.app_role() is distinct from 'approver' then
    raise exception 'only approvers can delete a book' using errcode = '42501';
  end if;
  if not exists (select 1 from public.book_categories where code = p_code) then
    raise exception 'no such book: %', p_code using errcode = 'P0002';
  end if;

  update public.songs set category = null where category = p_code;
  get diagnostics v_moved = row_count;

  if exists (select 1 from information_schema.columns
             where table_schema = 'public' and table_name = 'song_drafts' and column_name = 'category') then
    update public.song_drafts set category = null where category = p_code;
  end if;

  delete from public.book_categories where code = p_code;
  return v_moved;
end $$;

revoke all on function public.delete_book(text) from public;
grant execute on function public.delete_book(text) to authenticated;

insert into public.book_categories (code, name_th, sort_order) values
  ('lem-yai', 'เล่มใหญ่', 10),
  ('anuchon', 'อนุชน', 20),
  ('dek-lek', 'เด็กเล็ก', 30)
on conflict (code) do nothing;

-- ── Verify after COMMIT ──
--   select code, name_th, sort_order from public.book_categories order by sort_order;   -- 3 rows

-- ═══════════════════════════════════════════════════════════
-- DRY RUN by default. Change to `commit;` to apply.
rollback;
-- ═══════════════════════════════════════════════════════════

-- ── UNDO a committed apply ── (songs keep their category codes; the site falls back to the 3 books)
--   drop function if exists public.delete_book(text);
--   drop table if exists public.book_categories;
