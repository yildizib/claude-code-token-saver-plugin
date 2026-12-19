'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { runHook, tmpDir } = require('./helpers');
const adaptive = require('../scripts/lib/adaptive');

const rows = (n) => Array.from({ length: n }, (_, i) => `distinct row ${i} ${'y'.repeat(i % 5)}`).join('\n');

test('factor: 1 up to 30% fill, 0.5 from 70%, linear between, 1 when unknown', () => {
  assert.equal(adaptive.factor(undefined), 1);
  assert.equal(adaptive.factor(NaN), 1);
  assert.equal(adaptive.factor(10), 1);
  assert.equal(adaptive.factor(30), 1);
  assert.equal(adaptive.factor(50), 0.75);
  assert.equal(adaptive.factor(70), 0.5);
  assert.equal(adaptive.factor(95), 0.5);
});

function bash(d, stdout, extraEnv = {}, sid = 'ad') {
  return runHook(
    'post-tool.js',
    { session_id: sid, tool_name: 'Bash', tool_input: { command: 'x' },
      tool_response: { stdout, stderr: '', interrupted: false, isImage: false } },
    { CLAUDE_PLUGIN_DATA: d, TOKEN_SAVER_BUDGET_WARN: '0', TOKEN_SAVER_DEDUP: '0', TOKEN_SAVER_BASH_MAX_CHARS: '', ...extraEnv }
  );
}

function fill(d, percent, extra = {}) {
  fs.writeFileSync(path.join(d, 'context.json'), JSON.stringify({ session: 'ad', percent, ts: Date.now(), ...extra }));
}

test('a fuller context window truncates smaller outputs', () => {
  const d = tmpDir();
  const out = rows(450); // ~9k chars: under 12k, over the 6k limit at 70% fill
  assert.ok(out.length > 7000 && out.length < 12000);

  assert.equal(bash(d, out).json, null, 'no fill recorded: normal 12k limit');
  fill(d, 30);
  assert.equal(bash(d, out).json, null, 'at 30% the limit is unchanged');
  fill(d, 70);
  const r = bash(d, out).json.hookSpecificOutput.updatedToolOutput.stdout;
  assert.match(r, /OUTPUT TRUNCATED/);
  assert.ok(r.length < out.length);
  const log = fs.readFileSync(path.join(d, 'log.jsonl'), 'utf8');
  assert.match(log, /"fill":70,"lim":6000/);
});

test('adaptive limits are skipped for explicit limits, other sessions, stale data and when closed', () => {
  const d = tmpDir();
  const out = rows(450);
  fill(d, 70);
  assert.equal(bash(d, out, { TOKEN_SAVER_BASH_MAX_CHARS: '12000' }).json, null, 'explicit limit wins');
  assert.equal(bash(d, out, {}, 'other-session').json, null, 'fill of another session');
  assert.equal(bash(d, out, { TOKEN_SAVER_ADAPTIVE: '0' }).json, null, 'switched off');
  fill(d, 70, { ts: Date.now() - 60 * 60 * 1000 });
  assert.equal(bash(d, out).json, null, 'stale fill');
});

test('log-event context-fill records the fill for this session, and a /clear drops it', () => {
  const d = tmpDir();
  const env = { ...process.env, CLAUDE_PLUGIN_DATA: d, CLAUDE_CODE_SESSION_ID: 'ad' };
  spawnSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'log-event.js'), 'context-fill', '{"percent":64}'], { env, timeout: 20000 });
  const f = JSON.parse(fs.readFileSync(path.join(d, 'context.json'), 'utf8'));
  assert.equal(f.session, 'ad');
  assert.equal(f.percent, 64);
  process.env.CLAUDE_PLUGIN_DATA = d;
  assert.equal(adaptive.readFill('ad'), 64);
  assert.equal(adaptive.readFill('other'), undefined);
  delete process.env.CLAUDE_PLUGIN_DATA;
  assert.equal(fs.existsSync(path.join(d, 'log.jsonl')), false, 'the fill is not an audit entry');

  runHook('session-start.js', { session_id: 'ad', source: 'clear' }, { CLAUDE_PLUGIN_DATA: d });
  assert.equal(fs.existsSync(path.join(d, 'context.json')), false);
});
