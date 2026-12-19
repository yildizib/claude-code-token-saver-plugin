#!/usr/bin/env node
'use strict';
/** Stop / SessionStart hook: keep <data dir>/usage.json current (incremental, time-boxed). */
const path = require('path');
const { dataDir, envInt, run } = require('./lib/common');
const { scanUsage } = require('./lib/usage');

run('usage-scan', (input) => {
  scanUsage({
    cacheFile: path.join(dataDir(), 'usage.json'),
    first: typeof input.transcript_path === 'string' ? input.transcript_path : undefined,
    budgetMs: envInt('TOKEN_SAVER_USAGE_BUDGET_MS', 4000),
  });
});
