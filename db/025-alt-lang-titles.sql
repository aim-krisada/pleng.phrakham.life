-- 025 — let the AI key also set a song's Chinese title, kept in content.titles.zh (ใบ v3/pleng#190).
-- Run once in the Supabase SQL Editor, AFTER 018 (and 021/023/024). Idempotent.
--
-- HOW TO RUN: paste the WHOLE file into the SQL Editor and press Run. One transaction.
--
-- WHY: พี่เอม 7 ธ.ค. 2569 "เริ่ม" — the songs have Chinese words now (เล่มใหญ่, 779 songs) but no Chinese
-- title, so nobody can find a song by typing Chinese. The Chinese book has no separate titles; a song is
-- called by its first line, which becomes content.titles.zh. No new column: the editor already keeps
-- content keys it does not know, and the catalog file carries content to every reader.
--
-- WHAT CHANGES: only content_without_alt_langs() (from 018) — the "what must stay the same" check of
-- import_publish_langs() now also ignores content.titles.en / .zh. Everything else is still refused:
-- Thai words, notes, structure, langVerified, and any other key inside content.titles.
-- import_publish_langs() itself is not touched (it calls this function by name).
--
-- PUT IT BACK: run db/018's create-or-replace of content_without_alt_langs again.
-- ─────────────────────────────────────────────────────────────────────────────

begin;

create or replace function public.content_without_alt_langs(c jsonb)
returns jsonb
language sql
immutable
set search_path = public
as $$
  select case
    when jsonb_typeof(c) <> 'object' then c
    else (
      with a as (
        select case
          when jsonb_typeof(c->'arrangement') = 'array' then
            jsonb_set(c, '{arrangement}', coalesce((
              select jsonb_agg(
                case
                  when jsonb_typeof(r->'lyrics') = 'object' then
                    case when ((r->'lyrics') - 'en' - 'zh') = '{}'::jsonb then r - 'lyrics'
                         else jsonb_set(r, '{lyrics}', (r->'lyrics') - 'en' - 'zh') end
                  else r
                end order by o)
              from jsonb_array_elements(c->'arrangement') with ordinality as t(r, o)
            ), '[]'::jsonb))
          else c
        end as v
      )
      select case
        when jsonb_typeof(v->'titles') = 'object' then
          case when ((v->'titles') - 'en' - 'zh') = '{}'::jsonb then v - 'titles'
               else jsonb_set(v, '{titles}', (v->'titles') - 'en' - 'zh') end
        else v
      end
      from a
    )
  end
$$;

commit;

-- ── Verify (run after): one row, true ───────────────────────────────────────
select public.content_without_alt_langs('{"key":"C","titles":{"zh":"讚美"}}'::jsonb) = '{"key":"C"}'::jsonb as titles_ok;
