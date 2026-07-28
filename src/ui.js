/**
 * DOM chrome: HUD, control hints, win/death overlays and the level-select grid.
 *
 * All document access for the game lives here — main.js never queries the DOM.
 * The UI is dumb on purpose: it renders what it is handed and reports clicks
 * back through callbacks. It knows nothing about rules, levels or storage.
 *
 * Every actionable control is a real <button>, so keyboard reachability comes
 * for free; overlays additionally move focus in and trap Tab while open.
 */

const CAUSE_COPY = {
  spike: {
    title: 'Impaled',
    detail: 'You ran onto a spike. Spikes kill on contact, whether you move into them or fall onto them.',
  },
  abyss: {
    title: 'Into the abyss',
    detail: 'Nothing held the worm up and it fell out of the world.',
  },
};

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function button(className, label, onClick) {
  const node = el('button', className, label);
  node.type = 'button';
  node.addEventListener('click', onClick);
  return node;
}

function statBlock(label) {
  const wrap = el('div', 'stat');
  const value = el('span', 'stat__value', '—');
  wrap.append(el('span', 'stat__label', label), value);
  return { wrap, value };
}

/**
 * Build the game chrome inside `root`.
 *
 * @param {HTMLElement} root
 * @param {{
 *   onNextLevel?: () => void, onReplay?: () => void, onRestart?: () => void,
 *   onUndo?: () => void, onOpenLevels?: () => void, onCloseLevels?: () => void,
 *   onSelectLevel?: (id: string) => void
 * }} callbacks
 */
