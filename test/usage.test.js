'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { scanUsage, encodeProject } = require('../scripts/lib/usage');
const { tmpDir } = require('./helpers');

const msg = (id, u, extra = {}) =>
  JSON.stringify({ type: 'assistant', uuid: `u-${id}-${Math.random()}`, message: { id, usage: u }, ...extra }) + '\n';
const U = (i, cc, cr, o) => ({ input_tokens: i, cache_creation_input_tokens: cc, cache_read_input_tokens: cr, output_tokens: o });

function setup() {
  const root = tmpDir();
  const proj = path.join(root, '-Users-me-proj');
  fs.mkdirSync(proj);
  return { root, proj, cacheFile: path.join(tmpDir(), 'usage.json') };
}

test('streaming chunks of one message count once, last chunk wins', () => {
  const { root, proj, cacheFile } = setup();
  const f = path.join(proj, 's1.jsonl');
  fs.writeFileSync(f, msg('m1', U(10, 100, 1000, 5)) + msg('m1', U(10, 100, 1000, 50)) + msg('m2', U(1, 0, 2000, 7)));
  const { cache } = scanUsage({ cacheFile, root });
  const e = cache.files[f];
  // m1 committed when m2 arrived; m2 is pending
  assert.deepEqual(e.totals, { input: 10, cacheCreate: 100, cacheRead: 1000, output: 50, turns: 1 });
  assert.equal(e.pending.id, 'm2');
  assert.equal(e.session, 's1');
  assert.equal(e.project, '-Users-me-proj');
});

test('incremental: only new bytes are read; partial last line waits', () => {
  const { root, proj, cacheFile } = setup();
  const f = path.join(proj, 's2.jsonl');
  fs.writeFileSync(f, msg('a', U(1, 1, 1, 1)));
  scanUsage({ cacheFile, root });
  const first = JSON.parse(fs.readFileSync(cacheFile, 'utf8')).files[f].offset;
  assert.ok(first > 0);

  const half = msg('b', U(2, 2, 2, 2));
  fs.appendFileSync(f, half.slice(0, 20)); // partial line
  scanUsage({ cacheFile, root });
  assert.equal(JSON.parse(fs.readFileSync(cacheFile, 'utf8')).files[f].offset, first);

  fs.appendFileSync(f, half.slice(20));
  const { cache } = scanUsage({ cacheFile, root });
  assert.equal(cache.files[f].totals.turns, 1); // 'a' committed, 'b' pending
  assert.equal(cache.files[f].pending.id, 'b');
});

test('sidechain messages and non-usage lines are ignored; rewritten files restart', () => {
  const { root, proj, cacheFile } = setup();
  const f = path.join(proj, 's3.jsonl');
  fs.writeFileSync(f, msg('x', U(5, 5, 5, 5), { isSidechain: true }) + '{"type":"user"}\n' + msg('y', U(1, 1, 1, 1)));
  let { cache } = scanUsage({ cacheFile, root });
  assert.equal(cache.files[f].pending.id, 'y');
  assert.equal(cache.files[f].totals.turns, 0);

  fs.writeFileSync(f, msg('z', U(9, 9, 9, 9))); // shorter: rewritten
  ({ cache } = scanUsage({ cacheFile, root }));
  assert.equal(cache.files[f].pending.id, 'z');
});

test('encodeProject matches Claude Code folder names', () => {
  assert.equal(
    encodeProject('/Users/yildizib/Projects/Personal/general/claude-code-token-saver-plugin'),
    '-Users-yildizib-Projects-Personal-general-claude-code-token-saver-plugin'
  );
});

