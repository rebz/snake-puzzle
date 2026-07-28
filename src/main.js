/**
 * Wiring: level lifecycle, undo history, the animation loop, and the view
 * object handed to the renderer.
 *
 * The undo stack is literally an array of past states — rules.js never mutates,
 * so undo is `history.pop()`. Nothing here reaches into the DOM; ui.js owns it.
 *
 * See docs/superpowers/specs/2026-07-27-snake-puzzle-design.md section 3.
 */

import { LEVEL_DEFS } from './levels.js';
import { initialState, parseLevel, step } from './rules.js';
import { createRenderer } from './render.js';
import { attachInput } from './input.js';
import { createUI } from './ui.js';
import {
  bestFor,
  isCompleted,
  isStorageAvailable,
  isUnlocked,
  loadProgress,
  recordWin,
  saveProgress,
} from './storage.js';

/** Base glide duration for one move, in ms. */
const MOVE_MS = 110;
/** Extra glide per cell fallen, so long drops read as drops. */
const FALL_MS = 45;
const MAX_ANIM_MS = 360;

/** Bits set in the apple mask = apples still on the board. */
function applesLeft(state) {
  let n = 0;
  let bits = state.apples;
  while (bits) {
    n += bits & 1;
    bits >>>= 1;
  }
  return n;
}

