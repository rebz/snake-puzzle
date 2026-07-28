#!/usr/bin/env node
/**
 * End-to-end browser smoke test.
 *
 * Drives the real page in headless Chrome over the DevTools protocol with real
 * key events — the unit tests prove the rules, this proves the wiring: that the
 * modules load, input reaches the state machine, the renderer paints, overlays
 * appear, and progress survives a reload.
 *
 * No dependencies; uses Node's built-in WebSocket and fetch.
 *
 * Usage:
 *   node tools/smoke-test.mjs                 # serves the repo itself
 *   CHROME=/path/to/chrome node tools/smoke-test.mjs
 *   node tools/smoke-test.mjs --keep-shots    # write PNGs to /tmp
 */

import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { writeFileSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DIRECTIONS, initialState, parseLevel, stateKey, step } from '../src/rules.js';
import { solve } from '../src/solver.js';
import { LEVEL_DEFS } from '../src/levels.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const KEEP_SHOTS = process.argv.includes('--keep-shots');

const MIME = {
  '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.css': 'text/css', '.json': 'application/json', '.png': 'image/png',
};

const KEYS = {
  ArrowUp: [38, 'ArrowUp'], ArrowDown: [40, 'ArrowDown'],
  ArrowLeft: [37, 'ArrowLeft'], ArrowRight: [39, 'ArrowRight'],
  u: [85, 'KeyU'], r: [82, 'KeyR'], n: [78, 'KeyN'], Escape: [27, 'Escape'],
};
const DIR_KEY = { up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight' };

/* ------------------------------------------------------------- static server */

function serve(port) {
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://x');
      let path = normalize(decodeURIComponent(url.pathname));
      if (path.endsWith('/')) path += 'index.html';
      const file = join(ROOT, path);
      if (!file.startsWith(ROOT)) throw new Error('escape');
      const body = await readFile(file);
      res.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream' });
      res.end(body);
    } catch {
      res.writeHead(404).end('not found');
    }
  });
  return new Promise((resolve) => server.listen(port, () => resolve(server)));
}

/* --------------------------------------------------------------- CDP client */

class Cdp {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.pending = new Map();
    this.consoleErrors = [];
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id !== undefined) {
        const p = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) p.reject(new Error(JSON.stringify(msg.error)));
        else p.resolve(msg.result);
        return;
      }
      if (msg.method === 'Runtime.exceptionThrown') {
        const d = msg.params.exceptionDetails;
        this.consoleErrors.push(`EXCEPTION ${d.exception?.description ?? d.text}`);
      }
      if (msg.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(msg.params.type)) {
        const text = msg.params.args.map((a) => a.value ?? a.description ?? '?').join(' ');
        this.consoleErrors.push(`console.${msg.params.type}: ${text}`);
      }
    });
  }

  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async evaluate(expression) {
    const r = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? 'eval failed');
    return r.result.value;
  }

  async key(name) {
    const [code, dom] = KEYS[name];
    const base = { windowsVirtualKeyCode: code, nativeVirtualKeyCode: code, key: name, code: dom };
    await this.send('Input.dispatchKeyEvent', { type: 'keyDown', ...base });
    await this.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
    await sleep(90);
  }

  async shot(name) {
    if (!KEEP_SHOTS) return;
    const { data } = await this.send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(`/tmp/smoke-${name}.png`, Buffer.from(data, 'base64'));
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Shortest move sequence that kills the worm, found with the rules engine.
 *
 * Derived rather than hard-coded so the test keeps working when levels change —
 * hand-guessed key sequences silently degrade into no-ops the moment a level is
 * edited, which is exactly how a smoke test starts lying to you.
 *
 * @returns {{moves: string[], cause: string} | null}
 */
function findFatalSequence(level) {
  const start = initialState(level);
  const seen = new Set([stateKey(start)]);
  let frontier = [{ state: start, path: [] }];
  for (let depth = 0; depth < 14 && frontier.length; depth++) {
    const next = [];
    for (const node of frontier) {
      for (const dir of DIRECTIONS) {
        const result = step(level, node.state, dir);
        if (result.status === 'illegal') continue;
        const path = [...node.path, dir];
        if (result.status === 'dead') return { moves: path, cause: result.state.death };
        if (result.status === 'win') continue;
        const key = stateKey(result.state);
        if (seen.has(key)) continue;
        seen.add(key);
        next.push({ state: result.state, path });
      }
    }
    frontier = next;
  }
  return null;
}

async function attach(port) {
  for (let i = 0; i < 60; i++) {
    try {
      const targets = await fetch(`http://127.0.0.1:${port}/json`).then((r) => r.json());
      const page = targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
      if (page) {
        const ws = new WebSocket(page.webSocketDebuggerUrl);
        await new Promise((res, rej) => {
          ws.addEventListener('open', res, { once: true });
          ws.addEventListener('error', rej, { once: true });
        });
        return new Cdp(ws);
      }
    } catch { /* chrome not up yet */ }
    await sleep(250);
  }
  throw new Error('could not attach to Chrome');
}

/* ------------------------------------------------------------------- checks */

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log(`${ok ? '  ok  ' : ' FAIL '} ${name}${detail ? ' — ' + detail : ''}`);
}

