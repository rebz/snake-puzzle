/**
 * Progress persistence.
 *
 * Everything lives under one versioned key. The store is treated as hostile
 * input: anything unparseable, wrong-versioned or wrong-shaped degrades to a
 * fresh progress object rather than throwing, because bad storage must never
 * brick the game. localStorage itself may also be missing or throw (private
 * browsing, disabled cookies), so every access is guarded.
 *
 * Progress is immutable: recordWin() returns a new object.
 */

export const PROGRESS_VERSION = 1;
export const STORAGE_KEY = 'snake-puzzle:progress:v1';

/** A brand new, empty progress object. */
export function freshProgress() {
  return { version: PROGRESS_VERSION, completed: [], best: {} };
}

/** localStorage if it is usable, else null. Never throws. */
function store() {
  try {
    const s = globalThis.localStorage;
    if (!s) return null;
    const probe = `${STORAGE_KEY}:probe`;
    s.setItem(probe, '1');
    s.removeItem(probe);
    return s;
  } catch {
    return null;
  }
}

/** True when progress can actually be persisted (false in private browsing). */
export function isStorageAvailable() {
  return store() !== null;
}

/** Coerce arbitrary data into a valid progress object, dropping junk. */
function sanitize(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return freshProgress();
  if (raw.version !== PROGRESS_VERSION) return freshProgress();

  const completed = [];
  if (Array.isArray(raw.completed)) {
    for (const id of raw.completed) {
      if (typeof id === 'string' && id.length > 0 && !completed.includes(id)) completed.push(id);
    }
  }

  const best = {};
  const rawBest = raw.best;
  if (rawBest && typeof rawBest === 'object' && !Array.isArray(rawBest)) {
    for (const [id, moves] of Object.entries(rawBest)) {
      const n = Number(moves);
      if (typeof id === 'string' && Number.isFinite(n) && n > 0) best[id] = Math.floor(n);
    }
  }

  return { version: PROGRESS_VERSION, completed, best };
}

/** Read progress from localStorage; always returns a valid object. */
export function loadProgress() {
  const s = store();
  if (!s) return freshProgress();
  let raw = null;
  try {
    raw = s.getItem(STORAGE_KEY);
  } catch {
    return freshProgress();
  }
  if (!raw) return freshProgress();
  try {
    return sanitize(JSON.parse(raw));
  } catch {
    return freshProgress();
  }
}

/**
 * Persist progress.
 * @returns {boolean} whether it was actually written.
 */
export function saveProgress(progress) {
  const s = store();
  if (!s) return false;
  try {
    s.setItem(STORAGE_KEY, JSON.stringify(sanitize(progress)));
    return true;
  } catch {
    return false;
  }
}

/**
 * Record a win. Pure — returns a new progress object.
 *
 * @param {object} progress
 * @param {string} levelId
 * @param {number} moves
 */
export function recordWin(progress, levelId, moves) {
  const p = sanitize(progress);
  if (typeof levelId !== 'string' || levelId.length === 0) return p;

  const completed = p.completed.includes(levelId) ? p.completed : [...p.completed, levelId];
  const best = { ...p.best };
  const n = Number(moves);
  if (Number.isFinite(n) && n > 0) {
    const prior = best[levelId];
    if (!Number.isFinite(prior) || n < prior) best[levelId] = Math.floor(n);
  }

  return { version: PROGRESS_VERSION, completed, best };
}

/** Best move count for a level, or null. */
export function bestFor(progress, levelId) {
  const best = progress?.best?.[levelId];
  return Number.isFinite(best) ? best : null;
}

/** True once the level has been beaten. */
export function isCompleted(progress, levelId) {
  return Array.isArray(progress?.completed) && progress.completed.includes(levelId);
}

/**
 * Unlock rule: the first level is always open, and every other level opens once
 * the one before it is completed.
 *
 * @param {string} levelId
 * @param {Array<{id: string}>} defs  level definitions, in play order
 * @param {object} progress
 */
export function isUnlocked(levelId, defs, progress) {
  if (!Array.isArray(defs)) return false;
  const i = defs.findIndex((d) => d && d.id === levelId);
  if (i < 0) return false;
  if (i === 0) return true;
  const previous = defs[i - 1];
  return isCompleted(sanitize(progress), previous.id);
}
