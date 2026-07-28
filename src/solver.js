/**
 * Breadth-first solver over the rules engine.
 *
 * Runs the exact same `step()` the player drives, so a level it proves solvable
 * really is solvable in the shipped game. Used by tools/verify-levels.mjs.
 */

import { DIRECTIONS, initialState, stateKey, step } from './rules.js';

const DEFAULT_MAX_STATES = 400_000;

/**
 * Shortest move sequence that wins the level.
 *
 * @returns {string[] | null} directions, or null if unsolvable within the cap.
 */
export function solve(level, { maxStates = DEFAULT_MAX_STATES } = {}) {
  const start = initialState(level);
  if (start.status === 'win') return [];

  const startKey = stateKey(start);
  const cameFrom = new Map([[startKey, null]]);
  let frontier = [{ key: startKey, state: start }];
  let explored = 0;

  while (frontier.length > 0) {
    const next = [];
    for (const node of frontier) {
      explored += 1;
      if (explored > maxStates) return null;

      for (const dir of DIRECTIONS) {
        const result = step(level, node.state, dir);
        if (result.status === 'illegal' || result.status === 'dead') continue;

        const key = stateKey(result.state);
        if (cameFrom.has(key)) continue;
        cameFrom.set(key, { from: node.key, dir });

        if (result.status === 'win') return reconstruct(cameFrom, key);
        next.push({ key, state: result.state });
      }
    }
    frontier = next;
  }
  return null;
}

function reconstruct(cameFrom, endKey) {
  const path = [];
  let key = endKey;
  for (;;) {
    const edge = cameFrom.get(key);
    if (!edge) break;
    path.push(edge.dir);
    key = edge.from;
  }
  return path.reverse();
}

/**
 * Fuller picture of a level, for judging difficulty rather than just validity.
 *
 * `solvableFraction` is the share of reachable live states from which a win is
 * still possible. Near 1.0 means the level forgives almost any move order, so
 * it is easy; near 0 means nearly every move strands you. It is the single most
 * useful signal for whether a level is actually a puzzle.
 *
 * @returns {{solvable: boolean, optimal: number|null, reachable: number,
 *            solvableStates: number, solvableFraction: number,
 *            deadEnds: number, truncated: boolean}}
 */
export function analyze(level, { maxStates = DEFAULT_MAX_STATES } = {}) {
  const start = initialState(level);
  const startKey = stateKey(start);

  /** @type {Map<string, {state: object, edges: string[], win: boolean}>} */
  const nodes = new Map();
  const predecessors = new Map();
  const winKeys = [];

  nodes.set(startKey, { state: start, edges: [], win: false });
  let queue = [startKey];
  let truncated = false;

  while (queue.length > 0) {
    const nextQueue = [];
    for (const key of queue) {
      const node = nodes.get(key);
      if (node.win) continue;

      for (const dir of DIRECTIONS) {
        const result = step(level, node.state, dir);
        if (result.status === 'illegal' || result.status === 'dead') continue;

        const childKey = stateKey(result.state);
        node.edges.push(childKey);
        if (!predecessors.has(childKey)) predecessors.set(childKey, []);
        predecessors.get(childKey).push(key);

        if (!nodes.has(childKey)) {
          if (nodes.size >= maxStates) {
            truncated = true;
            continue;
          }
          const win = result.status === 'win';
          nodes.set(childKey, { state: result.state, edges: [], win });
          if (win) winKeys.push(childKey);
          else nextQueue.push(childKey);
        }
      }
    }
    queue = nextQueue;
  }

  // Backward reachability from every win state.
  const canWin = new Set(winKeys);
  let back = [...winKeys];
  while (back.length > 0) {
    const nextBack = [];
    for (const key of back) {
      for (const pred of predecessors.get(key) ?? []) {
        if (canWin.has(pred)) continue;
        canWin.add(pred);
        nextBack.push(pred);
      }
    }
    back = nextBack;
  }

  const live = [...nodes.entries()].filter(([, n]) => !n.win);
  const liveCount = live.length;
  const liveSolvable = live.filter(([k]) => canWin.has(k)).length;
  const deadEnds = live.filter(([, n]) => n.edges.length === 0).length;

  const path = canWin.has(startKey) ? solve(level, { maxStates }) : null;

  return {
    solvable: canWin.has(startKey),
    optimal: path ? path.length : null,
    solution: path,
    reachable: nodes.size,
    solvableStates: liveSolvable,
    solvableFraction: liveCount === 0 ? 0 : liveSolvable / liveCount,
    deadEnds,
    truncated,
  };
}
