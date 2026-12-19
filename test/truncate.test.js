'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { truncateText, buildMarker } = require('../scripts/lib/truncate');

const opts = { maxChars: 1000, headChars: 200, tailChars: 300 };

test('leaves short text alone', () => {
  assert.equal(truncateText('hello', opts), null);
});

test('truncates long text and reports exact omission counts', () => {
  const text = Array.from({ length: 500 }, (_, i) => `line ${i}`).join('\n');
  const t = truncateText(text, opts);
  assert.ok(t);
  assert.equal(t.head.length + t.omittedChars + t.tail.length, text.length);
  assert.ok(text.startsWith(t.head));
  assert.ok(text.endsWith(t.tail));
});

test('surfaces error lines from the omitted middle', () => {
  const lines = Array.from({ length: 500 }, (_, i) => `ok ${i}`);
  lines[250] = 'FATAL: database exploded';
  const t = truncateText(lines.join('\n'), opts);
  assert.ok(t.interesting.some((l) => l.includes('database exploded')));
  assert.match(buildMarker(t, '/tmp/x.txt'), /database exploded/);
});

test('marker names the spill file and warns against assumptions', () => {
  const t = truncateText('x\n'.repeat(2000), opts);
  const m = buildMarker(t, '/tmp/full.txt');
  assert.match(m, /OUTPUT TRUNCATED/);
  assert.match(m, /\/tmp\/full\.txt/);
  assert.match(m, /Do not assume/);
});
