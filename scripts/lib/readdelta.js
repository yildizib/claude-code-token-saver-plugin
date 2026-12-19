'use strict';
/**
 * Helpers for Read: which lines of a file are already in the context (ranges),
 * a line diff for "changed lines only" re-reads, and snapshots of the last full read.
 * Pure functions except the snapshot helpers.
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { dataDir, safeId } = require('./common');

const MAX_SNAPSHOT_CHARS = 512 * 1024;
const MAX_DP_CELLS = 4_000_000;
const CONTEXT_LINES = 2;

// ---- ranges: sorted, merged, inclusive [start, end] line intervals ----

function addRange(ranges, start, end) {
  const all = [...(ranges || []), [start, end]].sort((a, b) => a[0] - b[0]);
  const out = [];
  for (const r of all) {
    const last = out[out.length - 1];
    if (last && r[0] <= last[1] + 1) last[1] = Math.max(last[1], r[1]);
    else out.push([r[0], r[1]]);
  }
  return out;
}

/** Lines of [start, end] that are in `ranges`: the overlapping merged intervals. */
function covered(ranges, start, end) {
  const out = [];
  for (const [a, b] of ranges || []) {
    const s = Math.max(a, start);
    const e = Math.min(b, end);
    if (s <= e) out.push([s, e]);
  }
  return out;
}

/**
 * Narrow a requested [start, end] by lines already in context. Only a contiguous run at
 * the start or at the end can be trimmed; anything else is left alone.
 * @returns {null | {start:number, end:number, skipped:number}}
 */
function trimRequest(ranges, start, end, minSkip = 50) {
  const cov = covered(ranges, start, end);
  if (!cov.length) return null;
  const [cs, ce] = cov[0];
  if (cs === start && ce < end) {
    if (ce - cs + 1 < minSkip) return null;
    return { start: ce + 1, end, skipped: ce - cs + 1 };
  }
  const [ls, le] = cov[cov.length - 1];
  if (le === end && ls > start) {
    if (le - ls + 1 < minSkip) return null;
    return { start, end: ls - 1, skipped: le - ls + 1 };
  }
  return null;
}

// ---- line diff ----

/** @returns {null | {hunks:{newStart:number,newEnd:number,removed:number,lines:string[]}[], changedNew:number, removed:number}} */
function diffLines(oldText, newText) {
  const a = oldText.split('\n');
  const b = newText.split('\n');
  let pre = 0;
  while (pre < a.length && pre < b.length && a[pre] === b[pre]) pre++;
  let suf = 0;
  while (suf < a.length - pre && suf < b.length - pre && a[a.length - 1 - suf] === b[b.length - 1 - suf]) suf++;
  const am = a.slice(pre, a.length - suf);
  const bm = b.slice(pre, b.length - suf);

  // keepB[i]: is middle line i of b matched to an old line (unchanged)?
  const keepB = new Array(bm.length).fill(false);
  // removedAfter[i]: number of old lines deleted right before middle line i (i = bm.length: at the end)
  const removedBefore = new Array(bm.length + 1).fill(0);
  if (am.length && bm.length) {
    if (am.length * bm.length > MAX_DP_CELLS) return null; // too big to diff cheaply: send the file
    const w = bm.length + 1;
    const dp = new Uint32Array((am.length + 1) * w);
    for (let i = am.length - 1; i >= 0; i--) {
      for (let j = bm.length - 1; j >= 0; j--) {
        dp[i * w + j] = am[i] === bm[j] ? dp[(i + 1) * w + j + 1] + 1 : Math.max(dp[(i + 1) * w + j], dp[i * w + j + 1]);
      }
    }
    let i = 0;
    let j = 0;
    while (i < am.length && j < bm.length) {
      if (am[i] === bm[j]) {
        keepB[j] = true;
        i++;
        j++;
      } else if (dp[(i + 1) * w + j] >= dp[i * w + j + 1]) {
        removedBefore[j]++;
        i++;
      } else {
        j++;
      }
    }
    removedBefore[bm.length] += am.length - i;
  } else if (am.length) {
    removedBefore[bm.length] = am.length;
  }

  // Mark changed new-file lines (1-based) and deletion points.
  const changed = new Set();
  const deleteAt = new Map(); // new line number the deletion sits before -> count
  let removed = 0;
  for (let j = 0; j < bm.length; j++) {
    if (!keepB[j]) changed.add(pre + j + 1);
    if (removedBefore[j]) {
      deleteAt.set(pre + j + 1, removedBefore[j]);
      removed += removedBefore[j];
    }
  }
  if (removedBefore[bm.length]) {
    deleteAt.set(pre + bm.length + 1, removedBefore[bm.length]);
    removed += removedBefore[bm.length];
  }
  if (!changed.size && !deleteAt.size) return { hunks: [], changedNew: 0, removed: 0 };

  // Group into hunks with context.
  const points = [...new Set([...changed, ...deleteAt.keys()])].sort((x, y) => x - y);
  const hunks = [];
  for (const p of points) {
    const start = Math.max(1, p - CONTEXT_LINES);
    const last = hunks[hunks.length - 1];
    if (last && start <= last.newEnd + 1) {
      last.newEnd = Math.min(b.length, p + CONTEXT_LINES);
      last.removed += deleteAt.get(p) || 0;
    } else {
      hunks.push({ newStart: start, newEnd: Math.min(b.length, p + CONTEXT_LINES), removed: deleteAt.get(p) || 0 });
    }
  }
  for (const h of hunks) h.lines = b.slice(h.newStart - 1, h.newEnd);
  return { hunks, changedNew: changed.size, removed };
}