async function main() {
  const PORT = 8123;
  const DEBUG_PORT = 9333;
  const server = await serve(PORT);

  const chrome = spawn(CHROME, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    `--remote-debugging-port=${DEBUG_PORT}`,
    '--user-data-dir=/tmp/snake-smoke-profile',
    '--window-size=1440,900',
    `http://localhost:${PORT}/`,
  ], { stdio: 'ignore' });

  let cdp;
  try {
    cdp = await attach(DEBUG_PORT);
    await cdp.send('Runtime.enable');
    await cdp.send('Page.enable');
    await sleep(1200);

    // Clear any progress left by a previous run so unlock state is deterministic.
    await cdp.evaluate('localStorage.clear()');
    await cdp.send('Page.reload');
    await sleep(1400);

    const title = await cdp.evaluate('document.title');
    check('page loads', typeof title === 'string' && title.length > 0, title);

    const canvasPainted = await cdp.evaluate(`(() => {
      const c = document.querySelector('canvas');
      if (!c) return 'no canvas';
      if (c.width < 100 || c.height < 100) return 'canvas has no backing store: ' + c.width + 'x' + c.height;
      return 'ok';
    })()`);
    check('canvas is present and sized', canvasPainted === 'ok', canvasPainted);

    await cdp.shot('01-start');

    // --- solve level 01, playing the solver's own answer
    const solveLevel = async (def) => {
      for (const dir of solve(parseLevel(def))) await cdp.key(DIR_KEY[dir]);
      await sleep(700);
    };
    await solveLevel(LEVEL_DEFS[0]);
    await cdp.shot('02-win');

    const bodyText = () => cdp.evaluate('document.body.innerText');
    const afterWin = await bodyText();
    check('winning level 01 shows a win overlay', /complete|solved|win|next/i.test(afterWin),
      afterWin.replace(/\s+/g, ' ').slice(0, 90));

    const progressed = await cdp.evaluate(`JSON.stringify(Object.entries(localStorage).map(([k,v]) => k + '=' + v).join(' | '))`);
    check('win is written to localStorage', /01/.test(progressed), progressed.slice(0, 120));

    // --- progress survives a reload
    await cdp.send('Page.reload');
    await sleep(1400);
    const afterReload = await cdp.evaluate(`JSON.stringify(Object.entries(localStorage).map(([k,v]) => k + '=' + v).join(' | '))`);
    check('progress survives a reload', /01/.test(afterReload), afterReload.slice(0, 120));

    // --- a win must MERGE into stored progress, not overwrite it.
    //     Regression: progress used to be snapshotted at boot and saved as a
    //     whole blob, so a second tab's win silently erased the first tab's —
    //     which could re-lock a level the player had already beaten.
    const KEY = 'snake-puzzle:progress:v1';
    await cdp.evaluate(
      `localStorage.setItem('${KEY}', JSON.stringify(
         { version: 1, completed: ['01', '07'], best: { '01': 6, '07': 30 } }))`
    );
    await cdp.evaluate(`location.hash = '#level=02'`);
    await sleep(900);
    await solveLevel(LEVEL_DEFS[1]);
    const merged = await cdp.evaluate(`localStorage.getItem('${KEY}')`);
    check('a win merges with progress written by another tab',
      /"07"/.test(merged) && /"01"/.test(merged) && /"02"/.test(merged),
      merged);

    // --- deep link
    await cdp.evaluate(`location.hash = '#level=05'`);
    await sleep(800);
    const onFive = await bodyText();
    check('hash deep-link loads that level', /05|span/i.test(onFive),
      onFive.replace(/\s+/g, ' ').slice(0, 80));

    // --- moves, undo, restart on a real level
    await cdp.key(DIR_KEY.right);
    await cdp.key(DIR_KEY.right);
    await sleep(300);
    const movesAfterTwo = await cdp.evaluate(`(document.body.innerText.match(/moves\\s*(\\d+)/i) || [])[1]`);
    check('moves counter advances', movesAfterTwo === '2', `counter reads ${movesAfterTwo}`);

    await cdp.key('u');
    await sleep(300);
    const movesAfterUndo = await cdp.evaluate(`(document.body.innerText.match(/moves\\s*(\\d+)/i) || [])[1]`);
    check('undo steps the counter back', movesAfterUndo === '1', `counter reads ${movesAfterUndo}`);

    await cdp.key('r');
    await sleep(400);
    const movesAfterRestart = await cdp.evaluate(`(document.body.innerText.match(/moves\\s*(\\d+)/i) || [])[1]`);
    check('restart resets the counter', movesAfterRestart === '0', `counter reads ${movesAfterRestart}`);

    // --- death is reachable and recoverable, on a level that actually has a
    //     fatal move within reach of the start
    const fatalLevel = LEVEL_DEFS
      .map((def) => ({ def, fatal: findFatalSequence(parseLevel(def)) }))
      .find((c) => c.fatal);

    if (!fatalLevel) {
      check('a level with a reachable fatal move exists', false, 'none found in 14 plies');
    } else {
      const { def, fatal } = fatalLevel;
      await cdp.evaluate(`location.hash = '#level=${def.id}'`);
      await sleep(900);
      for (const dir of fatal.moves) await cdp.key(DIR_KEY[dir]);
      await sleep(700);
      await cdp.shot('03-death');
      const afterFatal = await bodyText();
      const died = /abyss|spike|died|dead|lost|again/i.test(afterFatal);
      check(`death by ${fatal.cause} is reported (level ${def.id}, ${fatal.moves.length} moves)`, died,
        afterFatal.replace(/\s+/g, ' ').slice(0, 90));

      if (died) {
        await cdp.key('u');
        await sleep(600);
        const recovered = await bodyText();
        check('undo recovers from death', !/abyss|died|dead/i.test(recovered),
          recovered.replace(/\s+/g, ' ').slice(0, 70));
      }
    }

    // --- level select, from a known progress state so unlock counts are exact
    await cdp.evaluate(
      `localStorage.setItem('${KEY}', JSON.stringify(
         { version: 1, completed: ['01'], best: { '01': 6 } }))`
    );
    await cdp.evaluate(`location.hash = ''`);
    await cdp.send('Page.reload');
    await sleep(1400);
    await cdp.key('Escape');
    await sleep(700);
    await cdp.shot('04-levels');
    const tiles = await cdp.evaluate(`document.querySelectorAll('.levelgrid .tile').length`);
    check('level select shows a tile per level', tiles === LEVEL_DEFS.length,
      `${tiles} tiles, expected ${LEVEL_DEFS.length}`);

    // Only level 01 was beaten, so exactly 01 and 02 should be open.
    const unlocked = await cdp.evaluate(
      `document.querySelectorAll('.levelgrid .tile:not([disabled])').length`
    );
    check('locked levels are actually locked', unlocked === 2,
      `${unlocked} unlocked after beating only level 01, expected 2`);

    // --- no console errors anywhere in the run
    check('no console errors or exceptions', cdp.consoleErrors.length === 0,
      cdp.consoleErrors.slice(0, 3).join(' ; '));
  } finally {
    chrome.kill();
    server.close();
  }

  const failed = results.filter((r) => !r.ok);
  console.log('');
  console.log(failed.length === 0
    ? `all ${results.length} smoke checks passed`
    : `${failed.length}/${results.length} smoke checks FAILED`);
  process.exit(failed.length === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error('smoke test could not run:', err.message);
  process.exit(2);
});
