#!/usr/bin/env node
/**
 * Level verifier — the real test suite for level design.
 *
 * Exhaustively explores every level's reachable state space with the shipped
 * rules engine and asserts the level is a puzzle: solvable, non-trivial, and
 * not so forgiving that any move order works.
 *
 * Usage:
 *   node tools/verify-levels.mjs                 # verify src/levels.js
 *   node tools/verify-levels.mjs --file x.json   # verify a JSON array of defs
 *   node tools/verify-levels.mjs --only 07       # one level
 *   node tools/verify-levels.mjs --solution 07   # print the optimal solution
 *   node tools/verify-levels.mjs --json          # machine-readable report
 *
 * Exits non-zero if any level fails.
 */

import { readFileSync } from 'node:fs';
import { parseLevel } from '../src/rules.js';
import { analyze } from '../src/solver.js';
import { LEVEL_DEFS, TIER_BANDS } from '../src/levels.js';

const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? (args[i + 1] ?? true) : null;
};

const filePath = flag('--file');
const only = flag('--only');
const showSolution = flag('--solution');
const asJson = args.includes('--json');

const defs = filePath
  ? JSON.parse(readFileSync(filePath, 'utf8'))
  : LEVEL_DEFS;

const selected = only && only !== true ? defs.filter((d) => d.id === only) : defs;
if (selected.length === 0) {
  console.error(`no levels matched${only ? ` --only ${only}` : ''}`);
  process.exit(1);
}

const report = [];
let failures = 0;

for (const def of selected) {
  const row = { id: def.id, name: def.name ?? def.id, tier: def.tier ?? 'intro', problems: [] };

  let level;
  try {
    level = parseLevel(def);
  } catch (err) {
    row.problems.push(err.message);
    report.push(row);
    failures += 1;
    continue;
  }

  row.apples = level.apples.length;
  row.size = `${level.w}x${level.h}`;
  row.startLength = level.startWorm.length;

  if (level.apples.length < 1) {
    row.problems.push('no apples — growth must be part of every puzzle');
  }

  const result = analyze(level);
  row.solvable = result.solvable;
  row.optimal = result.optimal;
  row.reachable = result.reachable;
  row.solvableFraction = Number(result.solvableFraction.toFixed(3));
  row.deadEnds = result.deadEnds;
  row.truncated = result.truncated;
  row.solution = result.solution;

  if (result.truncated) {
    row.problems.push('state space exceeded the search cap — level is too large');
  }
  if (!result.solvable) {
    row.problems.push('UNSOLVABLE');
  } else {
    const band = TIER_BANDS[row.tier];
    if (!band) {
      row.problems.push(`unknown tier '${row.tier}'`);
    } else if (result.optimal < band.min) {
      row.problems.push(`too easy: optimal ${result.optimal} < ${band.min} for tier '${row.tier}'`);
    } else if (result.optimal > band.max) {
      row.problems.push(`too long: optimal ${result.optimal} > ${band.max} for tier '${row.tier}'`);
    }
    if (band && result.solvableFraction > band.maxForgiveness) {
      row.problems.push(
        `too forgiving: ${(result.solvableFraction * 100).toFixed(1)}% of reachable states can still win, ` +
        `ceiling for tier '${row.tier}' is ${(band.maxForgiveness * 100).toFixed(0)}%`
      );
    }
  }

  if (row.problems.length > 0) failures += 1;
  report.push(row);
}

if (asJson) {
  console.log(JSON.stringify({ ok: failures === 0, failures, levels: report }, null, 2));
  process.exit(failures === 0 ? 0 : 1);
}

const pad = (s, n) => String(s).padEnd(n);
console.log(
  pad('id', 4) + pad('name', 18) + pad('tier', 11) + pad('size', 7) +
  pad('apples', 8) + pad('optimal', 9) + pad('states', 9) + pad('canwin%', 9) + 'status'
);
console.log('-'.repeat(84));

for (const row of report) {
  const status = row.problems.length === 0 ? 'ok' : 'FAIL';
  console.log(
    pad(row.id, 4) + pad(row.name, 18) + pad(row.tier, 11) + pad(row.size ?? '-', 7) +
    pad(row.apples ?? '-', 8) + pad(row.optimal ?? '-', 9) + pad(row.reachable ?? '-', 9) +
    pad(row.solvableFraction ?? '-', 9) + status
  );
  for (const p of row.problems) console.log(`      ${p}`);
}

if (showSolution && showSolution !== true) {
  const row = report.find((r) => r.id === showSolution);
  if (row?.solution) {
    console.log(`\nlevel ${row.id} optimal (${row.solution.length} moves):`);
    console.log('  ' + row.solution.join(' '));
  }
}

console.log('');
console.log(failures === 0 ? `all ${report.length} levels ok` : `${failures}/${report.length} levels FAILED`);
process.exit(failures === 0 ? 0 : 1);
