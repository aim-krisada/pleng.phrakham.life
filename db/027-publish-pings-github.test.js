// 027 — the database asks GitHub to rebuild when a song a reader can see changes (พี่เอม 7 ธ.ค. 2569)
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const sql = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '027-publish-pings-github.sql'), 'utf8')
const body = sql.slice(sql.indexOf('begin;'))

describe('027 publish pings GitHub', () => {
  it('holds no key: the token is read from Supabase Vault by name', () => {
    expect(body).toContain("from vault.decrypted_secrets where name = 'github_build_token'")
    expect(sql).not.toMatch(/gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}/)
  })
  it('starts deploy.yml on main of this one repository', () => {
    expect(body).toContain('repos/aim-krisada/pleng.phrakham.life/actions/workflows/deploy.yml/dispatches')
    expect(body).toContain("jsonb_build_object('ref', 'main')")
  })
  it('only for songs a reader can see, at most once a minute, never blocking a save', () => {
    expect(body).toContain('new.deleted_at is null and new.verified is not false')
    expect(body).toContain('old.deleted_at is null and old.verified is not false')
    expect(body).toContain("last_at < now() - interval '1 minute'")
    expect(body).toMatch(/exception when others then\s+return null;/)
    expect(body).toContain('after insert or update or delete on public.songs')
  })
  it('the deploy workflow accepts a manual start (what the call uses)', () => {
    const wf = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../.github/workflows/deploy.yml'), 'utf8')
    expect(wf).toMatch(/^\s+workflow_dispatch:/m)
  })
})
