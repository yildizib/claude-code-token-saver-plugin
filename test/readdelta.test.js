'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { runHook, tmpDir } = require('./helpers');
const rd = require('../scripts/lib/readdelta');

const lines = (n, f = (i) => `line ${i}`) => Array.from({ length: n }, (_, i) => f(i + 1)).join('\n');

test('trimRequest narrows only a contiguous covered start or end', () => {
  assert.deepEqual(rd.trimRequest([[1, 200]], 150, 350, 40), { start: 201, end: 350, skipped: 51 });
  assert.deepEqual(rd.trimRequest([[200, 400]], 100, 300, 40), { start: 100, end: 199, skipped: 101 });
  assert.equal(rd.trimRequest([[1, 40]], 1, 100), null, 'small overlaps are not worth narrowing');
  assert.equal(rd.trimRequest([[50, 80]], 1, 200, 10), null, 'a covered middle is left alone');
  assert.equal(rd.trimRequest([[1, 500]], 10, 100, 10), null, 'a fully covered range is left to the read guard');
  assert.deepEqual(rd.addRange([[1, 10]], 11, 20), [[1, 20]]);
  assert.deepEqual(rd.addRange([[1, 10]], 30, 40), [[1, 10], [30, 40]]);
});

test('diffLines reports changed regions with new line numbers', () => {
  const a = lines(100);
  const b = a.replace('line 10\n', 'line 10 CHANGED\nextra\n').replace('line 80\n', '');
  const d = rd.diffLines(a, b);
  assert.equal(d.changedNew, 2);
  assert.equal(d.removed, 2);
  assert.equal(d.hunks.length, 2);
  assert.equal(d.hunks[0].newStart, 8);
  const text = rd.renderDelta('f.txt', 101, d);
  assert.match(text, /CHANGED LINES ONLY/);
  assert.match(text, /L10\| line 10 CHANGED/);
  assert.doesNotMatch(text, /line 50/);
  assert.deepEqual(rd.diffLines(a, a), { hunks: [], changedNew: 0, removed: 0 });
});

function setup() {
  const d = tmpDir();
  const f = path.join(d, 'big.txt');
  const content = lines(400, (i) => `row ${i} ${'x'.repeat(40)}`);
  fs.writeFileSync(f, content);
  const env = { CLAUDE_PLUGIN_DATA: d, TOKEN_SAVER_BUDGET_WARN: '0' };
  const read = (file, extra = {}) => {
    const text = fs.readFileSync(file, 'utf8');
    const n = text.split('\n').length;
    return {
      session_id: 'rd', tool_name: 'Read', transcript_path: '/t/a.jsonl', tool_input: { file_path: file },
      tool_response: { type: 'text', file: { filePath: file, content: text, numLines: n, startLine: 1, totalLines: n } },
      ...extra,
    };
  };
  return { d, f, content, env, read };
}

test('re-reading a changed file in full sends only the changed lines', () => {
  const { d, f, content, env, read } = setup();
  assert.equal(runHook('post-tool.js', read(f), env).json, null, 'first read is untouched');
  fs.writeFileSync(f, content.replace('row 200 ', 'row 200 EDITED '));
  const r = runHook('post-tool.js', read(f), env).json.hookSpecificOutput.updatedToolOutput;
  assert.match(r.file.content, /CHANGED LINES ONLY/);
  assert.match(r.file.content, /L200\| row 200 EDITED/);
  assert.ok(r.file.content.length < content.length / 4);
  assert.equal(r.file.totalLines, 400);
  assert.equal(r.type, 'text');
  const log = fs.readFileSync(path.join(d, 'log.jsonl'), 'utf8');
  assert.match(log, /"steps":\[\["read-delta",\d+,true\]\]/);
  // an unchanged file read again is sent in full (the read guard handles that case)
  assert.equal(runHook('post-tool.js', read(f), env).json, null);
});

test('delta is skipped for subagents, other transcripts, partial reads and when closed', () => {
  const { f, content, env, read } = setup();
  runHook('post-tool.js', read(f), env);
  fs.writeFileSync(f, content.replace('row 200 ', 'row 200 EDITED '));
  assert.equal(runHook('post-tool.js', read(f, { agent_id: 'sub' }), env).json, null, 'subagent');
  assert.equal(runHook('post-tool.js', read(f, { transcript_path: '/t/other.jsonl' }), env).json, null, 'other transcript');
  const partial = read(f);
  partial.tool_input.limit = 50;
  assert.equal(runHook('post-tool.js', partial, env).json, null, 'explicit limit means: send what I asked for');
  assert.equal(runHook('post-tool.js', read(f), { ...env, TOKEN_SAVER_READ_DELTA: '0' }).json, null, 'env off');
});

test('overlapping range is narrowed once, and sent in full if asked twice', () => {
  const { f, env, read } = setup();
  const first = read(f);
  first.tool_input = { file_path: f, offset: 1, limit: 200 };
  first.tool_response.file = { ...first.tool_response.file, content: lines(200), numLines: 200, startLine: 1, totalLines: 400 };
  runHook('post-tool.js', first, env);

  const ask = { session_id: 'rd', tool_name: 'Read', transcript_path: '/t/a.jsonl', tool_input: { file_path: f, offset: 150, limit: 200 } };
  const r = runHook('pre-read.js', ask, env).json.hookSpecificOutput;
  assert.deepEqual(r.updatedInput, { file_path: f, offset: 201, limit: 149 });
  assert.equal(r.permissionDecision, 'allow');
  assert.match(r.additionalContext, /51 of the lines/);
  const again = runHook('pre-read.js', ask, env).json;
  assert.ok(!again || !again.hookSpecificOutput.updatedInput, 'second identical request goes through unchanged');
  assert.match(fs.readFileSync(path.join(env.CLAUDE_PLUGIN_DATA, 'log.jsonl'), 'utf8'), /"action":"read-overlap"/);
});

test('/token-saver delta close persists, env overrides it, status lists features', () => {
  const d = tmpDir();
  const mode = (...args) =>
    spawnSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'mode.js'), ...args], {
      env: { ...process.env, CLAUDE_PLUGIN_DATA: d, TOKEN_SAVER_READ_DELTA: '' }, encoding: 'utf8', timeout: 20000,
    }).stdout;
  assert.match(mode('status'), /open\s+delta/);
  assert.match(mode('delta', 'close'), /delta: closed/);
  assert.match(mode('status'), /close\s+delta/);
  assert.match(mode('delta', 'open'), /delta: open/);
  assert.match(mode('nope', 'close'), /Unknown feature/);
  mode('delta', 'close');
  const forced = spawnSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'mode.js'), 'status'], {
    env: { ...process.env, CLAUDE_PLUGIN_DATA: d, TOKEN_SAVER_READ_DELTA: '1' }, encoding: 'utf8', timeout: 20000,
  }).stdout;
  assert.match(forced, /open\s+delta.*forced by env/);

  // a closed delta switch really disables the hooks
  const { f, content, read } = setup();
  const env = { CLAUDE_PLUGIN_DATA: d, TOKEN_SAVER_READ_DELTA: '', TOKEN_SAVER_BUDGET_WARN: '0' };
  runHook('post-tool.js', read(f), env);
  fs.writeFileSync(f, content.replace('row 200 ', 'row 200 EDITED '));
  assert.equal(runHook('post-tool.js', read(f), env).json, null);
});
