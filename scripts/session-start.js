#!/usr/bin/env node
'use strict';
/**
 * SessionStart: reset per-session state after startup/clear/compact (the context is
 * new or rewritten, so read history and the budget estimate no longer apply) and
 * prune old state and spill files. Injects NO context.
 */
const fs = require('fs');
const path = require('path');
const { dataDir, log, run } = require('./lib/common');
const state = require('./lib/state');

const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

function prune(dir, filter) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    try {
      if (e.isDirectory()) {
        prune(p, filter);
      } else if (filter(e.name) && Date.now() - fs.statSync(p).mtimeMs > MAX_AGE_MS) {
        fs.unlinkSync(p);
      }
    } catch {
      /* ignore */
    }
  }
}

run('session-start', (input) => {
  if (['startup', 'clear', 'compact'].includes(input.source)) {
    state.reset(input.session_id);
    require('./lib/readdelta').dropSnapshots(input.session_id);
    require('./lib/adaptive').clearFill(); // the fill of the old context no longer applies
    log({ hook: 'session-start', session: input.session_id, action: 'reset', source: input.source });
  }
  const dir = dataDir();
  prune(dir, (n) => n.startsWith('state-') || n.startsWith('bash-') || /^[0-9a-f]{16}\.txt$/.test(n));
});
