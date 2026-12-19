#!/usr/bin/env node
'use strict';
/**
 * Summarize the audit log: node scripts/stats.js
 * Shows this session (CLAUDE_CODE_SESSION_ID), this project (CLAUDE_PROJECT_DIR or cwd)
 * and all projects. All token figures are chars / 4 heuristics; "net" subtracts what
 * the model read back from spill files.
 */
const fs = require('fs');
const path = require('path');
const { dataDir } = require('./lib/common');

async function main() {
  const { parseLog, scopes, formatTokens } = await import('../hooks/aggregate.mjs');
  const file = path.join(dataDir(), 'log.jsonl');
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    console.log(`No log found at ${file}`);
    return;
  }
  const entries = parseLog(text);
  const s = scopes(entries, {
    session: process.env.CLAUDE_CODE_SESSION_ID,
    project: process.env.CLAUDE_PROJECT_DIR || process.cwd(),
  });
  console.log(`Log: ${file}  (${entries.length} entries)\n`);
  const row = (label, x) =>
    console.log(
      `${label.padEnd(10)} saved ~${formatTokens(x.totalNetTokens).padStart(6)}  ` +
        `truncations ${String(x.truncations).padStart(3)} (net ~${formatTokens(x.truncationNetTokens)}, read back ~${formatTokens(x.readBackTokens)})  ` +
        `blocked reads ${String(x.readBlocks).padStart(3)} (~${formatTokens(x.blockedReadTokens)})  ` +
        `nudges ${x.nudges}  budget warnings ${x.budgetWarns}`
    );
  row('Session', s.session);
  row('Project', s.project);
  row('Global', s.global);
  console.log(`\nGlobal covers ${s.global.sessions} sessions.`);
  console.log('Estimates only. For ground truth, compare real usage with TOKEN_SAVER_DISABLE=1 on the same task.');
}
main();
