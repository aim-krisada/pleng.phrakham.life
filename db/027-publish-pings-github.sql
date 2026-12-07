-- 027 — a published song reaches readers in 1–3 minutes again: the database tells GitHub to rebuild.
-- Run once in the Supabase SQL Editor, AFTER step 2 below. Idempotent.
--
-- WHY (พี่เอม 7 ธ.ค. 2569): since PR 179 readers read songs only from catalog.json on GitHub Pages — never
-- from the database (Supabase free plan: 5 GB out per month). The file is rebuilt when GitHub's 10-minute
-- check sees a change, so a published song took 10–20 minutes to reach readers, where before it was at
-- once. "การใช้งานต้องได้เหมือนเดิม" ⇒ the moment a song a reader can see changes, this trigger asks
-- GitHub to run deploy.yml. The 10-minute check stays as the safety net.
--
-- HOW TO RUN (พี่เอม — the key never passes through AI):
--   1. GitHub → Settings → Developer settings → Fine-grained tokens → Generate new token
--        name: pleng-supabase-build · expiration: the longest offered
--        Repository access: Only select repositories → aim-krisada/pleng.phrakham.life
--        Permissions → Repository permissions → Actions: Read and write (nothing else)
--      Copy the token.
--   2. Supabase SQL Editor — paste this one line, put the token between the quotes, Run:
--        select vault.create_secret('ใส่กุญแจตรงนี้', 'github_build_token');
--   3. Paste this WHOLE file into the SQL Editor and press Run. One transaction.
--
-- SAFE BY DESIGN:
--   - A publish NEVER waits for or fails because of GitHub: the call is queued (pg_net, sent after the
--     save commits), and any error inside the trigger is swallowed.
--   - At most one call a minute: a bulk import of 800 songs makes one build, not 800. Changes after
--     that build started are picked up by the 10-minute check.
--   - No key, an expired key, GitHub down → no call, and the 10-minute check still rebuilds.
--   - The key can only start workflow runs on this one repository; it cannot change any code.
--
-- REMOVE at any time:  drop trigger if exists songs_ping_github on public.songs;
-- NEW KEY (expired):   select vault.update_secret((select id from vault.secrets where name = 'github_build_token'), 'กุญแจใหม่');
-- ─────────────────────────────────────────────────────────────────────────────

begin;

create extension if not exists pg_net with schema extensions;

-- one row: when GitHub was last asked to rebuild (RLS on, no policies → no client can read or write it)
create table if not exists public.github_ping (
  id      int primary key default 1 check (id = 1),
  last_at timestamptz not null default 'epoch'
);
alter table public.github_ping enable row level security;
insert into public.github_ping (id) values (1) on conflict (id) do nothing;

create or replace function public.ping_github_build()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_token text;
begin
  -- Only a change a reader can see: the row was, or now is, a checked song that is not in the trash.
  if not (
    (tg_op <> 'DELETE' and new.deleted_at is null and new.verified is not false)
    or (tg_op <> 'INSERT' and old.deleted_at is null and old.verified is not false)
  ) then
    return null;
  end if;

  -- At most once a minute (see the header).
  update public.github_ping set last_at = now()
   where id = 1 and last_at < now() - interval '1 minute';
  if not found then
    return null;
  end if;

  select decrypted_secret into v_token from vault.decrypted_secrets where name = 'github_build_token' limit 1;
  if v_token is null or v_token = '' then
    return null;
  end if;

  perform net.http_post(
    url     := 'https://api.github.com/repos/aim-krisada/pleng.phrakham.life/actions/workflows/deploy.yml/dispatches',
    headers := jsonb_build_object(
      'Authorization', 'Bearer ' || v_token,
      'Accept', 'application/vnd.github+json',
      'X-GitHub-Api-Version', '2022-11-28',
      'User-Agent', 'pleng-supabase',
      'Content-Type', 'application/json'),
    body    := jsonb_build_object('ref', 'main')
  );
  return null;
exception when others then
  return null; -- never let GitHub stop a save
end $$;

revoke all on function public.ping_github_build() from public, anon, authenticated;

drop trigger if exists songs_ping_github on public.songs;
create trigger songs_ping_github
  after insert or update or delete on public.songs
  for each row execute function public.ping_github_build();

commit;
