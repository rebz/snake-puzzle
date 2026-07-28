/**
 * DIRECTION A — "OUTRUN"
 *
 * Neon-synthwave canvas renderer for Snake Puzzle.
 *
 * Deep indigo-to-magenta sky, a huge scanlined sun on the horizon, a perspective
 * grid floor receding behind the play area. Solid blocks are dark chrome slabs
 * with a hot-pink lit top edge and a thin cyan underglow, so a platform reads as
 * a surface you stand ON. The worm is a lime tube, bright at the head, falling
 * off toward the tail. Apples are warm-white-cored crimson orbs. The portal is a
 * dark disc ringed with magenta arcs: barely alive when locked, blazing when
 * live.
 *
 * Contract (stable — every other module is written against it):
 *   createRenderer(canvas) -> { setLevel(level), resize(), draw(state, view) }
 *   view = { time, prev, t }
 *
 * Holds no game state, mutates nothing it is handed, touches no DOM but its own
 * canvas (plus two detached offscreen canvases used as layer caches).
 *
 * All idle motion is driven from `view.time`, never from a wall clock, so the
 * scene is a pure function of (state, view).
 *
 * Performance shape: everything that cannot change between frames — sky, sun,
 * vignette, the play-field panel and every chrome slab, including their
 * expensive shadowBlur glows — is painted once per layout into two cached
 * layers and blitted. A frame is then two drawImages plus the handful of things
 * that actually move. Profiling an earlier version showed those two static
 * passes alone were ~60% of the raster cost per frame.
 */

import { BLOCK, EMPTY, PORTAL, SPIKE, cellAt, hasApple, spikeFacing } from './rules.js';

/* ------------------------------------------------------------------ palette */

const SKY_HIGH = '#050014';
const SKY_MID = '#2a0546';
const SKY_LOW = '#7c0f5e';
const SKY_BURN = '#ff4d7d';

const GROUND_NEAR = '#05010c';
const GROUND_FAR = '#2a0340';

const PINK = '#ff2fa0';
const CYAN = '#3ef3ff';
const LIME = '#b6ff4a';
const CRIMSON = '#ff2244';

const MAX_DPR = 2;

/* ---------------------------------------------------------------- utilities */

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const lerp = (a, b, t) => a + (b - a) * t;

/** Deterministic 0..1 hash — the starfield must not reshuffle on resize. */
function hash01(n) {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
}

function rgba(r, g, b, a) {
  return `rgba(${r},${g},${b},${a})`;
}

function roundRectPath(c, x, y, w, h, r) {
  const rr = Math.min(r, w * 0.5, h * 0.5);
  c.beginPath();
  c.moveTo(x + rr, y);
  c.lineTo(x + w - rr, y);
  c.quadraticCurveTo(x + w, y, x + w, y + rr);
  c.lineTo(x + w, y + h - rr);
  c.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  c.lineTo(x + rr, y + h);
  c.quadraticCurveTo(x, y + h, x, y + h - rr);
  c.lineTo(x, y + rr);
  c.quadraticCurveTo(x, y, x + rr, y);
  c.closePath();
}

/** A detached backing surface. Never enters the document. */
function makeSurface(w, h) {
  if (typeof OffscreenCanvas === 'function') return new OffscreenCanvas(w, h);
  return document.createElement('canvas');
}

