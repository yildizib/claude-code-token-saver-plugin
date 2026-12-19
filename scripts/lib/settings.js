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
  format: { env: 'TOKEN_SAVER_FORMAT', what: 'Bash: JSON minify and log folding' },
  truncate: { env: 'TOKEN_SAVER_TRUNCATE', what: 'Bash: all output compression incl. head/tail truncation' },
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

module.exports = { FEATURES, feature, setFeature, status };
