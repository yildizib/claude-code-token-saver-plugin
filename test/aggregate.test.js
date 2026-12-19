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