export function createUI(root, callbacks = {}) {
  const fire = (name, ...args) => callbacks[name]?.(...args);

  root.classList.add('app');
  root.replaceChildren();

  /* ---------------------------------------------------------------- HUD -- */

  const hud = el('header', 'hud');

  const levelBox = el('div', 'hud__level');
  const badge = el('span', 'hud__badge', '--');
  const nameEl = el('span', 'hud__name', 'Loading');
  levelBox.append(badge, nameEl);

  const stats = el('div', 'hud__stats');
  const apples = statBlock('Apples');
  const moves = statBlock('Moves');
  const best = statBlock('Best');
  stats.append(apples.wrap, moves.wrap, best.wrap);

  const levelsBtn = button('btn btn--ghost hud__levels', 'Levels', () => fire('onOpenLevels'));
  levelsBtn.append(el('kbd', null, 'Esc'));

  hud.append(levelBox, stats, levelsBtn);

  /* -------------------------------------------------------------- stage -- */

  const stage = el('div', 'stage');
  const frame = el('div', 'frame');
  const canvas = el('canvas', 'board');
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', 'Puzzle grid');
  frame.append(canvas);

  const overlays = el('div', 'overlays');

  const win = buildOverlay('overlay--win', [
    ['Next level', 'btn btn--primary', () => fire('onNextLevel')],
    ['Replay', 'btn', () => fire('onReplay')],
    ['Level select', 'btn btn--ghost', () => fire('onOpenLevels')],
  ]);
  const death = buildOverlay('overlay--death', [
    ['Undo', 'btn btn--primary', () => fire('onUndo')],
    ['Restart', 'btn', () => fire('onRestart')],
    ['Level select', 'btn btn--ghost', () => fire('onOpenLevels')],
  ]);

  overlays.append(win.node, death.node);
  stage.append(frame, overlays);

  /* --------------------------------------------------------------- hint -- */

  const hint = el('p', 'hint');
  hint.append(
    hintKeys(['←', '↑', '↓', '→'], 'move'),
    hintKeys(['W', 'A', 'S', 'D'], ''),
    hintKeys(['U'], 'undo'),
    hintKeys(['R'], 'restart'),
    hintKeys(['Esc'], 'levels')
  );

  const notice = el('p', 'notice');
  notice.hidden = true;
  notice.setAttribute('role', 'status');

  /* ------------------------------------------------------- level select -- */

  const modal = el('div', 'modal');
  modal.hidden = true;
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-modal', 'true');
  modal.setAttribute('aria-label', 'Level select');

  const panel = el('div', 'modal__panel');
  const modalHead = el('div', 'modal__head');
  modalHead.append(el('h2', 'modal__title', 'Select level'));
  const closeBtn = button('btn btn--ghost modal__close', 'Close', () => fire('onCloseLevels'));
  modalHead.append(closeBtn);
  const grid = el('div', 'levelgrid');
  panel.append(modalHead, grid, el('p', 'modal__foot', 'Beat a level to unlock the next one.'));
  modal.append(panel);
  modal.addEventListener('mousedown', (event) => {
    if (event.target === modal) fire('onCloseLevels');
  });
  modal.addEventListener('keydown', (event) => trapTab(event, modal));

  root.append(hud, stage, hint, notice, modal);

  /* ------------------------------------------------------------- state -- */

  let openOverlay = null; // win | death overlay node, or null
  let returnFocus = null;

  function buildOverlay(kind, actions) {
    const node = el('div', `overlay ${kind}`);
    node.hidden = true;
    node.setAttribute('role', 'dialog');
    node.setAttribute('aria-modal', 'true');
    const card = el('div', 'overlay__card');
    const title = el('h2', 'overlay__title', '');
    const detail = el('p', 'overlay__detail', '');
    const meta = el('p', 'overlay__meta', '');
    const row = el('div', 'overlay__actions');
    const buttons = actions.map(([label, cls, onClick]) => {
      const b = button(cls, label, onClick);
      row.append(b);
      return b;
    });
    card.append(title, detail, meta, row);
    node.append(card);
    node.addEventListener('keydown', (event) => trapTab(event, node));
    return { node, title, detail, meta, actions: buttons };
  }

  function hintKeys(keys, label) {
    const span = el('span', 'hint__item');
    for (const k of keys) span.append(el('kbd', null, k));
    if (label) span.append(el('span', 'hint__label', label));
    return span;
  }

  function focusables(container) {
    return [...container.querySelectorAll('button:not([disabled])')];
  }

  function trapTab(event, container) {
    if (event.key !== 'Tab') return;
    const items = focusables(container);
    if (items.length === 0) return;
    const first = items[0];
    const last = items[items.length - 1];
    const active = document.activeElement;
    if (event.shiftKey && (active === first || !container.contains(active))) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  }

  function rememberFocus() {
    const active = document.activeElement;
    returnFocus = active && active !== document.body ? active : null;
  }

  function restoreFocus() {
    if (returnFocus && returnFocus.isConnected) returnFocus.focus();
    returnFocus = null;
  }

  function show(overlay) {
    rememberFocus();
    openOverlay = overlay.node;
    overlay.node.hidden = false;
    // Defer so the element is laid out before it takes focus.
    requestAnimationFrame(() => {
      const first = focusables(overlay.node)[0];
      first?.focus();
    });
  }

  /* ----------------------------------------------------------- methods -- */

  function setLevel({ number, total, name, best: bestMoves }) {
    badge.textContent = number == null ? '--' : String(number).padStart(2, '0');
    badge.title = total ? `Level ${number} of ${total}` : '';
    nameEl.textContent = name ?? '';
    best.value.textContent = bestMoves == null ? '—' : String(bestMoves);
  }

  function update({ apples: applesLeft, moves: moveCount, best: bestMoves } = {}) {
    if (applesLeft != null) apples.value.textContent = String(applesLeft);
    if (moveCount != null) moves.value.textContent = String(moveCount);
    if (bestMoves !== undefined) best.value.textContent = bestMoves == null ? '—' : String(bestMoves);
  }

  function showWin({ moves: moveCount, best: bestMoves, isNewBest, hasNext }) {
    win.title.textContent = 'Level clear';
    win.detail.textContent = `Solved in ${moveCount} ${moveCount === 1 ? 'move' : 'moves'}.`;
    win.meta.textContent = isNewBest
      ? 'New personal best!'
      : bestMoves != null
        ? `Your best: ${bestMoves} moves.`
        : '';
    win.meta.classList.toggle('is-highlight', Boolean(isNewBest));
    const next = win.actions[0];
    next.disabled = !hasNext;
    next.textContent = hasNext ? 'Next level' : 'All levels done';
    show(win);
  }

  function showDeath(cause) {
    const copy = CAUSE_COPY[cause] ?? { title: 'You died', detail: 'The run ended.' };
    death.title.textContent = copy.title;
    death.detail.textContent = copy.detail;
    death.meta.textContent = 'Undo takes back the fatal move — death is never a dead end.';
    show(death);
  }

  function hideOverlay() {
    if (!openOverlay) return;
    openOverlay.hidden = true;
    openOverlay = null;
    restoreFocus();
  }

  function isOverlayOpen() {
    return openOverlay !== null;
  }

  /**
   * Render the level grid.
   * @param {Array<{id: string, number: number, name: string, unlocked: boolean,
   *                best: number|null, current: boolean, completed: boolean}>} tiles
   */
  function setLevels(tiles) {
    grid.replaceChildren(
      ...tiles.map((tile) => {
        const classes = ['tile'];
        if (!tile.unlocked) classes.push('tile--locked');
        if (tile.completed) classes.push('tile--done');
        if (tile.current) classes.push('tile--current');
        const node = el('button', classes.join(' '));
        node.type = 'button';
        node.disabled = !tile.unlocked;
        node.append(el('span', 'tile__num', String(tile.number).padStart(2, '0')));
        node.append(
          el(
            'span',
            'tile__meta',
            tile.unlocked ? (tile.best != null ? `${tile.best} mv` : '—') : '🔒'
          )
        );
        node.setAttribute(
          'aria-label',
          tile.unlocked
            ? `Level ${tile.number}, ${tile.name}${tile.best != null ? `, best ${tile.best} moves` : ', unplayed'}`
            : `Level ${tile.number}, locked`
        );
        if (tile.current) node.setAttribute('aria-current', 'true');
        if (tile.unlocked) node.addEventListener('click', () => fire('onSelectLevel', tile.id));
        return node;
      })
    );
  }

  function openLevels() {
    if (!modal.hidden) return;
    rememberFocus();
    modal.hidden = false;
    requestAnimationFrame(() => {
      const current = grid.querySelector('.tile--current:not([disabled])');
      (current ?? focusables(grid)[0] ?? closeBtn).focus();
    });
  }

  function closeLevels() {
    if (modal.hidden) return;
    modal.hidden = true;
    restoreFocus();
  }

  function isLevelsOpen() {
    return !modal.hidden;
  }

  /** Direction-aware bump telling the player a move was rejected. */
  function nudge(dir) {
    const map = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };
    const [dx, dy] = map[dir] ?? [0, 0];
    frame.style.setProperty('--nudge-x', `${dx * 8}px`);
    frame.style.setProperty('--nudge-y', `${dy * 8}px`);
    frame.classList.remove('is-nudging');
    void frame.offsetWidth; // restart the animation
    frame.classList.add('is-nudging');
  }

  frame.addEventListener('animationend', () => frame.classList.remove('is-nudging'));

  function setNotice(text) {
    notice.textContent = text ?? '';
    notice.hidden = !text;
  }

  /** Tell the layout the level's aspect ratio so the frame hugs the grid. */
  function setAspect(w, h) {
    if (w > 0 && h > 0) stage.style.setProperty('--stage-ratio', String(w / h));
  }

  /**
   * Call `fn` whenever the canvas' box changes — the frame is sized from the
   * level's aspect ratio, so it can resize without the window doing so.
   *
   * @returns {() => void} stop observing
   */
  function onStageResize(fn) {
    if (typeof ResizeObserver !== 'function') return () => {};
    // The renderer only rewrites the canvas' backing-store attributes, which
    // cannot change the frame's box, so this cannot feed back on itself.
    const observer = new ResizeObserver(() => fn());
    observer.observe(frame);
    return () => observer.disconnect();
  }

  return {
    canvas,
    setLevel,
    setAspect,
    onStageResize,
    update,
    showWin,
    showDeath,
    hideOverlay,
    isOverlayOpen,
    setLevels,
    openLevels,
    closeLevels,
    isLevelsOpen,
    nudge,
    setNotice,
  };
}
