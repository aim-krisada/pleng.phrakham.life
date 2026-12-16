-- 030 — Songs and books only some people can see (พี่เอม 16 ธ.ค. 2569).
-- Run once in the Supabase SQL Editor. Additive only; idempotent.
--
-- HOW TO RUN: paste the WHOLE file into the SQL Editor and press Run. One transaction.
--
-- WHY: songs not yet licensed (Crossover / Young Grace, asked 16 ธ.ค. 2569) may be keyed in for
-- chosen people to sing along while we wait for the owner's answer. พี่เอม: choose per song or per
-- เล่ม, and choose people one by one or as a group. Nobody else — not the public, not other
-- logged-in accounts — may see the title, words or notes, or even the เล่ม's name.
--
-- WHAT IT ADDS
--   access_groups (id, name) + access_group_members (group_id, user_id)   — กลุ่มคน
--   access_rules  — one row = one song OR one เล่ม (book code), opened to one person OR one group.
--     A song with no rule, in a เล่ม with no rule = everyone (every song today — nothing changes).
--     As soon as a song or its เล่ม has a rule, only the people those rules name see it,
--     plus approvers and the song's author.
--   1. RESTRICTIVE select policies on songs, book_categories, song_revisions, song_purge_log —
--      AND-ed onto every existing read policy. The public catalog file is built with the anon
--      key, so it can never hold such a song.
--   2. Only approvers read or write the rules and groups, through the functions below.
--
-- OPEN A SONG / A เล่ม TO EVERYONE AGAIN:
--   select public.set_song_access('<song id>', '{}', '{}');
--   select public.set_book_access('<book code>', '{}', '{}');
-- ─────────────────────────────────────────────────────────────────────────────

begin;

create table if not exists public.access_groups (
  id   uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 1 and 60)
);
create table if not exists public.access_group_members (
  group_id uuid not null references public.access_groups(id) on delete cascade,
  user_id  uuid not null,
  primary key (group_id, user_id)
);
-- no foreign key to songs: a rule outlives a purge, so the purge log copy stays hidden too
create table if not exists public.access_rules (
  id        bigint generated always as identity primary key,
  song_id   uuid,
  book_code text,
  user_id   uuid,
  group_id  uuid references public.access_groups(id) on delete cascade,
  check ((song_id is null) <> (book_code is null)),
  check ((user_id is null) <> (group_id is null))
);
create index if not exists access_rules_song on public.access_rules (song_id);
create index if not exists access_rules_book on public.access_rules (book_code);

alter table public.access_groups enable row level security;
alter table public.access_group_members enable row level security;
alter table public.access_rules enable row level security;
drop policy if exists "approver_reads_access_groups" on public.access_groups;
create policy "approver_reads_access_groups" on public.access_groups for select using (public.app_role() = 'approver');
drop policy if exists "approver_reads_access_members" on public.access_group_members;
create policy "approver_reads_access_members" on public.access_group_members for select using (public.app_role() = 'approver');
drop policy if exists "approver_reads_access_rules" on public.access_rules;
create policy "approver_reads_access_rules" on public.access_rules for select using (public.app_role() = 'approver');
grant select on public.access_groups, public.access_group_members, public.access_rules to authenticated;
-- no write policies: only the functions below (approver-checked) write

-- Is a song / a เล่ม closed (has a rule), and is the caller one of the people it is open to?
create or replace function public.access_open_to_me(p_song uuid, p_book text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.access_rules r
    where (r.song_id = p_song or r.book_code = p_book)
      and (r.user_id = auth.uid()
           or r.group_id in (select m.group_id from public.access_group_members m where m.user_id = auth.uid()))
  )
