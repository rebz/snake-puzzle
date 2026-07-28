/**
 * Pure rules engine for Snake Puzzle.
 *
 * Imports nothing. Touches no browser API. The identical module runs in the
 * browser and under Node inside the solver, which is what makes level
 * verification meaningful: the solver proves solvability of the same state
 * machine the player plays.
 *
 * Every exported function is pure. States are never mutated, so the undo stack
 * is just an array of previous states.
 *
 * See docs/superpowers/specs/2026-07-27-snake-puzzle-design.md section 2.
 */

export const EMPTY = 0;
export const BLOCK = 1;
export const SPIKE = 2;
export const PORTAL = 3;

export const UP = 'up';
export const DOWN = 'down';
export const LEFT = 'left';
export const RIGHT = 'right';

/** Move directions, in a stable order so solver output is deterministic. */
export const DIRECTIONS = [UP, DOWN, LEFT, RIGHT];

const DELTA = {
  [UP]: [0, -1],
  [DOWN]: [0, 1],
  [LEFT]: [-1, 0],
  [RIGHT]: [1, 0],
};

/** Which way a spike's points face. Rendering only — all spikes behave alike. */
const SPIKE_FACING = { '^': UP, v: DOWN, '<': LEFT, '>': RIGHT };

const MAX_APPLES = 30; // apples live in a bitmask, so stay inside a safe int

/**
 * Parse a level definition into immutable static data.
 *
 * @param {{id: string, name?: string, tier?: string, grid: string[]}} def
 * @returns {object} level
 * @throws if the grid is structurally invalid — loudly, rather than rendering
 *         something broken.
 */
export function parseLevel(def) {
  const where = `level ${def.id ?? '?'}`;
  const grid = def.grid;
  if (!Array.isArray(grid) || grid.length === 0) {
    throw new Error(`${where}: grid must be a non-empty array of strings`);
  }

  const h = grid.length;
  const w = grid[0].length;
  for (let y = 0; y < h; y++) {
    if (typeof grid[y] !== 'string' || grid[y].length !== w) {
      throw new Error(`${where}: row ${y} is ${grid[y]?.length} wide, expected ${w}`);
    }
  }

  const cells = new Uint8Array(w * h);
  const facing = new Array(w * h).fill(null);
  const apples = [];
  const wormByDigit = new Map();
  let portal = null;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const ch = grid[y][x];
      const i = y * w + x;
      if (ch === '.' || ch === ' ') {
        cells[i] = EMPTY;
      } else if (ch === '#') {
        cells[i] = BLOCK;
      } else if (ch in SPIKE_FACING) {
        cells[i] = SPIKE;
        facing[i] = SPIKE_FACING[ch];
      } else if (ch === 'O') {
        if (portal) throw new Error(`${where}: more than one portal`);
        cells[i] = PORTAL;
        portal = { x, y };
      } else if (ch === 'A') {
        cells[i] = EMPTY;
        apples.push({ x, y });
      } else if (ch >= '1' && ch <= '9') {
        const d = Number(ch);
        if (wormByDigit.has(d)) throw new Error(`${where}: duplicate worm segment '${ch}'`);
        wormByDigit.set(d, { x, y });
        cells[i] = EMPTY;
      } else {
        throw new Error(`${where}: unknown glyph '${ch}' at (${x},${y})`);
      }
    }
  }

  if (!portal) throw new Error(`${where}: no portal`);
  if (apples.length > MAX_APPLES) {
    throw new Error(`${where}: ${apples.length} apples exceeds the ${MAX_APPLES} the bitmask allows`);
  }

  // Worm digits must run 1..n with no gaps, forming a contiguous chain.
  const worm = [];
  for (let d = 1; d <= wormByDigit.size; d++) {
    const seg = wormByDigit.get(d);
    if (!seg) throw new Error(`${where}: worm segment '${d}' missing (segments must run 1..n)`);
    if (worm.length > 0) {
      const prev = worm[worm.length - 1];
      if (Math.abs(prev[0] - seg.x) + Math.abs(prev[1] - seg.y) !== 1) {
        throw new Error(`${where}: worm segments ${d - 1} and ${d} are not adjacent`);
      }
    }
    worm.push([seg.x, seg.y]);
  }
  if (worm.length < 2) throw new Error(`${where}: worm needs at least 2 segments`);

  // Row-major apple order keeps bitmask indices stable across runs.
  const appleIndex = new Map();
  apples.forEach((a, i) => appleIndex.set(a.y * w + a.x, i));

  return Object.freeze({
    id: def.id,
    name: def.name ?? def.id,
    tier: def.tier ?? null,
    w,
    h,
    cells,
    facing,
    portal,
    apples: Object.freeze(apples.map((a) => Object.freeze({ ...a }))),
    appleIndex,
    startWorm: Object.freeze(worm.map((s) => Object.freeze([...s]))),
  });
}

/** Static cell kind at a position; out-of-bounds reads as EMPTY. */
export function cellAt(level, x, y) {
  if (x < 0 || y < 0 || x >= level.w || y >= level.h) return EMPTY;
  return level.cells[y * level.w + x];
}

/** Spike facing for rendering, or null. */
export function spikeFacing(level, x, y) {
  if (x < 0 || y < 0 || x >= level.w || y >= level.h) return null;
  return level.facing[y * level.w + x];
}

