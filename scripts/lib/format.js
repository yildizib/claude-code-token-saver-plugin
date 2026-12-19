'use strict';
/**
 * Format-aware compression of command output. Pure functions, no I/O.
 *
 * Rules that keep the model's decisions intact:
 *  - Whole units only: we never drop or reorder tokens inside a line or JSON value.
 *  - minifyJson is exactly lossless (only whitespace outside strings is removed).
 *  - foldLogs is lossy but honest: error/warning lines are never folded, order is
 *    preserved, one verbatim example of every folded line stays, and the caller saves
 *    the full original to disk and says so.
 *  - Both return null (leave the text alone) unless they save a meaningful amount.
 */

const MIN_JSON_CHARS = 1000;
const MIN_LOG_LINES = 30;
const MIN_SAVED_RATIO = 0.1;

/** Lines we never fold away, wherever they appear. */
const KEEP_RE = /\b(error|err|fatal|panic|exception|traceback|warn|warning|failed|failure)\b/i;
const LOG_LINE_RE =
  /^\s*(?:\[?\d{4}-\d{2}-\d{2}|\[?\d{2}:\d{2}:\d{2})|\b(?:TRACE|DEBUG|INFO|WARN(?:ING)?|ERROR|FATAL|PANIC)\b/;

/** Remove whitespace outside of string literals. Input must already be valid JSON. */
function stripJsonWhitespace(text) {
  let out = '';
  let inString = false;
  let escaped = false;
  let runStart = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (c === '\\') escaped = true;
      else if (c === '"') inString = false;
      continue;
    }
    if (c === '"') {
      inString = true;
    } else if (c === ' ' || c === '\n' || c === '\r' || c === '\t') {
      out += text.slice(runStart, i);
      runStart = i + 1;
    }
  }
  return out + text.slice(runStart);
}

/** @returns {string|null} the minified JSON, or null if not (worth) minifying. */
function minifyJson(text) {
  if (typeof text !== 'string' || text.length < MIN_JSON_CHARS) return null;
  const t = text.trim();
  const first = t[0];
  if (!((first === '{' && t.endsWith('}')) || (first === '[' && t.endsWith(']')))) return null;
  try {
    JSON.parse(t); // only touch documents that are valid JSON
  } catch {
    return null;
  }
  const out = stripJsonWhitespace(t);
  return out.length <= text.length * (1 - MIN_SAVED_RATIO) ? out : null;
}

/** Replace the variable parts of a line so that identical-shaped lines share a key. */
function maskVariables(line) {
  return line
    .replace(/\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:[.,]\d+)?(?:Z|[+-]\d{2}:?\d{2})?/g, '<TS>')
    .replace(/\b\d{2}:\d{2}:\d{2}(?:[.,]\d+)?\b/g, '<TIME>')
    .replace(/\b[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\b/g, '<UUID>')
    .replace(/\b0x[0-9a-fA-F]+\b/g, '<HEX>')
    .replace(/\b[0-9a-fA-F]{7,}\b/g, '<HASH>')
    .replace(/\b\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?\b/g, '<IP>')
    .replace(/"[^"]*"/g, '"<S>"')
    .replace(/'[^']*'/g, "'<S>'")
    .replace(/\d+/g, '<N>');
}

/** Does this look like a repetitive log (and not repetitive prose)? */
function looksLikeLog(lines) {
  let counted = 0;
  let logLike = 0;
  const keys = new Set();
  for (const line of lines) {
    if (!line.trim()) continue;
    counted++;
    keys.add(maskVariables(line));
    if (LOG_LINE_RE.test(line)) logLike++;
    if (counted >= 300) break;
  }
  return counted >= MIN_LOG_LINES && keys.size <= counted * 0.5 && logLike / counted >= 0.5;
}

/**
 * Fold repeated log lines: the first line of each shape stays (in place) with a count;
 * later lines of the same shape are dropped. Error/warning lines always stay.
 * @returns {null | {text:string, folded:number, kept:number, totalLines:number}}
 */
function foldLogs(text) {
  if (typeof text !== 'string') return null;
  const lines = text.split('\n');
  if (lines.length < MIN_LOG_LINES || !looksLikeLog(lines)) return null;

  const groups = new Map(); // key -> {index, count}
  const keep = []; // {line, group?}
  for (const line of lines) {
    if (!line.trim() || KEEP_RE.test(line)) {
      keep.push({ line });
      continue;
    }
    const key = maskVariables(line);
    const g = groups.get(key);
    if (g) {
      g.count++;
    } else {
      const entry = { line, group: { count: 1 } };
      groups.set(key, entry.group);
      keep.push(entry);
    }
  }

  let folded = 0;
  const out = [];
  for (const k of keep) {
    if (k.group && k.group.count > 1) {
      out.push(`${k.line}  [×${k.group.count}: same line with different numbers/ids/times]`);
      folded += k.group.count - 1;
    } else {
      out.push(k.line);
    }
  }
  const result = out.join('\n');
  if (!folded || result.length > text.length * (1 - MIN_SAVED_RATIO)) return null;
  // Never hand back nothing for something.
  if (result.trim() === '' && text.trim() !== '') return null;
  return { text: result, folded, kept: out.length, totalLines: lines.length };
}

// Lines of a passing test, per runner: node --test / jest / vitest / mocha, pytest -v.
const PASS_RE = [/^\s*[✔✓√]\s.*$/, /^\S+::\S.*\sPASSED(\s+\[\s*\d+%\])?\s*$/];
// Something only a test run prints: a summary or a failure marker.
const TEST_MARK_RE = /(^|\n)\s*(ℹ tests \d+|Tests:\s+\d|Test Files\s|Tests\s+\d+|={3,}.*(passed|failed|error)|\d+ (passed|failed))/;

/**
 * Test output: passing-test lines are replaced by one count; failures, error bodies,
 * suite headers and the summary stay untouched.
 * @returns {null | {kind:'tests', text:string, folded:number, kept:number, totalLines:number}}
 */
function summarizeTests(text) {
  if (typeof text !== 'string') return null;
  const lines = text.split('\n');
  if (lines.length < MIN_LOG_LINES || !TEST_MARK_RE.test(text)) return null;
  const out = [];
  let run = 0;
  let dropped = 0;
  const flush = () => {
    if (run) out.push(`  … ${run} passing test${run === 1 ? '' : 's'} omitted`);
    run = 0;
  };
  for (const line of lines) {
    if (!KEEP_RE.test(line) && PASS_RE.some((re) => re.test(line))) {
      run++;
      dropped++;
    } else {
      flush();
      out.push(line);
    }
  }
  flush();
  const result = out.join('\n');
  if (dropped < 10 || result.length > text.length * (1 - MIN_SAVED_RATIO)) return null;
  if (result.trim() === '' && text.trim() !== '') return null;
  return { kind: 'tests', text: result, folded: dropped, kept: out.length, totalLines: lines.length };
}

function foldNote(f, spillPath) {
  if (f.kind === 'tests') {
    return (
      `\n[token-saver: PASSING TESTS OMITTED. ${f.folded} passing-test lines of ${f.totalLines} were replaced by counts. ` +
      `Failures, errors, warnings and the summary are untouched. The FULL output is saved at: ${spillPath}]\n`
    );
  }
  return (
    `\n[token-saver: LOG FOLDED. ${f.folded} of ${f.totalLines} lines were repeats of an earlier line and are shown once with a ×count. ` +
    `Error/warning lines are never folded. The FULL output is saved at: ${spillPath}]\n`
  );
}

module.exports = { minifyJson, summarizeTests, foldLogs, foldNote, maskVariables };
