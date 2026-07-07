// Tiny synthesized UI sounds — no assets. One AudioContext, unlocked on the
// first user gesture; every call is a no-op until then.

let ac = null;

export function unlock() {
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  if (!ac) ac = new AC();
  if (ac.state === 'suspended') ac.resume();
}

function ctx() {
  return ac && ac.state === 'running' ? ac : null;
}

function tone({ f0 = 440, f1 = f0, dur = 0.12, type = 'sine', gain = 0.15, at = 0 }) {
  const c = ctx();
  if (!c) return;
  const t = c.currentTime + at;
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = type;
  o.frequency.setValueAtTime(f0, t);
  o.frequency.exponentialRampToValueAtTime(Math.max(f1, 1), t + dur);
  g.gain.setValueAtTime(gain, t);
  g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
  o.connect(g).connect(c.destination);
  o.start(t);
  o.stop(t + dur + 0.02);
}

export const tick = () => tone({ f0: 900, dur: 0.06, type: 'square', gain: 0.05 });
export const grab = () => tone({ f0: 300, f1: 430, dur: 0.07, type: 'triangle', gain: 0.08 });
export const pop = () => tone({ f0: 520, f1: 990, dur: 0.11, type: 'triangle', gain: 0.18 });
export const thud = () => tone({ f0: 180, f1: 110, dur: 0.16, type: 'sine', gain: 0.14 });

export function shutter() {
  const c = ctx();
  if (!c) return;
  const n = Math.floor(c.sampleRate * 0.09);
  const buf = c.createBuffer(1, n, c.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n);
  const s = c.createBufferSource();
  s.buffer = buf;
  const g = c.createGain();
  g.gain.value = 0.22;
  s.connect(g).connect(c.destination);
  s.start();
}

export function tada() {
  [523, 659, 784].forEach((f, i) =>
    tone({ f0: f, dur: 0.28, type: 'triangle', gain: 0.13, at: i * 0.09 })
  );
}
