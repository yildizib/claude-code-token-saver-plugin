#!/usr/bin/env node
'use strict';
/**
 * Summarize the audit log: node scripts/stats.js
 *
 * All token figures are heuristics (chars / 4). "Net" subtracts what the model read
 * back from spill files, because that reading spends the savings again.
 */
const fs = require('fs');
const path = require('path');
const { dataDir } = require('./lib/common');

const file = path.join(dataDir(), 'log.jsonl');
let lines;
try {
  lines = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean);
} catch {
  console.log(`No log found at ${file}`);
  process.exit(0);
}

const counts = {};
const sessions = new Set();
let truncSaved = 0;
let spillRead = 0;
let readAvoided = 0;
for (const l of lines) {
  let e;
  try {
    e = JSON.parse(l);
  } catch {
    continue;
  }
  counts[`${e.hook}:${e.action}`] = (counts[`${e.hook}:${e.action}`] || 0) + 1;
  if (e.session) sessions.add(e.session);
  if (e.action === 'truncate') truncSaved += e.originalChars - e.keptChars;
  if (e.action === 'spill-read') spillRead += e.chars || 0;
  if (e.action === 'deny') readAvoided += e.avoidedChars || 0;
}

const tok = (c) => Math.round(c / 4);
const netTrunc = Math.max(0, truncSaved - spillRead);

console.log(`Log: ${file}  (${lines.length} entries, ${sessions.size} sessions)`);
for (const [k, v] of Object.entries(counts).sort()) console.log(`  ${k.padEnd(28)} ${v}`);
console.log('');
console.log('Estimated tokens (chars/4):');
console.log(`  Bash truncation, gross saved   ~${tok(truncSaved)}`);
console.log(`  minus read back from spill     ~${tok(spillRead)}`);
console.log(`  Bash truncation, NET           ~${tok(netTrunc)}`);
console.log(`  Redundant reads blocked        ~${tok(readAvoided)}  (upper bound: assumes the model would not have used Grep instead)`);
console.log(`  TOTAL (net)                    ~${tok(netTrunc + readAvoided)}`);
console.log('');
console.log('These are estimates. For ground truth, compare real usage with TOKEN_SAVER_DISABLE=1 on the same task.');
