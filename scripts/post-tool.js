#!/usr/bin/env node
'use strict';
/**
 * PostToolUse (all tools):
 *  1. Bash only: minify JSON (lossless), fold repeated log lines, and if stdout is still
 *     huge replace the middle with an explicit marker. Every lossy step saves the FULL
 *     output to disk (recoverable). stderr is never touched. If the spill file cannot
 *     be written, only the lossless step is applied.
 *  2. All tools: keep a rough running estimate of tool output volume and warn once
 *     at 70% and 90% of a configurable token budget.
 */
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { envInt, envBool, emit, log, run, dataDir, safeId } = require('./lib/common');
const state = require('./lib/state');
const { truncateText, buildMarker } = require('./lib/truncate');
const { minifyJson, summarizeTests, foldLogs, foldNote } = require('./lib/format');
const { feature } = require('./lib/settings');
const rd = require('./lib/readdelta');
const adaptive = require('./lib/adaptive');

function spillDir(input) {
  // scratchpad_dir (when provided) is permission-free for Claude to read.
  const base = input.scratchpad_dir || path.join(dataDir(), 'spill');
  const dir = path.join(base, 'token-saver');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function writeSpill(input, text) {
  const name = `bash-${safeId(input.tool_use_id)}-${Date.now()}.txt`;
  const file = path.join(spillDir(input), name);
  fs.writeFileSync(file, text, { mode: 0o600 });
  return file;
}

function measure(response) {
  if (response == null) return 0;
  if (typeof response === 'string') return response.length;
  if (typeof response === 'object' && (typeof response.stdout === 'string' || typeof response.stderr === 'string')) {
    return (response.stdout || '').length + (response.stderr || '').length;
  }
  try {
    return JSON.stringify(response).length;
  } catch {
    return 0;
  }
}

/** Short content fingerprint (for repeat statistics only; never leaves the machine). */
function fingerprint(response, chars) {
  if (chars < 200) return undefined; // tiny results repeat by nature ("ok", empty listings)
  try {
    const text = typeof response === 'string' ? response : JSON.stringify(response);
    return crypto.createHash('sha1').update(text).digest('hex').slice(0, 10);
  } catch {
    return undefined;
  }
}

/** Key names and value types of a result, never its content (to learn tool result shapes). */
function describeShape(v, depth = 0) {
  if (v === null) return 'null';
  if (Array.isArray(v)) return depth < 2 && v.length ? `array<${describeShape(v[0], depth + 1)}>` : 'array';
  if (typeof v !== 'object') return typeof v;
  if (depth >= 2) return 'object';
  const o = {};
  for (const k of Object.keys(v).slice(0, 20)) o[k] = describeShape(v[k], depth + 1);
  return o;
}

/** The shape of a tool's result the first time this session sees that tool. */
function firstShape(input) {
  const name = input.tool_name;
  if (!name || name === 'Bash' || name === 'Read') return undefined;
  const s = state.load(input.session_id);
  if (s.shapes[name]) return undefined;
  s.shapes[name] = 1;
  state.save(input.session_id, s);
  return describeShape(input.tool_response);
}

run('post-tool', (input) => {
  let response = input.tool_response;
  const out = { hookEventName: 'PostToolUse' };
  let changed = false;
  const seenChars = measure(response); // size the model would have received untouched
  const fp = fingerprint(response, seenChars);
  let steps = null; // [[method, charsSaved, lossless]] when we changed this result
  let spill = null;
  let adaptiveNote = null; // set when the context fill shrank this call's limits

  // 0) Net-savings accounting: any tool call that touches one of our spill files
  //    means the model went back for omitted output, which eats into the savings.
  try {
    if (/token-saver[\\/]bash-/.test(JSON.stringify(input.tool_input || {}))) {
      log({
        hook: 'post-tool', session: input.session_id, action: 'spill-read',
        tool: input.tool_name, chars: seenChars,
      });
    }
  } catch {
    /* accounting must never break the hook */
  }

  // 1) Bash output: lossless JSON minify, log folding, then head/tail truncation.
  if (
    input.tool_name === 'Bash' &&
    feature('truncate') &&
    response && typeof response === 'object' &&
    typeof response.stdout === 'string' &&
    !response.isImage
  ) {
    const original = response.stdout;
    // Identical output seen earlier in this session (state resets on /clear and /compact):
    // the model already has it above, so say so instead of sending it again.
    let dedupNote = null;
    if (feature('dedup') && !input.agent_id && original.length >= envInt('TOKEN_SAVER_DEDUP_MIN_CHARS', 2000)) {
      const ds = state.load(input.session_id);
      const hash = crypto.createHash('sha1').update(original).digest('hex').slice(0, 16);
      const prev = ds.outputs[hash];
      ds.calls = (ds.calls || 0) + 1;
      // only the same transcript: a subagent's output was never in the main context
      if (prev && prev.transcript === (input.transcript_path || null)) {
        dedupNote =
          `[token-saver: IDENTICAL OUTPUT. This ${original.length}-char output is byte-for-byte the same as the output of ` +
          `\`${prev.cmd}\` (tool call #${prev.call} of this session), which is still in your context above. ` +
          'Nothing changed since then. If you expected different output, change the command or the code first.]';
      } else {
        const cmd = String((input.tool_input && input.tool_input.command) || '').replace(/\s+/g, ' ').slice(0, 120);
        ds.outputs[hash] = { cmd, call: ds.calls, transcript: input.transcript_path || null };
        const keys = Object.keys(ds.outputs);
        if (keys.length > 100) delete ds.outputs[keys[0]];
      }
      state.save(input.session_id, ds);
    }
    if (dedupNote && dedupNote.length < original.length) {
      response = { ...response, stdout: dedupNote };
      out.updatedToolOutput = response;
      changed = true;
      steps = [['dedup', original.length - dedupNote.length, true]];
    } else {
      const formatOn = feature('format');
      let text = original;
      let minified = null;
      let folded = null;
      if (formatOn) {
        minified = minifyJson(text);
        if (minified) text = minified;
        else {
          folded = summarizeTests(text) || foldLogs(text);
          if (folded) text = folded.text;
        }
      }
      // The fuller the context window, the smaller an output may be. Explicit limits win.
      const explicit = ['TOKEN_SAVER_BASH_MAX_CHARS', 'TOKEN_SAVER_BASH_HEAD_CHARS', 'TOKEN_SAVER_BASH_TAIL_CHARS']
        .some((k) => process.env[k] !== undefined && process.env[k] !== '');
      const fill = feature('adaptive') && !explicit ? adaptive.readFill(input.session_id) : undefined;
      const scale = adaptive.factor(fill);
      const t = truncateText(text, {
        maxChars: Math.round(envInt('TOKEN_SAVER_BASH_MAX_CHARS', 12000) * scale),
        headChars: Math.round(envInt('TOKEN_SAVER_BASH_HEAD_CHARS', 3000) * scale),
        tailChars: Math.round(envInt('TOKEN_SAVER_BASH_TAIL_CHARS', 6000) * scale),
      });
      if (scale < 1) adaptiveNote = { fill, maxChars: Math.round(12000 * scale) };

      const lossy = !!(folded || t);
      if (lossy) {
        try {
          spill = writeSpill(input, original);
        } catch {
          spill = null; // fail open: drop every lossy step, keep the full output
        }
      }
      // Lossy steps need the spill file; without it only the lossless step may stay.
      const useFold = !!folded && !!spill;
      const useTrunc = !!t && !!spill;
      if (minified || useFold || useTrunc) {
        let newStdout = minified && !useTrunc ? minified : original;
        steps = [];
        if (minified) steps.push(['json-minify', original.length - minified.length, true]);
        if (useFold) {
          newStdout = folded.text;
          steps.push([folded.kind === 'tests' ? 'test-summary' : 'log-fold', original.length - folded.text.length, false]);
        }
        if (useTrunc) {
          const before = (useFold ? folded.text : minified || original).length;
          const body = t.head + buildMarker(t, spill) + t.tail;
          newStdout = useFold ? body + foldNote(folded, spill) : body;
          steps.push(['truncate', before - body.length, false]);
        } else if (useFold) {
          newStdout = folded.text + foldNote(folded, spill);
        }
        if (newStdout.length < original.length) {
          response = { ...response, stdout: newStdout };
          out.updatedToolOutput = response;
          changed = true;
        } else {
          steps = null;
        }
      }
    }
  }

  // 1a) Read: remember which lines are in the context; for a re-read of a changed file that
  //     was read in full before, send only the changed regions.
  try {
    const f = response && typeof response === 'object' && response.file;
    if (
      input.tool_name === 'Read' && feature('delta') && !input.agent_id &&
      f && typeof f.content === 'string' && typeof f.filePath === 'string' &&
      Number.isInteger(f.startLine) && Number.isInteger(f.numLines) && Number.isInteger(f.totalLines)
    ) {
      const st = fs.statSync(f.filePath);
      const tp = input.transcript_path || null;
      const ti = input.tool_input || {};
      const isFull = ti.offset === undefined && ti.limit === undefined && f.startLine === 1 && f.numLines === f.totalLines;
      const s = state.load(input.session_id);
      const prev = s.files[f.filePath];
      const same = prev && prev.mtimeMs === st.mtimeMs && prev.size === st.size && prev.transcript === tp;
      const range = [f.startLine, f.startLine + Math.max(1, f.numLines) - 1];

      if (!same && prev && prev.full && prev.transcript === tp && isFull) {
        const old = rd.loadSnapshot(input.session_id, f.filePath);
        const d = old === null ? null : rd.diffLines(old, f.content);
        if (d) {
          const text = rd.renderDelta(f.filePath, f.totalLines, d);
          if (text.length < f.content.length * 0.5) {
            steps = [['read-delta', f.content.length - text.length, true]];
            response = { ...response, file: { ...f, content: text, numLines: text.split('\n').length, startLine: 1 } };
            out.updatedToolOutput = response;
            changed = true;
          }
        }
      }
      s.files[f.filePath] = same
        ? { ...prev, ranges: rd.addRange(prev.ranges, range[0], range[1]), full: prev.full || isFull,
            avgLine: f.content.length / Math.max(1, f.numLines) }
        : { mtimeMs: st.mtimeMs, size: st.size, transcript: tp, ranges: [range], full: isFull,
            avgLine: f.content.length / Math.max(1, f.numLines) };
      if (isFull && (!same || !prev.full)) {
        try {
          if (!rd.saveSnapshot(input.session_id, f.filePath, f.content)) s.files[f.filePath].full = false;
        } catch {
          s.files[f.filePath].full = false;
        }
      }
      // bound the state size
      const keys = Object.keys(s.files);
      if (keys.length > 200) delete s.files[keys[0]];
      state.save(input.session_id, s);
    }
  } catch {
    /* read tracking must never break the hook */
  }

  // 1b) One audit entry per tool call: how big the result was, how big what we sent is.
  try {
    const shape = firstShape(input);
    const sentChars = changed ? measure(response) : seenChars;
    log({
      hook: 'post-tool', session: input.session_id, action: 'tool', tool: input.tool_name,
      chars: seenChars, sent: sentChars, ...(fp ? { h: fp } : {}),
      ...(shape ? { shape } : {}),
      ...(input.tool_name === 'Skill' && input.tool_input && typeof input.tool_input.skill === 'string'
        ? { skill: input.tool_input.skill.slice(0, 80) } : {}),
      ...(steps ? { steps, spill: steps.some((x) => !x[2]) ? spill : undefined } : {}),
      ...(steps && adaptiveNote ? { fill: adaptiveNote.fill, lim: adaptiveNote.maxChars } : {}),
    });
  } catch {
    /* accounting must never break the hook */
  }

  // 2) Budget estimate
  if (envBool('TOKEN_SAVER_BUDGET_WARN', true)) {
    const budgetTokens = envInt('TOKEN_SAVER_BUDGET_TOKENS', 150000);
    const s = state.load(input.session_id);
    s.chars += measure(response);
    const estTokens = Math.round(s.chars / 4);
    const msgs = [];
    for (const pct of [70, 90]) {
      if (!s.warned.includes(pct) && budgetTokens > 0 && estTokens >= (budgetTokens * pct) / 100) {
        s.warned.push(pct);
        msgs.push(pct);
      }
    }
    state.save(input.session_id, s);
    if (msgs.length) {
      const pct = Math.max(...msgs);
      out.additionalContext =
        `token-saver: tool output so far is roughly ${estTokens} tokens (heuristic, excludes your own messages), ` +
        `${pct}% of the ${budgetTokens}-token budget. ` +
        (pct >= 90
          ? 'Finish the current subtask, then suggest /compact (or /clear if the next task is unrelated) to the user. ' +
            'Delegate any further broad exploration to a subagent.'
          : 'Prefer Grep plus targeted offset/limit reads, and delegate broad exploration to a subagent so only its ' +
            'conclusion enters this context. Avoid switching model mid-session (it breaks the prompt cache).');
      changed = true;
      log({ hook: 'post-tool', session: input.session_id, action: 'budget-warn', pct, estTokens });
    }
  }

  if (changed) emit({ hookSpecificOutput: out });
});
