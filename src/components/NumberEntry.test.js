// ใบ v3/pleng#188 — tap the number, type a value
import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import NumberEntry from './NumberEntry.vue'

const make = (p = {}) => mount(NumberEntry, { props: { value: 92, min: 30, max: 200, label: 'ความเร็ว', ...p }, attachTo: document.body })

describe('NumberEntry', () => {
  it('tap → box with the value → Enter sets the typed number', async () => {
    const w = make()
    await w.find('.ne-val').trigger('click')
    const i = w.find('input')
    expect(i.element.value).toBe('92')
    expect(i.attributes('inputmode')).toBe('numeric')
    await i.setValue('120')
    await i.trigger('keydown', { key: 'Enter' })
    expect(w.emitted('set')).toEqual([[120]])
    expect(w.find('input').exists()).toBe(false)
  })
  it('out of range → nearest allowed · Esc and junk change nothing', async () => {
    const w = make()
    await w.find('.ne-val').trigger('click')
    await w.find('input').setValue('999')
    await w.find('input').trigger('blur')
    expect(w.emitted('set')).toEqual([[200]])
    await w.find('.ne-val').trigger('click')
    await w.find('input').setValue('50')
    await w.find('input').trigger('keydown', { key: 'Escape' })
    await w.find('.ne-val').trigger('click')
    await w.find('input').setValue('abc')
    await w.find('input').trigger('blur')
    expect(w.emitted('set')).toHaveLength(1)
  })
  it('shows the suffix', () => {
    expect(make({ value: 120, suffix: '%' }).text()).toBe('120%')
  })
})
