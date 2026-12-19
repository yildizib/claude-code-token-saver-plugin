'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { runHook, tmpDir } = require('./helpers');

function env(dir) {
  return { CLAUDE_PLUGIN_DATA: dir, TOKEN_SAVER_DISABLE: '' };
}

test('all hooks fail open on garbage input', () => {
  for (const s of ['pre-read.js', 'post-tool.js', 'session-start.js']) {
    for (const bad of ['', 'not json', '{"tool_name":']) {
      const r = runHook(s, bad, env(tmpDir()));
      assert.equal(r.status, 0, s);
      assert.equal(r.stdout, '', s);
    }
  }
});

test('TOKEN_SAVER_DISABLE=1 turns everything off', () => {
  const d = tmpDir();
  const r = runHook(
    'post-tool.js',
    {
      session_id: 's', tool_name: 'Bash',
      tool_response: { stdout: 'x'.repeat(100000), stderr: '', interrupted: false, isImage: false },
    },
    { ...env(d), TOKEN_SAVER_DISABLE: '1' }
  );
  assert.equal(r.stdout, '');
});

test('Bash: large stdout is truncated, full copy saved, shape preserved', () => {
  const d = tmpDir();
  const big = Array.from({ length: 6000 }, (_, i) => `row ${i}`).join('\n');
  const r = runHook(
    'post-tool.js',
    {
      session_id: 's1', tool_use_id: 'toolu_1', tool_name: 'Bash', scratchpad_dir: d,
      tool_response: { stdout: big, stderr: 'warn', interrupted: false, isImage: false },
    },
    env(d)
  );
  const o = r.json.hookSpecificOutput;
  assert.equal(o.hookEventName, 'PostToolUse');
  assert.deepEqual(Object.keys(o.updatedToolOutput).sort(), ['interrupted', 'isImage', 'stderr', 'stdout']);
  assert.equal(o.updatedToolOutput.stderr, 'warn');
  assert.ok(o.updatedToolOutput.stdout.length < big.length / 2);
  const m = o.updatedToolOutput.stdout.match(/saved at: (\S+)/);
  assert.ok(m, 'marker has spill path');
  assert.equal(fs.readFileSync(m[1], 'utf8'), big, 'spill file holds the full output');
});

test('Bash: small output is untouched', () => {
  const d = tmpDir();
  const r = runHook(
    'post-tool.js',
    { session_id: 's2', tool_name: 'Bash', tool_response: { stdout: 'ok', stderr: '', interrupted: false, isImage: false } },
    env(d)
  );
  assert.equal(r.stdout, '');
});

test('Bash: truncation can be turned off', () => {
  const d = tmpDir();
  const r = runHook(
    'post-tool.js',
    { session_id: 's3', tool_name: 'Bash', tool_response: { stdout: 'x'.repeat(90000), stderr: '', interrupted: false, isImage: false } },
    { ...env(d), TOKEN_SAVER_TRUNCATE: '0', TOKEN_SAVER_BUDGET_WARN: '0' }
  );
  assert.equal(r.stdout, '');
});

test('budget: warns once at 70% and once at 90%', () => {
  const d = tmpDir();
  const e = { ...env(d), TOKEN_SAVER_BUDGET_TOKENS: '1000', TOKEN_SAVER_TRUNCATE: '0' };
  const call = (n) =>
    runHook('post-tool.js', { session_id: 'b', tool_name: 'Grep', tool_response: 'y'.repeat(n) }, e);
  assert.equal(call(2000).stdout, ''); // 500 tokens = 50%
  const w70 = call(1000); // 750 tokens
  assert.match(w70.json.hookSpecificOutput.additionalContext, /70%/);
  assert.equal(call(100).stdout, ''); // 775, no repeat warning
  const w90 = call(1000); // 1025 tokens
  assert.match(w90.json.hookSpecificOutput.additionalContext, /90%/);
  assert.equal(call(100).stdout, '');
});

