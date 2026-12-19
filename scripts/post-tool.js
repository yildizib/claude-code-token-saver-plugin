#!/usr/bin/env node
'use strict';
/**
 * PostToolUse (all tools):
 *  1. Bash only: if stdout is huge, replace the middle with an explicit marker and
 *     save the FULL output to disk (recoverable). stderr is never touched. If the
 *     spill file cannot be written, the output is left intact.
 *  2. All tools: keep a rough running estimate of tool output volume and warn once
 *     at 70% and 90% of a configurable token budget.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { envInt, envBool, emit, log, run, dataDir, safeId } = require('./lib/common');
const state = require('./lib/state');
const { truncateText, buildMarker } = require('./lib/truncate');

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

run('post-tool', (input) => {
  let response = input.tool_response;
  const out = { hookEventName: 'PostToolUse' };
  let changed = false;

  // 0) Net-savings accounting: any tool call that touches one of our spill files
  //    means the model went back for omitted output, which eats into the savings.
  try {
    if (/token-saver[\\/]bash-/.test(JSON.stringify(input.tool_input || {}))) {
      log({
        hook: 'post-tool', session: input.session_id, action: 'spill-read',
        tool: input.tool_name, chars: measure(response),
      });
    }
  } catch {
    /* accounting must never break the hook */
  }

  // 1) Bash truncation
  if (
    input.tool_name === 'Bash' &&
    envBool('TOKEN_SAVER_TRUNCATE', true) &&
    response && typeof response === 'object' &&
    typeof response.stdout === 'string' &&
    !response.isImage
  ) {
    const t = truncateText(response.stdout, {
      maxChars: envInt('TOKEN_SAVER_BASH_MAX_CHARS', 12000),
      headChars: envInt('TOKEN_SAVER_BASH_HEAD_CHARS', 3000),
      tailChars: envInt('TOKEN_SAVER_BASH_TAIL_CHARS', 6000),
    });
    if (t) {
      let spill = null;
      try {
        spill = writeSpill(input, response.stdout);
      } catch {
        spill = null; // fail open: keep the full output
      }
      if (spill) {
        const newStdout = t.head + buildMarker(t, spill) + t.tail;
        response = { ...response, stdout: newStdout };
        out.updatedToolOutput = response;
        changed = true;
        log({
          hook: 'post-tool', session: input.session_id, action: 'truncate',
          tool: 'Bash', originalChars: t.totalChars, keptChars: newStdout.length, spill,
        });
      }
    }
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
