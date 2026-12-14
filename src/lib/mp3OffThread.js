// A made song (Float32 PCM) → MP3 Blob, shrunk in a worker (lib/mp3Worker.js) so the page stays quick to tap
// while songs are prepared. One worker, one song at a time (the callers already go one by one). Where a
// worker cannot start (old browser, tests) or it fails, the page does it itself, pausing now and then.
let worker = null
let broken = false
let chain = Promise.resolve()

function viaWorker(pcm, sampleRate, kbps) {
  return new Promise((resolve, reject) => {
    if (!worker) worker = new Worker(new URL('./mp3Worker.js', import.meta.url), { type: 'module' })
    worker.onmessage = (e) => (e.data?.blob ? resolve(e.data.blob) : reject(new Error(e.data?.error || 'mp3')))
    worker.onerror = (e) => { e.preventDefault?.(); reject(new Error('mp3 worker')) }
    worker.postMessage({ pcm, sampleRate, kbps }, [pcm.buffer])
  })
}

async function onPage(pcm, sampleRate, kbps) {
  const { floatToInt16, encodePcmToMp3 } = await import('./audioExport.js')
  return encodePcmToMp3(floatToInt16(pcm), { sampleRate, kbps, onProgress: () => {} }) // a listener makes it pause now and then
}

export function encodeMp3(float32, { sampleRate = 44100, kbps = 96 } = {}) {
  const run = async () => {
    if (!broken && typeof Worker !== 'undefined') {
      try { return await viaWorker(float32.slice(), sampleRate, kbps) } // a copy: the song itself may still be playing
      catch { broken = true; try { worker?.terminate() } catch { /* gone */ } worker = null }
    }
    return onPage(float32, sampleRate, kbps)
  }
  const p = chain.then(run, run)
  chain = p.catch(() => {})
  return p
}
