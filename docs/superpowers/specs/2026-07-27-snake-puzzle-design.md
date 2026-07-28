# Snake Puzzle — Design Spec

**Date:** 2026-07-27
**Status:** Approved

A browser clone of *Snake Puzzle: Slither to Eat!* (App Store id6751537447), which is
itself a reskin of the Coolmath Games logic puzzle **Apple Worm**. Side-view,
grid-based, turn-based puzzle with gravity — not a top-down Snake game.

## 1. Goal

A no-dependency, no-build web game: guide a worm around solid platforms, eat every
apple to grow longer, then reach the portal. The puzzle is that growing is both the
tool and the obstacle — a longer worm can bridge and climb further, but fits through
fewer gaps.

Visual direction is **neon synthwave** (deliberately its own identity, not a copy of
the source app's sunset-city art).

## 2. Rules

The rules engine is a pure, deterministic state machine. No timers, no randomness, no
floating point. Animation is presentation-only and never feeds back into logic.

### 2.1 World

- A `W x H` grid of cells. `(0,0)` is top-left. Gravity points `+y` (down).
- Static cell kinds: `EMPTY`, `BLOCK` (solid), `SPIKE` (deadly, not solid),
  `PORTAL` (the goal, not solid).
- Dynamic entities: the worm, and a set of remaining apple positions.
- The worm is an ordered list of cells, index `0` = head, last index = tail.
  Consecutive segments are always orthogonally adjacent or coincident (coincidence
  occurs only transiently, see 2.5).

### 2.2 Solidity

Only `BLOCK` is solid. Apples, spikes, the portal, and the worm's own body are **not**
solid for gravity purposes — nothing but a `BLOCK` ever supports the worm.

The worm's own body **does** block movement (see 2.3), but does not support it.

### 2.3 Moves

Input is one of four directions. `target = head + dir`.

The move is **illegal** — a no-op that consumes no turn and creates no undo entry — if:

1. `target` is outside the grid in any direction (including below the bottom row), or
2. the cell at `target` is a `BLOCK`, or
3. `target` coincides with **any** worm segment, **including the tail**.

Rule 3 is the strict reading: the tail cell is blocked even though it is about to be
vacated. This makes tight corridors genuinely tight and is what the level designs
assume.

Otherwise the move resolves in this order:

1. If `target` is the `PORTAL` **and** no apples remain → **WIN**. Stop.
2. If `target` is a `SPIKE` → **DEAD**. Stop.
3. Prepend `target` as the new head.
   - If `target` held an apple: remove that apple and **do not** remove the tail.
     The worm's length increases by 1.
   - Otherwise: remove the tail. Length is unchanged.
4. Resolve gravity (2.4).

An inactive portal (apples still remaining) is passable empty space.

### 2.4 Gravity

After every successful move, gravity resolves to a fixed point:

```
loop:
  supported = any segment s such that cellAt(s.x, s.y + 1) == BLOCK
  if supported: break
  shift every segment down by 1
  if every segment has y >= H: DEAD (fell into the abyss). Stop.
  if any segment now occupies a SPIKE: DEAD. Stop.
  if the head now occupies an apple: eat it (2.5).
  if the head now occupies the PORTAL and no apples remain: WIN. Stop.
```

Support is strictly downward. A worm wedged between two walls with nothing beneath it
falls. A worm hanging by a single segment resting on a block does not.

Because `y` strictly increases each iteration, the loop always terminates.

### 2.5 Eating

An apple is consumed whenever the head enters its cell — by a move **or** mid-fall.
Growth is defined uniformly as **append a duplicate of the current tail cell**:

- On a move, this is equivalent to "prepend the new head and skip the tail removal".
- On a fall, the worm is not otherwise changing shape, so the duplicated tail segment
  occupies the same cell as the existing tail. The duplicate separates naturally on the
  next move, when exactly one tail cell is popped.

Coincident tail segments are the only case where two worm segments share a cell. The
renderer draws them stacked; rules treat the cell as a single occupied cell.

### 2.6 Terminal states

- **WIN** — the head enters an active portal (all apples eaten), by move or by fall.
- **DEAD** — the worm enters a spike cell, or falls entirely below the grid.
- Being stuck with no legal moves is **not** a loss. The player undoes or restarts.

Death is fully recoverable: undo steps back to the state before the fatal move.

## 3. Architecture

```
index.html
styles/main.css
src/
  rules.js      pure state machine — no DOM, no canvas. Single source of truth.
  levels.js     level definitions (char grids) + parser
  solver.js     BFS over game states -> optimal solution or null
  render.js     canvas 2D renderer + neon theme
  input.js      keyboard -> intents
  storage.js    localStorage progress
  ui.js         HUD, level select, win/death overlays
  main.js       wiring + requestAnimationFrame loop
tools/
  verify-levels.mjs   Node: asserts every level solvable, reports optimal length
tests/
  rules.test.mjs      node:test unit tests for section 2
```

**`rules.js` imports nothing and touches no browser API.** The identical module runs in
the browser and under Node inside the solver. This is what makes level verification
meaningful rather than decorative: the solver proves solvability of the same rules the
player plays.

ES modules throughout, so the project is served over HTTP (`python3 -m http.server`)
rather than opened via `file://`.

### 3.1 Module contracts

- `rules.js`
  - `parseLevel(def) -> Level` — immutable static data: `w`, `h`, `cells`, `portal`.
  - `initialState(level) -> State` — `{ worm, apples, status, moves }`.
  - `step(level, state, dir) -> { state, status, events }` — pure; returns the input
    state unchanged with `status: 'illegal'` for a rejected move. `events` describes
    what happened (eaten apple, fall distance, death cause) purely so the renderer can
    animate; the rules never read it back.
  - No mutation of inputs, ever. The undo stack is just an array of past states.

- `solver.js`
  - `solve(level, { maxStates }) -> string[] | null` — breadth-first over states keyed
    by worm coordinates plus an apple bitmask. Returns an optimal move sequence.

- `render.js` — takes `(level, state, animationClock)` and draws. Holds no game state.

- `storage.js` — `{ completed: number[], best: Record<levelId, moveCount> }` in
  localStorage, schema-versioned so a format change cannot corrupt saved progress.

### 3.2 Rendering

Canvas 2D, one canvas, redrawn per frame. Chosen over DOM because the neon treatment
leans on `shadowBlur` glow, an animated portal, and a parallax horizon — hundreds of
CSS-filtered divs would be both slower and harder to control.

The canvas is sized to the level's aspect ratio and scaled to fit the viewport, so
levels of different dimensions all render correctly.

## 4. Level format

Levels are arrays of equal-length strings, hand-editable:

| Glyph        | Meaning                                          |
| ------------ | ------------------------------------------------ |
| `.`          | empty                                            |
| `#`          | solid block                                      |
| `A`          | apple                                            |
| `O`          | portal (exactly one per level)                   |
| `^ v < >`    | spike; the glyph is the facing used for drawing, all four behave identically |
| `1`–`9`      | worm segments; `1` is the head, ascending toward the tail |

Worm digits must form a contiguous orthogonal chain starting at `1`. The parser
validates this, that exactly one portal exists, and that all rows are the same length —
failing loudly rather than rendering a broken level.

Levels are roughly `14 x 10`. The bottom row is normally empty: it is the abyss.

## 5. Difficulty curve

Twenty levels, each introducing at most one new idea.

- **1–3 — Fundamentals.** Move, fall, eat. A single apple and a short walk.
- **4–7 — Body as ladder.** The portal is out of reach until you are longer, so apple
  ordering starts to matter.
- **8–12 — Hazards and clearance.** Spikes, and gaps only a shorter worm fits through,
  creating an eat-later-not-sooner tension.
- **13–17 — Deliberate growth.** Levels requiring you to grow specifically to bridge a
  gap, where eating in the wrong order strands you.
- **18–20 — Synthesis.** 25+ move solutions combining every mechanic, with essentially
  one viable ordering.

## 6. Verification

`tools/verify-levels.mjs` is the real test suite. For every level it asserts:

1. The level parses and is structurally valid (section 4).
2. A solution exists (BFS finds one).
3. The optimal solution length falls inside the band declared for that level's
   difficulty tier — this catches both impossible levels and accidentally trivial ones.
4. Every level contains at least one apple, so growth is always part of the puzzle.

`tests/rules.test.mjs` unit-tests section 2 directly: tail-blocking, gravity support,
spike death on move and on fall, abyss death, mid-fall eating, portal inactive until
the last apple, and undo restoring exact prior state.

## 7. Controls

| Key                   | Action        |
| --------------------- | ------------- |
| Arrows / WASD         | Move          |
| `U` / `Z`             | Undo          |
| `R`                   | Restart level |
| `Esc`                 | Level select  |

Touch controls and sound are explicitly out of scope.

## 8. Out of scope

Touch/swipe controls, audio, hints, star ratings, ads/IAP, level editor, multiple
worms per level, pushable blocks.