function levelIdFromHash() {
  const match = /(?:^|[#&?])level=([^&]+)/.exec(globalThis.location?.hash ?? '');
  return match ? decodeURIComponent(match[1]) : null;
}

/**
 * Start the game inside `root`.
 * @param {HTMLElement} root
 * @returns {{ destroy: () => void }}
 */
export function boot(root) {
  const defs = Array.isArray(LEVEL_DEFS) ? LEVEL_DEFS : [];

  const ui = createUI(root, {
    onNextLevel: () => loadLevel(index + 1),
    onReplay: () => restart(),
    onRestart: () => restart(),
    onUndo: () => undo(),
    onOpenLevels: () => openLevels(),
    onCloseLevels: () => closeLevels(),
    onSelectLevel: (id) => {
      const i = defs.findIndex((d) => d.id === id);
      if (i >= 0) {
        ui.closeLevels();
        loadLevel(i);
      }
    },
  });

  const renderer = createRenderer(ui.canvas);

  let progress = loadProgress();
  const storageNote = isStorageAvailable()
    ? ''
    : 'Progress cannot be saved — browser storage is unavailable.';
  ui.setNotice(storageNote);

  let index = -1;
  let level = null;
  let history = []; // past states; the last entry is current
  let prevState = null; // state we are gliding away from
  let animStart = 0;
  let animDur = 0;
  // The terminal outcome of the current position, if any. Kept (not consumed)
  // so the overlay can be restored after a detour through the level select.
  let outcome = null; // { kind: 'win' | 'dead', payload }
  let outcomePending = false; // outcome waiting for the glide to finish
  let running = true;

  const current = () => history[history.length - 1];

  /* ------------------------------------------------------------ levels -- */

  function parsed(def) {
    try {
      const parsedLevel = parseLevel(def);
      ui.setNotice(storageNote); // clear any stale parse error
      return parsedLevel;
    } catch (error) {
      ui.setNotice(`Level ${def?.id ?? '?'} failed to load: ${error.message}`);
      return null;
    }
  }

  function loadLevel(i, { updateHash = true } = {}) {
    if (defs.length === 0) {
      ui.setNotice('No levels are defined.');
      return;
    }
    const clamped = Math.max(0, Math.min(defs.length - 1, i));
    const next = parsed(defs[clamped]);
    if (!next) return;

    index = clamped;
    level = next;
    history = [initialState(level)];
    prevState = null;
    animDur = 0;
    clearOutcome();

    ui.hideOverlay();
    ui.setAspect(level.w, level.h);
    ui.setLevel({
      number: index + 1,
      total: defs.length,
      name: level.name,
      best: bestFor(progress, level.id),
    });
    renderer.setLevel(level);
    renderer.resize();
    syncStats();
    if (updateHash) writeHash();
  }

  function writeHash() {
    if (!level) return;
    const hash = `#level=${encodeURIComponent(level.id)}`;
    if (globalThis.location.hash === hash) return;
    try {
      globalThis.history.replaceState(null, '', hash);
    } catch {
      globalThis.location.hash = hash;
    }
  }

  function syncStats() {
    const state = current();
    ui.update({
      apples: applesLeft(state),
      moves: state.moves,
      best: bestFor(progress, level.id),
    });
  }

  /* ------------------------------------------------------------- moves -- */

  function beginAnimation(from, duration) {
    prevState = from;
    animStart = performance.now();
    animDur = Math.min(MAX_ANIM_MS, Math.max(1, duration));
  }

  function busy() {
    return ui.isLevelsOpen() || ui.isOverlayOpen() || outcomePending;
  }

  function clearOutcome() {
    outcome = null;
    outcomePending = false;
  }

  /** Re-show the win/death overlay for a position the player is still sitting on. */
  function restoreOutcome() {
    if (!outcome || outcomePending || ui.isOverlayOpen() || ui.isLevelsOpen()) return;
    if (current()?.status !== outcome.kind) return;
    if (outcome.kind === 'win') ui.showWin(outcome.payload);
    else ui.showDeath(outcome.payload);
  }

  function move(dir) {
    if (!level || busy()) return;
    const state = current();
    if (state.status !== 'playing') return;

    const result = step(level, state, dir);
    if (result.status === 'illegal') {
      ui.nudge(dir);
      return;
    }

    history.push(result.state);
    beginAnimation(state, MOVE_MS + (result.events?.fell ?? 0) * FALL_MS);
    syncStats();

    if (result.status === 'win') {
      // Re-read before writing. saveProgress overwrites the whole blob, so
      // merging into the snapshot taken at boot would erase anything a second
      // tab recorded in the meantime — including re-locking a beaten level.
      const stored = loadProgress();
      const previousBest = bestFor(stored, level.id);
      const isNewBest = previousBest == null || result.state.moves < previousBest;
      progress = recordWin(stored, level.id, result.state.moves);
      saveProgress(progress);
      ui.setLevel({
        number: index + 1,
        total: defs.length,
        name: level.name,
        best: bestFor(progress, level.id),
      });
      syncStats();
      outcome = {
        kind: 'win',
        payload: {
          moves: result.state.moves,
          best: bestFor(progress, level.id),
          isNewBest,
          hasNext: index + 1 < defs.length,
        },
      };
      outcomePending = true;
    } else if (result.status === 'dead') {
      outcome = { kind: 'dead', payload: result.state.death ?? 'abyss' };
      outcomePending = true;
    }
  }

  function undo() {
    if (!level || history.length < 2) return;
    ui.hideOverlay();
    clearOutcome();
    const from = history.pop();
    beginAnimation(from, MOVE_MS);
    syncStats();
  }

  function restart() {
    if (!level) return;
    ui.hideOverlay();
    clearOutcome();
    history = [initialState(level)];
    prevState = null; // a reset should snap, not drag the worm across the map
    animDur = 0;
    syncStats();
  }

  function openLevels() {
    ui.hideOverlay();
    ui.setLevels(
      defs.map((def, i) => ({
        id: def.id,
        number: i + 1,
        name: def.name ?? def.id,
        unlocked: isUnlocked(def.id, defs, progress),
        completed: isCompleted(progress, def.id),
        best: bestFor(progress, def.id),
        current: level != null && def.id === level.id,
      }))
    );
    ui.openLevels();
  }

  /** Closing the picker puts the player back where they were — overlay included. */
  function closeLevels() {
    ui.closeLevels();
    restoreOutcome();
  }

  function toggleLevels() {
    if (ui.isLevelsOpen()) closeLevels();
    else openLevels();
  }

  /* -------------------------------------------------------------- loop -- */

  function frame(now) {
    if (!running) return;
    if (level) {
      let t = 1;
      let prev = null;
      if (prevState) {
        t = animDur > 0 ? Math.min(1, (now - animStart) / animDur) : 1;
        if (t < 1) {
          prev = prevState;
        } else {
          prevState = null;
        }
      }
      renderer.draw(current(), { time: now, prev, t });

      // Hold the overlay back until the fatal/winning move has finished playing.
      if (!prevState && outcomePending) {
        outcomePending = false;
        restoreOutcome();
      }
    }
    requestAnimationFrame(frame);
  }

  /* ------------------------------------------------------------ events -- */

  const detachInput = attachInput(globalThis, {
    move,
    // Release the arrow keys while the level picker is up: it is the one
    // scrollable box in the app, and swallowing them there kills keyboard
    // scrolling without moving the worm either.
    capturesArrows: () => !ui.isLevelsOpen(),
    undo: () => {
      if (ui.isLevelsOpen()) return;
      undo();
    },
    restart: () => {
      if (ui.isLevelsOpen()) return;
      restart();
    },
    toggleLevelSelect: () => {
      if (ui.isOverlayOpen() && !ui.isLevelsOpen()) {
        openLevels();
        return;
      }
      toggleLevels();
    },
  });

  const onResize = () => renderer.resize();
  globalThis.addEventListener('resize', onResize);
  // The stage is sized from the level's aspect ratio, so the canvas box can
  // change without the window resizing — watch the box itself as well.
  const stopObserving = ui.onStageResize(onResize);

  const onHashChange = () => {
    const id = levelIdFromHash();
    if (!id || (level && id === level.id)) return;
    const i = defs.findIndex((d) => d.id === id);
    if (i >= 0) loadLevel(i, { updateHash: false });
  };
  globalThis.addEventListener('hashchange', onHashChange);

  /* -------------------------------------------------------------- boot -- */

  const deepLinked = levelIdFromHash();
  const startIndex = deepLinked ? defs.findIndex((d) => d.id === deepLinked) : -1;
  loadLevel(startIndex >= 0 ? startIndex : 0);
  requestAnimationFrame(frame);

  return {
    destroy() {
      running = false;
      detachInput();
      globalThis.removeEventListener('resize', onResize);
      globalThis.removeEventListener('hashchange', onHashChange);
      stopObserving();
    },
  };
}
