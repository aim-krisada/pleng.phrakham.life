-- 028 — the 10-minute safety net runs inside Supabase, because GitHub's own schedule does not run on time.
-- Run once in the Supabase SQL Editor, AFTER 027. Idempotent.
--
-- WHY (พี่เอม 8 ธ.ค. 2569 "ตรวจ github ทำไมทำงานไม่ปกติ"): measured on this repository —
--   - deploy.yml's `*/10 * * * *` was added 7 ธ.ค. 2569 18:08 Thai time. In the next 12 hours GitHub
--     started it ZERO times.
--   - the nightly `0 20 * * *` (03:00 Thai) starts 4–6 hours late (e.g. 7 ธ.ค. at 08:39 Thai).
--   - keepalive.yml's `17 0 */2 * *` (07:17 Thai) starts 7–8 hours late, every time since November.
--   GitHub says a schedule is best effort: it may be delayed or dropped when GitHub is busy. So nothing
--   that must happen on time may depend on it.
--
-- WHAT THIS DOES: 027 asks GitHub to rebuild the moment a song changes, at most once a minute. A change
-- that lands inside that minute was skipped and waited for the 10-minute check — which never came.
-- Now 027's trigger remembers "a change was skipped" (pending), and pg_cron (Supabase's own clock, which
-- does run on time) looks every 10 minutes: pending and the last call is over a minute old → call once.
-- No change → no call, no build. It reads one row; it never reads the songs.
--
-- SAFE BY DESIGN: the same key and the same one URL as 027 (start deploy.yml on main, nothing else);
-- any error is swallowed; no key → nothing happens and the nightly build still rebuilds.
-- REMOVE at any time:  select cron.unschedule('pleng-ping-github');
-- ─────────────────────────────────────────────────────────────────────────────

begin;

create extension if not exists pg_cron;

alter table public.github_ping add column if not exists pending boolean not null default false;

-- the call itself, shared by the trigger (027) and the clock (below)
create or replace function public.github_dispatch_build()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_token text;
begin
  select decrypted_secret into v_token from vault.decrypted_secrets where name = 'github_build_token' limit 1;
  if v_token is null or v_token = '' then
    return;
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
exception when others then
  return;
end $$;

-- 027's trigger, now remembering a change it had to skip
create or replace function public.ping_github_build()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if not (
    (tg_op <> 'DELETE' and new.deleted_at is null and new.verified is not false)
    or (tg_op <> 'INSERT' and old.deleted_at is null and old.verified is not false)
  ) then
    return null;
  end if;

  update public.github_ping set last_at = now(), pending = false
   where id = 1 and last_at < now() - interval '1 minute';
  if not found then
    update public.github_ping set pending = true where id = 1; -- the clock below sends it
    return null;
  end if;

  perform public.github_dispatch_build();
  return null;
exception when others then
  return null; -- never let GitHub stop a save
end $$;

-- the clock: every 10 minutes, send the call a skipped change is still waiting for
create or replace function public.github_ping_pending()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.github_ping set last_at = now(), pending = false
   where id = 1 and pending and last_at < now() - interval '1 minute';
  if found then
    perform public.github_dispatch_build();
  end if;
exception when others then
  return;
end $$;

revoke all on function public.github_dispatch_build() from public, anon, authenticated;
revoke all on function public.ping_github_build() from public, anon, authenticated;
revoke all on function public.github_ping_pending() from public, anon, authenticated;

-- cron.schedule with a name replaces a job of the same name, so running this file twice is fine
select cron.schedule('pleng-ping-github', '*/10 * * * *', 'select public.github_ping_pending()');

commit;