test('read guard: allow, nudge, then deny; changes and resets re-allow', () => {
  const d = tmpDir();
  const f = path.join(d, 'a.txt');
  fs.writeFileSync(f, 'hello');
  const e = env(d);
  const read = (extra = {}) =>
    runHook('pre-read.js', { session_id: 'r', tool_name: 'Read', tool_input: { file_path: f, ...extra } }, e);

  assert.equal(read().stdout, '');
  assert.match(read().json.hookSpecificOutput.additionalContext, /already read/);
  const third = read();
  assert.equal(third.json.hookSpecificOutput.permissionDecision, 'deny');
  assert.equal(read().json.hookSpecificOutput.permissionDecision, 'deny');

  // a different range is a different read
  assert.equal(read({ offset: 10, limit: 5 }).stdout, '');

  // file modified -> allowed again
  fs.writeFileSync(f, 'hello world, changed');
  assert.equal(read().stdout, '');

  // compaction resets state
  read();
  read();
  runHook('session-start.js', { session_id: 'r', source: 'compact' }, e);
  assert.equal(read().stdout, '');
});

test('read guard: missing files and images are ignored', () => {
  const d = tmpDir();
  const e = env(d);
  for (let i = 0; i < 4; i++) {
    const r = runHook('pre-read.js', { session_id: 'm', tool_name: 'Read', tool_input: { file_path: path.join(d, 'nope.txt') } }, e);
    assert.equal(r.stdout, '');
  }
  const img = path.join(d, 'p.png');
  fs.writeFileSync(img, 'x');
  for (let i = 0; i < 4; i++) {
    const r = runHook('pre-read.js', { session_id: 'm', tool_name: 'Read', tool_input: { file_path: img } }, e);
    assert.equal(r.stdout, '');
  }
});

test('audit log records interventions', () => {
  const d = tmpDir();
  runHook(
    'post-tool.js',
    {
      session_id: 'l', tool_use_id: 't', tool_name: 'Bash', scratchpad_dir: d,
      tool_response: { stdout: 'z\n'.repeat(40000), stderr: '', interrupted: false, isImage: false },
    },
    env(d)
  );
  const log = fs.readFileSync(path.join(d, 'log.jsonl'), 'utf8');
  assert.match(log, /"steps":\[\["truncate"/);
});

test('defaults truncate at 12k chars', () => {
  const d = tmpDir();
  const r = runHook(
    'post-tool.js',
    { session_id: 'd', tool_use_id: 'x', tool_name: 'Bash', scratchpad_dir: d,
      tool_response: { stdout: 'a line of output\n'.repeat(1000), stderr: '', interrupted: false, isImage: false } },
    env(d)
  );
  assert.ok(r.json.hookSpecificOutput.updatedToolOutput.stdout.length < 10000);
});

test('net accounting: spill reads and blocked reads reach stats', () => {
  const d = tmpDir();
  const e = { ...env(d), TOKEN_SAVER_BUDGET_WARN: '0' };
  const big = 'row of data\n'.repeat(5000);
  const t = runHook('post-tool.js', { session_id: 'n', tool_use_id: 'u', tool_name: 'Bash', scratchpad_dir: d,
    tool_response: { stdout: big, stderr: '', interrupted: false, isImage: false } }, e);
  const spill = t.json.hookSpecificOutput.updatedToolOutput.stdout.match(/saved at: (\S+)/)[1];
  runHook('post-tool.js', { session_id: 'n', tool_name: 'Read', tool_input: { file_path: spill },
    tool_response: 'y'.repeat(4000) }, e);

  const f = path.join(d, 'f.txt');
  fs.writeFileSync(f, 'z'.repeat(2000));
  for (let i = 0; i < 3; i++)
    runHook('pre-read.js', { session_id: 'n', tool_name: 'Read', tool_input: { file_path: f } }, e);

  const { spawnSync } = require('child_process');
  const out = spawnSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'stats.js')],
    { env: { ...process.env, CLAUDE_PLUGIN_DATA: d }, encoding: 'utf8', timeout: 20000 }).stdout;
  assert.match(out, /All projects/);
  assert.match(out, /Saved \(net\)/);
  assert.match(out, /blocked re-reads 500 \(1×\)/);
  assert.match(out, /read back\s+−1\.0k/);
});

