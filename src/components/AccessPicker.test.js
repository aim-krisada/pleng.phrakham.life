// db/030 — ใครดูเพลงนี้ได้: ทุกคน / เฉพาะคนที่เลือก, by person or by group
import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import AccessPicker from './AccessPicker.vue'
import { choiceValid, sameChoice, EVERYONE } from '../lib/access.js'

const people = [{ id: 'u1', name: 'เอ' }, { id: 'u2', name: 'บี' }]
const groups = [{ id: 'g1', name: 'อนุชน', members: ['u1', 'u2'] }]
const make = (modelValue) => mount(AccessPicker, { props: { modelValue, label: 'ใครดูเพลงนี้ได้', people, groups } })

describe('AccessPicker', () => {
  it('ทุกคน hides the lists', () => {
    const w = make({ ...EVERYONE })
    expect(w.find('[data-test="ap-everyone"]').element.checked).toBe(true)
    expect(w.find('[data-test="ap-user-u1"]').exists()).toBe(false)
  })
  it('เฉพาะคนที่เลือก shows groups and people, and asks for at least one', async () => {
    const w = make({ closed: true, users: [], groups: [] })
    expect(w.text()).toContain('กลุ่ม')
    expect(w.text()).toContain('รายคน')
    expect(w.text()).toContain('กรุณาเลือกอย่างน้อย 1 คน')
    await w.find('[data-test="ap-group-g1"]').setValue(true)
    expect(w.emitted('update:modelValue').at(-1)[0]).toEqual({ closed: true, users: [], groups: ['g1'] })
  })
  it('ticking a person adds them; again removes them', async () => {
    const w = make({ closed: true, users: ['u1'], groups: [] })
    await w.find('[data-test="ap-user-u1"]').trigger('change')
    expect(w.emitted('update:modelValue').at(-1)[0].users).toEqual([])
  })
})

// พี่เอม 16 ธ.ค. 2569 "ให้เฉพาะผมกับพี่เปา" — both approvers: they must be in the list to be chosen
it('approvers are listed and marked, so "only the approvers" can be saved', async () => {
  const w = mount(AccessPicker, { props: { modelValue: { closed: true, users: [], groups: [] }, label: 'x', people: [{ id: 'a1', name: 'เอม', approver: true }], groups: [] } })
  expect(w.text()).toContain('(ผู้อนุมัติ)')
  await w.find('[data-test="ap-user-a1"]').setValue(true)
  expect(w.emitted('update:modelValue').at(-1)[0]).toEqual({ closed: true, users: ['a1'], groups: [] })
})

describe('choice rules', () => {
  it('closed with nobody is not valid; open always is', () => {
    expect(choiceValid({ closed: true, users: [], groups: [] })).toBe(false)
    expect(choiceValid({ closed: false, users: [], groups: [] })).toBe(true)
  })
  it('order does not matter; lists do not matter when open', () => {
    expect(sameChoice({ closed: true, users: ['a', 'b'], groups: [] }, { closed: true, users: ['b', 'a'], groups: [] })).toBe(true)
    expect(sameChoice({ closed: false, users: ['a'], groups: [] }, EVERYONE)).toBe(true)
    expect(sameChoice({ closed: true, users: ['a'], groups: [] }, EVERYONE)).toBe(false)
  })
})
