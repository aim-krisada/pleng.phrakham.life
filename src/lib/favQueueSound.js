// How a song in the เพลงที่ชอบ list sounds — the SAME choices the song page uses (SongViewer.vue
// styleArrange + startPlay): the listener's instrument, sound mode, playing style (auto by tempo until
// they pick one), their ปรับละเอียด switches and sparkle level, and the key / speed they last chose for
// THIS song (lib/songPrefs.js). Kept apart from favQueue.js so the queue logic stays testable alone.
import { soundMode, playStyle, styleAuto, sparkleLevel, arrangeOverrides, leadInstrument } from '../store.js'
import { presetCfg, presetIdFor, recommendRecipe, songFeatures } from './arranger/presets.js'
import { buildArrangeCfg } from './arranger/techniques.js'
import { songPref } from './songPrefs.js'
import { keyTranspose } from './midi.js'

// inst: make it for another instrument than the one chosen now (เตรียมเสียงทุกเพลง · เปียโน and กีตาร์ both)
export function queueSoundFor(song, inst) {
  const content = song?.content || {}
  const pref = songPref(song?.id)
  const instrument = inst || leadInstrument.value
  const style = styleAuto.value
    ? (recommendRecipe(songFeatures(content)) === 'piano-calm' ? 'calm' : 'arrangement')
    : playStyle.value
  let arranger = false
  let arrangeCfg = {}
  if (style !== 'plain') {
    const base = presetCfg(presetIdFor(style, instrument))
    arranger = true
    arrangeCfg = { ...buildArrangeCfg(base, arrangeOverrides.value, instrument === 'nylon' ? 'guitar' : 'piano'), sparkleLevel: sparkleLevel.value }
  }
  return {
    bpm: Number(pref.bpm) || Number(content.bpm) || 92,
    transpose: pref.key && content.key ? keyTranspose(content.key, pref.key, content) : 0,
    voices: soundMode.value,
    instrument,
    arranger,
    arrangeCfg,
  }
}
