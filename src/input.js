/**
 * Keyboard input -> intents.
 *
 * Owns no game state: it translates keys into handler calls and gets out of the
 * way. Modifier combos are deliberately NOT swallowed, so Cmd+R still reloads
 * and Ctrl+arrow still belongs to the browser. Held keys are throttled so a
 * repeat storm cannot flood the move queue.
 *
 * See docs/superpowers/specs/2026-07-27-snake-puzzle-design.md section 7.
 */

const MOVE_KEYS = {
  arrowup: 'up',
  arrowdown: 'down',
  arrowleft: 'left',
  arrowright: 'right',
  w: 'up',
  s: 'down',
  a: 'left',
  d: 'right',
};

const ARROWS = new Set(['arrowup', 'arrowdown', 'arrowleft', 'arrowright']);

/** Minimum gap between auto-repeated actions, in ms. */
const REPEAT_MS = 110;

function isTextEntry(node) {
  if (!node || node.nodeType !== 1) return false;
  if (node.isContentEditable) return true;
  const tag = node.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

/**
 * Attach keyboard controls.
 *
 * @param {EventTarget} target  usually window
 * @param {{move?: (dir: string) => void, undo?: () => void,
 *          restart?: () => void, toggleLevelSelect?: () => void,
 *          capturesArrows?: () => boolean}} handlers
 *   `capturesArrows` is asked whether the arrow keys should be swallowed;
 *   return false to let them through to the page. Defaults to true.
 * @returns {() => void} detach
 */
export function attachInput(target, handlers = {}) {
  let lastRepeatAt = 0;

  function onKeyDown(event) {
    // Leave browser and OS shortcuts entirely alone.
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (isTextEntry(event.target)) return;

    const key = typeof event.key === 'string' ? event.key.toLowerCase() : '';
    if (!key) return;

    const dir = MOVE_KEYS[key];
    const isArrow = ARROWS.has(key);

    // Arrows must not scroll the page while the worm is being driven, but the
    // level-select panel is scrollable and needs them, so let the consumer say
    // when it is claiming them.
    const claimsArrows = handlers.capturesArrows ? handlers.capturesArrows() !== false : true;
    if (isArrow && claimsArrows) event.preventDefault();

    if (dir) {
      if (!allowRepeat(event)) return;
      handlers.move?.(dir);
      return;
    }

    if (key === 'u' || key === 'z') {
      if (!allowRepeat(event)) return;
      event.preventDefault();
      handlers.undo?.();
      return;
    }

    // One-shot actions: holding them down does nothing extra.
    if (event.repeat) return;

    if (key === 'r') {
      event.preventDefault();
      handlers.restart?.();
      return;
    }

    if (key === 'escape') {
      event.preventDefault();
      handlers.toggleLevelSelect?.();
    }
  }

  function allowRepeat(event) {
    if (!event.repeat) return true;
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (now - lastRepeatAt < REPEAT_MS) return false;
    lastRepeatAt = now;
    return true;
  }

  target.addEventListener('keydown', onKeyDown);
  return function detach() {
    target.removeEventListener('keydown', onKeyDown);
  };
}
