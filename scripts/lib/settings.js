'use strict';
/**
 * Feature switches, changeable at runtime with `/token-saver <feature> open|close`
 * (which runs scripts/mode.js). Precedence: environment variable > settings.json > default (on).
 */
const fs = require('fs');
const path = require('path');
const { dataDir } = require('./common');

const FEATURES = {
  delta: { env: 'TOKEN_SAVER_READ_DELTA', what: 'Read: changed-lines-only re-reads and overlap trimming' },
  dedup: { env: 'TOKEN_SAVER_DEDUP', what: 'Bash: pointer instead of an identical repeated output' },
  format: { env: 'TOKEN_SAVER_FORMAT', what: 'Bash: JSON minify, test-output summaries and log folding' },
  truncate: { env: 'TOKEN_SAVER_TRUNCATE', what: 'Bash: all output compression incl. head/tail truncation' },
  adaptive: { env: 'TOKEN_SAVER_ADAPTIVE', what: 'Bash: smaller truncation limits as the context window fills' },
  guard: { env: 'TOKEN_SAVER_READ_GUARD', what: 'Read: block identical unchanged re-reads' },
};

function file() {
  return path.join(dataDir(), 'settings.json');
}

function load() {
  try {
    const s = JSON.parse(fs.readFileSync(file(), 'utf8'));
    return s && typeof s.features === 'object' && s.features ? s : { features: {} };
  } catch {
    return { features: {} };
  }
}

function envValue(name) {
  const v = process.env[FEATURES[name].env];
  if (v === undefined || v === '') return undefined;
  return !(v === '0' || v.toLowerCase() === 'false');
}

/** Is the feature on? Unknown names are on. */
function feature(name) {
  if (!FEATURES[name]) return true;
  const e = envValue(name);
  if (e !== undefined) return e;
  const v = load().features[name];
  return v === undefined ? true : !!v;
}

function setFeature(name, on) {
  if (!FEATURES[name]) throw new Error(`unknown feature: ${name}`);
  const s = load();
  s.features[name] = !!on;
  const tmp = `${file()}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(s, null, 2));
  fs.renameSync(tmp, file());
}

/** [{name, on, source: 'env'|'settings'|'default', what}] */
function status() {
  const stored = load().features;
  return Object.keys(FEATURES).map((name) => {
    const e = envValue(name);
    const source = e !== undefined ? 'env' : stored[name] !== undefined ? 'settings' : 'default';
    return { name, on: feature(name), source, what: FEATURES[name].what };
  });
}

// ---- context auto-action: when the window is this full, compact (or just warn) ----

const CONTEXT_DEFAULTS = { enabled: true, threshold: 70, mode: 'compact' };

function contextConfig() {
  const c = load().context || {};
  const threshold = Number.isFinite(c.threshold) && c.threshold >= 30 && c.threshold <= 95 ? c.threshold : CONTEXT_DEFAULTS.threshold;
  const mode = c.mode === 'warn' ? 'warn' : CONTEXT_DEFAULTS.mode;
  let enabled = c.enabled === undefined ? CONTEXT_DEFAULTS.enabled : !!c.enabled;
  const v = process.env.TOKEN_SAVER_CONTEXT;
  const forced = v !== undefined && v !== '';
  if (forced) enabled = !(v === '0' || v.toLowerCase() === 'false');
  return { enabled, threshold, mode, forced };
}

function setContext(patch) {
  const s = load();
  s.context = { ...CONTEXT_DEFAULTS, ...(s.context || {}), ...patch };
  const tmp = `${file()}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(s, null, 2));
  fs.renameSync(tmp, file());
}

module.exports = { FEATURES, CONTEXT_DEFAULTS, feature, setFeature, status, contextConfig, setContext };
