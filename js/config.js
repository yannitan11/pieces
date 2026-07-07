// ─────────────────────────────────────────────────────────────────────────
// PIECES — all the feel-knobs live here.
//
// The loop: make a fist → 3·2·1 → snap. The photo shatters into circle
// cutouts that float off; the holes punch through to the page color.
// Pinch a piece mid-air (or drag with the mouse) and pull it back home.
// ─────────────────────────────────────────────────────────────────────────

export const BRAND = {
  title: 'PIECES',
  build: 'v1.0',
};

// MediaPipe HandLandmarker (loaded from CDN at runtime).
export const TRACKING = {
  wasm: 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm',
  model:
    'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task',
  numHands: 2,
  delegate: 'GPU', // falls back to CPU automatically inside the loader
};

// Gesture thresholds — normalized to hand size so they hold at any distance.
export const GESTURE = {
  pinchRatio: 0.42, // thumb↔index / handSize below this = pinched
  pinchReleaseRatio: 0.55, // hysteresis so a grab doesn't flicker
  extendMargin: 0.12,
  fistReach: 1.35, // every fingertip within this × handSize of the wrist
  fistHoldFrames: 8, // fist frames before the countdown starts
};

// Puzzle geometry. Positions are normalized (x,y ÷ canvas, r ÷ min(w,h)).
export const PUZZLE = {
  count: 8, // circles cut out of the photo
  rMin: 0.055,
  rMax: 0.105, // piece radius range, × min(w,h)
  homeArea: { x0: 0.2, x1: 0.8, y0: 0.14, y1: 0.86 }, // holes live in this band
  homeGap: 0.012, // min edge gap between holes, × minDim
  scatterMargin: 0.02, // keep-out from the canvas edges, × minDim
  scatterMinFromHome: 0.2, // a piece flies at least this far from its hole
  grabRadius: 0.1, // a pinch grabs a piece within this of its center, × minDim
  snapDist: 0.6, // × piece r — release closer than this to home = placed
};

// Animation timings.
export const MOTION = {
  scatterMs: 900, // home → scatter flight
  scatterStaggerMs: 70, // per-piece delay so the burst reads
  bobAmp: 0.005, // idle float amplitude, × minDim
  bobHz: 0.45,
  settleMs: 240, // release-near-home glide into the hole
  popMs: 340, // placed "pop" scale-down
  rejectMs: 450, // wrong-hole wiggle
  flashMs: 300, // white shutter flash
  countdownMs: 650, // per countdown number
  heldScale: 1.07, // pieces grow slightly while held
};

// Colors + piece styling. --accent in styles.css must match LOOK.accent —
// the holes are filled with it so they read as punched through the page.
export const LOOK = {
  accent: '#4BE6DC',
  ink: '#16171D',
  paper: '#FFFDF6',
  coral: '#FF6B5C',
  rim: 5, // white sticker rim around floating pieces, css px
  holeRing: 'rgba(255,255,255,0.8)',
  shadow: 'rgba(10, 60, 55, 0.4)',
};
