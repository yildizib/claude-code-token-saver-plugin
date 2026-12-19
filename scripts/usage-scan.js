#!/usr/bin/env node
'use strict';
/** Stop / SessionStart hook: keep <data dir>/usage.json current (incremental, time-boxed). */
const path = require('path');
const { dataDir, envInt, run } = require('./lib/common');
const { scanUsage, projectsDir, encodeProject } = require('./lib/usage');

const cacheFile = () => path.join(dataDir(), 'usage.json');
const budgetMs = () => envInt('TOKEN_SAVER_USAGE_BUDGET_MS', 4000);

if (process.argv.includes('--scan')) {
  // Called by the side panel itself (no hook input): put the current session first.
  try {
    const session = process.env.CLAUDE_CODE_SESSION_ID;
    const project = process.env.CLAUDE_PROJECT_DIR;
    const first =
      session && project
        ? path.join(projectsDir(), encodeProject(project), `${session}.jsonl`)
        : undefined;
    scanUsage({ cacheFile: cacheFile(), first, budgetMs: budgetMs() });
  } catch {
    /* best effort */
  }
} else {
  run('usage-scan', (input) => {
    scanUsage({
      cacheFile: cacheFile(),
      first: typeof input.transcript_path === 'string' ? input.transcript_path : undefined,
      budgetMs: budgetMs(),
    });
  });
}