/** Bitmask index of the apple at a position, or -1. */
export function appleIndexAt(level, x, y) {
  const i = level.appleIndex.get(y * level.w + x);
  return i === undefined ? -1 : i;
}

/** True if an apple is still present at this position in the given state. */
export function hasApple(level, state, x, y) {
  const i = appleIndexAt(level, x, y);
  return i >= 0 && (state.apples & (1 << i)) !== 0;
}

export function initialState(level) {
  return Object.freeze({
    worm: level.startWorm.map((s) => [s[0], s[1]]),
    apples: level.apples.length === 0 ? 0 : (1 << level.apples.length) - 1,
    status: 'playing',
    moves: 0,
    death: null,
  });
}

function occupiedBy(worm, x, y) {
  for (const s of worm) if (s[0] === x && s[1] === y) return true;
  return false;
}

/**
 * Apply one move.
 *
 * @returns {{state: object, status: string, events: object}} `status` is
 *   'illegal' for a rejected move, in which case `state` is the input state
 *   unchanged and no turn is consumed. `events` is presentation-only — the
 *   rules never read it back.
 */
export function step(level, state, dir) {
  const noEvents = { dir, ate: [], fell: 0, death: null, win: false };

  if (state.status !== 'playing') {
    return { state, status: state.status, events: noEvents };
  }
  const delta = DELTA[dir];
  if (!delta) throw new Error(`unknown direction '${dir}'`);

  const [hx, hy] = state.worm[0];
  const tx = hx + delta[0];
  const ty = hy + delta[1];

  // Rejected moves: off-grid, into a block, or into any own segment — the tail
  // included, even though it is about to be vacated.
  if (tx < 0 || ty < 0 || tx >= level.w || ty >= level.h) return illegal(state, dir);
  const kind = cellAt(level, tx, ty);
  if (kind === BLOCK) return illegal(state, dir);
  if (occupiedBy(state.worm, tx, ty)) return illegal(state, dir);

  const events = { dir, ate: [], fell: 0, death: null, win: false };

  if (kind === PORTAL && state.apples === 0) {
    events.win = true;
    const worm = [[tx, ty], ...state.worm.slice(0, -1)];
    return finish({ worm, apples: 0, status: 'win', moves: state.moves + 1, death: null }, events);
  }

  if (kind === SPIKE) {
    events.death = 'spike';
    const worm = [[tx, ty], ...state.worm.slice(0, -1)];
    return finish(
      { worm, apples: state.apples, status: 'dead', moves: state.moves + 1, death: 'spike' },
      events
    );
  }

  let apples = state.apples;
  let worm;
  const ai = appleIndexAt(level, tx, ty);
  if (ai >= 0 && (apples & (1 << ai)) !== 0) {
    apples &= ~(1 << ai);
    events.ate.push({ x: tx, y: ty });
    worm = [[tx, ty], ...state.worm]; // grow: the tail stays put
  } else {
    worm = [[tx, ty], ...state.worm.slice(0, -1)];
  }

  return finish(
    applyGravity(level, { worm, apples, status: 'playing', moves: state.moves + 1, death: null }, events),
    events
  );
}

function illegal(state, dir) {
  return { state, status: 'illegal', events: { dir, ate: [], fell: 0, death: null, win: false } };
}

function finish(state, events) {
  return { state: Object.freeze(state), status: state.status, events };
}

/**
 * Drop the worm to a fixed point. Support is strictly downward and only a BLOCK
 * ever provides it — not apples, spikes, the portal, or the worm's own body.
 */
function applyGravity(level, state, events) {
  let { worm, apples } = state;

  for (;;) {
    let supported = false;
    for (const s of worm) {
      if (cellAt(level, s[0], s[1] + 1) === BLOCK) {
        supported = true;
        break;
      }
    }
    if (supported) break;

    worm = worm.map((s) => [s[0], s[1] + 1]);
    events.fell += 1;

    // y strictly increases every iteration, so this always terminates.
    if (worm.every((s) => s[1] >= level.h)) {
      events.death = 'abyss';
      return { worm, apples, status: 'dead', moves: state.moves, death: 'abyss' };
    }

    if (worm.some((s) => cellAt(level, s[0], s[1]) === SPIKE)) {
      events.death = 'spike';
      return { worm, apples, status: 'dead', moves: state.moves, death: 'spike' };
    }

    const head = worm[0];
    const ai = appleIndexAt(level, head[0], head[1]);
    if (ai >= 0 && (apples & (1 << ai)) !== 0) {
      apples &= ~(1 << ai);
      events.ate.push({ x: head[0], y: head[1] });
      // Growth is uniformly "append a duplicate of the current tail". The
      // duplicate separates on the next move, when exactly one tail is popped.
      const tail = worm[worm.length - 1];
      worm = [...worm, [tail[0], tail[1]]];
    }

    if (apples === 0 && cellAt(level, head[0], head[1]) === PORTAL) {
      events.win = true;
      return { worm, apples, status: 'win', moves: state.moves, death: null };
    }
  }

  return { worm, apples, status: 'playing', moves: state.moves, death: null };
}

/** Canonical key for hashing states in the solver. */
export function stateKey(state) {
  let s = String(state.apples);
  for (const seg of state.worm) s += `|${seg[0]},${seg[1]}`;
  return s;
}

/** Directions that would not be rejected from this state. */
export function legalMoves(level, state) {
  if (state.status !== 'playing') return [];
  return DIRECTIONS.filter((d) => step(level, state, d).status !== 'illegal');
}
