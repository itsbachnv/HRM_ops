// Chuông gọi đến và tiếng chờ, tạo bằng âm thanh của trình duyệt nên không cần tệp nhạc.
export type Tone = { stop: () => void }
let ctx: AudioContext | null = null
const get = () => { try { return (ctx ??= new AudioContext()) } catch { return null } }

// Trình duyệt chỉ cho phát tiếng sau khi người dùng đã chạm vào trang
const unlock = () => { const c = get(); if (c?.state === 'suspended') c.resume().catch(() => {}) }
window.addEventListener('pointerdown', unlock, { passive: true })

/** ring: chuông gọi đến; back: tiếng "tút" khi chờ người kia nghe. */
export function tone(kind: 'ring' | 'back'): Tone {
  const c = get()
  if (!c) return { stop() {} }
  c.resume().catch(() => {})
  const out = c.createGain()
  out.gain.value = kind === 'ring' ? 0.22 : 0.07
  out.connect(c.destination)
  const beep = (hz: number, at: number, len: number) => {
    const o = c.createOscillator(), g = c.createGain()
    o.frequency.value = hz
    g.gain.setValueAtTime(0, at)
    g.gain.linearRampToValueAtTime(1, at + 0.02)
    g.gain.setValueAtTime(1, at + len - 0.05)
    g.gain.linearRampToValueAtTime(0, at + len)
    o.connect(g).connect(out)
    o.start(at); o.stop(at + len)
  }
  const play = () => {
    if (c.state !== 'running') return
    const t = c.currentTime + 0.02
    if (kind === 'back') beep(425, t, 1)
    else [659, 784, 988, 784, 659, 784, 988].forEach((hz, i) => beep(hz, t + i * 0.16, 0.15))
  }
  play()
  const id = setInterval(play, kind === 'back' ? 4000 : 2400)
  return { stop() { clearInterval(id); out.disconnect() } }
}