test('Bash: identical repeated output is replaced by a pointer, different output is not', () => {
  const d = tmpDir();
  const e = { ...env(d), TOKEN_SAVER_BUDGET_WARN: '0' };
  const out = Array.from({ length: 150 }, (_, i) => `distinct line ${i} ${'x'.repeat(i % 7)}`).join('\n'); // ~3k chars, below truncation
  const call = (stdout, extra = {}) =>
    runHook('post-tool.js', { session_id: 'dd', tool_name: 'Bash', tool_input: { command: 'npm test' },
      tool_response: { stdout, stderr: '', interrupted: false, isImage: false }, ...extra }, e);

  assert.equal(call(out).json, null, 'first sighting is untouched');
  const second = call(out).json.hookSpecificOutput.updatedToolOutput;
  assert.match(second.stdout, /IDENTICAL OUTPUT/);
  assert.match(second.stdout, /`npm test`/);
  assert.ok(second.stdout.length < 500);
  assert.equal(call(out + '\nchanged').json, null, 'a different output is sent in full');
  assert.equal(call(out, { agent_id: 'sub1' }).json, null, 'subagent results are never deduplicated');

  const log = fs.readFileSync(path.join(d, 'log.jsonl'), 'utf8');
  assert.match(log, /"steps":\[\["dedup",\d+,true\]\]/);
});

test('Bash: small identical output is not deduplicated', () => {
  const d = tmpDir();
  const e = { ...env(d), TOKEN_SAVER_BUDGET_WARN: '0' };
  const call = () =>
    runHook('post-tool.js', { session_id: 'dd2', tool_name: 'Bash', tool_input: { command: 'ls' },
      tool_response: { stdout: 'a\nb\n', stderr: '', interrupted: false, isImage: false } }, e);
  call();
  assert.equal(call().json, null);
});

test('every tool call logs a short fingerprint, but only for results of 200+ chars', () => {
  const d = tmpDir();
  const e = { ...env(d), TOKEN_SAVER_BUDGET_WARN: '0' };
  const call = (resp) =>
    runHook('post-tool.js', { session_id: 'fp', tool_name: 'Grep', tool_input: {}, tool_response: resp }, e);
  call('x'.repeat(300));
  call('x'.repeat(300));
  call('tiny');
  const rows = fs.readFileSync(path.join(d, 'log.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(rows.length, 3);
  assert.match(rows[0].h, /^[0-9a-f]{10}$/);
  assert.equal(rows[0].h, rows[1].h);
  assert.equal(rows[2].h, undefined);
});

test('the first result of each other tool logs its shape (names and types, never content)', () => {
  const d = tmpDir();
  const e = { ...env(d), TOKEN_SAVER_BUDGET_WARN: '0' };
  const call = (tool, resp) =>
    runHook('post-tool.js', { session_id: 'sh', tool_name: tool, tool_input: {}, tool_response: resp }, e);
  call('Grep', { mode: 'content', numFiles: 2, filenames: ['a.js', 'b.js'], content: 'SECRET match text', numLines: 3 });
  call('Grep', { mode: 'content', numFiles: 1, filenames: ['c.js'], content: 'more', numLines: 1 });
  call('Bash', { stdout: 'x', stderr: '' });
  const rows = fs.readFileSync(path.join(d, 'log.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(rows[0].shape, { mode: 'string', numFiles: 'number', filenames: 'array<string>', content: 'string', numLines: 'number' });
  assert.equal(rows[1].shape, undefined, 'only the first result per tool and session');
  assert.equal(rows[2].shape, undefined, 'Bash and Read are known');
  assert.doesNotMatch(JSON.stringify(rows), /SECRET/);
});

test('a Skill call logs which skill it was', () => {
  const d = tmpDir();
  const e = { ...env(d), TOKEN_SAVER_BUDGET_WARN: '0' };
  runHook('post-tool.js', { session_id: 'sk', tool_name: 'Skill', tool_input: { skill: 'frontend-design', args: 'private text' }, tool_response: 'Launching skill' }, e);
  runHook('post-tool.js', { session_id: 'sk', tool_name: 'Grep', tool_input: { skill: 'nope' }, tool_response: 'x' }, e);
  const rows = fs.readFileSync(path.join(d, 'log.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(rows[0].skill, 'frontend-design');
  assert.equal(rows[1].skill, undefined);
  assert.doesNotMatch(JSON.stringify(rows), /private text/);
});