$$;
create or replace function public.access_closed(p_song uuid, p_book text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.access_rules r where r.song_id = p_song or r.book_code = p_book)
$$;
create or replace function public.can_see(p_song uuid, p_book text, p_author uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select not public.access_closed(p_song, p_book)
      or coalesce(public.app_role(), '') = 'approver'
      or (p_author is not null and auth.uid() = p_author)
      or public.access_open_to_me(p_song, p_book)
$$;
grant execute on function public.can_see(uuid, text, uuid) to anon, authenticated;

-- 1. the policies
drop policy if exists "closed_songs_only_for_chosen" on public.songs;
create policy "closed_songs_only_for_chosen" on public.songs
  as restrictive for select using (public.can_see(id, category, author_id));

drop policy if exists "closed_books_only_for_chosen" on public.book_categories;
create policy "closed_books_only_for_chosen" on public.book_categories
  as restrictive for select using (public.can_see(null, code, null));

drop policy if exists "closed_songs_revisions_only_for_chosen" on public.song_revisions;
create policy "closed_songs_revisions_only_for_chosen" on public.song_revisions
  as restrictive for select using (public.can_see(
    song_id,
    coalesce((select s.category from public.songs s where s.id = song_id), new_row ->> 'category', old_row ->> 'category'),
    coalesce(new_row ->> 'author_id', old_row ->> 'author_id')::uuid));

drop policy if exists "closed_songs_purge_log_only_for_chosen" on public.song_purge_log;
create policy "closed_songs_purge_log_only_for_chosen" on public.song_purge_log
  as restrictive for select using (public.can_see(song_id, snapshot ->> 'category', (snapshot ->> 'author_id')::uuid));

-- 2. the approver's tools
create or replace function public.access_require_approver()
returns void language plpgsql stable security definer set search_path = public as $$
begin
  if coalesce(public.app_role(), '') <> 'approver' then
    raise exception 'only an approver can choose who sees songs' using errcode = '42501';
  end if;
end $$;

-- Replace who sees one song. Both lists empty = everyone (as far as the song itself goes —
-- a closed เล่ม still closes it).
create or replace function public.set_song_access(p_song uuid, p_users uuid[], p_groups uuid[])
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public.access_require_approver();
  delete from public.access_rules where song_id = p_song;
  insert into public.access_rules (song_id, user_id) select p_song, u from unnest(coalesce(p_users, '{}')) u;
  insert into public.access_rules (song_id, group_id) select p_song, g from unnest(coalesce(p_groups, '{}')) g;
  update public.songs set updated_at = now() where id = p_song; -- the team's lists pick it up
end $$;

create or replace function public.set_book_access(p_book text, p_users uuid[], p_groups uuid[])
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public.access_require_approver();
  delete from public.access_rules where book_code = p_book;
  insert into public.access_rules (book_code, user_id) select p_book, u from unnest(coalesce(p_users, '{}')) u;
  insert into public.access_rules (book_code, group_id) select p_book, g from unnest(coalesce(p_groups, '{}')) g;
  update public.songs set updated_at = now() where category = p_book;
end $$;

-- Create (p_id null) or rename a group and set its members. Returns the group id.
create or replace function public.save_access_group(p_id uuid, p_name text, p_members uuid[])
returns uuid language plpgsql security definer set search_path = public as $$
declare v uuid := p_id;
begin
  perform public.access_require_approver();
  if v is null then
    insert into public.access_groups (name) values (btrim(p_name)) returning id into v;
  else
    update public.access_groups set name = btrim(p_name) where id = v;
    if not found then raise exception 'no such group' using errcode = 'P0002'; end if;
  end if;
  delete from public.access_group_members where group_id = v;
  insert into public.access_group_members (group_id, user_id) select v, u from unnest(coalesce(p_members, '{}')) u;
  return v;
end $$;

-- Deleting a group drops its rules too: a song closed only to that group stays closed
-- (seen by approvers and its author) — it never falls open to everyone by accident.
create or replace function public.delete_access_group(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare closed record;
begin
  perform public.access_require_approver();
  -- keep each song / เล่ม that would lose its last rule closed with an approver-only marker
  for closed in
    select song_id, book_code from public.access_rules r where r.group_id = p_id
      and not exists (select 1 from public.access_rules o where o.id <> r.id and o.group_id is distinct from p_id
                      and (o.song_id = r.song_id or o.book_code = r.book_code))
  loop
    insert into public.access_rules (song_id, book_code, user_id) values (closed.song_id, closed.book_code, auth.uid());
  end loop;
  delete from public.access_groups where id = p_id;
end $$;

-- The songs closed to most people that the caller may see — the team's list adds them, since
-- the public file never holds them. Runs as the caller, so the songs policy decides.
create or replace function public.closed_songs_for_me()
returns setof public.songs language sql stable security invoker set search_path = public as $$
  select s.* from public.songs s
  where s.deleted_at is null and public.access_closed(s.id, s.category)
$$;

grant execute on function public.set_song_access(uuid, uuid[], uuid[]) to authenticated;
grant execute on function public.set_book_access(text, uuid[], uuid[]) to authenticated;
grant execute on function public.save_access_group(uuid, text, uuid[]) to authenticated;
grant execute on function public.delete_access_group(uuid) to authenticated;
grant execute on function public.closed_songs_for_me() to authenticated;

commit;
