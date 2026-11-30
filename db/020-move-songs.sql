-- 020 — ย้ายหลายเพลงไปเล่มเดียวกันในครั้งเดียว (ใบ v3/pleng#185 · m1.wpa.24.book.02).
--
-- WHY: พี่เปา tried จัดการเล่ม (ใบ #184) and asked, through P'Aim on 30 พ.ย. 2569, to move many songs
-- into a book at once — today each song must be opened and edited one by one.
--
-- HOW TO RUN: paste into the Supabase SQL Editor and run. It ends with ROLLBACK, so BY DEFAULT it is a
-- DRY RUN — it changes nothing, but any error still surfaces. Then change the final `rollback;` to
-- `commit;` and run once more to apply. Idempotent (create or replace).
--
-- NEEDS: db/019 (book_categories) already committed.
--
-- ORDER: before OR after the code goes live — either is safe. Until this runs, the ย้ายเพลง part of
-- จัดการเล่ม says the system is not ready; everything else keeps working.
--
-- ─────────────────────────────────────────────────────────────────────────────
-- move_songs_to_book(p_ids uuid[], p_code text) returns integer (how many songs changed book)
--   • approver only — checked here, not just in the page
--   • p_code null = ยังไม่จัดเล่ม; otherwise it must be a book in book_categories (else nothing moves)
--   • touches ONLY songs.category, and only for live (not trashed) songs whose book differs
--   • an open draft of a moved song (song_drafts.song_id) gets the same book, so publishing that draft
--     later does not put the song back in its old book
--   • each song change is logged by the db/004 audit trigger like any other edit
--   • one statement = one transaction: all the chosen songs move, or none do
-- ─────────────────────────────────────────────────────────────────────────────

begin;

create or replace function public.move_songs_to_book(p_ids uuid[], p_code text)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare v_moved int;
begin
  if public.app_role() is distinct from 'approver' then
    raise exception 'only approvers can move songs' using errcode = '42501';
  end if;
  if p_code is not null and not exists (select 1 from public.book_categories where code = p_code) then
    raise exception 'no such book: %', p_code using errcode = 'P0002';
  end if;
  if p_ids is null or cardinality(p_ids) = 0 then
    return 0;
  end if;
  if cardinality(p_ids) > 5000 then
    raise exception 'too many songs at once' using errcode = '22023';
  end if;

  update public.songs
     set category = p_code
   where id = any(p_ids)
     and deleted_at is null
     and category is distinct from p_code;
  get diagnostics v_moved = row_count;

  if exists (select 1 from information_schema.columns
             where table_schema = 'public' and table_name = 'song_drafts' and column_name = 'category') then
    update public.song_drafts
       set category = p_code
     where song_id = any(p_ids)
       and category is distinct from p_code;
  end if;

  return v_moved;
end $$;

revoke all on function public.move_songs_to_book(uuid[], text) from public;
grant execute on function public.move_songs_to_book(uuid[], text) to authenticated;

-- ── Verify after COMMIT ──
--   select proname from pg_proc where proname = 'move_songs_to_book';   -- 1 row

-- ═══════════════════════════════════════════════════════════
-- DRY RUN by default. Change to `commit;` to apply.
rollback;
-- ═══════════════════════════════════════════════════════════

-- ── UNDO a committed apply ── (songs keep the books they were moved to)
--   drop function if exists public.move_songs_to_book(uuid[], text);
