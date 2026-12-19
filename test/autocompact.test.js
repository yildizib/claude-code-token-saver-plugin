'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { tmpDir } = require('./helpers');

const mode = (d, ...args) =>
  spawnSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'mode.js'), ...args], {
    env: { ...process.env, CLAUDE_PLUGIN_DATA: d, TOKEN_SAVER_CONTEXT: '' }, encoding: 'utf8', timeout: 20000,
  }).stdout;

test('decide: fires once at the threshold, then waits to re-arm and for the cooldown', async () => {
  const { decide, DEFAULTS, COOLDOWN_MS } = await import('../hooks/autocompact.mjs');
  const cfg = { ...DEFAULTS, threshold: 70 };
  let st = { armed: true, lastAt: 0 };
  const T0 = 10 * COOLDOWN_MS;

  assert.equal(decide(69, cfg, st, T0).action, 'none');
  assert.equal(decide(undefined, cfg, st, T0).action, 'none');
  let r = decide(72, cfg, st, T0);
  assert.equal(r.action, 'compact');
  st = r.state;
  assert.equal(decide(75, cfg, st, T0 + 2 * COOLDOWN_MS).action, 'none', 'not armed again yet');
  assert.equal(decide(65, cfg, st, T0 + 2 * COOLDOWN_MS).action, 'none', 'still above threshold-10');
  st = decide(55, cfg, st, T0 + 2 * COOLDOWN_MS).state; // compaction brought it down: re-armed
  assert.equal(st.armed, true);
  assert.equal(decide(72, cfg, st, T0 + 1000).action, 'none', 'cooldown after the last action');
  assert.equal(decide(72, cfg, st, T0 + 3 * COOLDOWN_MS).action, 'compact');
  assert.equal(decide(80, { ...cfg, mode: 'warn' }, { armed: true, lastAt: 0 }, T0).action, 'warn');
  assert.equal(decide(95, { ...cfg, enabled: false }, { armed: true, lastAt: 0 }, T0).action, 'none');
});

test('parseConfig: defaults, stored values, bad values and the env override', async () => {
  const { parseConfig, DEFAULTS } = await import('../hooks/autocompact.mjs');
  assert.deepEqual(parseConfig('', ''), DEFAULTS);
  assert.deepEqual(parseConfig('not json'), DEFAULTS);
  assert.deepEqual(parseConfig('{"context":{"threshold":60,"mode":"warn","enabled":false}}'), { enabled: false, threshold: 60, mode: 'warn' });
  assert.equal(parseConfig('{"context":{"threshold":5}}').threshold, DEFAULTS.threshold);
  assert.equal(parseConfig('{"context":{"enabled":false}}', '1').enabled, true);
  assert.equal(parseConfig('{}', '0').enabled, false);
});

test('defaults agree between the command-line side and the panel module', async () => {
  const { DEFAULTS } = await import('../hooks/autocompact.mjs');
  assert.deepEqual(require('../scripts/lib/settings').CONTEXT_DEFAULTS, DEFAULTS);
});

test('/token-saver context: threshold forms, modes, off, bad input', () => {
  const d = tmpDir();
  assert.match(mode(d, 'context'), /at 70%.*auto-compact/);
  assert.match(mode(d, 'context', '0.65'), /at 65%/);
  assert.match(mode(d, 'context', '80%'), /at 80%/);
  assert.match(mode(d, 'context', '55'), /at 55%/);
  assert.match(mode(d, 'context', 'warn'), /warn only/);
  assert.match(mode(d, 'context', 'off'), /^close/);
  assert.match(mode(d, 'context', '0.9999'), /Use: context/, '100% is not a valid threshold');
  assert.match(mode(d, 'context', '0.1'), /Use: context/, 'too low is refused');
  assert.match(mode(d, 'context', '0.7'), /^open\s+context\s+at 70%/, 'a threshold turns it back on');
  assert.match(mode(d, 'status'), /context/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(d, 'settings.json'), 'utf8')).context.threshold, 70);
});

test('log-event only writes known actions and keeps only known fields', () => {
  const d = tmpDir();
  const run = (...args) =>
    spawnSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'log-event.js'), ...args], {
      env: { ...process.env, CLAUDE_PLUGIN_DATA: d, CLAUDE_CODE_SESSION_ID: 'sx' }, encoding: 'utf8', timeout: 20000,
    });
  run('auto-compact', JSON.stringify({ percent: 72, threshold: 70, mode: 'compact', evil: 'x' }));
  run('something-else', '{}');
  const lines = fs.readFileSync(path.join(d, 'log.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(lines.length, 1);
  assert.equal(lines[0].action, 'auto-compact');
  assert.equal(lines[0].session, 'sx');
  assert.equal(lines[0].percent, 72);
  assert.equal(lines[0].evil, undefined);
});

test('the report counts auto-compacts and context warnings', async () => {
  const { summarize } = await import('../hooks/aggregate.mjs');
  const s = summarize([{ action: 'auto-compact' }, { action: 'auto-compact' }, { action: 'auto-compact-warn' }]);
  assert.equal(s.autoCompacts, 2);
  assert.equal(s.autoCompactWarns, 1);
});
