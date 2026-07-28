/**
 * PLACEHOLDER RENDERER — flat rectangles, correct contract.
 *
 * Exists so the game shell can be built and played while the real neon
 * renderer is designed. Replaced wholesale; do not build on its internals.
 *
 * Contract (stable — other modules are written against it):
 *   createRenderer(canvas) -> { setLevel(level), resize(), draw(state, view) }
 *   view = { time, prev, t }  — ms since load, previous state or null, and a
 *   0..1 easing factor from `prev` to `state` for interpolating the worm.
 */

import { BLOCK, PORTAL, SPIKE, cellAt, hasApple } from './rules.js';

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d');
  let level = null;
  let cell = 32;
  let originX = 0;
  let originY = 0;

  function setLevel(next) {
    level = next;
    resize();
  }

  function resize() {
    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    canvas.width = Math.max(1, Math.round(rect.width * dpr));
    canvas.height = Math.max(1, Math.round(rect.height * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (!level) return;
    cell = Math.floor(Math.min(rect.width / level.w, rect.height / level.h));
    originX = Math.round((rect.width - cell * level.w) / 2);
    originY = Math.round((rect.height - cell * level.h) / 2);
  }

  /** Interpolated worm positions, so movement glides instead of snapping. */
  function wormPoints(state, view) {
    const prev = view.prev;
    const t = prev ? Math.min(1, Math.max(0, view.t)) : 1;
    return state.worm.map((seg, i) => {
      const from = prev && prev.worm[Math.min(i, prev.worm.length - 1)];
      if (!from || t >= 1) return seg;
      return [from[0] + (seg[0] - from[0]) * t, from[1] + (seg[1] - from[1]) * t];
    });
  }

  function draw(state, view) {
    const rect = canvas.getBoundingClientRect();
    ctx.clearRect(0, 0, rect.width, rect.height);
    if (!level) return;

    const px = (gx) => originX + gx * cell;
    const py = (gy) => originY + gy * cell;

    ctx.fillStyle = '#0b0b16';
    ctx.fillRect(0, 0, rect.width, rect.height);

    for (let y = 0; y < level.h; y++) {
      for (let x = 0; x < level.w; x++) {
        const kind = cellAt(level, x, y);
        if (kind === BLOCK) {
          ctx.fillStyle = '#4a3524';
          ctx.fillRect(px(x), py(y), cell, cell);
        } else if (kind === SPIKE) {
          ctx.fillStyle = '#c0c8d0';
          ctx.fillRect(px(x) + cell * 0.25, py(y) + cell * 0.25, cell * 0.5, cell * 0.5);
        } else if (kind === PORTAL) {
          ctx.fillStyle = state.apples === 0 ? '#e070ff' : '#403050';
          ctx.beginPath();
          ctx.arc(px(x) + cell / 2, py(y) + cell / 2, cell * 0.35, 0, Math.PI * 2);
          ctx.fill();
        }
        if (hasApple(level, state, x, y)) {
          ctx.fillStyle = '#e0483c';
          ctx.beginPath();
          ctx.arc(px(x) + cell / 2, py(y) + cell / 2, cell * 0.3, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    const points = wormPoints(state, view);
    points.forEach(([x, y], i) => {
      ctx.fillStyle = i === 0 ? '#9dff4f' : '#4caf50';
      ctx.fillRect(px(x) + 2, py(y) + 2, cell - 4, cell - 4);
    });
  }

  return { setLevel, resize, draw };
}
