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
  const { parseLog, scopes, formatTokens, withUsage, formatPercent } = await import('../hooks/aggregate.mjs');
  const file = path.join(dataDir(), 'log.jsonl');
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    console.log(`No log found at ${file}`);
    return;
  }
  const entries = parseLog(text);
  const ids = {
    session: process.env.CLAUDE_CODE_SESSION_ID,
    project: process.env.CLAUDE_PROJECT_DIR || process.cwd(),
  };
  let usage = { files: {} };
  try {
    usage = JSON.parse(fs.readFileSync(path.join(dataDir(), 'usage.json'), 'utf8'));
  } catch {
    /* run scripts/usage-scan.js (or start a session) to create it */
  }
  const s = withUsage(scopes(entries, ids), usage, ids);
  console.log(`Log: ${file}  (${entries.length} entries)\n`);
  const row = (label, x) =>
    console.log(
      `${label.padEnd(8)} saved ~${formatTokens(x.totalNetTokens).padStart(6)} (${formatPercent(x.percentSaved).padStart(5)} of ${formatTokens(x.newInputTokens + x.totalNetTokens)} new input)  ` +
        `truncations ${String(x.truncations).padStart(3)} (net ~${formatTokens(x.truncationNetTokens)}, read back ~${formatTokens(x.readBackTokens)})  ` +
        `blocked reads ${String(x.readBlocks).padStart(3)} (~${formatTokens(x.blockedReadTokens)})  ` +
        `nudges ${x.nudges}  budget warnings ${x.budgetWarns}`
    );
  row('Session', s.session);
  row('Project', s.project);
  row('Global', s.global);
  if (!Object.keys(usage.files).length) console.log('\nNo usage data yet: run `node scripts/usage-scan.js` or start a session.');
  console.log(`\nGlobal covers ${s.global.sessions} sessions.`);
  console.log('Estimates only. For ground truth, compare real usage with TOKEN_SAVER_DISABLE=1 on the same task.');
}
main();
