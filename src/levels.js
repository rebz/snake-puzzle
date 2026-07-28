/**
 * Level definitions.
 *
 * Glyphs (see the design spec, section 4):
 *   .        empty
 *   #        solid block
 *   A        apple
 *   O        portal (exactly one per level)
 *   ^ v < >  spike; the glyph is the facing used for drawing, all behave alike
 *   1-9      worm segments, 1 = head, ascending toward the tail
 *
 * Every level here is machine-verified by tools/verify-levels.mjs.
 */

/**
 * Per-tier gates enforced by tools/verify-levels.mjs.
 *
 * `min`/`max` bound the optimal solution length — they catch levels that are
 * accidentally trivial as well as ones that are impossible.
 *
 * `maxForgiveness` bounds the share of reachable states from which a win is
 * still possible. A level where 99% of states can still win is a corridor, not
 * a puzzle; the player cannot meaningfully go wrong. Later tiers must punish
 * bad move orders harder, so the ceiling tightens as the game goes on.
 */
export const TIER_BANDS = {
  intro: { min: 3, max: 16, maxForgiveness: 1 },
  ladder: { min: 8, max: 30, maxForgiveness: 0.96 },
  hazard: { min: 10, max: 40, maxForgiveness: 0.93 },
  growth: { min: 14, max: 55, maxForgiveness: 0.9 },
  synthesis: { min: 22, max: 90, maxForgiveness: 0.88 },
};

export const LEVEL_DEFS = [
  {
    id: '01',
    name: 'Slither',
    tier: 'intro',
    grid: [
      '..............',
      '..............',
      '..............',
      '..............',
      '..............',
      '....21.A...O..',
      '...#####.#####',
      '..............',
      '..............',
      '..............',
    ],
  },
  {
    id: '02',
    name: 'Drop',
    tier: 'intro',
    grid: [
      '..............',
      '..............',
      '...21.........',
      '...###........',
      '.........A....',
      '.......#####..',
      '..............',
      '..........O...',
      '.......#######',
      '..............',
    ],
  },
  {
    id: '03',
    name: 'Reach',
    tier: 'ladder',
    grid: [
      '..............',
      '..........O...',
      '..........#...',
      '..............',
      '....A.....#...',
      '..............',
      '..21......#...',
      '.####..A..#...',
      '.......####...',
      '..............',
    ],
  },
];

export default LEVEL_DEFS;
