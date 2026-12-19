#!/usr/bin/env node
'use strict';
/**
 * node scripts/log-event.js <action> '<json>'
 * Lets the side-panel module write to the audit log (it cannot append to files itself).
 * Only known actions are accepted.
 */
const { log } = require('./lib/common');

const ACTIONS = new Set(['auto-compact', 'auto-compact-warn', 'auto-compact-failed']);
try {
  const [action, json] = process.argv.slice(2);
  if (ACTIONS.has(action)) {
    const data = json ? JSON.parse(json) : {};
    const keep = {};
    for (const k of ['percent', 'threshold', 'mode', 'tokensBefore', 'tokensAfter', 'error']) {
      if (data[k] !== undefined) keep[k] = typeof data[k] === 'string' ? data[k].slice(0, 200) : data[k];
    }
    log({ hook: 'panel', session: process.env.CLAUDE_CODE_SESSION_ID, project: process.env.CLAUDE_PROJECT_DIR, action, ...keep });
  }
} catch {
  /* logging must never matter */
}
