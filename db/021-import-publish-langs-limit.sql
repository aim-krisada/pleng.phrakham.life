-- 021 — raise the AI key's English / 中文 publish limit from 300 to 1000 songs per 24 hours (ใบ v3/pleng#190).
-- Run once in the Supabase SQL Editor, AFTER 018. Idempotent.
--
-- HOW TO RUN: paste the WHOLE file into the SQL Editor and press Run. One transaction.
--
-- WHY: พี่เอม 6 ธ.ค. 2569 — the 300-a-day limit was ours (018), set as a safety catch; the English lyrics of
-- เล่มใหญ่ (Supplement + Hymns, ~730 songs) should go up in one go. Everything else in the function is
-- byte-for-byte the same as 018 (db/021-import-publish-langs-limit.test.js proves it): only en / zh words and
-- title_en can change, Thai and notes are refused, the history names the import account.
--
-- PUT IT BACK to 300 at any time: run db/018's function block again.
-- ─────────────────────────────────────────────────────────────────────────────

begin;

create or replace function public.import_publish_langs(
  p_key      text,
  p_song_id  uuid,
  p_content  jsonb,
  p_title_en text default null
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
  if p_content is null or jsonb_typeof(p_content) <> 'object' then
    raise exception 'content must be a JSON object' using errcode = '22023';
  end if;
  if octet_length(p_content::text) > 300 * 1024 then
    raise exception 'content is larger than 300 kB' using errcode = '22023';
  end if;
  if char_length(coalesce(p_title_en, '')) > 200 then
    raise exception 'title_en must be at most 200 characters' using errcode = '22023';
  end if;

  -- (c) The song must be live, and nothing but en / zh words may differ.
  select * into s from public.songs where id = p_song_id and deleted_at is null for update;
  if not found then
    raise exception 'song_id does not match a song on the site' using errcode = '22023';
  end if;
  if public.content_without_alt_langs(p_content) is distinct from public.content_without_alt_langs(s.content) then
    raise exception 'only English / Chinese words may change — Thai, notes or structure differ' using errcode = '22023';
  end if;

  -- (d) Rate limit per key holder (song edits recorded under the import account).
  select count(*) into v_recent from public.song_revisions
   where actor_id = k.author_id and entity = 'song' and created_at > now() - interval '24 hours';
  if v_recent >= 1000 then
    raise exception 'publish limit reached: 1000 songs in 24 hours' using errcode = 'P0001';
  end if;

  -- (e) Act as the import account for THIS transaction only, so the history names it.
  perform set_config('request.jwt.claim.sub', k.author_id::text, true);
  perform set_config('request.jwt.claims',
    (coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb
       || jsonb_build_object('sub', k.author_id::text))::text, true);
  if auth.uid() is distinct from k.author_id then
    raise exception 'import identity could not be applied — nothing was saved';
  end if;

  -- (f) Write.
  update public.songs set
    content  = p_content,
    title_en = coalesce(nullif(btrim(p_title_en), ''), title_en)
  where id = p_song_id;

  update public.import_keys set last_used_at = now() where id = k.id;
  return p_song_id;
end $$;

revoke all on function public.import_publish_langs(text, uuid, jsonb, text) from public;
grant execute on function public.import_publish_langs(text, uuid, jsonb, text) to anon, authenticated;

commit;

-- ── Verify (run after): one row that mentions 1000 ──────────────────────────
select position('1000 songs in 24 hours' in pg_get_functiondef('public.import_publish_langs(text, uuid, jsonb, text)'::regprocedure)) > 0 as limit_is_1000;
