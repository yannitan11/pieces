// The puzzle engine: where the circles are cut, where they fly, and how a
// pinch drags them home. Geometry is stored normalized (x,y ÷ canvas,
// r ÷ min(w,h)) so a window resize keeps every hole aligned with the
// stretched snapshot behind it. Pure layout math is exported for headless
// tests — none of it touches the DOM.

import { PUZZLE, MOTION, LOOK } from './config.js';
import * as sfx from './sfx.js';

const TAU = Math.PI * 2;
const clamp01 = (t) => Math.max(0, Math.min(1, t));
const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);

function easeOutBack(t) {
  const c1 = 1.30158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
}

// Pick non-overlapping holes in the middle band of the frame, then a scatter
// spot for each piece — pushed away from its own hole and kept clear of every
// hole so a floating piece never sits on one and reads as "placed".
export function layoutRound(w, h, rand = Math.random, cfg = PUZZLE) {
  const m = Math.min(w, h);
  const homes = [];
  let guard = 0;
  while (homes.length < cfg.count && guard++ < 6000) {
    const r = (cfg.rMin + (cfg.rMax - cfg.rMin) * rand()) * m;
    const x = (cfg.homeArea.x0 + (cfg.homeArea.x1 - cfg.homeArea.x0) * rand()) * w;
    const y = (cfg.homeArea.y0 + (cfg.homeArea.y1 - cfg.homeArea.y0) * rand()) * h;
    if (x - r < 8 || x + r > w - 8 || y - r < 8 || y + r > h - 8) continue;
    if (homes.some((o) => Math.hypot(o.x - x, o.y - y) < o.r + r + cfg.homeGap * m)) continue;
    homes.push({ x, y, r });
  }

  const scatters = [];
  for (const home of homes) {
    let best = { x: home.x, y: home.y };
    let bestScore = -Infinity;
    for (let i = 0; i < 60; i++) {
      const margin = home.r + cfg.scatterMargin * m;
      const x = margin + rand() * Math.max(1, w - margin * 2);
      const y = margin + rand() * Math.max(1, h - margin * 2);
      const dOwn = Math.hypot(x - home.x, y - home.y);
      let clear = Infinity;
      for (const o of homes) clear = Math.min(clear, Math.hypot(x - o.x, y - o.y) - o.r - home.r);
      for (const s of scatters) clear = Math.min(clear, Math.hypot(x - s.x, y - s.y) - s.r - home.r);
      const score = Math.min(clear, dOwn);
      if (score > bestScore) {
        bestScore = score;
        best = { x, y };
      }
      if (clear > 4 && dOwn > cfg.scatterMinFromHome * m) break;
    }
    scatters.push({ x: best.x, y: best.y, r: home.r });
  }

  return homes.map((home, i) => ({
    nr: home.r / m,
    home: { x: home.x / w, y: home.y / h },
    scatter: { x: scatters[i].x / w, y: scatters[i].y / h },
  }));
}

// Cut circular sprites out of the snapshot (device-pixel resolution).
function extractSprites(snapshot, geo, w, h, dpr) {
  const m = Math.min(w, h);
  return geo.map((g) => {
    const r = g.nr * m;
    const size = Math.max(2, Math.ceil(r * 2 * dpr));
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const cx = c.getContext('2d');
    cx.beginPath();
    cx.arc(size / 2, size / 2, size / 2 - 0.5, 0, TAU);
    cx.clip();
    cx.drawImage(
      snapshot,
      (g.home.x * w - r) * dpr,
      (g.home.y * h - r) * dpr,
      r * 2 * dpr,
      r * 2 * dpr,
      0,
      0,
      size,
      size
    );
    return c;
  });
}

