// ← / the phone's back button: wait until the page is tall enough to scroll back to where the reader was
// (the song list draws a moment after it mounts). Gives up after `timeout` ms and scrolls as far as it can.
export function waitForHeight(saved, { timeout = 2000, step = 50 } = {}) {
  return new Promise((resolve) => {
    const t0 = Date.now()
    const tick = () => {
      const tall = document.documentElement.scrollHeight >= (saved.top || 0) + window.innerHeight
      if (tall || Date.now() - t0 >= timeout) resolve(saved)
      else setTimeout(tick, step)
    }
    tick()
  })
}
