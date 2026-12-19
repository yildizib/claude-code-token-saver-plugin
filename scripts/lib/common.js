'use strict';
/**
 * Shared helpers for all hooks.
 * Design rule: every hook FAILS OPEN. Any error results in exit code 0 and no
 * output, so the plugin can never block or corrupt a session.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

function readStdin() {
  try {
    return fs.readFileSync(0, 'utf8');
  } catch {
    return '';
  }
}

function parseInput() {
  const raw = readStdin();
  if (!raw.trim()) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function envInt(name, def) {
  const v = process.env[name];
  if (v === undefined || v === '') return def;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : def;
}

function envBool(name, def) {
  const v = process.env[name];
  if (v === undefined || v === '') return def;
  return !(v === '0' || v.toLowerCase() === 'false');
}

function isDisabled() {
  return process.env.TOKEN_SAVER_DISABLE === '1';
}

/** Persistent data dir (plugin data dir when available, else the OS temp dir). */
function dataDir() {
  const d = process.env.CLAUDE_PLUGIN_DATA || path.join(os.tmpdir(), 'claude-token-saver');
  fs.mkdirSync(d, { recursive: true });
  return d;
}

function safeId(id) {
  return String(id || 'unknown').replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 80);
}

/** Context of the hook invocation in progress (added to every log entry). */
let ctx = {};

function emit(obj) {
  process.stdout.write(JSON.stringify(obj));
}

/** Append one JSON line to the audit log (best effort). */
function log(entry) {
  if (!envBool('TOKEN_SAVER_LOG', true)) return;
  try {
    const file = path.join(dataDir(), 'log.jsonl');
    try {
      if (fs.statSync(file).size > 5 * 1024 * 1024) fs.renameSync(file, file + '.1');
    } catch {
      /* no log yet */
    }
    fs.appendFileSync(file, JSON.stringify({ ts: new Date().toISOString(), project: ctx.project, ...entry }) + '\n');
  } catch {
    /* logging must never break a hook */
  }
}

/** Run a hook body with fail-open semantics. */
function run(hookName, fn) {
  try {
    if (isDisabled()) return;
    const input = parseInput();
    if (!input) return;
    // CLAUDE_PROJECT_DIR is stable for the session; cwd may change after a `cd`.
    ctx = { project: process.env.CLAUDE_PROJECT_DIR || (typeof input.cwd === 'string' ? input.cwd : undefined) };
    fn(input);
  } catch (err) {
    log({ hook: hookName, action: 'error', error: String((err && err.message) || err) });
  }
  process.exitCode = 0;
}

module.exports = { envInt, envBool, isDisabled, dataDir, safeId, emit, log, run };
