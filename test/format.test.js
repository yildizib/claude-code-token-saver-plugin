'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { minifyJson, foldLogs } = require('../scripts/lib/format');
const { runHook, tmpDir } = require('./helpers');

const env = (d) => ({ CLAUDE_PLUGIN_DATA: d, TOKEN_SAVER_DISABLE: '', TOKEN_SAVER_BUDGET_WARN: '0' });
const bash = (d, stdout, extra = {}) =>
  runHook('post-tool.js', {
    session_id: 'f', tool_use_id: 'u', tool_name: 'Bash', scratchpad_dir: d,
    tool_response: { stdout, stderr: '', interrupted: false, isImage: false },
  }, { ...env(d), ...extra });
const entries = (d) =>
  fs.readFileSync(path.join(d, 'log.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));

const prettyJson = JSON.stringify({ items: Array.from({ length: 60 }, (_, i) => ({ id: i, name: `item ${i}`, note: 'a  b\n"c"' })) }, null, 2);

test('minifyJson is exactly lossless and keeps whitespace inside strings', () => {
  const out = minifyJson(prettyJson);
  assert.ok(out && out.length < prettyJson.length * 0.9);
  assert.deepEqual(JSON.parse(out), JSON.parse(prettyJson));
  assert.ok(out.includes('a  b'));
});

test('minifyJson leaves small, non-JSON and already-compact input alone', () => {
  assert.equal(minifyJson('{"a": 1}'), null);
  assert.equal(minifyJson('x'.repeat(3000)), null);
  assert.equal(minifyJson('{broken ' + ' '.repeat(3000) + '}'), null);
  assert.equal(minifyJson(JSON.stringify({ a: 'b'.repeat(3000) })), null);
});

const logLines = (n) =>
  Array.from({ length: n }, (_, i) => `2026-12-19 10:00:${String(i % 60).padStart(2, '0')} INFO request ${i} served in ${i}ms`);

test('foldLogs folds repeats, keeps errors in place and in order', () => {
  const lines = [...logLines(40), '2026-12-19 10:01:00 ERROR database timeout', ...logLines(10), 'done: all good'];
  const f = foldLogs(lines.join('\n'));
  assert.ok(f && f.folded > 40);
  assert.ok(f.text.includes('ERROR database timeout'));
  assert.ok(f.text.includes('done: all good'));
  assert.ok(f.text.indexOf('INFO request 0') < f.text.indexOf('ERROR database'));
  assert.match(f.text, /×\d+/);
});

test('foldLogs never touches non-log or short text', () => {
  assert.equal(foldLogs(logLines(5).join('\n')), null);
  assert.equal(foldLogs('same prose line here\n'.repeat(80)), null);
});

test('post-tool minifies JSON losslessly without a spill file or marker', () => {
  const d = tmpDir();
  const r = bash(d, prettyJson);
  const out = r.json.hookSpecificOutput.updatedToolOutput.stdout;
  assert.deepEqual(JSON.parse(out), JSON.parse(prettyJson));
  assert.ok(!out.includes('token-saver:'));
  const e = entries(d).find((x) => x.action === 'tool');
  assert.deepEqual(e.steps.map((s) => s[0]), ['json-minify']);
  assert.equal(e.steps[0][2], true);
  assert.equal(e.chars, prettyJson.length);
  assert.equal(e.sent, out.length);
  assert.equal(e.spill, undefined);
});

test('post-tool folds logs, spills the original and reports it', () => {
  const d = tmpDir();
  const lines = [...logLines(200), '2026-12-19 10:09:00 ERROR disk full'];
  const original = lines.join('\n');
  const r = bash(d, original);
  const out = r.json.hookSpecificOutput.updatedToolOutput.stdout;
  assert.ok(out.length < original.length * 0.5);
  assert.match(out, /LOG FOLDED/);
  assert.ok(out.includes('ERROR disk full'));
  const spill = out.match(/saved at: ([^\]\s]+)/)[1];
  assert.equal(fs.readFileSync(spill, 'utf8'), original);
  const e = entries(d).find((x) => x.action === 'tool');
  assert.equal(e.steps[0][0], 'log-fold');
  assert.equal(e.steps[0][2], false);
  assert.equal(e.spill, spill);
});

test('TOKEN_SAVER_FORMAT=0 disables format compression', () => {
  const d = tmpDir();
  const r = bash(d, prettyJson, { TOKEN_SAVER_FORMAT: '0' });
  assert.equal(r.stdout, '');
});

test('every tool call is logged with its size, even unchanged ones', () => {
  const d = tmpDir();
  runHook('post-tool.js', { session_id: 'f', tool_name: 'Read', tool_response: 'y'.repeat(500) }, env(d));
  const e = entries(d).find((x) => x.action === 'tool');
  assert.equal(e.tool, 'Read');
  assert.equal(e.chars, 500);
  assert.equal(e.sent, 500);
  assert.equal(e.steps, undefined);
});

test('summarizeTests drops passing-test lines and keeps failures and the summary', () => {
  const { summarizeTests } = require('../scripts/lib/format');
  const lines = ['▶ suite'];
  for (let i = 0; i < 40; i++) lines.push(`  ✔ case ${i} (0.${i}ms)`);
  lines.push('  ✖ broken case (1.2ms)', '    AssertionError: expected 1 to equal 2', '▶ suite (9ms)', 'ℹ tests 41', 'ℹ pass 40', 'ℹ fail 1');
  const r = summarizeTests(lines.join('\n'));
  assert.equal(r.kind, 'tests');
  assert.equal(r.folded, 40);
  assert.match(r.text, /… 40 passing tests omitted/);
  assert.match(r.text, /✖ broken case/);
  assert.match(r.text, /AssertionError: expected 1 to equal 2/);
  assert.match(r.text, /ℹ fail 1/);
  assert.doesNotMatch(r.text, /case 7 /);
});

test('summarizeTests handles pytest -v and leaves non-test output alone', () => {
  const { summarizeTests } = require('../scripts/lib/format');
  const py = [];
  for (let i = 0; i < 30; i++) py.push(`tests/test_a.py::test_ok_${i} PASSED [ ${i}%]`);
  py.push('tests/test_a.py::test_bad FAILED [100%]', '=== 1 failed, 30 passed in 0.5s ===');
  const r = summarizeTests(py.join('\n'));
  assert.equal(r.folded, 30);
  assert.match(r.text, /test_bad FAILED/);
  assert.equal(summarizeTests(Array.from({ length: 50 }, (_, i) => `✔ item ${i}`).join('\n')), null, 'no test marker, not a test run');
  assert.equal(summarizeTests('short'), null);
});

test('a failing line that looks like a pass is never dropped', () => {
  const { summarizeTests } = require('../scripts/lib/format');
  const lines = [];
  for (let i = 0; i < 40; i++) lines.push(`  ✔ ok ${i}`);
  lines.push('  ✔ still passes but logs an error: boom', 'ℹ tests 21');
  assert.match(summarizeTests(lines.join('\n')).text, /logs an error: boom/);
});
