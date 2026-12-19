'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');

const L = (o) => JSON.stringify(o);
const LOG = [
  L({ session: 'a', project: '/p1', action: 'truncate', originalChars: 20000, keptChars: 8000 }),
  L({ session: 'a', project: '/p1', action: 'spill-read', chars: 400 }),
  L({ session: 'a', project: '/p1', action: 'deny', avoidedChars: 4000 }),
  L({ session: 'b', project: '/p1', action: 'nudge' }),
  L({ session: 'c', project: '/p2', action: 'truncate', originalChars: 14000, keptChars: 9000 }),
  L({ session: 'c', project: '/p2', action: 'budget-warn' }),
  'garbage line',
  L({ session: 'd', action: 'nudge' }), // old entry without a project
].join('\n');

test('summaries per session, project and global', async () => {
  const { parseLog, scopes } = await import('../hooks/aggregate.mjs');
  const entries = parseLog(LOG);
  assert.equal(entries.length, 7, 'damaged lines are skipped');

  const s = scopes(entries, { session: 'a', project: '/p1' });
  assert.equal(s.session.truncations, 1);
  assert.equal(s.session.grossChars, 12000);
  assert.equal(s.session.truncationNetTokens, Math.round((12000 - 400) / 4));
  assert.equal(s.session.blockedReadTokens, 1000);
  assert.equal(s.project.nudges, 1);
  assert.equal(s.project.sessions, 2);
  assert.equal(s.global.truncations, 2);
  assert.equal(s.global.budgetWarns, 1);
  assert.equal(s.global.sessions, 4);
  assert.equal(s.global.totalNetTokens, s.global.truncationNetTokens + s.global.blockedReadTokens);
});

test('missing ids give empty session and project scopes', async () => {
  const { parseLog, scopes } = await import('../hooks/aggregate.mjs');
  const s = scopes(parseLog(LOG), {});
  assert.equal(s.session.truncations, 0);
  assert.equal(s.project.truncations, 0);
  assert.equal(s.global.truncations, 2);
});

test('formatTokens', async () => {
  const { formatTokens } = await import('../hooks/aggregate.mjs');
  assert.equal(formatTokens(950), '950');
  assert.equal(formatTokens(11666), '11.7k');
  assert.equal(formatTokens(2500000), '2.5M');
});

test('per-call tool entries: sizes, per-method savings and lossless net accounting', async () => {
  const { summarize, renderReport, bar, withUsage, scopes } = await import('../hooks/aggregate.mjs');
  const L = (o) => ({ session: 'a', project: '/p', ...o });
  const entries = [
    L({ action: 'tool', tool: 'Read', chars: 4000, sent: 4000 }),
    L({ action: 'tool', tool: 'Bash', chars: 40000, sent: 4000, steps: [['json-minify', 8000, true], ['truncate', 28000, false]] }),
    L({ action: 'spill-read', chars: 4000 }),
  ];
  const s = summarize(entries);
  assert.equal(s.toolCalls, 2);
  assert.equal(s.seenChars, 44000);
  assert.equal(s.sentChars, 8000);
  assert.equal(s.grossChars, 36000);
  assert.equal(s.compressions, 1);
  assert.equal(s.truncations, 1);
  assert.deepEqual(s.methods.map((m) => [m.method, m.tokens]), [['json-minify', 2000], ['truncate', 7000]]);
  // lossless 8000 chars are never offset by read-backs; lossy 28000 - 4000 read back
  assert.equal(s.truncationNetTokens, Math.round((28000 - 4000) / 4) + 2000);
  assert.ok(Math.abs(s.outputReducedPercent - (36000 / 44000) * 100) < 1e-9);
  assert.equal(s.recent.length, 1);

  const ids = { session: 'a', project: '/p' };
  const u = withUsage(scopes(entries, ids), { files: {} }, ids);
  const text = renderReport(u, { projectName: 'p' });
  assert.match(text, /Tool output\s+11\.0k → 2\.0k tokens/);
  assert.match(text, /JSON minify \(lossless\) 2\.0k \(1×\)/);
  assert.match(text, /truncation 7\.0k \(1×\)/);
  assert.match(text, /by tool\s+Bash 10\.0k \(1×, −90%\) · Read 1\.0k \(1×\)/);
  assert.equal(bar(50, 10), '█████░░░░░');
  assert.equal(bar(0.2, 10), '█░░░░░░░░░');
  assert.equal(bar(0, 10), '░░░░░░░░░░');
});

test('repeat statistics: identical results per session and tool, small results ignored', async () => {
  const { summarize, renderReport, withUsage, scopes } = await import('../hooks/aggregate.mjs');
  const L = (o) => o;
  const T = (o) => ({ action: 'tool', tool: 'Bash', chars: 1000, sent: 1000, ...o });
  const s = summarize([
    T({ session: 'a', h: 'x1' }), T({ session: 'a', h: 'x1' }), T({ session: 'a', h: 'x1' }), // 2 repeats
    T({ session: 'b', h: 'x1' }), // other session: not a repeat
    T({ session: 'a', h: 'y2' }),
    T({ session: 'a' }), // no fingerprint (a tiny result): not counted
    L({ session: 'a', action: 'tool', tool: 'Read', chars: 2000, sent: 2000, h: 'x1' }), // other tool
  ]);
  assert.equal(s.fingerprinted, 6);
  assert.equal(s.repeats, 2);
  assert.equal(s.repeatChars, 2000);
  assert.equal(s.byTool.Bash.repeats, 2);
  assert.ok(Math.abs(s.repeatPercent - (2 / 6) * 100) < 1e-9);
  const ids = { session: 'a', project: undefined };
  const text = renderReport(withUsage(scopes([T({ session: 'a', h: 'x1' }), T({ session: 'a', h: 'x1' })], ids), { files: {} }, ids), {});
  assert.match(text, /Repeats\s+1 of 2 results \(50%\) were identical to an earlier one, ~250 tokens/);
  assert.match(text, /by tool\s+Bash .*2 repeats|by tool\s+Bash .*1 repeats/);
});
