/**
 * Unit tests for the rules engine — section 2 of the design spec.
 *
 * Run: node --test tests/
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { initialState, legalMoves, parseLevel, step } from '../src/rules.js';

const lvl = (grid) => parseLevel({ id: 'test', grid });

/** Apply a sequence of moves, returning the final state. */
const play = (level, dirs, from) => {
  let state = from ?? initialState(level);
  for (const dir of dirs) state = step(level, state, dir).state;
  return state;
};

const coords = (state) => state.worm.map(([x, y]) => `${x},${y}`).join(' ');

test('parseLevel rejects structurally broken grids', () => {
  assert.throws(() => lvl(['##', '###']), /wide/);
  assert.throws(() => lvl(['.12.', '####']), /no portal/);
  assert.throws(() => lvl(['O12O', '####']), /more than one portal/);
  assert.throws(() => lvl(['.1.O', '####']), /at least 2 segments/);
  assert.throws(() => lvl(['1.2O', '####']), /not adjacent/);
  assert.throws(() => lvl(['.23O', '####']), /segment '1' missing/);
  assert.throws(() => lvl(['.12O', '#!##']), /unknown glyph/);
});

test('parseLevel indexes apples row-major and keeps the worm ordered head-first', () => {
  const level = lvl([
    '.A..A.',
    '.21..O',
    '######',
  ]);
  assert.deepEqual(level.apples.map((a) => `${a.x},${a.y}`), ['1,0', '4,0']);
  assert.deepEqual(level.startWorm.map(([x, y]) => `${x},${y}`), ['2,1', '1,1']);
  assert.equal(initialState(level).apples, 0b11);
});

test('moves into walls, off-grid, and into the worm itself are all rejected', () => {
  // Worm curled into a U: the head sits directly above its own tail.
  const level = lvl([
    '#######',
    '#12..O#',
    '#43..A#',
    '#######',
  ]);
  const state = initialState(level);

  assert.equal(step(level, state, 'up').status, 'illegal', 'up is a wall');
  assert.equal(step(level, state, 'left').status, 'illegal', 'left is a wall');
  assert.equal(step(level, state, 'right').status, 'illegal', 'right is its own neck');
  assert.equal(step(level, state, 'down').status, 'illegal', 'down is its own TAIL');

  // Stuck is not a loss — the state is untouched and still playable.
  assert.deepEqual(legalMoves(level, state), []);
  assert.equal(state.status, 'playing');
  assert.equal(step(level, state, 'down').state, state);
});

test('an ordinary move advances the head and vacates the tail', () => {
  const level = lvl([
    '.A....',
    '.21..O',
    '######',
  ]);
  const after = step(level, initialState(level), 'right').state;
  assert.equal(coords(after), '3,1 2,1');
  assert.equal(after.moves, 1);
});

test('eating grows the worm — the tail stays put', () => {
  const level = lvl([
    '......',
    '.21A.O',
    '######',
  ]);
  const start = initialState(level);
  const after = step(level, start, 'right').state;

  assert.equal(coords(after), '3,1 2,1 1,1');
  assert.equal(after.worm.length, start.worm.length + 1);
  assert.equal(after.apples, 0);
});

test('the portal is inert and passable until the last apple is eaten', () => {
  const level = lvl([
    '..A...',
    '.21O..',
    '######',
  ]);
  const onPortal = step(level, initialState(level), 'right');
  assert.equal(onPortal.status, 'playing', 'walking onto a locked portal is just a move');
  assert.equal(coords(onPortal.state), '3,1 2,1');

  // Loop up over the apple and back down onto the now-live portal.
  const won = play(level, ['right', 'up', 'left', 'down', 'right']);
  assert.equal(won.status, 'win');
});