export class PuzzleRound {
  constructor(snapshot, w, h, dpr, rand = Math.random) {
    this.snapshot = snapshot;
    this.born = performance.now();
    const geo = layoutRound(w, h, rand);
    const sprites = extractSprites(snapshot, geo, w, h, dpr);
    this.pieces = geo.map((g, i) => ({
      ...g,
      sprite: sprites[i],
      state: 'scatter', // scatter | free | held | snapping | reject | placed
      delay: i * MOTION.scatterStaggerMs,
      anchor: { ...g.scatter }, // where a free piece floats (normalized)
      pos: { ...g.home },
      phase: rand() * TAU,
      holder: null,
      offset: { x: 0, y: 0 }, // grip → center, px
      from: null,
      t0: 0,
      popT: -1e9,
    }));
    this.held = new Map(); // holder id → piece
    this.solveStart = null; // timer starts once the burst settles
    this.solvedAt = null;
  }

  get total() {
    return this.pieces.length;
  }

  get placedCount() {
    return this.pieces.filter((p) => p.state === 'placed').length;
  }

  get solved() {
    return this.solvedAt !== null;
  }

  timeSeconds(now) {
    if (this.solveStart === null) return 0;
    return ((this.solvedAt ?? now) - this.solveStart) / 1000;
  }

  update(now) {
    let settling = false;
    for (const p of this.pieces) {
      if (p.state === 'scatter') {
        const t = clamp01((now - this.born - p.delay) / MOTION.scatterMs);
        const e = easeOutBack(t);
        p.pos.x = p.home.x + (p.scatter.x - p.home.x) * e;
        p.pos.y = p.home.y + (p.scatter.y - p.home.y) * e;
        if (t >= 1) {
          p.state = 'free';
          p.anchor = { ...p.scatter };
          p.pos = { ...p.scatter };
        } else settling = true;
      } else if (p.state === 'snapping') {
        const t = clamp01((now - p.t0) / MOTION.settleMs);
        const e = easeOutCubic(t);
        p.pos.x = p.from.x + (p.home.x - p.from.x) * e;
        p.pos.y = p.from.y + (p.home.y - p.from.y) * e;
        if (t >= 1) {
          p.state = 'placed';
          p.pos = { ...p.home };
          p.popT = now;
          sfx.pop();
        }
      } else if (p.state === 'reject') {
        if (now - p.t0 >= MOTION.rejectMs) p.state = 'free';
      }
    }
    if (this.solveStart === null && !settling) this.solveStart = now;
    if (!this.solvedAt && this.pieces.every((p) => p.state === 'placed')) {
      this.solvedAt = now;
      sfx.tada();
    }
  }

  // ── interaction (x,y in css px) ────────────────────────────────────────

  grabAt(x, y, holder, w, h) {
    if (this.held.has(holder)) return null;
    const m = Math.min(w, h);
    let best = null;
    let bestD = Infinity;
    for (const p of this.pieces) {
      if (p.state !== 'free' && p.state !== 'reject') continue;
      const r = p.nr * m;
      const d = Math.hypot(p.pos.x * w - x, p.pos.y * h - y);
      if (d < Math.max(r * 1.2, PUZZLE.grabRadius * m) && d < bestD) {
        best = p;
        bestD = d;
      }
    }
    if (!best) return null;
    best.state = 'held';
    best.holder = holder;
    best.offset = { x: best.pos.x * w - x, y: best.pos.y * h - y };
    this.held.set(holder, best);
    sfx.grab();
    return best;
  }

  moveHolder(holder, x, y, w, h) {
    const p = this.held.get(holder);
    if (!p) return;
    const m = Math.min(w, h);
    const r = p.nr * m;
    const cx = Math.max(r * 0.5, Math.min(w - r * 0.5, x + p.offset.x));
    const cy = Math.max(r * 0.5, Math.min(h - r * 0.5, y + p.offset.y));
    p.pos = { x: cx / w, y: cy / h };
  }

  release(holder, w, h) {
    const p = this.held.get(holder);
    if (!p) return;
    this.held.delete(holder);
    p.holder = null;
    const m = Math.min(w, h);
    const r = p.nr * m;
    const now = performance.now();
    const dHome = Math.hypot((p.pos.x - p.home.x) * w, (p.pos.y - p.home.y) * h);
    if (dHome < PUZZLE.snapDist * r) {
      p.state = 'snapping';
      p.from = { ...p.pos };
      p.t0 = now;
      return;
    }
    // dropped onto someone else's hole → wiggle it off so it doesn't read placed
    const wrong = this.pieces.some((o) => {
      if (o === p || o.state === 'placed') return false;
      const or = o.nr * m;
      return Math.hypot((p.pos.x - o.home.x) * w, (p.pos.y - o.home.y) * h) < PUZZLE.snapDist * or;
    });
    p.anchor = { ...p.pos };
    if (wrong) {
      p.state = 'reject';
      p.t0 = now;
      sfx.thud();
    } else {
      p.state = 'free';
    }
  }

