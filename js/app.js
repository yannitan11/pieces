// App shell: camera boot, state machine (live → countdown → solving →
// solved), hand input, pointer fallback, HUD DOM, and the single render
// loop. A setInterval watchdog keeps the loop ticking when the tab is
// hidden (rAF pauses there).

import { GESTURE, MOTION, LOOK } from './config.js';
import { startCamera } from './camera.js';
import { loadTracker, detect } from './tracking.js';
import { pinchAmount, isFist, gripPoint } from './gestures.js';
import { PuzzleRound, layoutRound } from './pieces.js';
import * as sfx from './sfx.js';

const TAU = Math.PI * 2;
const $ = (id) => document.getElementById(id);

const video = $('cam');
const view = $('view');
const ctx = view.getContext('2d');
const els = {
  hud: $('hud'),
  statusChip: $('statusChip'),
  hint: $('hint'),
  snapBtn: $('snapBtn'),
  restartBtn: $('restartBtn'),
  count: $('count'),
  countNum: $('countNum'),
  solvedCard: $('solvedCard'),
  solvedTime: $('solvedTime'),
  againBtn: $('againBtn'),
  saveBtn: $('saveBtn'),
  startScreen: $('startScreen'),
  errorScreen: $('errorScreen'),
  errTitle: $('errTitle'),
  errMsg: $('errMsg'),
  enterBtn: $('enterBtn'),
  retryBtn: $('retryBtn'),
  demoBtn: $('demoBtn'),
  demoBtn2: $('demoBtn2'),
  loading: $('loading'),
};

let state = 'boot'; // boot | live | countdown | solving | solved
let usingCamera = false;
let trackerReady = false;
let demoSource = null;
let round = null;
let snapshot = null;
let dpr = 1;
let cssW = 0;
let cssH = 0;
let flashAt = -1e9;
let countdownAt = 0;
let countShown = 0;
let fistFrames = 0;
let lastTickAt = 0;

const handState = new Map(); // holder → { pinched }
let cursors = []; // [{x, y, pinched}] in css px

function resize() {
  dpr = Math.min(window.devicePixelRatio || 1, 2);
  cssW = view.clientWidth;
  cssH = view.clientHeight;
  view.width = Math.max(1, Math.round(cssW * dpr));
  view.height = Math.max(1, Math.round(cssH * dpr));
}
window.addEventListener('resize', resize);
resize();

function source() {
  return usingCamera ? video : demoSource;
}

function drawCover(c, src, w, h, mirror) {
  const sw = src.videoWidth || src.width;
  const sh = src.videoHeight || src.height;
  if (!sw || !sh) return;
  const s = Math.max(w / sw, h / sh);
  const dw = sw * s;
  const dh = sh * s;
  c.save();
  if (mirror) {
    c.translate(w, 0);
    c.scale(-1, 1);
  }
  c.drawImage(src, (w - dw) / 2, (h - dh) / 2, dw, dh);
  c.restore();
}

// normalized video coords → mirrored, cover-fitted screen px
function vidToScreen(u, v) {
  const src = source();
  const sw = src.videoWidth || src.width;
  const sh = src.videoHeight || src.height;
  const s = Math.max(cssW / sw, cssH / sh);
  const dw = sw * s;
  const dh = sh * s;
  const x = (cssW - dw) / 2 + u * dw;
  return { x: usingCamera ? cssW - x : x, y: (cssH - dh) / 2 + v * dh };
}

// ── HUD ────────────────────────────────────────────────────────────────

function setHud() {
  els.snapBtn.hidden = state !== 'live';
  els.restartBtn.hidden = !(state === 'solving' || state === 'solved');
  els.solvedCard.hidden = state !== 'solved';
  els.count.hidden = state !== 'countdown';
  if (state === 'live') {
    els.statusChip.textContent = usingCamera ? '✊ FIST TO SNAP' : '◉ DEMO MODE';
    els.hint.textContent = usingCamera
      ? 'strike a pose · make a fist to snap'
      : 'demo mode · hit snap to shatter the picture';
  } else if (state === 'countdown') {
    els.hint.textContent = 'hold it…';
  } else if (state === 'solving') {
    els.hint.textContent = usingCamera
      ? 'pinch a circle 🤏 drag it back into its hole'
      : 'drag the circles back into their holes';
  } else if (state === 'solved') {
    els.statusChip.textContent = '◉ SOLVED';
    els.hint.textContent = usingCamera ? 'make a fist to go again' : 'hit go again for a new round';
  }
}

// ── state transitions ──────────────────────────────────────────────────

function startCountdown() {
  if (state !== 'live') return;
  state = 'countdown';
  countdownAt = performance.now();
  countShown = 0;
  setHud();
}

