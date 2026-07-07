# PIECES — pull yourself together

A hand-tracking puzzle camera toy that runs entirely in your browser.

**Make a fist** → 3·2·1 → *snap*. Circles punch out of your photo and float off
across the frame, leaving flat holes behind. **Pinch** a circle mid-air with
your thumb and index finger, drag it back into its hole, and it pops into
place. Put every piece back to solve the round — the timer keeps you honest.

- **Live:** https://yannitan11.github.io/pieces/
- No backend, no account. The camera never leaves your device.
- Hand tracking: MediaPipe Tasks `HandLandmarker` (CDN, GPU with CPU fallback).
- Mouse/touch dragging always works too, and there's a no-camera demo mode
  (`#demo` or the "play the demo" link).

## Controls

| Input | Action |
| --- | --- |
| ✊ fist (held) | snap a pic (in live view) · new round (after solving) |
| 🤏 pinch | grab the piece under your fingers; release to drop |
| mouse / touch drag | same as pinch |
| `SPACE` | snap |
| `R` | restart to live view |

## Run locally

```bash
python3 -m http.server 8000
# → http://localhost:8000  (camera needs http://localhost or https, not file://)
```

## Architecture

Vanilla no-build ES modules:

- `js/config.js` — every feel-knob: gesture thresholds, puzzle geometry
  (piece count/size/spacing), animation timings, colors. Tune here first.
- `js/pieces.js` — the puzzle engine. `layoutRound()` (pure, headless-testable)
  picks non-overlapping holes + scatter spots; `PuzzleRound` owns piece state
  (scatter → free → held → snapping → placed, plus a wrong-hole reject wiggle),
  sprite extraction, and all board rendering. Geometry is stored normalized so
  window resizes keep holes aligned with the stretched snapshot.
- `js/tracking.js` / `js/gestures.js` / `js/camera.js` — MediaPipe
  HandLandmarker wrapper, pure landmark math (pinch/fist/grip point), webcam
  boot with typed errors. Same shape as Hand Studio.
- `js/app.js` — state machine (live → countdown → solving → solved), hand +
  pointer input, HUD DOM, render loop (rAF + hidden-tab watchdog interval),
  demo mode, and the `window.__pieces` debug handle.
- `js/sfx.js` — tiny synthesized WebAudio sounds (shutter, pop, tada).

The holes are filled with the page background color (`LOOK.accent` ==
`--accent`) so they read as punched clean through the photo.
