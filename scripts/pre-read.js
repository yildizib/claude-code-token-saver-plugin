#!/usr/bin/env node
'use strict';
/**
 * PreToolUse(Read): redundant-read guard.
 *
 * Counts identical reads (same path, offset, limit) of a file that has NOT changed
 * (same mtime and size). Policy:
 *   1st read            -> allow silently
 *   2nd identical read  -> allow, with a nudge in additionalContext
 *   3rd+ identical read -> deny, with a reason explaining how to proceed
 * State is reset on SessionStart(startup|clear|compact), because after a compaction
 * the earlier content is no longer in context and re-reading is legitimate.
 */
const fs = require('fs');
const path = require('path');
const { envInt, emit, log, run } = require('./lib/common');
const { feature } = require('./lib/settings');
const rd = require('./lib/readdelta');
const state = require('./lib/state');

const SKIP_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.pdf', '.ipynb', '.svg']);

run('pre-read', (input) => {
  if (input.tool_name !== 'Read') return;
  const guardOn = feature('guard');
  const deltaOn = feature('delta') && !input.agent_id;
  if (!guardOn && !deltaOn) return;
  const ti = input.tool_input || {};
  const file = ti.file_path;
  if (typeof file !== 'string' || !file) return;
  if (SKIP_EXT.has(path.extname(file).toLowerCase())) return;

  let st;
  try {
    st = fs.statSync(file);
  } catch {
    return; // missing file: let Read report the error itself
  }
  if (!st.isFile()) return;

  const denyAfter = Math.max(3, envInt('TOKEN_SAVER_READ_DENY_AFTER', 3)); // deny on Nth identical read (min 3)
  const key = `${file}|${ti.offset ?? ''}|${ti.limit ?? ''}`;
  const s = state.load(input.session_id);
  const prev = s.reads[key];
  const same = prev && prev.mtimeMs === st.mtimeMs && prev.size === st.size;
  const count = same ? prev.count + 1 : 1;

  if (guardOn && count >= denyAfter) {
    // Do not bump the counter further; keep denying consistently.
    const avoidedChars = ti.limit ? Math.min(st.size, ti.limit * 80) : st.size;
    log({ hook: 'pre-read', session: input.session_id, action: 'deny', file, count, avoidedChars });
    emit({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason:
          `token-saver: ${file} was already read ${count - 1} times unchanged in this context. ` +
          'Its content is still available above. Use Grep for specific lines, or Read with a different ' +
          'offset/limit if you need another section. If the content is genuinely gone from context, ' +
          'run /compact or ask the user to set TOKEN_SAVER_DISABLE=1.',
      },
    });
    return;
  }
  s.reads[key] = { mtimeMs: st.mtimeMs, size: st.size, count };

  const out = { hookEventName: 'PreToolUse' };
  const notes = [];

  if (guardOn && count === denyAfter - 1) {
    log({ hook: 'pre-read', session: input.session_id, action: 'nudge', file, count });
    notes.push(
      `token-saver: ${file} was already read unchanged earlier in this context. ` +
        'Prefer Grep or a targeted offset/limit read instead of re-reading it in full.'
    );
  }

  // Lines already in context (file unchanged, same transcript): read only the new part.
  const known = s.files[file];
  if (deltaOn && known && known.mtimeMs === st.mtimeMs && known.size === st.size &&
      known.transcript === (input.transcript_path || null)) {
    const start = Number.isInteger(ti.offset) && ti.offset > 0 ? ti.offset : 1;
    const limit = Number.isInteger(ti.limit) && ti.limit > 0 ? ti.limit : 2000;
    const end = start + limit - 1;
    const t = rd.trimRequest(known.ranges, start, end);
    const asked = `${file}|${start}|${end}`;
    // Asking for the very same range twice in a row means: really send it.
    if (t && s.lastTrim !== asked) {
      s.lastTrim = asked;
      out.updatedInput = { ...ti, offset: t.start, limit: t.end - t.start + 1 };
      const avoidedChars = Math.round(t.skipped * (known.avgLine || 60));
      log({ hook: 'pre-read', session: input.session_id, action: 'read-overlap', file, skippedLines: t.skipped, avoidedChars });
      out.permissionDecision = 'allow'; // required for updatedInput; this file was already read (and permitted) in this session
      out.permissionDecisionReason = 'token-saver: narrowed to lines not yet in context';
      notes.push(
        `token-saver: ${t.skipped} of the lines you asked for in ${file} are already in your context (read earlier, file ` +
          `unchanged), so this Read was narrowed to lines ${t.start}-${t.end}. If you really need the skipped lines again, ` +
          'repeat the same Read once more.'
      );
    } else if (s.lastTrim === asked) {
      s.lastTrim = null;
    }
  }
  state.save(input.session_id, s);

  if (notes.length) out.additionalContext = notes.join('\n');
  if (out.additionalContext || out.updatedInput) emit({ hookSpecificOutput: out });
});
