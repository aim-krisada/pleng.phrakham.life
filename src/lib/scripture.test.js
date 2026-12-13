import { describe, it, expect, afterEach } from 'vitest'
import { setUiLang } from './i18n.js'
import { scriptureText } from './scripture.js'

describe('Bible references under a song, in the chosen language', () => {
  afterEach(() => setUiLang('th'))
  const s = 'บพส.42:1; พพร.1:2ข-3ก, 4:15-16; 1 กธ.9:24'
  it('Thai stays exactly as typed', () => {
    setUiLang('th')
    expect(scriptureText(s)).toBe(s)
  })
  it('English uses the usual abbreviations', () => {
    setUiLang('en')
    expect(scriptureText(s)).toBe('Ps. 42:1; Song 1:2b-3a, 4:15-16; 1 Cor. 9:24')
  })
  it('Chinese uses the Union Version abbreviations', () => {
    setUiLang('zh')
    expect(scriptureText('มธ.5:3; 2ตธ.2:21; กซ.3:11')).toBe('太 5:3; 提后 2:21; 西 3:11')
  })
  it('an abbreviation it does not know is left as typed', () => {
    setUiLang('en')
    expect(scriptureText('1ปต.2:5ก; ยอค.10:10-11')).toBe('1 Pet. 2:5a; ยอค.10:10-11')
  })
})
