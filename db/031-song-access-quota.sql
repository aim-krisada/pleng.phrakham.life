-- 031 — db/030 without a quota trap (16 ธ.ค. 2569). Run once in the Supabase SQL Editor, after 030.
-- Paste the WHOLE file and press Run. Changes two functions only; no data.
--
-- WHY: 030 stamped every song of a เล่ม as "just changed" whenever the เล่ม was closed. Closing a big
-- เล่ม (hundreds of songs) would then make each team visit read hundreds of songs, or the whole list
-- (~6 MB), until the next public change — the kind of Supabase use that went over the quota in
-- พ.ย. 2569. Closing needs no stamp at all (the team reads closed songs by their own list, and the
-- public file drops them by its count check). Only OPENING stamps the songs, so the public file
-- picks them up again within a few minutes without a full read.
-- ─────────────────────────────────────────────────────────────────────────────

begin;

create or replace function public.set_song_access(p_song uuid, p_users uuid[], p_groups uuid[])
returns void language plpgsql security definer set search_path = public as $$
declare was_closed boolean;
begin
  perform public.access_require_approver();
  was_closed := exists (select 1 from public.access_rules where song_id = p_song);
  delete from public.access_rules where song_id = p_song;
  insert into public.access_rules (song_id, user_id) select p_song, u from unnest(coalesce(p_users, '{}')) u;
  insert into public.access_rules (song_id, group_id) select p_song, g from unnest(coalesce(p_groups, '{}')) g;
  if was_closed and coalesce(cardinality(p_users), 0) + coalesce(cardinality(p_groups), 0) = 0 then
    update public.songs set updated_at = now() where id = p_song; -- opened: the public file adds it
  end if;
end $$;

create or replace function public.set_book_access(p_book text, p_users uuid[], p_groups uuid[])
returns void language plpgsql security definer set search_path = public as $$
declare was_closed boolean;
begin
  perform public.access_require_approver();
  was_closed := exists (select 1 from public.access_rules where book_code = p_book);
  delete from public.access_rules where book_code = p_book;
  insert into public.access_rules (book_code, user_id) select p_book, u from unnest(coalesce(p_users, '{}')) u;
  insert into public.access_rules (book_code, group_id) select p_book, g from unnest(coalesce(p_groups, '{}')) g;
  if was_closed and coalesce(cardinality(p_users), 0) + coalesce(cardinality(p_groups), 0) = 0 then
    update public.songs set updated_at = now() where category = p_book; -- opened: the public file adds them
  end if;
end $$;

commit;
