// ย่อเสียงเพลงเป็น MP3 นอกหน้าจอ (พี่เอม 14 ธ.ค. 2569 "กดเลือกขนาดมันช้ามาก")
// The MP3 shrink of a made song took the page's own thread for about 1.5 s per song on a fast computer
// (several seconds on a phone), so taps waited while songs were being prepared. Here it runs beside the page.
// In: { pcm: Float32Array, sampleRate, kbps } · Out: { blob } or { error }
import lamejs from '@breezystack/lamejs'

self.onmessage = (e) => {
  try {
    const { pcm, sampleRate, kbps } = e.data
    const enc = new lamejs.Mp3Encoder(1, sampleRate, kbps)
    const block = 1152
    const int16 = new Int16Array(block)
    const chunks = []
    for (let i = 0; i < pcm.length; i += block) {
      const n = Math.min(block, pcm.length - i)
      for (let j = 0; j < n; j++) {
        const s = Math.max(-1, Math.min(1, pcm[i + j]))
        int16[j] = s < 0 ? s * 0x8000 : s * 0x7fff
      }
      const buf = enc.encodeBuffer(n === block ? int16 : int16.subarray(0, n))
      if (buf.length > 0) chunks.push(new Uint8Array(buf))
    }
    const end = enc.flush()
    if (end.length > 0) chunks.push(new Uint8Array(end))
    self.postMessage({ blob: new Blob(chunks, { type: 'audio/mpeg' }) })
  } catch (err) {
    self.postMessage({ error: String(err?.message || err) })
  }
}
