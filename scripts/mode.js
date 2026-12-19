#!/usr/bin/env node
'use strict';
/**
 * node scripts/mode.js status
 * node scripts/mode.js <feature> open|close|on|off
 * Prints a short text result. Used by `/token-saver delta close` and friends.
 */
const { FEATURES, setFeature, status } = require('./lib/settings');

function render() {
  return status()
    .map((f) => `${f.on ? 'open ' : 'close'}  ${f.name.padEnd(9)}${f.what}${f.source === 'env' ? '  (forced by env)' : ''}`)
    .join('\n');
}

function main(argv) {
  const [name, action] = argv;
  if (!name || name === 'status') return render();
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
