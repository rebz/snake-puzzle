#!/usr/bin/env node
/**
 * Replay a level's optimal solution as ASCII frames.
 *
 * Indispensable when designing levels: the verifier tells you a level is
 * unsolvable, this tells you why.
 *
 * Usage:
 *   node tools/preview.mjs --id 07                    # from src/levels.js
 *   node tools/preview.mjs --file cand.json --id 07
 *   node tools/preview.mjs --id 07 --moves "right up up left"
 *
 * Legend:  # block   ^v<> spike   O portal   a apple   H head   o body
 */

import { readFileSync } from 'node:fs';
import { BLOCK, PORTAL, SPIKE, hasApple, initialState, parseLevel, spikeFacing, step } from '../src/rules.js';
import { solve } from '../src/solver.js';
import { LEVEL_DEFS } from '../src/levels.js';

const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : null;
};

const defs = flag('--file') ? JSON.parse(readFileSync(flag('--file'), 'utf8')) : LEVEL_DEFS;
const id = flag('--id');
const def = id ? defs.find((d) => d.id === id) : defs[0];
if (!def) {
  console.error(`no level with id '${id}'`);
  process.exit(1);
}

const level = parseLevel(def);

function frame(state) {
  const rows = [];
  for (let y = 0; y < level.h; y++) {
    let row = '';
    for (let x = 0; x < level.w; x++) {
      const headIdx = state.worm.findIndex((s) => s[0] === x && s[1] === y);
      const i = y * level.w + x;
      const kind = level.cells[i];
      if (headIdx === 0) row += 'H';
      else if (headIdx > 0) row += 'o';
      else if (kind === BLOCK) row += '#';
      else if (kind === SPIKE) row += { up: '^', down: 'v', left: '<', right: '>' }[spikeFacing(level, x, y)];
      else if (kind === PORTAL) row += state.apples === 0 ? 'O' : '0'; // 'O' live, '0' locked
      else if (hasApple(level, state, x, y)) row += 'a';
      else row += '.';
    }
    rows.push(row);
  }
  return rows.join('\n');
}

const explicit = flag('--moves');
const moves = explicit ? explicit.trim().split(/\s+/) : solve(level);

console.log(`level ${def.id} — ${def.name ?? ''} (${def.tier ?? 'intro'})  ${level.w}x${level.h}, ${level.apples.length} apples`);
if (!moves) {
  console.log('\nUNSOLVABLE — no move sequence reaches the portal.\n');
  console.log(frame(initialState(level)));
  process.exit(1);
}
console.log(`${explicit ? 'replaying' : 'optimal'}: ${moves.length} moves\n`);
console.log('start');
console.log(frame(initialState(level)));

let state = initialState(level);
moves.forEach((dir, n) => {
  const result = step(level, state, dir);
  state = result.state;
  const notes = [];
  if (result.status === 'illegal') notes.push('ILLEGAL — no-op');
  if (result.events.ate.length) notes.push('ate');
  if (result.events.fell) notes.push(`fell ${result.events.fell}`);
  if (result.status === 'dead') notes.push(`DEAD (${state.death})`);
  if (result.status === 'win') notes.push('WIN');
  console.log(`\n${n + 1}. ${dir}${notes.length ? '  <- ' + notes.join(', ') : ''}`);
  console.log(frame(state));
});

console.log(`\nfinal status: ${state.status}`);
process.exit(state.status === 'win' ? 0 : 1);
