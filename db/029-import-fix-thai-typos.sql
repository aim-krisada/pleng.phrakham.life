-- 029 — Let the AI import key fix Thai SPELLING of a live song itself, without the review queue.
-- Run once in the Supabase SQL Editor, AFTER 014 and 018. Additive only; idempotent.
--
-- HOW TO RUN: paste the WHOLE file into the SQL Editor and press Run. One transaction.
--
-- WHY: พี่เอม 10 ธ.ค. 2569 chose "2" — typo fixes found by the AI (นํ้า → น้ำ, พร|ะองค์ → พระ|องค์,
-- ศักดิ์สิทธ์ → ศักดิ์สิทธิ์ …) go live without พี่เปา pressing approve for each song.
-- Everything else (new Thai words, notes, a new song) still goes through import_draft() → review.
--
-- WHAT A KEY WITH can_fix_thai CAN DO — import_fix_thai(key, song_id, content, note, title_th):
--   * change ONLY the Thai letters inside the syllables a live song already has.
--     The function compares the new content with the song as it is now, with every Thai letter
--     taken out of every syllable, and refuses unless the two are IDENTICAL — so the number of
--     syllables, which slots are empty, the notes, chords, key, structure, English / Chinese
--     words and any non-Thai mark (- ‿ , .) cannot change, not by one character.
--     A song someone edited in the meantime simply fails the check (nothing is overwritten).
--   * at most 20 syllables per song per call, and each syllable may grow or shrink by at most
--     3 letters — a spelling fix, not a rewrite.
--   * title_th may get the same kind of fix (non-Thai characters equal, at most 3 letters longer
--     or shorter).
--   * a note saying what was fixed is required, and is kept in import_thai_fixes together with
--     the song; the history (004 audit trigger) also records the change under AI นำเข้า.
--   * at most 100 fixes per key per 24 hours.
-- A key WITHOUT the flag gets the same 'invalid import key' message as a wrong key.
--
-- TURN IT OFF at any time (immediately):
--   update public.import_keys set can_fix_thai = false where name = 'AI นำเข้า';
-- ─────────────────────────────────────────────────────────────────────────────

begin;

do $$
begin
  if to_regclass('public.import_keys') is null or to_regprocedure('public.import_draft(text, jsonb)') is null then
    raise exception 'import_keys / import_draft missing — run db/014 first';
  end if;
end $$;

alter table public.import_keys add column if not exists can_fix_thai boolean not null default false;

-- The log of every fix: which key, which song, what the AI said it fixed.
create table if not exists public.import_thai_fixes (
  id         bigint generated always as identity primary key,
  key_id     uuid not null references public.import_keys(id),
  song_id    uuid not null,
  note       text not null,
  changed    int  not null,
  created_at timestamptz not null default now()
);
alter table public.import_thai_fixes enable row level security;
-- No policies on purpose: no client can read or write this table.
revoke all on table public.import_thai_fixes from anon, authenticated;

