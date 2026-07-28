# Snake Puzzle

A browser clone of *Snake Puzzle: Slither to Eat!* — which is itself a reskin of the
Coolmath Games logic puzzle **Apple Worm** — with a neon synthwave treatment.

It is a **side-view, turn-based puzzle with gravity**, not a top-down Snake game. Guide
the worm around solid platforms, eat every apple to grow longer, then reach the portal.
Growing is both the tool and the obstacle: a longer worm reaches further but fits
through fewer gaps.

No dependencies, no build step.

## Run it

ES modules need to be served over HTTP rather than opened from `file://`:

```sh
python3 -m http.server 8000
# then open http://localhost:8000/
```

## Controls

| Key             | Action        |
| --------------- | ------------- |
| Arrows / WASD   | Move          |
| `U` / `Z`       | Undo          |
| `R`             | Restart level |
| `Esc`           | Level select  |

## Rules

- Gravity pulls down. **Only solid blocks support the worm** — not apples, not spikes,
  not the portal, not its own body. If no segment has a block directly beneath it, the
  whole worm falls.
- The worm can dangle off a ledge held by a single supported segment. That is the core
  trick: your body is the ladder.
- Moving into your own body is illegal, **including the tail cell**.
- Eating an apple grows you by one segment.
- The portal is inert and walk-through-able until every apple is eaten, then it goes live.
- Spikes kill on contact, whether you move into them or fall into them. So does falling
  off the bottom.
- Being stuck is not a loss — undo or restart. Death is always recoverable with undo.

The full ruleset is specified in
[`docs/superpowers/specs/2026-07-27-snake-puzzle-design.md`](docs/superpowers/specs/2026-07-27-snake-puzzle-design.md).

## Layout

```
index.html
styles/main.css
src/
  rules.js      pure state machine — no DOM, no canvas. Single source of truth.
  levels.js     level definitions (char grids) + tier gates
  solver.js     BFS over game states -> optimal solution, difficulty metrics
  render.js     canvas 2D renderer
  input.js      keyboard -> intents
  storage.js    localStorage progress
  ui.js         HUD, level select, overlays
  main.js       wiring + animation loop
tools/
  verify-levels.mjs   proves every level solvable and non-trivial
  preview.mjs         replays a level's optimal solution as ASCII frames
tests/
  rules.test.mjs
```

`src/rules.js` imports nothing and touches no browser API, so the identical module runs
in the browser and under Node inside the solver. That is what makes level verification
meaningful: the solver proves solvability of the rules players actually play, rather than
of a second implementation that might drift.

## Development

```sh
node --test 'tests/*.test.mjs'      # rules engine unit tests
node tools/verify-levels.mjs        # prove every level is solvable and non-trivial
node tools/preview.mjs --id 07      # watch a level's optimal solution, frame by frame
node tools/smoke-test.mjs           # play the real page in headless Chrome
```

`smoke-test.mjs` drives the actual page over the Chrome DevTools protocol with real key
events, so it covers the wiring the unit tests cannot: modules loading, input reaching
the state machine, overlays appearing, progress merging correctly, and the console
staying clean. It needs Chrome (override the path with `CHROME=...`) but no packages.
Its move sequences — including the one that kills the worm — are derived from the rules
engine at run time rather than hard-coded, so editing a level cannot quietly turn a
check into a no-op.

`verify-levels.mjs` is the real test suite for level design. For each level it explores
the entire reachable state space and gates on two things: the optimal solution length
must sit inside its difficulty tier's band, and the share of reachable states from which
a win is still possible must stay under the tier's ceiling. That second number is what
separates a puzzle from a corridor — a level where 99% of states can still win is one
the player cannot meaningfully fail.

### Adding a level

Levels are hand-editable character grids in `src/levels.js`:

| Glyph        | Meaning                                                   |
| ------------ | --------------------------------------------------------- |
| `.`          | empty                                                     |
| `#`          | solid block                                               |
| `A`          | apple                                                     |
| `O`          | portal (exactly one per level)                            |
| `^ v < >`    | spike; the glyph is the facing used for drawing           |
| `1`–`9`      | worm segments, `1` is the head, ascending toward the tail |

Write it, then run the verifier. Expect the first draft to fail — when it does,
`preview.mjs --moves "right up up"` replays your intended solution so you can see exactly
where gravity or the tail-blocking rule diverged from what you pictured.
