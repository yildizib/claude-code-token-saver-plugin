'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('../hooks/detail.mjs');
const e = (ts, tool, chars, sent, extra = {}) => ({
  ts, action: 'tool', tool, chars, sent, session: 's', ...extra,
});

test('family splits MCP servers from built-in tools', async () => {
  const { family } = await load();
  assert.deepEqual(family('Bash'), { kind: 'builtin', name: 'Bash' });
  assert.deepEqual(family('mcp__github__list_prs'), { kind: 'mcp', name: 'github' });
  assert.deepEqual(family(undefined), { kind: 'builtin', name: '?' });
});

test('detail groups volume and savings by tool, MCP server and skill', async () => {
  const { detail } = await load();
  const d = detail([
    e('2026-12-19T10:00:00Z', 'Bash', 40000, 4000, { steps: [['truncate', 36000, false]] }),
    e('2026-12-19T10:05:00Z', 'Bash', 4000, 4000),
    e('2026-12-19T10:10:00Z', 'mcp__github__list_prs', 8000, 8000),
    e('2026-12-19T10:11:00Z', 'mcp__github__get_pr', 4000, 4000),
    e('2026-12-19T10:12:00Z', 'Skill', 2000, 2000, { skill: 'frontend-design' }),
    e('2026-12-19T10:13:00Z', 'Skill', 2000, 2000, { skill: 'frontend-design' }),
  ]);
  assert.equal(d.tools[0].name, 'Bash');
  assert.equal(d.tools[0].calls, 2);
  assert.equal(d.tools[0].seenTokens, 11000);
  assert.equal(d.tools[0].savedTokens, 9000);
  assert.equal(Math.round(d.tools[0].reducedPercent), 82);
  assert.equal(d.mcp.length, 1);
  assert.equal(d.mcp[0].name, 'github');
  assert.equal(d.mcp[0].calls, 2);
  assert.deepEqual(d.skills.map((s) => [s.name, s.calls]), [['frontend-design', 2]]);
});

test('timeline sums savings per hour and fills quiet hours', async () => {
  const { detail } = await load();
  const base = new Date(2026, 11, 19, 8, 30).getTime();
  const at = (h) => new Date(base + h * 3600e3).toISOString();
  const d = detail([
    e(at(0), 'Bash', 8000, 0, { steps: [['truncate', 8000, false]] }), // saves 2000
    e(at(3), 'Bash', 4000, 0, { steps: [['truncate', 4000, false]] }), // saves 1000
    { ts: at(3), action: 'read-overlap', avoidedChars: 400 },
  ]);
  assert.equal(d.timeline.unit, 'hour');
  assert.equal(d.timeline.buckets.length, 4);
  assert.deepEqual(d.timeline.buckets.map((b) => b.tokens), [2000, 0, 0, 1100]);
});

test('timeline switches to days for long spans and caps the bucket count', async () => {
  const { detail } = await load();
  const entries = [];
  for (let i = 0; i < 40; i++) {
    entries.push(e(new Date(2026, 10, 1 + i, 12).toISOString(), 'Bash', 400, 0, { steps: [['truncate', 400, false]] }));
  }
  const d = detail(entries, { maxBuckets: 14 });
  assert.equal(d.timeline.unit, 'day');
  assert.equal(d.timeline.buckets.length, 14);
});

test('empty input gives empty breakdowns', async () => {
  const { detail } = await load();
  const d = detail([]);
  assert.deepEqual([d.tools, d.mcp, d.skills, d.timeline.buckets], [[], [], [], []]);
});

test('spark scales to the largest value', async () => {
  const { spark } = await load();
  assert.equal(spark([0, 0]), '▁▁');
  assert.equal(spark([2, 8]), '▂█');
  assert.equal(spark([]), '');
});