/** The text that replaces a full re-read of a changed file. */
function renderDelta(file, totalLines, d) {
  const out = [
    `[token-saver: CHANGED LINES ONLY. You already read all of ${file} earlier in this session and it has changed since: ` +
      `${d.changedNew} line(s) added or changed, ${d.removed} removed. Below are only the changed regions (new line numbers, ` +
      `marked L<n>|) with ${CONTEXT_LINES} lines of context. Every line not shown is IDENTICAL to your earlier read, but ` +
      `later lines may have moved to new line numbers. To get the whole current file, Read it with offset=1 and limit=${totalLines}.]`,
  ];
  for (const h of d.hunks) {
    out.push(`@@ new lines ${h.newStart}-${h.newEnd}${h.removed ? `, ${h.removed} old line(s) deleted here` : ''} @@`);
    h.lines.forEach((l, i) => out.push(`L${h.newStart + i}| ${l}`));
  }
  if (!d.hunks.length) out.push('(no line differs: only the modification time changed)');
  return out.join('\n');
}

// ---- snapshots of the last full read (so a later change can be diffed) ----

function snapFile(sessionId, filePath) {
  const dir = path.join(dataDir(), 'snap', safeId(sessionId));
  return { dir, file: path.join(dir, crypto.createHash('sha1').update(filePath).digest('hex').slice(0, 16) + '.txt') };
}

function saveSnapshot(sessionId, filePath, content) {
  if (typeof content !== 'string' || content.length > MAX_SNAPSHOT_CHARS) return false;
  const { dir, file } = snapFile(sessionId, filePath);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file, content, { mode: 0o600 });
  return true;
}

function loadSnapshot(sessionId, filePath) {
  try {
    return fs.readFileSync(snapFile(sessionId, filePath).file, 'utf8');
  } catch {
    return null;
  }
}

function dropSnapshots(sessionId) {
  try {
    fs.rmSync(path.join(dataDir(), 'snap', safeId(sessionId)), { recursive: true, force: true });
  } catch {
    /* ignore */
  }
}

module.exports = {
  addRange, covered, trimRequest, diffLines, renderDelta,
  saveSnapshot, loadSnapshot, dropSnapshots, MAX_SNAPSHOT_CHARS,
};
