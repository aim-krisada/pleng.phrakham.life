// 028 — the 10-minute safety net runs on Supabase's clock (GitHub's schedule ran 0 times in 12 hours)
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const sql = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '028-supabase-runs-the-10-minute-check.sql'), 'utf8')
const body = sql.slice(sql.indexOf('begin;'))

describe('028 Supabase runs the 10-minute check', () => {
  it('holds no key and calls only deploy.yml on main', () => {
    expect(body).toContain("from vault.decrypted_secrets where name = 'github_build_token'")
    expect(sql).not.toMatch(/gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}/)
    expect(body).toContain('repos/aim-krisada/pleng.phrakham.life/actions/workflows/deploy.yml/dispatches')
    expect(body).toContain("jsonb_build_object('ref', 'main')")
  })
  it('a change skipped inside the one-minute limit is remembered, and the clock sends it', () => {
    expect(body).toContain('update public.github_ping set pending = true where id = 1')
    expect(body).toContain("where id = 1 and pending and last_at < now() - interval '1 minute'")
    expect(body).toContain("select cron.schedule('pleng-ping-github', '*/10 * * * *', 'select public.github_ping_pending()')")
  })
  it('keeps 027 safe: only reader-visible songs, never blocking a save, nobody else may call it', () => {
    expect(body).toContain('new.deleted_at is null and new.verified is not false')
    expect(body).toMatch(/exception when others then\s+return null;/)
    for (const f of ['github_dispatch_build', 'ping_github_build', 'github_ping_pending']) {
      expect(body).toContain(`revoke all on function public.${f}() from public, anon, authenticated`)
    }
  })
})