-- content with every Thai letter taken out of every syllable: what must stay the same.
-- A non-empty syllable becomes '#' + its non-Thai characters, so empty slots stay distinct.
create or replace function public.content_without_thai_letters(c jsonb)
returns jsonb
language sql
immutable
set search_path = public
as $$
  select case
    when jsonb_typeof(c) = 'object' and jsonb_typeof(c->'arrangement') = 'array' then
      jsonb_set(c, '{arrangement}', coalesce((
        select jsonb_agg(
          case
            when jsonb_typeof(r->'syllables') = 'array' then
              jsonb_set(r, '{syllables}', coalesce((
                select jsonb_agg(
                  case when jsonb_typeof(x) = 'string' and (x #>> '{}') <> ''
                       then to_jsonb('#' || regexp_replace(x #>> '{}', '[฀-๿]', '', 'g'))
                       else x end
                  order by i)
                from jsonb_array_elements(r->'syllables') with ordinality as t2(x, i)
              ), '[]'::jsonb))
            else r
          end order by o)
        from jsonb_array_elements(c->'arrangement') with ordinality as t(r, o)
      ), '[]'::jsonb))
    else c
  end
$$;

create or replace function public.import_fix_thai(
  p_key      text,
  p_song_id  uuid,
  p_content  jsonb,
  p_note     text,
  p_title_th text default null
)
returns uuid   -- the song id
language plpgsql
security definer
set search_path = public
as $$
declare
  k         public.import_keys%rowtype;
  s         public.songs%rowtype;
  v_changed int;
  v_grow    int;
  v_title   text := nullif(btrim(coalesce(p_title_th, '')), '');
  v_recent  int;
begin
  -- (a) The key, with the fix flag — one message for every failure.
  if p_key is null or length(p_key) not between 16 and 256 then
    raise exception 'invalid import key' using errcode = '28000';
  end if;
  select * into k from public.import_keys
   where key_hash = encode(sha256(convert_to(p_key, 'UTF8')), 'hex')
     and revoked_at is null and can_fix_thai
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
  if char_length(btrim(coalesce(p_note, ''))) not between 5 and 500 then
    raise exception 'note must say what was fixed (5–500 characters)' using errcode = '22023';
  end if;

  -- (c) The song must be live, and nothing but Thai letters inside syllables may differ.
  select * into s from public.songs where id = p_song_id and deleted_at is null for update;
  if not found then
    raise exception 'song_id does not match a song on the site' using errcode = '22023';
  end if;
  if public.content_without_thai_letters(p_content) is distinct from public.content_without_thai_letters(s.content) then
    raise exception 'only Thai letters inside syllables may change — syllable count, notes, other languages or structure differ' using errcode = '22023';
  end if;

  -- (d) A spelling fix, not a rewrite.
  select count(*), coalesce(max(abs(char_length(sn.v) - char_length(so.v))), 0)
    into v_changed, v_grow
    from jsonb_array_elements(s.content->'arrangement') with ordinality as ao(r, o)
    join jsonb_array_elements(p_content->'arrangement') with ordinality as an(r2, o2) on an.o2 = ao.o
    cross join lateral jsonb_array_elements_text(coalesce(ao.r->'syllables', '[]'::jsonb)) with ordinality as so(v, i)
    join lateral jsonb_array_elements_text(coalesce(an.r2->'syllables', '[]'::jsonb)) with ordinality as sn(v, i2) on sn.i2 = so.i
   where so.v is distinct from sn.v;
  if v_title is not null and v_title is distinct from s.title_th then
    if regexp_replace(v_title, '[฀-๿]', '', 'g') is distinct from regexp_replace(coalesce(s.title_th, ''), '[฀-๿]', '', 'g')
       or abs(char_length(v_title) - char_length(coalesce(s.title_th, ''))) > 3 then
      raise exception 'title_th may only get a spelling fix (same non-Thai characters, at most 3 letters longer or shorter)' using errcode = '22023';
    end if;
    v_changed := v_changed + 1;
  else
    v_title := null;
  end if;
  if v_changed = 0 then
    raise exception 'nothing to fix — the song already reads like this' using errcode = '22023';
  end if;
  if v_changed > 20 then
    raise exception 'too many changes for a spelling fix: % (at most 20)', v_changed using errcode = '22023';
  end if;
  if v_grow > 3 then
    raise exception 'a syllable may grow or shrink by at most 3 letters in a spelling fix' using errcode = '22023';
  end if;

  -- (e) Rate limit per key.
  select count(*) into v_recent from public.import_thai_fixes
   where key_id = k.id and created_at > now() - interval '24 hours';
  if v_recent >= 100 then
    raise exception 'fix limit reached: 100 songs in 24 hours' using errcode = 'P0001';
  end if;

  -- (f) Act as the import account for THIS transaction only, so the history names it.
  perform set_config('request.jwt.claim.sub', k.author_id::text, true);
  perform set_config('request.jwt.claims',
    (coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb
       || jsonb_build_object('sub', k.author_id::text))::text, true);
  if auth.uid() is distinct from k.author_id then
    raise exception 'import identity could not be applied — nothing was saved';
  end if;

  -- (g) Write.
  update public.songs set
    content  = p_content,
    title_th = coalesce(v_title, title_th)
  where id = p_song_id;

  insert into public.import_thai_fixes (key_id, song_id, note, changed)
  values (k.id, p_song_id, btrim(p_note), v_changed);

  update public.import_keys set last_used_at = now() where id = k.id;
  return p_song_id;
end $$;

revoke all on function public.import_fix_thai(text, uuid, jsonb, text, text) from public;
grant execute on function public.import_fix_thai(text, uuid, jsonb, text, text) to anon, authenticated;
revoke all on function public.content_without_thai_letters(jsonb) from public, anon, authenticated;

-- Switch it on for the AI key only.
update public.import_keys set can_fix_thai = true where name = 'AI นำเข้า' and revoked_at is null;

commit;

-- ── Verify (run after): one row, true ────────────────────────────────────────
select bool_or(can_fix_thai) as ai_can_fix_thai from public.import_keys where name = 'AI นำเข้า' and revoked_at is null;
