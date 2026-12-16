// Who may see a song or a เล่ม (db/030 · พี่เอม 16 ธ.ค. 2569). Approvers only: the database refuses
// everyone else, and the rules and groups are not even readable without the approver role.
//
// A choice is { closed, users: [uid], groups: [gid] } — closed false = ทุกคน.
// closed with nobody chosen is not a valid choice yet (กรุณาเลือกอย่างน้อย 1 คน).
import { supabase } from '../supabase.js'

export const EVERYONE = Object.freeze({ closed: false, users: [], groups: [] })
export const choiceValid = (c) => !c?.closed || (c.users || []).length + (c.groups || []).length > 0

// Everything the pickers need, in one go. → { people, groups, songRules, bookRules, error }
//   people: [{ id, name, approver }] — every account. Approvers see every song anyway, but are listed
//   too: "only พี่เอม and พี่เปา" (both approvers) must be a choice that can be saved (16 ธ.ค. 2569)
//   groups: [{ id, name, members: [uid] }]
//   songRules / bookRules: Map(song id | book code → { users, groups })
export async function loadAccess() {
  try { return await readAccess() } catch (error) {
    return { people: [], groups: [], songRules: new Map(), bookRules: new Map(), error }
  }
}
async function readAccess() {
  const [p, g, m, r] = await Promise.all([
    supabase.from('profiles').select('id, display_name, role'),
    supabase.from('access_groups').select('id, name'),
    supabase.from('access_group_members').select('group_id, user_id'),
    supabase.from('access_rules').select('song_id, book_code, user_id, group_id'),
  ])
  const error = p.error || g.error || m.error || r.error || null
  if (error) return { people: [], groups: [], songRules: new Map(), bookRules: new Map(), error }
  const people = (p.data || [])
    .map((x) => ({ id: x.id, name: x.display_name || '—', approver: x.role === 'approver' }))
    .sort((a, b) => a.name.localeCompare(b.name, 'th'))
  const groups = (g.data || [])
    .map((x) => ({ id: x.id, name: x.name, members: (m.data || []).filter((y) => y.group_id === x.id).map((y) => y.user_id) }))
    .sort((a, b) => a.name.localeCompare(b.name, 'th'))
  const songRules = new Map()
  const bookRules = new Map()
  for (const x of r.data || []) {
    const map = x.song_id ? songRules : bookRules
    const key = x.song_id || x.book_code
    if (!map.has(key)) map.set(key, { closed: true, users: [], groups: [] })
    if (x.user_id) map.get(key).users.push(x.user_id)
    if (x.group_id) map.get(key).groups.push(x.group_id)
  }
  return { people, groups, songRules, bookRules, error: null }
}

export const ruleFor = (map, key) => (map && map.get(key)) || EVERYONE

const lists = (c) => (c?.closed ? { p_users: c.users || [], p_groups: c.groups || [] } : { p_users: [], p_groups: [] })
export async function saveSongAccess(songId, c) {
  const { error } = await supabase.rpc('set_song_access', { p_song: songId, ...lists(c) })
  return { error }
}
export async function saveBookAccess(code, c) {
  const { error } = await supabase.rpc('set_book_access', { p_book: code, ...lists(c) })
  return { error }
}
export async function saveGroup(id, name, members) {
  const { data, error } = await supabase.rpc('save_access_group', { p_id: id || null, p_name: name, p_members: members || [] })
  return { id: data, error }
}
export async function deleteGroup(id) {
  const { error } = await supabase.rpc('delete_access_group', { p_id: id })
  return { error }
}

export const sameChoice = (a, b) => {
  const k = (c) => (c?.closed ? '1' : '0') + (c?.closed ? [...(c.users || [])].sort().join(',') + '|' + [...(c.groups || [])].sort().join(',') : '')
  return k(a) === k(b)
}
