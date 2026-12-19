#!/usr/bin/env node
'use strict';
/** Summarize the audit log: node scripts/stats.js */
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
let savedChars = 0;
for (const l of lines) {
  let e;
  try {
    e = JSON.parse(l);
  } catch {
    continue;
  }
  const k = `${e.hook}:${e.action}`;
  counts[k] = (counts[k] || 0) + 1;
  if (e.action === 'truncate') savedChars += e.originalChars - e.keptChars;
}
console.log(`Log: ${file}`);
for (const [k, v] of Object.entries(counts).sort()) console.log(`  ${k.padEnd(28)} ${v}`);
console.log(`Estimated tokens saved by truncation: ~${Math.round(savedChars / 4)} (chars/4 heuristic)`);