  releaseAll(w, h) {
    for (const holder of [...this.held.keys()]) this.release(holder, w, h);
  }

  // ── rendering ──────────────────────────────────────────────────────────

  draw(ctx, w, h, now) {
    const m = Math.min(w, h);

    // which holes should glow (their piece is held nearby)
    const near = new Set();
    for (const p of this.held.values()) {
      const r = p.nr * m;
      const d = Math.hypot((p.pos.x - p.home.x) * w, (p.pos.y - p.home.y) * h);
      if (d < PUZZLE.snapDist * r * 1.5) near.add(p);
    }

    // holes — flat page color, so they read as punched through the photo
    for (const p of this.pieces) {
      if (p.state === 'placed') continue;
      const r = p.nr * m;
      const hx = p.home.x * w;
      const hy = p.home.y * h;
      ctx.beginPath();
      ctx.arc(hx, hy, r, 0, TAU);
      ctx.fillStyle = LOOK.accent;
      ctx.fill();
      ctx.beginPath();
      ctx.arc(hx, hy, Math.max(2, r - 5), 0, TAU);
      if (near.has(p)) {
        ctx.setLineDash([]);
        ctx.lineWidth = 4;
        ctx.strokeStyle = LOOK.paper;
      } else {
        ctx.setLineDash([7, 8]);
        ctx.lineDashOffset = -now / 40; // slow crawl, keeps the board alive
        ctx.lineWidth = 2;
        ctx.strokeStyle = LOOK.holeRing;
      }
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // placed pieces — flush with the photo, quick pop on landing
    for (const p of this.pieces) {
      if (p.state !== 'placed') continue;
      const t = clamp01((now - p.popT) / MOTION.popMs);
      this.drawPiece(ctx, p, w, h, { scale: 1 + 0.16 * (1 - easeOutCubic(t)), flush: true });
    }

    // floating pieces (held ones on top)
    for (const p of this.pieces) {
      if (p.state === 'free' || p.state === 'reject' || p.state === 'scatter' || p.state === 'snapping') {
        this.drawPiece(ctx, p, w, h, { scale: 1 });
      }
    }
    for (const p of this.held.values()) {
      this.drawPiece(ctx, p, w, h, { scale: MOTION.heldScale, lifted: true });
    }
  }

  drawPiece(ctx, p, w, h, { scale = 1, flush = false, lifted = false }) {
    const m = Math.min(w, h);
    const r = p.nr * m * scale;
    let cx = p.pos.x * w;
    let cy = p.pos.y * h;
    if (p.state === 'free') {
      const t = performance.now() / 1000;
      cx += Math.cos(t * MOTION.bobHz * TAU * 0.8 + p.phase) * MOTION.bobAmp * m * 0.6;
      cy += Math.sin(t * MOTION.bobHz * TAU + p.phase) * MOTION.bobAmp * m;
    } else if (p.state === 'reject') {
      const t = (performance.now() - p.t0) / MOTION.rejectMs;
      cx += Math.sin(t * 24) * Math.exp(-4 * t) * 0.03 * m;
    }
    if (!flush) {
      // paper rim doubles as the shadow caster
      ctx.save();
      ctx.shadowColor = LOOK.shadow;
      ctx.shadowBlur = lifted ? 26 : 14;
      ctx.shadowOffsetY = lifted ? 12 : 6;
      ctx.beginPath();
      ctx.arc(cx, cy, r + LOOK.rim, 0, TAU);
      ctx.fillStyle = LOOK.paper;
      ctx.fill();
      ctx.restore();
    }
    ctx.drawImage(p.sprite, cx - r, cy - r, r * 2, r * 2);
  }
}