/* ------------------------------------------------------------------ factory */

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d');

  let level = null;
  let statics = null; // precomputed block/spike/empty geometry for the level

  // Layout, all in CSS pixels.
  let dpr = 1;
  let cssW = 0;
  let cssH = 0;
  let cell = 32;
  let boardX = 0;
  let boardY = 0;
  let boardW = 0;
  let boardH = 0;
  let horizonY = 0;
  let sunR = 0;
  let panel = { x: 0, y: 0, w: 0, h: 0, r: 0 };

  // Cached layers, rebuilt only on layout change.
  let sky = null; // sky + sun + ground + vignette
  let stage = null; // play-field panel + every chrome slab
  let stageBox = null; // the only part of `stage` worth blitting
  let hazeGrad = null;

  /* ----------------------------------------------------------- level setup */

  function setLevel(next) {
    level = next || null;
    statics = null;
    if (level) {
      const blocks = [];
      const spikes = [];
      const empties = [];
      let portalCell = level.portal;
      for (let y = 0; y < level.h; y++) {
        for (let x = 0; x < level.w; x++) {
          const kind = cellAt(level, x, y);
          if (kind === PORTAL) portalCell = { x, y };
          if (kind === BLOCK) {
            // Only exposed faces get an edge, so a stack of blocks reads as one
            // slab rather than a stripey pile.
            blocks.push({
              x,
              y,
              top: cellAt(level, x, y - 1) !== BLOCK,
              bottom: cellAt(level, x, y + 1) !== BLOCK,
              left: cellAt(level, x - 1, y) !== BLOCK,
              right: cellAt(level, x + 1, y) !== BLOCK,
            });
          } else if (kind === SPIKE) {
            spikes.push({ x, y, facing: spikeFacing(level, x, y) });
          } else if (kind === EMPTY) {
            empties.push({ x, y });
          }
        }
      }
      statics = { blocks, spikes, empties, portalCell };
    }
    resize();
  }

  /* --------------------------------------------------------------- layout */

  function resize() {
    const rect = canvas.getBoundingClientRect();
    dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
    cssW = Math.max(1, rect.width);
    cssH = Math.max(1, rect.height);
    canvas.width = Math.max(1, Math.round(cssW * dpr));
    canvas.height = Math.max(1, Math.round(cssH * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    if (level) {
      // Letterbox: one square cell size, never a stretched grid.
      const padX = Math.max(18, cssW * 0.045);
      const padTop = Math.max(20, cssH * 0.15); // sky band the sun rises into
      const padBottom = Math.max(18, cssH * 0.07);
      cell = Math.max(
        6,
        Math.floor(Math.min((cssW - padX * 2) / level.w, (cssH - padTop - padBottom) / level.h))
      );
      boardW = cell * level.w;
      boardH = cell * level.h;
      boardX = Math.round((cssW - boardW) / 2);
      boardY = Math.round(padTop + (cssH - padTop - padBottom - boardH) / 2);
      horizonY = Math.round(boardY + boardH * 0.28);

      const pad = Math.max(6, cell * 0.22);
      panel = {
        x: boardX - pad,
        y: boardY - pad,
        w: boardW + pad * 2,
        h: boardH + pad * 2,
        r: Math.max(6, cell * 0.3),
      };
    } else {
      cell = 32;
      boardW = boardH = 0;
      boardX = boardY = 0;
      horizonY = Math.round(cssH * 0.42);
      panel = { x: 0, y: 0, w: 0, h: 0, r: 0 };
    }
    // The sun sits on the horizon and must never be clipped by the top edge.
    sunR = Math.max(40, Math.min(cssW * 0.3, (horizonY - cssH * 0.015) / 1.12));

    hazeGrad = null;
    buildSky();
    buildStage();
  }

  /* ------------------------------------------------------------- projection */

  const px = (gx) => boardX + gx * cell;
  const py = (gy) => boardY + gy * cell;

  /* ------------------------------------------------- cached layer: backdrop */

  function buildSky() {
    const w = Math.max(1, Math.round(cssW * dpr));
    const h = Math.max(1, Math.round(cssH * dpr));
    if (!sky) sky = makeSurface(w, h);
    sky.width = w;
    sky.height = h;
    const g = sky.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, cssW, cssH);

    // --- sky
    const grad = g.createLinearGradient(0, 0, 0, horizonY);
    grad.addColorStop(0, SKY_HIGH);
    grad.addColorStop(0.45, SKY_MID);
    grad.addColorStop(0.86, SKY_LOW);
    grad.addColorStop(1, SKY_BURN);
    g.fillStyle = grad;
    g.fillRect(0, 0, cssW, horizonY + 1);

    // --- stars, thinning out toward the burn line
    for (let i = 0; i < 130; i++) {
      const sx = hash01(i * 3.13) * cssW;
      const sy = Math.pow(hash01(i * 7.77), 1.7) * horizonY * 0.82;
      const a = 0.25 + hash01(i * 11.3) * 0.5;
      g.fillStyle = rgba(255, 235, 255, a * (1 - sy / (horizonY || 1)));
      g.fillRect(sx, sy, 1.4, 1.4);
    }

    // --- sun bloom
    const cx = Math.round(cssW * 0.5);
    const cyc = horizonY - sunR * 0.12;
    const bloom = g.createRadialGradient(cx, cyc, sunR * 0.2, cx, cyc, sunR * 2.1);
    bloom.addColorStop(0, rgba(255, 90, 160, 0.42));
    bloom.addColorStop(0.4, rgba(220, 40, 140, 0.16));
    bloom.addColorStop(1, rgba(120, 0, 90, 0));
    g.fillStyle = bloom;
    g.fillRect(0, 0, cssW, cssH);

    // --- sun disc
    //
    // Built on its own surface rather than straight onto the sky. The scanline
    // slices are cut with destination-out, and cutting them directly into the
    // sky layer would punch clean through the gradient, the stars and the bloom
    // as well, leaving genuinely transparent bands. That both hid the sky the
    // gaps are supposed to reveal and, because the layer was then blitted over
    // an uncleared canvas, let every translucent full-canvas wash accumulate
    // inside those bands frame after frame.
    const sunSize = Math.ceil(sunR * 2);
    const sun = makeSurface(Math.max(1, Math.round(sunSize * dpr)), Math.max(1, Math.round(sunSize * dpr)));
    sun.width = Math.max(1, Math.round(sunSize * dpr));
    sun.height = Math.max(1, Math.round(sunSize * dpr));
    const sctx = sun.getContext('2d');
    sctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    sctx.save();
    sctx.beginPath();
    sctx.arc(sunR, sunR, sunR, 0, Math.PI * 2);
    sctx.clip();
    const sunGrad = sctx.createLinearGradient(0, 0, 0, sunR * 2);
    sunGrad.addColorStop(0, '#ffe98a');
    sunGrad.addColorStop(0.32, '#ffb03c');
    sunGrad.addColorStop(0.62, '#ff5b6e');
    sunGrad.addColorStop(1, '#e4189b');
    sctx.fillStyle = sunGrad;
    sctx.fillRect(0, 0, sunR * 2, sunR * 2);

    // scanline slices: hairlines high on the disc, widening all the way down
    sctx.globalCompositeOperation = 'destination-out';
    sctx.fillStyle = '#000';
    let y = sunR - sunR * 0.86;
    let k = 0;
    while (y < sunR * 2) {
      const gapH = 1.2 + Math.pow(k, 1.5) * sunR * 0.0042;
      sctx.fillRect(0, y, sunR * 2, gapH);
      y += gapH + Math.max(3, sunR * 0.055);
      k++;
    }
    sctx.restore();

    // Composited normally, so the slices show the sky behind rather than a hole.
    g.drawImage(sun, cx - sunR, cyc - sunR, sunR * 2, sunR * 2);

    // --- ground: painted after the sun so it clips the sun's foot
    const gg = g.createLinearGradient(0, horizonY, 0, cssH);
    gg.addColorStop(0, GROUND_FAR);
    gg.addColorStop(0.35, '#12012099');
    gg.addColorStop(1, GROUND_NEAR);
    g.fillStyle = '#05010c';
    g.fillRect(0, horizonY, cssW, cssH - horizonY);
    g.fillStyle = gg;
    g.fillRect(0, horizonY, cssW, cssH - horizonY);

    // --- horizon burn line
    const hb = g.createLinearGradient(0, horizonY - 10, 0, horizonY + 10);
    hb.addColorStop(0, rgba(255, 77, 125, 0));
    hb.addColorStop(0.5, rgba(255, 190, 220, 0.85));
    hb.addColorStop(1, rgba(255, 47, 160, 0));
    g.fillStyle = hb;
    g.fillRect(0, horizonY - 10, cssW, 20);

    // --- CRT vignette, baked in: it is static, and evaluating a full-canvas
    // radial gradient every frame cost more than everything the worm does.
    const v = g.createRadialGradient(
      cssW / 2,
      cssH * 0.5,
      Math.min(cssW, cssH) * 0.35,
      cssW / 2,
      cssH * 0.5,
      Math.max(cssW, cssH) * 0.78
    );
    v.addColorStop(0, 'rgba(0,0,0,0)');
    v.addColorStop(1, 'rgba(0,0,0,0.55)');
    g.fillStyle = v;
    g.fillRect(0, 0, cssW, cssH);
  }

  /* ---------------------------------------------- cached layer: play field */

  function buildStage() {
    const w = Math.max(1, Math.round(cssW * dpr));
    const h = Math.max(1, Math.round(cssH * dpr));
    if (!stage) stage = makeSurface(w, h);
    stage.width = w;
    stage.height = h;
    const g = stage.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, cssW, cssH);
    stageBox = null;
    if (!level || !statics) return;
    paintPanel(g);
    paintBlocks(g);

    // The layer is canvas-sized so its coordinates match the main context, but
    // only the panel plus its glow spill is worth compositing each frame.
    const m = Math.max(36, cell * 0.9);
    const x0 = Math.max(0, Math.floor(panel.x - m));
    const y0 = Math.max(0, Math.floor(panel.y - m));
    const x1 = Math.min(cssW, Math.ceil(panel.x + panel.w + m));
    const y1 = Math.min(cssH, Math.ceil(panel.y + panel.h + m));
    stageBox = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  }

  function paintPanel(g) {
    const { x, y, w, h, r } = panel;

    // Contrast floor for the puzzle: the backdrop must never eat the grid.
    g.save();
    g.shadowColor = rgba(255, 47, 160, 0.55);
    g.shadowBlur = 26;
    roundRectPath(g, x, y, w, h, r);
    g.fillStyle = rgba(6, 2, 18, 0.86);
    g.fill();
    g.restore();

    roundRectPath(g, x, y, w, h, r);
    const inner = g.createLinearGradient(0, y, 0, y + h);
    inner.addColorStop(0, rgba(90, 20, 120, 0.35));
    inner.addColorStop(0.5, rgba(20, 4, 40, 0.1));
    inner.addColorStop(1, rgba(10, 2, 24, 0.45));
    g.fillStyle = inner;
    g.fill();

    // Faint cell lattice — orientation without noise.
    g.save();
    g.beginPath();
    g.rect(boardX, boardY, boardW, boardH);
    g.clip();
    g.strokeStyle = rgba(120, 190, 255, 0.06);
    g.lineWidth = 1;
    g.beginPath();
    for (let gx = 0; gx <= level.w; gx++) {
      const lx = Math.round(px(gx)) + 0.5;
      g.moveTo(lx, boardY);
      g.lineTo(lx, boardY + boardH);
    }
    for (let gy = 0; gy <= level.h; gy++) {
      const ly = Math.round(py(gy)) + 0.5;
      g.moveTo(boardX, ly);
      g.lineTo(boardX + boardW, ly);
    }
    g.stroke();

    // A pip in the middle of every free cell: cheap, and it makes distances
    // countable at a glance, which is the whole game.
    g.fillStyle = rgba(150, 220, 255, 0.13);
    g.beginPath();
    const pip = Math.max(1, cell * 0.045);
    for (const e of statics.empties) {
      g.rect(px(e.x) + cell / 2 - pip / 2, py(e.y) + cell / 2 - pip / 2, pip, pip);
    }
    g.fill();
    g.restore();

    // Frame.
    roundRectPath(g, x, y, w, h, r);
    g.strokeStyle = rgba(255, 47, 160, 0.5);
    g.lineWidth = 1.5;
    g.stroke();
  }

  /* ---------------------------------------------------------------- blocks */

  function paintBlocks(g) {
    const blocks = statics.blocks;
    if (!blocks.length) return;
    const lip = Math.max(2, Math.round(cell * 0.11));

    // Per-row gradients: the slab shading depends only on the row's y.
    const slabGrad = [];
    const litGrad = [];
    const underGrad = [];
    for (let y = 0; y < level.h; y++) {
      const top = py(y);

      const s = g.createLinearGradient(0, top, 0, top + cell);
      s.addColorStop(0, '#454b68');
      s.addColorStop(0.12, '#2d3149');
      s.addColorStop(0.55, '#171a29');
      s.addColorStop(1, '#20243a');
      slabGrad.push(s);

      const l = g.createLinearGradient(0, top, 0, top + cell * 0.62);
      l.addColorStop(0, rgba(255, 60, 170, 0.5));
      l.addColorStop(0.35, rgba(255, 47, 160, 0.14));
      l.addColorStop(1, rgba(255, 47, 160, 0));
      litGrad.push(l);

      const u = g.createLinearGradient(0, top + cell, 0, top + cell * 0.45);
      u.addColorStop(0, rgba(62, 243, 255, 0.34));
      u.addColorStop(1, rgba(62, 243, 255, 0));
      underGrad.push(u);
    }

    // 1. chrome slabs.
    for (const b of blocks) {
      g.fillStyle = slabGrad[b.y];
      g.fillRect(px(b.x), py(b.y), cell, cell);
    }

    // 2. lit top faces fading into the slab.
    for (const b of blocks) {
      if (!b.top) continue;
      g.fillStyle = litGrad[b.y];
      g.fillRect(px(b.x), py(b.y), cell, cell * 0.62);
    }

    // 3. cyan wash rising off the underside.
    for (const b of blocks) {
      if (!b.bottom) continue;
      g.fillStyle = underGrad[b.y];
      g.fillRect(px(b.x), py(b.y) + cell * 0.45, cell, cell * 0.55);
    }

    // 4. side definition, so a stack keeps a readable silhouette.
    g.fillStyle = rgba(255, 47, 160, 0.16);
    for (const b of blocks) {
      if (b.left) g.fillRect(px(b.x), py(b.y), 1.5, cell);
      if (b.right) g.fillRect(px(b.x) + cell - 1.5, py(b.y), 1.5, cell);
    }

    // 5. hot pink lit edge — ONE shadowed fill for every exposed top.
    g.save();
    g.shadowColor = PINK;
    g.shadowBlur = Math.max(8, cell * 0.5);
    g.fillStyle = '#ff8ccf';
    g.beginPath();
    for (const b of blocks) {
      if (!b.top) continue;
      g.rect(px(b.x), py(b.y), cell, lip);
    }
    g.fill();
    g.restore();

    // brighter hairline on top of the lip, no glow
    g.fillStyle = rgba(255, 226, 245, 0.95);
    for (const b of blocks) {
      if (!b.top) continue;
      g.fillRect(px(b.x), py(b.y), cell, Math.max(1, lip * 0.35));
    }

    // 6. cyan underglow — ONE shadowed fill for every exposed bottom.
    g.save();
    g.shadowColor = CYAN;
    g.shadowBlur = Math.max(6, cell * 0.38);
    g.fillStyle = rgba(140, 250, 255, 0.9);
    g.beginPath();
    const uh = Math.max(1.5, cell * 0.05);
    for (const b of blocks) {
      if (!b.bottom) continue;
      g.rect(px(b.x), py(b.y) + cell - uh, cell, uh);
    }
    g.fill();
    g.restore();
  }

  /* ------------------------------------------------------ animated backdrop */

  /** Perspective floor: the only moving part of the backdrop. */
  function drawFloor(time) {
    const vpX = cssW * 0.5;
    const depth = cssH - horizonY;
    if (depth <= 2) return;

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, horizonY, cssW, depth);
    ctx.clip();
    ctx.lineWidth = 1;

    // Converging rails.
    const rails = 13;
    const spread = cssW * 1.5;
    ctx.strokeStyle = rgba(255, 47, 160, 0.34);
    ctx.beginPath();
    for (let i = -rails; i <= rails; i++) {
      const bx = vpX + (i / rails) * spread;
      ctx.moveTo(vpX, horizonY);
      ctx.lineTo(bx, cssH);
    }
    ctx.stroke();

    // Receding rungs, flowing toward the viewer.
    const f = (((time * 0.00022) % 1) + 1) % 1;
    ctx.strokeStyle = rgba(62, 243, 255, 0.4);
    ctx.beginPath();
    for (let k = 1; k <= 16; k++) {
      const d = k + 1 - f;
      const y = horizonY + depth / d;
      if (y > cssH || y < horizonY) continue;
      ctx.moveTo(0, y);
      ctx.lineTo(cssW, y);
    }
    ctx.stroke();

    // Haze so the rails dissolve into the horizon instead of stabbing it.
    if (!hazeGrad) {
      hazeGrad = ctx.createLinearGradient(0, horizonY, 0, horizonY + depth * 0.34);
      hazeGrad.addColorStop(0, rgba(40, 2, 60, 0.95));
      hazeGrad.addColorStop(1, rgba(40, 2, 60, 0));
    }
    ctx.fillStyle = hazeGrad;
    ctx.fillRect(0, horizonY, cssW, depth * 0.34);
    ctx.restore();
  }

  /** The one live part of the panel: a breathing cyan inlay. */
  function drawPanelPulse(time) {
    const { x, y, w, h, r } = panel;
    roundRectPath(ctx, x + 3, y + 3, w - 6, h - 6, Math.max(3, r - 3));
    ctx.strokeStyle = rgba(62, 243, 255, 0.14 + 0.05 * Math.sin(time * 0.0016));
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  /* ---------------------------------------------------------------- spikes */

  const SPIKE_ANGLE = { up: 0, right: Math.PI / 2, down: Math.PI, left: -Math.PI / 2 };

  /** Trace one spike cell's teeth into the current path, points-up then rotated. */
  function spikeTeeth(s, inset) {
    const cx = px(s.x) + cell / 2;
    const cy = py(s.y) + cell / 2;
    const a = SPIKE_ANGLE[s.facing] ?? 0;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(a);
    const half = cell / 2;
    const base = half - inset * 0.6;
    const tip = -half + inset;
    const teeth = 3;
    const width = cell - inset * 1.2;
    const wTooth = width / teeth;
    const left = -width / 2;
    ctx.beginPath();
    for (let i = 0; i < teeth; i++) {
      const x0 = left + i * wTooth;
      ctx.moveTo(x0, base);
      ctx.lineTo(x0 + wTooth / 2, tip);
      ctx.lineTo(x0 + wTooth, base);
      ctx.closePath();
    }
    return { restore: () => ctx.restore(), base, tip, left, width };
  }

  function drawSpikes(time) {
    const spikes = statics.spikes;
    if (!spikes.length) return;
    const inset = cell * 0.12;
    const pulse = 0.55 + 0.45 * (0.5 + 0.5 * Math.sin(time * 0.004));

    // Danger glow: one shadow style for the whole pass.
    ctx.save();
    ctx.shadowColor = CRIMSON;
    ctx.shadowBlur = Math.max(8, cell * 0.45);
    ctx.fillStyle = rgba(255, 40, 70, 0.5 + 0.25 * pulse);
    for (const s of spikes) {
      const h = spikeTeeth(s, inset);
      ctx.fill();
      h.restore();
    }
    ctx.restore();

    // Chrome teeth.
    for (const s of spikes) {
      const h = spikeTeeth(s, inset);
      // Built AFTER spikeTeeth applies its translate/rotate. Canvas resolves
      // gradient coordinates through the CTM at paint time, so a gradient
      // expressed in board coordinates lands a whole cell-centre away from the
      // teeth and every spike fills with the clamped first stop — flat white.
      const g = ctx.createLinearGradient(0, h.tip, 0, h.base);
      g.addColorStop(0, '#ffffff');
      g.addColorStop(0.45, '#cfe6f5');
      g.addColorStop(1, '#6d7f96');
      ctx.fillStyle = g;
      ctx.fill();
      ctx.strokeStyle = rgba(255, 60, 90, 0.9);
      ctx.lineWidth = 1;
      ctx.stroke();
      // Mounting plate along the face the teeth grow out of.
      ctx.fillStyle = rgba(255, 40, 70, 0.85);
      ctx.fillRect(h.left, h.base - Math.max(1.5, cell * 0.06), h.width, Math.max(1.5, cell * 0.06));
      h.restore();
    }
  }

  /* ---------------------------------------------------------------- apples */

  function drawApples(state, time) {
    const list = [];
    for (const a of level.apples) {
      if (hasApple(level, state, a.x, a.y)) list.push(a);
    }
    if (!list.length) return;

    const beat = 0.5 + 0.5 * Math.sin(time * 0.0032);
    const r = cell * (0.28 + 0.022 * beat);

    // One shadowed pass for every apple's bloom.
    ctx.save();
    ctx.shadowColor = CRIMSON;
    ctx.shadowBlur = Math.max(10, cell * (0.5 + 0.2 * beat));
    ctx.fillStyle = rgba(255, 30, 70, 0.85);
    ctx.beginPath();
    for (const a of list) {
      const cx = px(a.x) + cell / 2;
      const cy = py(a.y) + cell / 2;
      ctx.moveTo(cx + r, cy);
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
    }
    ctx.fill();
    ctx.restore();

    for (const a of list) {
      const cx = px(a.x) + cell / 2;
      const cy = py(a.y) + cell / 2;
      const g = ctx.createRadialGradient(cx - r * 0.22, cy - r * 0.26, r * 0.05, cx, cy, r);
      g.addColorStop(0, '#fffdf2');
      g.addColorStop(0.28, '#ffd0a8');
      g.addColorStop(0.6, '#ff3550');
      g.addColorStop(1, '#980426');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();

      // chromatic fringe
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = 0.35;
      const o = Math.max(0.6, cell * 0.035);
      ctx.fillStyle = '#ff0033';
      ctx.beginPath();
      ctx.arc(cx - o, cy, r * 0.62, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#00d5ff';
      ctx.beginPath();
      ctx.arc(cx + o, cy, r * 0.62, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      // stem
      ctx.strokeStyle = rgba(255, 190, 225, 0.5);
      ctx.lineWidth = Math.max(1, cell * 0.04);
      ctx.beginPath();
      ctx.moveTo(cx, cy - r * 0.9);
      ctx.quadraticCurveTo(cx + r * 0.1, cy - r * 1.1, cx + r * 0.26, cy - r * 1.12);
      ctx.stroke();
    }
  }

  /* ---------------------------------------------------------------- portal */

  function drawPortal(state, time) {
    const live = state.apples === 0;
    const p = statics.portalCell;
    const cx = px(p.x) + cell / 2;
    const cy = py(p.y) + cell / 2;
    const R = cell * 0.42;

    // Well.
    const well = ctx.createRadialGradient(cx, cy, R * 0.05, cx, cy, R);
    well.addColorStop(0, live ? '#2a0033' : '#0b0410');
    well.addColorStop(0.7, '#0a0210');
    well.addColorStop(1, '#04000a');
    ctx.fillStyle = well;
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.fill();

    if (!live) {
      // LOCKED: it is the goal, so it has to be FINDABLE — but cold, static and
      // obviously switched off. The read is "unpowered hardware", not "faint
      // version of the live thing": violet instead of magenta, a hard unbroken
      // rim instead of a bloom, and a stutter rather than a pulse.
      const stutter = Math.max(0, Math.sin(time * 0.0011) * Math.sin(time * 0.0043));
      const rot = time * 0.00016;

      const halo = ctx.createRadialGradient(cx, cy, R * 0.6, cx, cy, R * 1.6);
      halo.addColorStop(0, rgba(130, 70, 190, 0.2));
      halo.addColorStop(1, rgba(90, 20, 140, 0));
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(cx, cy, R * 1.6, 0, Math.PI * 2);
      ctx.fill();

      // Solid rim: one shadowed stroke, enough to read at a 24px cell.
      ctx.save();
      ctx.shadowColor = rgba(170, 110, 235, 0.9);
      ctx.shadowBlur = Math.max(4, cell * 0.18);
      ctx.strokeStyle = rgba(186, 148, 232, 0.82);
      ctx.lineWidth = Math.max(1.4, cell * 0.06);
      ctx.beginPath();
      ctx.arc(cx, cy, R * 0.95, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

      // Inner arcs, creeping round at ~1/17 the live speed.
      ctx.strokeStyle = rgba(178, 126, 214, 0.4 + 0.22 * stutter);
      ctx.lineWidth = Math.max(1, cell * 0.05);
      for (let i = 0; i < 3; i++) {
        const s = rot + (i * Math.PI * 2) / 3;
        ctx.beginPath();
        ctx.arc(cx, cy, R * 0.72, s, s + 0.85);
        ctx.stroke();
      }

      // Dead core.
      ctx.fillStyle = rgba(170, 110, 210, 0.42 + 0.14 * stutter);
      ctx.beginPath();
      ctx.arc(cx, cy, R * 0.14, 0, Math.PI * 2);
      ctx.fill();
      return;
    }

    // LIVE: blazing and fast.
    const spin = time * 0.0028;
    const pulse = 0.5 + 0.5 * Math.sin(time * 0.006);

    const bloom = ctx.createRadialGradient(cx, cy, R * 0.2, cx, cy, R * (2.1 + 0.25 * pulse));
    bloom.addColorStop(0, rgba(255, 90, 210, 0.5));
    bloom.addColorStop(0.45, rgba(220, 40, 180, 0.18));
    bloom.addColorStop(1, rgba(160, 0, 140, 0));
    ctx.fillStyle = bloom;
    ctx.beginPath();
    ctx.arc(cx, cy, R * 2.4, 0, Math.PI * 2);
    ctx.fill();

    ctx.save();
    ctx.shadowColor = PINK;
    ctx.shadowBlur = Math.max(10, cell * 0.55);
    ctx.strokeStyle = '#ff6ec7';
    ctx.lineCap = 'round';
    for (let ring = 0; ring < 2; ring++) {
      const rr = R * (ring ? 0.62 : 0.86);
      const dir = ring ? -1.6 : 1;
      ctx.lineWidth = Math.max(1.5, cell * (ring ? 0.055 : 0.075));
      ctx.beginPath();
      for (let i = 0; i < 3; i++) {
        const s = spin * dir + (i * Math.PI * 2) / 3;
        ctx.moveTo(cx + rr * Math.cos(s), cy + rr * Math.sin(s));
        ctx.arc(cx, cy, rr, s, s + 1.25);
      }
      ctx.stroke();
    }
    ctx.restore();

    // Expanding ripple.
    const ripple = (((time * 0.0011) % 1) + 1) % 1;
    ctx.strokeStyle = rgba(255, 130, 220, 0.5 * (1 - ripple));
    ctx.lineWidth = Math.max(1, cell * 0.045);
    ctx.beginPath();
    ctx.arc(cx, cy, R * (0.9 + ripple * 1.1), 0, Math.PI * 2);
    ctx.stroke();

    // Core.
    const core = ctx.createRadialGradient(cx, cy, 0, cx, cy, R * (0.36 + 0.06 * pulse));
    core.addColorStop(0, '#ffffff');
    core.addColorStop(0.45, '#ffb9ec');
    core.addColorStop(1, rgba(255, 47, 160, 0));
    ctx.fillStyle = core;
    ctx.beginPath();
    ctx.arc(cx, cy, R * (0.42 + 0.06 * pulse), 0, Math.PI * 2);
    ctx.fill();

    // chromatic fringe on the brightest thing on screen
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = 0.4;
    const o = Math.max(0.8, cell * 0.045);
    ctx.strokeStyle = '#ff0044';
    ctx.lineWidth = Math.max(1, cell * 0.05);
    ctx.beginPath();
    ctx.arc(cx - o, cy, R * 0.86, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = '#00e0ff';
    ctx.beginPath();
    ctx.arc(cx + o, cy, R * 0.86, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  /* ------------------------------------------------------------------ worm */

  /**
   * Interpolated worm centres in canvas pixels.
   *
   * Segment i of the new state occupies where segment i-1 of the old state was,
   * so easing segment i from prev[i] is exactly the tube sliding forward. When
   * the worm grew, the extra tail index clamps onto the old tail and therefore
   * stands still, which is correct. Coincident points (the duplicated tail after
   * eating mid-fall) collapse to one so the tube never shows a seam.
   */
  function wormPoints(state, view) {
    const prev = view && view.prev;
    const t = prev && Number.isFinite(view.t) ? clamp01(view.t) : 1;
    const pts = [];
    for (let i = 0; i < state.worm.length; i++) {
      const seg = state.worm[i];
      let x = seg[0];
      let y = seg[1];
      if (prev && prev.worm.length && t < 1) {
        const from = prev.worm[Math.min(i, prev.worm.length - 1)];
        x = from[0] + (x - from[0]) * t;
        y = from[1] + (y - from[1]) * t;
      }
      const p = [px(x) + cell / 2, py(y) + cell / 2];
      const last = pts[pts.length - 1];
      if (last && Math.abs(last[0] - p[0]) < 0.02 && Math.abs(last[1] - p[1]) < 0.02) continue;
      pts.push(p);
    }
    return pts;
  }

  function mixRGB(a, b, t) {
    const k = clamp01(t);
    return [
      Math.round(lerp(a[0], b[0], k)),
      Math.round(lerp(a[1], b[1], k)),
      Math.round(lerp(a[2], b[2], k)),
    ];
  }

  function drawWorm(state, view) {
    const pts = wormPoints(state, view);
    const n = pts.length;
    const dead = state.status === 'dead';
    const flicker = dead ? 0.55 + 0.45 * Math.abs(Math.sin(view.time * 0.012)) : 1;

    const bodyW = cell * 0.62;
    const coreW = cell * 0.24;

    const head = [255, 255, 255];
    const hot = dead ? [255, 90, 90] : [214, 255, 130];
    const mid = dead ? [200, 40, 60] : [140, 240, 60];
    const tail = dead ? [104, 20, 36] : [48, 158, 78];

    // Colour of the tube at 0 (head) .. 1 (tail).
    const bodyAt = (u) => (u < 0.5 ? mixRGB(hot, mid, u * 2) : mixRGB(mid, tail, (u - 0.5) * 2));
    const bodyAlpha = (u) => (0.95 - u * 0.22) * flicker;
    const coreAt = (u) => mixRGB(head, hot, Math.min(1, u * 1.6));
    const coreAlpha = (u) => Math.max(0, 0.9 - u * 1.15) * flicker;

    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    if (n === 1) {
      ctx.save();
      ctx.shadowColor = dead ? CRIMSON : LIME;
      ctx.shadowBlur = cell * 0.8;
      ctx.fillStyle = `rgb(${hot[0]},${hot[1]},${hot[2]})`;
      ctx.beginPath();
      ctx.arc(pts[0][0], pts[0][1], bodyW / 2, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      return;
    }

    // 1. bloom — a single shadowed stroke of the whole tube.
    ctx.save();
    ctx.shadowColor = dead ? CRIMSON : LIME;
    ctx.shadowBlur = cell * (dead ? 0.5 : 0.85) * flicker;
    ctx.strokeStyle = dead ? rgba(255, 60, 80, 0.35) : rgba(150, 255, 70, 0.32);
    ctx.lineWidth = bodyW * 0.92;
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < n; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    ctx.stroke();
    ctx.restore();

    // 2 & 3. body then inner filament. Each link is stroked with a gradient
    // between its two ends, so the falloff toward the tail is continuous rather
    // than a staircase of per-segment colours.
    const span = Math.max(1, n - 1);
    for (const pass of [0, 1]) {
      const at = pass === 0 ? bodyAt : coreAt;
      const alphaAt = pass === 0 ? bodyAlpha : coreAlpha;
      const width = pass === 0 ? bodyW : coreW;
      const taper = pass === 0 ? 0.22 : 0.4;
      for (let i = 0; i < n - 1; i++) {
        const u0 = i / span;
        const u1 = (i + 1) / span;
        if (alphaAt(u0) <= 0.02 && alphaAt(u1) <= 0.02) continue;
        const a = pts[i];
        const b = pts[i + 1];
        const g = ctx.createLinearGradient(a[0], a[1], b[0], b[1]);
        const c0 = at(u0);
        const c1 = at(u1);
        g.addColorStop(0, `rgba(${c0[0]},${c0[1]},${c0[2]},${alphaAt(u0)})`);
        g.addColorStop(1, `rgba(${c1[0]},${c1[1]},${c1[2]},${alphaAt(u1)})`);
        ctx.strokeStyle = g;
        ctx.lineWidth = width * (1 - ((u0 + u1) / 2) * taper);
        ctx.beginPath();
        ctx.moveTo(a[0], a[1]);
        ctx.lineTo(b[0], b[1]);
        ctx.stroke();
      }
    }

    // 4. head.
    const [hx, hy] = pts[0];
    const hr = bodyW * 0.56;
    ctx.save();
    ctx.shadowColor = dead ? CRIMSON : LIME;
    ctx.shadowBlur = cell * 0.6 * flicker;
    const hg = ctx.createRadialGradient(hx, hy - hr * 0.2, hr * 0.05, hx, hy, hr);
    hg.addColorStop(0, dead ? '#ffdede' : '#ffffff');
    hg.addColorStop(0.45, dead ? '#ff6b6b' : '#e6ffb0');
    hg.addColorStop(1, dead ? '#8e0e24' : '#63d43a');
    ctx.fillStyle = hg;
    ctx.beginPath();
    ctx.arc(hx, hy, hr, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // chromatic fringe on the head
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = 0.32 * flicker;
    const o = Math.max(0.8, cell * 0.04);
    ctx.fillStyle = '#ff0044';
    ctx.beginPath();
    ctx.arc(hx - o, hy, hr * 0.72, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#00e5ff';
    ctx.beginPath();
    ctx.arc(hx + o, hy, hr * 0.72, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // eyes, aimed along the direction of travel — cheap, but it reads instantly
    let dx = pts[0][0] - pts[1][0];
    let dy = pts[0][1] - pts[1][1];
    const len = Math.hypot(dx, dy) || 1;
    dx /= len;
    dy /= len;
    const ex = -dy;
    const ey = dx;
    const eo = hr * 0.42;
    const er = Math.max(1, hr * 0.19);
    ctx.fillStyle = dead ? 'rgba(60,0,10,0.9)' : 'rgba(12,30,6,0.88)';
    for (const s of [-1, 1]) {
      ctx.beginPath();
      ctx.arc(
        hx + dx * hr * 0.28 + ex * eo * s,
        hy + dy * hr * 0.28 + ey * eo * s,
        er,
        0,
        Math.PI * 2
      );
      ctx.fill();
    }
  }

  /* -------------------------------------------------------------- overlays */

  function drawStatusWash(state, view) {
    // A stateless flourish: the renderer is never told "how long ago" something
    // happened, only how far through the current transition it is, so anything
    // one-shot has to CULMINATE at t=1 rather than decay from it.
    const arriving = view.prev && Number.isFinite(view.t) ? clamp01(view.t) : 0;

    if (state.status === 'dead') {
      const a = 0.14 + 0.07 * Math.abs(Math.sin(view.time * 0.005));
      ctx.fillStyle = rgba(160, 0, 34, a);
      ctx.fillRect(0, 0, cssW, cssH);
    } else if (state.status === 'win') {
      const cx = px(statics.portalCell.x) + cell / 2;
      const cy = py(statics.portalCell.y) + cell / 2;
      ctx.fillStyle = rgba(190, 40, 170, 0.13);
      ctx.fillRect(0, 0, cssW, cssH);

      const rad = cell * 6;
      const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, rad);
      g.addColorStop(0, rgba(255, 130, 225, 0.34 + 0.1 * Math.sin(view.time * 0.004)));
      g.addColorStop(0.45, rgba(210, 50, 190, 0.12));
      g.addColorStop(1, rgba(120, 0, 110, 0));
      ctx.fillStyle = g;
      ctx.fillRect(cx - rad, cy - rad, rad * 2, rad * 2);

      if (arriving > 0 && arriving < 1) {
        // The portal snapping shut around the worm: a ring collapsing onto it,
        // brightest at the instant of arrival.
        ctx.strokeStyle = rgba(255, 200, 245, 0.9 * arriving);
        ctx.lineWidth = Math.max(2, cell * 0.14 * arriving);
        ctx.beginPath();
        ctx.arc(cx, cy, cell * (0.42 + (1 - arriving) * 3.4), 0, Math.PI * 2);
        ctx.stroke();
      }
    }
  }

  /* ------------------------------------------------------------------ draw */

  function draw(state, view) {
    const v = view || { time: 0, prev: null, t: 1 };
    const time = v.time || 0;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';

    // Clear first so a frame never composites onto its predecessor. The sky
    // layer is opaque, so this is belt-and-braces — but `draw` is documented as
    // a pure function of (state, view) and this is what makes that true.
    ctx.clearRect(0, 0, cssW, cssH);
    if (sky) ctx.drawImage(sky, 0, 0, cssW, cssH);
    drawFloor(time);

    if (!level || !statics) return;

    if (stage && stageBox) {
      const b = stageBox;
      ctx.drawImage(stage, b.x * dpr, b.y * dpr, b.w * dpr, b.h * dpr, b.x, b.y, b.w, b.h);
    }

    // The worm glides from `prev` to `state`, so anything it interacts with on
    // the way must stay in its pre-move condition until the glide lands.
    // Otherwise an eaten apple pops out of existence the instant the key is
    // pressed, and the portal lights up before the last apple is swallowed.
    const settled = v.prev && v.t < 1 ? v.prev : state;

    drawPanelPulse(time);
    drawSpikes(time);
    drawPortal(settled, time);
    drawApples(settled, time);
    drawWorm(state, v);
    drawStatusWash(state, v);
  }

  return { setLevel, resize, draw };
}