test('gravity: the worm falls only when no segment has a block beneath it', () => {
  const level = lvl([
    '..21..',
    '..##..',
    '..A..O',
    '......',
    '######',
  ]);

  // One step right still leaves segment (3,0) resting on the block at (3,1).
  const hanging = play(level, ['right']);
  assert.equal(coords(hanging), '4,0 3,0');

  // A second step leaves nothing supported, so the whole worm drops to the floor.
  const fallen = play(level, ['right', 'right']);
  assert.equal(coords(fallen), '5,3 4,3');
  assert.equal(fallen.status, 'playing');
});

test('gravity: a single supported segment holds the whole worm up', () => {
  // The worm juts out over a void, held only by its tail resting on (4,2).
  const level = lvl([
    '......',
    '.1234.',
    '....#.',
    '.A...O',
    '######',
  ]);
  // Three of the four segments hang over nothing, yet the worm stays put.
  assert.equal(coords(initialState(level)), '1,1 2,1 3,1 4,1');

  // Reaching left drags the tail off its block, so the whole worm drops.
  const reached = play(level, ['left']);
  assert.equal(coords(reached), '0,3 1,3 2,3 3,3');

  // Segment 2 landed on the apple, but only the head ever eats.
  assert.equal(reached.apples, 0b1, 'the apple survives a body segment passing through it');
});

test('spikes kill on a deliberate move', () => {
  const level = lvl([
    '......',
    '.21>.O',
    '.A....',
    '######',
  ]);
  const result = step(level, initialState(level), 'right');
  assert.equal(result.status, 'dead');
  assert.equal(result.state.death, 'spike');
  assert.equal(result.events.death, 'spike');
});

test('spikes kill mid-fall too', () => {
  const level = lvl([
    '..21..',
    '..##..',
    '....^.',
    '..A..O',
    '######',
  ]);
  const result = play(level, ['right', 'right']);
  assert.equal(result.status, 'dead');
  assert.equal(result.death, 'spike');
});

test('falling clear of the grid is death by abyss', () => {
  const level = lvl([
    '..21..',
    '..##..',
    '..A..O',
    '..#...',
    '..#...',
  ]);
  const result = play(level, ['right', 'right']);
  assert.equal(result.status, 'dead');
  assert.equal(result.death, 'abyss');
});

test('the head eats mid-fall, growing by a duplicated tail segment', () => {
  const level = lvl([
    '..21..',
    '..##..',
    '.....A',
    'O.....',
    '######',
  ]);
  const fallen = play(level, ['right', 'right']);

  assert.equal(fallen.apples, 0, 'the apple was swallowed on the way down');
  assert.equal(fallen.worm.length, 3);
  assert.equal(coords(fallen), '5,3 4,3 4,3', 'the duplicate rides on the tail');

  // The duplicate separates on the next move: exactly one tail cell pops.
  const next = play(level, ['up'], fallen);
  assert.equal(coords(next), '5,2 5,3 4,3');
  assert.equal(next.worm.length, 3);
});

test('falling into an active portal wins', () => {
  const level = lvl([
    '..21..',
    '..##..',
    '.....A',
    '.....O',
    '######',
  ]);
  const result = play(level, ['right', 'right']);
  assert.equal(result.status, 'win');
});

test('step never mutates the state it is given', () => {
  const level = lvl([
    '......',
    '.21A.O',
    '######',
  ]);
  const start = initialState(level);
  const before = coords(start);
  const beforeApples = start.apples;

  step(level, start, 'right');
  step(level, start, 'left');
  step(level, start, 'up');

  assert.equal(coords(start), before);
  assert.equal(start.apples, beforeApples);
  assert.equal(start.moves, 0);
});

test('a finished level ignores further input, so undo is the only way out', () => {
  const level = lvl([
    '......',
    '.21A.O',
    '######',
  ]);
  const won = play(level, ['right', 'right', 'right']);
  assert.equal(won.status, 'win');
  assert.equal(step(level, won, 'left').status, 'win');
  assert.equal(step(level, won, 'left').state, won);
});