function capture() {
  snapshot = document.createElement('canvas');
  snapshot.width = view.width;
  snapshot.height = view.height;
  const sc = snapshot.getContext('2d');
  sc.scale(dpr, dpr);
  drawCover(sc, source(), cssW, cssH, usingCamera);
  round = new PuzzleRound(snapshot, cssW, cssH, dpr);
  state = 'solving';
  flashAt = performance.now();
  fistFrames = 0;
  sfx.shutter();
  setHud();
}

function toLive() {
  round = null;
  snapshot = null;
  fistFrames = 0;
  state = 'live';
  setHud();
}

// ── hands ──────────────────────────────────────────────────────────────

function processHands(now) {
  cursors = [];
  if (!usingCamera || !trackerReady || video.readyState < 2) return;
  const res = detect(video, now);
  if (!res) return;
  const seen = new Set();
  let anyFist = false;

  res.hands.forEach((lm, i) => {
    let holder = res.handedness[i]?.[0]?.categoryName || 'hand';
    if (seen.has(holder)) holder += i;
    seen.add(holder);

    const g = gripPoint(lm);
    const pt = vidToScreen(g.x, g.y);
    const hs = handState.get(holder) || { pinched: false };
    const wasPinched = hs.pinched;
    const ratio = pinchAmount(lm);
    hs.pinched = wasPinched ? ratio < GESTURE.pinchReleaseRatio : ratio < GESTURE.pinchRatio;
    handState.set(holder, hs);
    if (isFist(lm)) anyFist = true;
    cursors.push({ x: pt.x, y: pt.y, pinched: hs.pinched });

    if (state === 'solving' && round) {
      if (hs.pinched && !wasPinched) round.grabAt(pt.x, pt.y, holder, cssW, cssH);
      else if (hs.pinched) round.moveHolder(holder, pt.x, pt.y, cssW, cssH);
      else if (!hs.pinched && wasPinched) round.release(holder, cssW, cssH);
    }
  });

  // hands that vanished mid-pinch drop their piece where it is
  for (const holder of [...handState.keys()]) {
    if (!seen.has(holder)) {
      if (round) round.release(holder, cssW, cssH);
      handState.delete(holder);
    }
  }

  if (state === 'live') {
    fistFrames = anyFist ? fistFrames + 1 : 0;
    if (fistFrames >= GESTURE.fistHoldFrames) startCountdown();
  } else if (state === 'solved') {
    // small grace period so the celebration fist doesn't instantly dismiss
    fistFrames = anyFist && now - (round?.solvedAt || 0) > 1200 ? fistFrames + 1 : 0;
    if (fistFrames >= GESTURE.fistHoldFrames) toLive();
  } else {
    fistFrames = 0;
  }
}

// ── render ─────────────────────────────────────────────────────────────

function render(now) {
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssW, cssH);

  if (state === 'solving' || state === 'solved') {
    if (snapshot) ctx.drawImage(snapshot, 0, 0, cssW, cssH);
  } else if (source()) {
    drawCover(ctx, source(), cssW, cssH, usingCamera);
  }

  if (round) {
    round.update(now);
    round.draw(ctx, cssW, cssH, now);
  }

  // shutter flash
  const ft = (now - flashAt) / MOTION.flashMs;
  if (ft < 1) {
    ctx.fillStyle = `rgba(255, 253, 246, ${(1 - ft) * 0.9})`;
    ctx.fillRect(0, 0, cssW, cssH);
  }

  // hand cursors
  for (const c of cursors) {
    ctx.beginPath();
    ctx.arc(c.x, c.y, c.pinched ? 11 : 15, 0, TAU);
    if (c.pinched) {
      ctx.fillStyle = LOOK.coral;
      ctx.fill();
    }
    ctx.lineWidth = 5;
    ctx.strokeStyle = LOOK.ink;
    ctx.stroke();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = LOOK.paper;
    ctx.stroke();
  }
}

function tick(now) {
  lastTickAt = now;
  if (cssW !== view.clientWidth || cssH !== view.clientHeight) resize();
  processHands(now);

  if (state === 'countdown') {
    const n = 3 - Math.floor((now - countdownAt) / MOTION.countdownMs);
    if (now - countdownAt >= MOTION.countdownMs * 3) {
      capture();
    } else if (n !== countShown) {
      countShown = n;
      els.countNum.textContent = n;
      els.countNum.style.animation = 'none';
      void els.countNum.offsetWidth; // restart the pop animation
      els.countNum.style.animation = '';
      sfx.tick();
    }
  }

  if (state === 'solving' && round) {
    els.statusChip.textContent = `${round.placedCount}/${round.total} · ${round
      .timeSeconds(now)
      .toFixed(1)}S`;
    if (round.solved) {
      state = 'solved';
      els.solvedTime.textContent = `${round.timeSeconds(now).toFixed(1)}s`;
      setHud();
    }
  }

  render(now);
}

