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
    id: "01",
    name: "First Bite",
    tier: "intro",
    // Arrow keys move the worm; eat the apple, then walk into the portal.
    // Verified: 6 moves optimal, 83 reachable states, 94% can still win.
    grid: [
      ".............",
      ".............",
      ".............",
      ".............",
      ".........O...",
      "...21A..##...",
      "...#####.....",
      ".............",
      ".............",
    ],
  },
  {
    id: "02",
    name: "Step Off",
    tier: "intro",
    // Walking off a ledge is how you go down — the fall is the move, and it even
    // feeds you on the way.
    // Verified: 7 moves optimal, 70 reachable states, 94% can still win.
    grid: [
      ".............",
      ".............",
      "..21.........",
      "..###........",
      ".............",
      ".........O...",
      "......A..#...",
      "....######...",
      ".............",
      ".............",
    ],
  },
  {
    id: "03",
    name: "Sealed",
    tier: "intro",
    // The portal is inert until every apple is gone — you walk straight through
    // it, then have to come back for it.
    // Verified: 9 moves optimal, 90 reachable states, 96% can still win.
    grid: [
      ".............",
      ".............",
      ".............",
      ".........#...",
      ".........#...",
      ".........#...",
      "..21.O..A#...",
      "..#######....",
      ".............",
      ".............",
    ],
  },
  {
    id: "04",
    name: "One Rung Short",
    tier: "ladder",
    // The ledge is exactly one segment above what a two-long worm can rear to,
    // so the apple is not a detour - it is the missing rung.
    // Verified: 9 moves optimal, 210 reachable states, 67% can still win.
    grid: [
      "..............",
      "..............",
      ".........O....",
      ".......#######",
      ".21.A.........",
      ".######.......",
      "..............",
      "..............",
      ".......#####..",
      "..............",
    ],
  },
  {
    id: "05",
    name: "Span",
    tier: "ladder",
    // A three-wide chasm swallows a three-long worm; the fourth segment is the
    // one that keeps a tail on the near lip while the head reaches the far one.
    // Verified: 10 moves optimal, 567 reachable states, 54% can still win.
    grid: [
      "..............",
      "..............",
      "....A.........",
      ".321........O.",
      ".######...####",
      "..............",
      "..............",
      "..............",
      "......#####...",
      "..............",
    ],
  },
  {
    id: "06",
    name: "Wrong Order",
    tier: "ladder",
    // Climbing out of the pit costs four segments, so the apple on the surface
    // must be eaten before the one at the bottom - drop in short and you are
    // alive but finished.
    // Verified: 15 moves optimal, 497 reachable states, 92% can still win.
    grid: [
      "..............",
      "..............",
      "..............",
      "...A..........",
      ".21........O..",
      ".######..#####",
      "......#..#....",
      "......#A.#....",
      "......####....",
      "..............",
    ],
  },
  {
    id: "07",
    name: "Overhang",
    tier: "ladder",
    // A ceiling forbids rearing over your own platform, so you must walk off the
    // edge and stand up in mid-air, the whole worm hanging from the single
    // segment still over the last block.
    // Verified: 13 moves optimal, 1268 reachable states, 94% can still win.
    grid: [
      "..............",
      "..............",
      "..............",
      "..........O...",
      ".######.######",
      "..A...........",
      "...1234.......",
      ".######.......",
      "..............",
      "..............",
    ],
  },
  {
    id: "08",
    name: "First Thorn",
    tier: "hazard",
    // A spike is not a floor: the ledge you are about to drop off has a thorn at
    // its base, so step one column further before you let go.
    // Verified: 16 moves optimal, 430 reachable states, 88% can still win.
    grid: [
      "..............",
      "..............",
      ".21...........",
      ".####.........",
      "....A.........",
      "..............",
      "..#####.......",
      ".......^...A..",
      "......###..#O.",
      "..............",
    ],
  },
  {
    id: "09",
    name: "Step Over",
    tier: "hazard",
    // It takes four segments to arch over a ground spike (up, over, over, down)
    // - and the 2-wide hole in the floor swallows a worm that is still only two.
    // Verified: 12 moves optimal, 456 reachable states, 84% can still win.
    grid: [
      "..............",
      ".21...........",
      ".###..........",
      "..............",
      "..............",
      "......A..A^.O.",
      "#####..#######",
      ".#.....#......",
      ".#.....#......",
      ".#######......",
    ],
  },
  {
    id: "10",
    name: "Gauntlet",
    tier: "hazard",
    // The hole is one-way until you are four long, so carry the upper apple down
    // with you - then U-turn in the two-high spike corridor and arch out.
    // Verified: 22 moves optimal, 677 reachable states, 84% can still win.
    grid: [
      "..............",
      ".21...........",
      ".####.........",
      "..............",
      "....A.........",
      "..#####.####..",
      "..............",
      "...^..A..^.O..",
      "..##########..",
      "..............",
    ],
  },
  {
    id: "11",
    name: "Small Room",
    tier: "hazard",
    // The little room only fits a two-long worm: eat its apple first, because
    // the apple that grows you seals the room forever.
    // Verified: 25 moves optimal, 603 reachable states, 73% can still win.
    grid: [
      "..............",
      "..............",
      "...........O..",
      "..............",
      "........A.....",
      ".21.........^.",
      ".###.########.",
      ".........#....",
      "....###.A#....",
      ".......##.....",
    ],
  },
  {
    id: "12",
    name: "Thread The Needle",
    tier: "hazard",
    // Walk past the apple on the street: you must be short enough for the buried
    // room and long enough for the spike, and only that order gives you both.
    // Verified: 22 moves optimal, 474 reachable states, 74% can still win.
    grid: [
      "..............",
      "..............",
      "..............",
      "..............",
      "..............",
      ".21.....A.^.O.",
      ".#####.######.",
      "..#....#......",
      "..#A.##.......",
      "...##.........",
    ],
  },
  {
    id: "13",
    name: "Measure Twice",
    tier: "growth",
    // A one-way drop needs one segment more than its depth, and the apple that
    // buys that segment is behind you: turn around and eat before you commit,
    // then coil the well to raise your own head out.
    // Verified: 16 moves optimal, 423 reachable states, 85% can still win.
    grid: [
      "..............",
      "..............",
      "..............",
      ".A21......O...",
      ".####....###..",
      "....#....#....",
      "....#...A#....",
      "....######....",
      "..............",
    ],
  },
  {
    id: "14",
    name: "Undercut",
    tier: "growth",
    // Length is hang depth: to drape off the right edge and fold back underneath
    // the platform you need one segment per row you descend, and the apple in
    // the dip you walked over is unreachable once you are in the cave.
    // Verified: 15 moves optimal, 1321 reachable states, 87% can still win.
    grid: [
      "..............",
      "..............",
      "..............",
      "..............",
      ".21.A...A.....",
      ".####A.##.....",
      "....###.......",
      "....#O........",
      "....#####.....",
      "..............",
    ],
  },
  {
    id: "15",
    name: "Cantilever",
    tier: "growth",
    // Your length is how far you fly: the worm only lets go once every segment
    // has left the ledge, so each apple carries you one more column out over the
    // void before you drop onto the far shelf.
    // Verified: 15 moves optimal, 29624 reachable states, 50% can still win.
    grid: [
      "................",
      "...A.A..........",
      ".21A.A.A........",
      ".#######.......O",
      "..............##",
      "................",
      "................",
      "................",
      "................",
      "........#####...",
      "................",
    ],
  },
  {
    id: "16",
    name: "Two Wells",
    tier: "growth",
    // The second well is deeper than the first, so the optional hop up to the
    // ledge apple is the exact rung you will be missing at the bottom of it.
    // Verified: 17 moves optimal, 1784 reachable states, 82% can still win.
    grid: [
      "..............",
      "..............",
      "..............",
      "........A.....",
      ".21.........O.",
      ".###..###.....",
      ".....A........",
      "....##........",
      "............A.",
      ".........####.",
      "..............",
    ],
  },
  {
    id: "17",
    name: "Long Haul",
    tier: "growth",
    // Three one-way stages back to back: dive into the well for supplies and
    // coil out, cantilever the chasm on exactly that length, then spend the last
    // apple hanging down into the cave you cannot climb back out of.
    // Verified: 21 moves optimal, 1467 reachable states, 78% can still win.
    grid: [
      "................",
      ".............A..",
      ".21.............",
      ".####...#...###.",
      "....#..A#...#...",
      "....#..A#...#...",
      ".....####...#...",
      "........#...#O..",
      "........########",
      "................",
    ],
  },
  {
    id: "18",
    name: "Sump",
    tier: "synthesis",
    // Your length is one indivisible budget: all four apples buy exactly one
    // chimney climb out of the sump and one plank long enough to walk off the
    // ledge and plunge into the portal.
    // Verified: 42 moves optimal, 6498 reachable states, 75% can still win.
    grid: [
      "..............",
      "..............",
      "......##......",
      ".............O",
      ".21.A.A.......",
      ".######.......",
      "..............",
      "..............",
      "..............",
      "...A.^....A...",
      "############..",
      "..............",
    ],
  },
  {
    id: "19",
    name: "Cellar",
    tier: "synthesis",
    // Eat the cellar apple while you are still short enough to turn around down
    // there — grab the two tempting surface apples first and the six-cell cellar
    // becomes a tomb.
    // Verified: 37 moves optimal, 16725 reachable states, 71% can still win.
    grid: [
      "................",
      ".21.A..........O",
      ".####.........A#",
      "...............#",
      ".............A.#",
      "####..#.....##.#",
      "####.A#........#",
      "#######........#",
      "#######...#.####",
      "#######...#...##",
      "#######...#.A.##",
      "#######...######",
    ],
  },
  {
    id: "20",
    name: "The Deep",
    tier: "synthesis",
    // The drop off the shelf is one-way, so everything above must be eaten
    // before you fall — and below, each pocket has its own length gate: the drop
    // column you pick decides the shaft apple, the spike needs four, the niche
    // needs six, and the final chimney needs all eight.
    // Verified: 46 moves optimal, 21344 reachable states, 63% can still win.
    grid: [
      "................",
      "...21.A.......#.",
      "...####A.....#O#",
      ".............#.#",
      "##########...#.#",
      "####A.####...#.#",
      "####..####.A.#.#",
      "####..####...#.#",
      "####..####...#.#",
      "####.....A...#.#",
      "####.A..^......#",
      "################",
    ],
  },
];

export default LEVEL_DEFS;
