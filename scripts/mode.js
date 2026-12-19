#!/usr/bin/env node
'use strict';
/**
 * node scripts/mode.js status
 * node scripts/mode.js <feature> open|close|on|off
 * Prints a short text result. Used by `/token-saver delta close` and friends.
 */
const { FEATURES, setFeature, status, contextConfig, setContext } = require('./lib/settings');

function renderContext() {
  const c = contextConfig();
  return (
    `${c.enabled ? 'open ' : 'close'}  context  at ${c.threshold}% of the window: ${c.mode === 'compact' ? 'auto-compact' : 'warn only'}` +
    `${c.forced ? '  (forced by env)' : ''}`
  );
}

function render() {
  return [
    ...status().map((f) => `${f.on ? 'open ' : 'close'}  ${f.name.padEnd(9)}${f.what}${f.source === 'env' ? '  (forced by env)' : ''}`),
    renderContext(),
  ].join('\n');
}

/** "0.70", "70" and "70%" all mean 70 percent. */
function parseThreshold(text) {
  const n = Number(String(text).replace('%', ''));
  if (!Number.isFinite(n)) return null;
  const pct = n > 0 && n <= 1 ? n * 100 : n;
  return pct >= 30 && pct <= 95 ? Math.round(pct) : null;
}

function context(args) {
  const [a] = args;
  if (!a || a === 'status') return renderContext();
  if (a === 'on' || a === 'open') setContext({ enabled: true });
  else if (a === 'off' || a === 'close') setContext({ enabled: false });
  else if (a === 'compact' || a === 'warn') setContext({ mode: a });
  else {
    const t = parseThreshold(a);
    if (t === null) return 'Use: context 0.70 (30-95%) | compact | warn | on | off';
    setContext({ threshold: t, enabled: true });
  }
  return renderContext();
}

function main(argv) {
  const [name, action] = argv;
  if (!name || name === 'status') return render();
  if (name === 'context') return context(argv.slice(1));
  if (!FEATURES[name]) return `Unknown feature "${name}". Features: ${Object.keys(FEATURES).join(', ')}.`;
  if (!action || action === 'status') return render();
  if (!['open', 'close', 'on', 'off'].includes(action)) return `Use: ${name} open | close`;
  setFeature(name, action === 'open' || action === 'on');
  const forced = status().find((f) => f.name === name);
  const note = forced.source === 'env' ? `\nNote: ${FEATURES[name].env} is set in the environment and overrides this.` : '';
  return `${name}: ${action === 'open' || action === 'on' ? 'open' : 'closed'}${note}\n${render()}`;
}

try {
  console.log(main(process.argv.slice(2)));
} catch (e) {
  console.log(`token-saver: ${e.message}`);
}