test('percent saved per scope from usage and savings', async () => {
  const { withUsage, scopes, parseLog, formatPercent } = await import('../hooks/aggregate.mjs');
  const cache = {
    files: {
      a: { session: 's1', project: '-p1', totals: { input: 0, cacheCreate: 90000, cacheRead: 5, output: 1, turns: 2 }, pending: null },
      b: { session: 's2', project: '-p1', totals: { input: 0, cacheCreate: 10000, cacheRead: 0, output: 0, turns: 1 }, pending: null },
      c: { session: 's3', project: '-p2', totals: { input: 0, cacheCreate: 100000, cacheRead: 0, output: 0, turns: 1 }, pending: null },
    },
  };
  const log = parseLog(
    JSON.stringify({ session: 's1', project: '/p1', action: 'truncate', originalChars: 40000, keptChars: 0 }) // 10k tokens
  );
  const out = withUsage(scopes(log, { session: 's1', project: '/p1' }), cache, { session: 's1', project: '/p1' });
  assert.equal(out.session.newInputTokens, 90000);
  assert.equal(out.session.percentSaved, (10000 / 100000) * 100);
  assert.equal(out.project.newInputTokens, 100000); // encodeProject('/p1') === '-p1'
  assert.equal(out.global.newInputTokens, 200000);
  // sessions touched before the plugin was active do not dilute project/global
  cache.activeSince = '2026-01-02T00:00:00Z';
  cache.files.c.mtimeMs = Date.parse('2026-01-01T00:00:00Z'); // before
  cache.files.a.mtimeMs = Date.parse('2026-01-03T00:00:00Z'); // after
  cache.files.b.mtimeMs = Date.parse('2026-01-03T00:00:00Z'); // after
  const later = withUsage(scopes(log, { session: 's1', project: '/p1' }), cache, { session: 's1', project: '/p1' });
  assert.equal(later.global.newInputTokens, 100000);
  assert.equal(later.session.newInputTokens, 90000, 'the current session is always counted');
  assert.equal(formatPercent(10), '10%');
  assert.equal(formatPercent(6.84), '6.8%');
  assert.equal(formatPercent(0), '0%');
});

test('activeSince comes from the first log entry and mtime is recorded', () => {
  const { root, proj, cacheFile } = setup();
  fs.writeFileSync(path.join(path.dirname(cacheFile), 'log.jsonl'), JSON.stringify({ ts: '2026-05-05T10:00:00.000Z' }) + '\n');
  const f = path.join(proj, 's9.jsonl');
  fs.writeFileSync(f, msg('q', U(1, 1, 1, 1)));
  const { cache } = scanUsage({ cacheFile, root });
  assert.equal(cache.activeSince, '2026-05-05T10:00:00.000Z');
  assert.ok(cache.files[f].mtimeMs > 0);
});

test('percent is null (not 100%) while no usage data has been read', async () => {
  const { withUsage, scopes, parseLog, formatPercent } = await import('../hooks/aggregate.mjs');
  const log = parseLog(JSON.stringify({ session: 's1', project: '/p', action: 'truncate', originalChars: 40000, keptChars: 0 }));
  const out = withUsage(scopes(log, { session: 's1', project: '/p' }), { files: {} }, { session: 's1', project: '/p' });
  assert.equal(out.session.percentSaved, null);
  assert.equal(formatPercent(null), 'n/a');
});

test('--scan mode scans the current session first without hook input', () => {
  const { spawnSync } = require('child_process');
  const home = tmpDir();
  const proj = path.join(home, 'projects', encodeProject('/Users/me/proj'));
  fs.mkdirSync(proj, { recursive: true });
  fs.writeFileSync(path.join(proj, 'sess1.jsonl'), msg('a', U(1, 50, 0, 1)) + msg('b', U(1, 70, 0, 1)));
  const data = tmpDir();
  const r = spawnSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'usage-scan.js'), '--scan'], {
    env: { ...process.env, CLAUDE_CONFIG_DIR: home, CLAUDE_PLUGIN_DATA: data, CLAUDE_CODE_SESSION_ID: 'sess1', CLAUDE_PROJECT_DIR: '/Users/me/proj' },
    encoding: 'utf8', timeout: 20000, input: '',
  });
  assert.equal(r.status, 0);
  const cache = JSON.parse(fs.readFileSync(path.join(data, 'usage.json'), 'utf8'));
  const e = Object.values(cache.files)[0];
  assert.equal(e.session, 'sess1');
  assert.equal(e.totals.cacheCreate + e.pending.usage.cache_creation_input_tokens, 120);
});