requestAnimationFrame(function raf(now) {
  tick(now);
  requestAnimationFrame(raf);
});
// rAF pauses in hidden tabs — keep the game simulating anyway
setInterval(() => {
  const now = performance.now();
  if (now - lastTickAt > 90) tick(now);
}, 50);

// ── pointer fallback (also the touch path on phones) ───────────────────

function pointerXY(e) {
  const r = view.getBoundingClientRect();
  return { x: e.clientX - r.left, y: e.clientY - r.top };
}

view.addEventListener('pointerdown', (e) => {
  sfx.unlock();
  if (state !== 'solving' || !round) return;
  const { x, y } = pointerXY(e);
  if (round.grabAt(x, y, 'pointer', cssW, cssH)) view.setPointerCapture(e.pointerId);
});
view.addEventListener('pointermove', (e) => {
  if (round) {
    const { x, y } = pointerXY(e);
    round.moveHolder('pointer', x, y, cssW, cssH);
  }
});
const pointerUp = () => round?.release('pointer', cssW, cssH);
view.addEventListener('pointerup', pointerUp);
view.addEventListener('pointercancel', pointerUp);

// ── boot ───────────────────────────────────────────────────────────────

async function enterCamera() {
  sfx.unlock();
  els.errorScreen.hidden = true;
  try {
    await startCamera(video);
    usingCamera = true;
    els.startScreen.hidden = true;
    els.hud.hidden = false;
    state = 'live';
    setHud();
    els.loading.hidden = false;
    loadTracker()
      .then(() => {
        trackerReady = true;
        els.loading.hidden = true;
      })
      .catch(() => {
        els.loading.textContent = 'HAND MODEL FAILED — SNAP BUTTON STILL WORKS';
        setTimeout(() => (els.loading.hidden = true), 3000);
      });
  } catch (err) {
    showError(err);
  }
}

function makeDemoImage(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d');
  const grad = g.createLinearGradient(0, 0, w, h);
  grad.addColorStop(0, '#FFB65C');
  grad.addColorStop(0.5, '#FF6B5C');
  grad.addColorStop(1, '#7A4CE0');
  g.fillStyle = grad;
  g.fillRect(0, 0, w, h);
  // distinct landmarks so every cutout is recognizable
  g.fillStyle = 'rgba(255,253,246,0.9)';
  for (let i = 0; i < 26; i++) {
    g.beginPath();
    g.arc(((i * 137) % w + w) % w, ((i * 83 + 60) % h + h) % h, 6 + (i % 5) * 4, 0, TAU);
    g.fill();
  }
  g.fillStyle = '#16171D';
  g.font = `900 ${Math.floor(h / 4)}px sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText('PIECES', w / 2, h / 2);
  g.font = `700 ${Math.floor(h / 14)}px sans-serif`;
  g.fillText('★ DEMO ★', w / 2, h * 0.82);
  return c;
}

function startDemo() {
  sfx.unlock();
  usingCamera = false;
  demoSource = makeDemoImage(1280, 720);
  els.startScreen.hidden = true;
  els.errorScreen.hidden = true;
  els.hud.hidden = false;
  state = 'live';
  setHud();
}

function showError(err) {
  els.startScreen.hidden = true;
  els.errorScreen.hidden = false;
  const titles = {
    denied: 'Camera blocked.',
    notfound: 'No camera found.',
    insecure: 'Not secure.',
  };
  els.errTitle.textContent = titles[err?.kind] || 'Camera failed.';
  els.errMsg.textContent = err?.message || 'Something went wrong starting the camera.';
}

function savePic() {
  if (!snapshot) return;
  const a = document.createElement('a');
  a.href = snapshot.toDataURL('image/png');
  a.download = 'pieces.png';
  a.click();
}

els.enterBtn.addEventListener('click', enterCamera);
els.retryBtn.addEventListener('click', enterCamera);
els.demoBtn.addEventListener('click', startDemo);
els.demoBtn2.addEventListener('click', startDemo);
els.snapBtn.addEventListener('click', () => {
  sfx.unlock();
  startCountdown();
});
els.restartBtn.addEventListener('click', toLive);
els.againBtn.addEventListener('click', toLive);
els.saveBtn.addEventListener('click', savePic);

window.addEventListener('keydown', (e) => {
  if (e.key === ' ' && state === 'live') {
    e.preventDefault();
    sfx.unlock();
    startCountdown();
  } else if (e.key.toLowerCase() === 'r' && (state === 'solving' || state === 'solved')) {
    toLive();
  }
});

if (location.hash === '#demo') startDemo();

// debug + headless-test handle
window.__pieces = {
  get state() {
    return state;
  },
  get round() {
    return round;
  },
  layoutRound,
  PuzzleRound,
  startDemo,
  snapNow: () => {
    if (state === 'live') capture();
  },
  toLive,
};
