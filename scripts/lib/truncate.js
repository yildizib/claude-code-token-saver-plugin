'use strict';
/**
 * Head/tail truncation that stays honest about what was removed.
 * Pure functions, no I/O.
 */

const INTEREST_RE = /\b(error|errors|fail|failed|failure|fatal|exception|traceback|panic|assert|denied|warning)\b/i;

/**
 * @returns {null | {head:string, tail:string, omittedChars:number, omittedLines:number,
 *                   totalChars:number, totalLines:number, interesting:string[]}}
 * null means "leave the text alone".
 */
function truncateText(text, { maxChars, headChars, tailChars, maxInteresting = 30 }) {
  if (typeof text !== 'string' || text.length <= maxChars) return null;
  if (headChars + tailChars >= text.length) return null;

  let head = text.slice(0, headChars);
  const hi = head.lastIndexOf('\n');
  if (hi > headChars * 0.5) head = head.slice(0, hi + 1);

  let tail = text.slice(text.length - tailChars);
  const ti = tail.indexOf('\n');
  if (ti >= 0 && ti < tailChars * 0.5) tail = tail.slice(ti + 1);

  const omitted = text.slice(head.length, text.length - tail.length);
  const interesting = [];
  let interestingTotal = 0;
  for (const line of omitted.split('\n')) {
    if (INTEREST_RE.test(line)) {
      interestingTotal++;
      if (interesting.length < maxInteresting) interesting.push(line.length > 300 ? line.slice(0, 300) + '…' : line);
    }
  }

  return {
    head,
    tail,
    omittedChars: omitted.length,
    omittedLines: omitted.split('\n').length,
    totalChars: text.length,
    totalLines: text.split('\n').length,
    interesting,
    interestingTotal,
  };
}

function buildMarker(t, spillPath) {
  const lines = [
    '',
    `[token-saver: OUTPUT TRUNCATED. ${t.omittedChars} of ${t.totalChars} chars (${t.omittedLines} of ${t.totalLines} lines) omitted from the middle.`,
    `The FULL output is saved at: ${spillPath}`,
    'Read or grep that file if you need the omitted part. Do not assume the omitted part is empty or successful.',
  ];
  if (t.interesting.length) {
    const shown = t.interesting.length;
    const total = t.interestingTotal || shown;
    lines.push(
      total > shown
        ? `${total} lines match error/fail/warning patterns in the omitted section (first ${shown} shown):`
        : 'Lines matching error/fail/warning patterns in the omitted section:'
    );
    for (const l of t.interesting) lines.push('  ' + l);
  }
  lines.push(']', '');
  return lines.join('\n');
}

module.exports = { truncateText, buildMarker };
