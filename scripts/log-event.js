#!/usr/bin/env node
'use strict';
/**
 * node scripts/log-event.js <action> '<json>'
 * Lets the side-panel module write to the audit log (it cannot append to files itself).
 * Only known actions are accepted.
 */
const { log } = require('./lib/common');
const adaptive = require('./lib/adaptive');

const ACTIONS = new Set(['auto-compact', 'auto-compact-warn', 'auto-compact-failed']);
try {
  const [action, json] = process.argv.slice(2);
  if (action === 'context-fill') {
    // not an audit entry: the current fill, for the adaptive truncation limits
    const data = json ? JSON.parse(json) : {};
    if (process.env.CLAUDE_CODE_SESSION_ID && Number.isFinite(data.percent)) {
      adaptive.writeFill(process.env.CLAUDE_CODE_SESSION_ID, data.percent);
    }
  } else if (ACTIONS.has(action)) {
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
