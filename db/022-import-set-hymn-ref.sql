-- 022 — Let the AI import key set ONE thing more: a song's English Hymns number (อ.) — ใบ v3/pleng#190.
-- Run once in the Supabase SQL Editor, AFTER 018. Additive only; idempotent.
--
-- HOW TO RUN: paste the WHOLE file into the SQL Editor and press Run. One transaction.
--
-- WHY: พี่เอม 6 ธ.ค. 2569 ("ทำ 1"): the big Thai book prints each song's number in the black English
-- Hymns book as "(อ. 127)". The site shows such numbers beside คีย์ · จังหวะ ("อ.127", printed too) and
-- finds the song when someone types "อ.127". The numbers of 777 songs are read from the scanned book
-- (attached to ใบ 190); typing them one by one in the editor would take days.
--
-- WHAT import_set_hymn_ref(key, song_id, no) CAN DO — and nothing else:
--   * put { book: 'อ', no } in the song's references, replacing an อ. number it already has;
--     no = null takes the อ. number away. Every other reference (ล. ย. …) is kept as it is.
--   * the references live in songs.book_refs; when an author has typed the list in the editor
--     (content.bookRefs — that list wins on the site), the อ. entry is set in that list too.
--     Nothing else in content, and no other column, can change.
--   * only a key with can_publish_langs (018), on a song that is live; the history names the import
--     account; at most 1000 reference changes per key per 24 hours (lyric publishes are not counted).
-- TURN IT OFF: the same switch as 018 —
--   update public.import_keys set can_publish_langs = false where name = 'AI นำเข้า';
-- ─────────────────────────────────────────────────────────────────────────────

begin;

do $$
begin
  if to_regprocedure('public.import_publish_langs(text, uuid, jsonb, text)') is null then
    raise exception 'import_publish_langs missing — run db/018 first';
  end if;
end $$;

alter table public.songs add column if not exists book_refs jsonb;

-- a reference list with its อ. entry replaced (or removed when p_no is null), other entries in order
create or replace function public.refs_with_hymn(refs jsonb, p_no int)
returns jsonb
language sql
immutable
set search_path = public
as $$
  select coalesce((
    select jsonb_agg(r order by o)
    from jsonb_array_elements(case when jsonb_typeof(refs) = 'array' then refs else '[]'::jsonb end)
         with ordinality as t(r, o)
    where not (jsonb_typeof(r) = 'object' and r->>'book' = 'อ')
  ), '[]'::jsonb)
  || case when p_no is null then '[]'::jsonb else jsonb_build_array(jsonb_build_object('book', 'อ', 'no', p_no)) end
$$;

create or replace function public.import_set_hymn_ref(
  p_key     text,
  p_song_id uuid,
  p_no      int
)
returns uuid   -- the song id
language plpgsql
security definer
set search_path = public
as $$
declare
  k        public.import_keys%rowtype;
  s        public.songs%rowtype;
  v_recent int;
  v_refs   jsonb;
  v_content jsonb;
begin
  -- (a) The key, with the publish flag — one message for every failure.
  if p_key is null or length(p_key) not between 16 and 256 then
    raise exception 'invalid import key' using errcode = '28000';
  end if;
  select * into k from public.import_keys
   where key_hash = encode(sha256(convert_to(p_key, 'UTF8')), 'hex')
     and revoked_at is null and can_publish_langs
   for update;
  if not found then
    raise exception 'invalid import key' using errcode = '28000';
  end if;

  -- (b) Shape.
  if p_no is not null and (p_no < 1 or p_no > 9999) then
    raise exception 'hymn number must be 1 to 9999' using errcode = '22023';
  end if;

  -- (c) The song must be live.
  select * into s from public.songs where id = p_song_id and deleted_at is null for update;
  if not found then
    raise exception 'song_id does not match a song on the site' using errcode = '22023';
  end if;

  v_refs := public.refs_with_hymn(s.book_refs, p_no);
  v_content := s.content;
  if jsonb_typeof(s.content) = 'object' and jsonb_typeof(s.content->'bookRefs') = 'array' then
    v_content := jsonb_set(s.content, '{bookRefs}', public.refs_with_hymn(s.content->'bookRefs', p_no));
  end if;
  if v_refs is not distinct from coalesce(s.book_refs, '[]'::jsonb) and v_content is not distinct from s.content then
    return p_song_id; -- already so: no write, no history row
  end if;

  -- (d) Rate limit: reference changes recorded under the import account in the last 24 hours.
  select count(*) into v_recent from public.song_revisions
   where actor_id = k.author_id and entity = 'song' and created_at > now() - interval '24 hours'
     and (before->'book_refs') is distinct from (after->'book_refs');
  if v_recent >= 1000 then
    raise exception 'reference limit reached: 1000 songs in 24 hours' using errcode = 'P0001';
  end if;

  -- (e) Act as the import account for THIS transaction only, so the history names it.
  perform set_config('request.jwt.claim.sub', k.author_id::text, true);
  perform set_config('request.jwt.claims',
    (coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb
       || jsonb_build_object('sub', k.author_id::text))::text, true);
  if auth.uid() is distinct from k.author_id then
    raise exception 'import identity could not be applied — nothing was saved';
  end if;

  -- (f) Write: the reference list (and the typed list, when there is one) — nothing else.
  update public.songs set book_refs = v_refs, content = v_content where id = p_song_id;

  update public.import_keys set last_used_at = now() where id = k.id;
  return p_song_id;
end $$;

revoke all on function public.import_set_hymn_ref(text, uuid, int) from public;
grant execute on function public.import_set_hymn_ref(text, uuid, int) to anon, authenticated;
revoke all on function public.refs_with_hymn(jsonb, int) from public;

commit;

-- ── Verify (run after): 1 row ────────────────────────────────────────────────
select proname from pg_proc where proname = 'import_set_hymn_ref';
