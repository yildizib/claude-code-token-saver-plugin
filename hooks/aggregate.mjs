// Pure aggregation of the audit log, shared by the side panel and scripts/stats.js.
// All token figures are chars / 4 heuristics.

export function parseLog(text) {
  const out = [];
  for (const line of String(text || '').split('\n')) {
    if (!line) continue;
    try {
      out.push(JSON.parse(line));
    } catch {
      /* skip a damaged line */
    }
  }
  return out;
}

const tok = (chars) => Math.round(chars / 4);

const METHOD_ORDER = ['read-overlap', 'read-delta', 'dedup', 'json-minify', 'test-summary', 'log-fold', 'truncate'];

export function summarize(entries) {
  const sessions = new Set();
  const s = {
    // compression (Bash output): events and sizes
    compressions: 0, truncations: 0, grossChars: 0, losslessChars: 0, spillReadChars: 0,
    byMethod: {}, // method -> { count, chars }
    byTool: {}, // tool -> { calls, seenChars, savedChars }
    // every tool result since per-call accounting exists
    toolCalls: 0, seenChars: 0, sentChars: 0, toolSavedChars: 0,
    repeats: 0, repeatChars: 0, fingerprinted: 0, // results identical to an earlier one (same session and tool)
    recent: [], // biggest-first later; here in log order
    // read guard
    readBlocks: 0, avoidedChars: 0, nudges: 0, budgetWarns: 0, sessions: 0,
    autoCompacts: 0, autoCompactWarns: 0,
  };
  const seenPrints = new Set();
  const method = (name, chars) => {
    const m = s.byMethod[name] || (s.byMethod[name] = { count: 0, chars: 0 });
    m.count++;
    m.chars += chars;
  };
  for (const e of entries) {
    if (e.session) sessions.add(e.session);
    switch (e.action) {
      case 'tool': {
        const seen = e.chars || 0;
        const sent = e.sent === undefined ? seen : e.sent;
        s.toolCalls++;
        s.seenChars += seen;
        s.sentChars += sent;
        const t = s.byTool[e.tool || '?'] || (s.byTool[e.tool || '?'] = { calls: 0, seenChars: 0, savedChars: 0, repeats: 0 });
        t.calls++;
        t.seenChars += seen;
        if (e.h) {
          s.fingerprinted++;
          const key = `${e.session}|${e.tool}|${e.h}`;
          if (seenPrints.has(key)) {
            s.repeats++;
            s.repeatChars += seen;
            t.repeats++;
          } else {
            seenPrints.add(key);
          }
        }
        if (Array.isArray(e.steps) && e.steps.length) {
          s.compressions++;
          const saved = Math.max(0, seen - sent);
          s.toolSavedChars += saved;
          s.grossChars += saved;
          t.savedChars += saved;
          if (e.steps.some((x) => x[0] === 'truncate')) s.truncations++;
          for (const [name, chars, lossless] of e.steps) {
            method(name, chars);
            if (lossless) s.losslessChars += chars;
          }
          s.recent.push({
            ts: e.ts, tool: e.tool, seenChars: seen, sentChars: sent,
            methods: e.steps.map((x) => x[0]), spill: e.spill,
          });
        }
        break;
      }
      case 'truncate': // entries written before per-call accounting
        s.compressions++;
        s.truncations++;
        s.grossChars += (e.originalChars || 0) - (e.keptChars || 0);
        method('truncate', (e.originalChars || 0) - (e.keptChars || 0));
        break;
      case 'read-overlap':
        s.grossChars += e.avoidedChars || 0;
        s.losslessChars += e.avoidedChars || 0;
        method('read-overlap', e.avoidedChars || 0);
        break;
      case 'spill-read':
        s.spillReadChars += e.chars || 0;
        break;
      case 'deny':
        s.readBlocks++;
        s.avoidedChars += e.avoidedChars || 0;
        break;
      case 'nudge':
        s.nudges++;
        break;
      case 'auto-compact':
        s.autoCompacts++;
        break;
      case 'auto-compact-warn':
        s.autoCompactWarns++;
        break;
      case 'budget-warn':
        s.budgetWarns++;
        break;
      default:
    }
  }
  s.sessions = sessions.size;
  s.grossTokens = tok(s.grossChars);
  s.readBackTokens = tok(s.spillReadChars);
  // Lossless savings can never be read back; only lossy ones are offset by spill reads.
  const lossyChars = Math.max(0, s.grossChars - s.losslessChars);
  s.truncationNetTokens = Math.max(0, tok(lossyChars - s.spillReadChars)) + tok(s.losslessChars);
  s.blockedReadTokens = tok(s.avoidedChars);
  s.totalNetTokens = s.truncationNetTokens + s.blockedReadTokens;
  s.repeatTokens = tok(s.repeatChars);
  s.repeatPercent = s.fingerprinted > 0 ? (s.repeats / s.fingerprinted) * 100 : null;
  s.seenTokens = tok(s.seenChars);
  s.sentTokens = tok(s.sentChars);
  // share of tool output kept out of the context (only calls with per-call accounting)
  s.outputReducedPercent = s.seenChars > 0 ? (s.toolSavedChars / s.seenChars) * 100 : null;
  s.methods = METHOD_ORDER.filter((m) => s.byMethod[m]).map((m) => ({
    method: m, count: s.byMethod[m].count, tokens: tok(s.byMethod[m].chars),
  }));
  s.recent = s.recent.slice(-200);
  return s;
}

/** Summaries for the current session, the current project, and everything. */
export function scopes(entries, { session, project }) {
  return {
    session: summarize(entries.filter((e) => session && e.session === session)),
    project: summarize(entries.filter((e) => project && e.project === project)),
    global: summarize(entries),
  };
}

export function formatTokens(n) {
  if (n >= 1000000) return `${(n / 1000000).toFixed(1)}M`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
}

// ---- Claude's own usage data (from transcripts, via scripts/lib/usage.js) ----

const addTotals = (a, b) => ({
  input: a.input + b.input,
  cacheCreate: a.cacheCreate + b.cacheCreate,
  cacheRead: a.cacheRead + b.cacheRead,
  output: a.output + b.output,
  turns: a.turns + b.turns,
});

function withPending(entry) {
  const t = { ...entry.totals };
  if (entry.pending && entry.pending.usage) {
    const u = entry.pending.usage;
    t.input += u.input_tokens || 0;
    t.cacheCreate += u.cache_creation_input_tokens || 0;
    t.cacheRead += u.cache_read_input_tokens || 0;
    t.output += u.output_tokens || 0;
    t.turns += 1;
  }
  return t;
}

/** Totals of the transcripts that match `filter(entry)`. */
export function usageTotals(cache, filter) {
  let t = { input: 0, cacheCreate: 0, cacheRead: 0, output: 0, turns: 0 };
  for (const entry of Object.values((cache && cache.files) || {})) {
    if (filter(entry)) t = addTotals(t, withPending(entry));
  }
  return t;
}

/** Same encoding Claude Code uses for a project's transcript folder. */
export function encodeProject(dir) {
  return String(dir || '').replace(/[^A-Za-z0-9]/g, '-');
}

/**
 * Per scope: how much Claude used, how much we saved, and the percentage.
 * `newInput` = fresh input tokens (input + cache writes): what savings act on.
 * percent = saved / (saved + newInput), i.e. the share of new input avoided.
 */
export function withUsage(scopeSummaries, cache, { session, project }) {
  const proj = encodeProject(project);
  // Only transcripts touched since the plugin became active: earlier usage could not
  // have been saved, and would dilute the percentage.
  const since = cache && cache.activeSince ? Date.parse(cache.activeSince) : 0;
  const isActive = (e) => e.mtimeMs === undefined || e.mtimeMs >= since;
  const filters = {
    session: (e) => !!session && e.session === session,
    project: (e) => !!project && e.project === proj && isActive(e),
    global: (e) => isActive(e),
  };
  const out = {};
  for (const k of ['session', 'project', 'global']) {
    const u = usageTotals(cache, filters[k]);
    const newInput = u.input + u.cacheCreate;
    const saved = scopeSummaries[k].totalNetTokens;
    let contextTokens = null;
    if (k === 'session') {
      const mine = Object.values((cache && cache.files) || {}).filter((e) => filters.session(e) && e.lastContext);
      if (mine.length) contextTokens = mine.sort((a, b) => (b.mtimeMs || 0) - (a.mtimeMs || 0))[0].lastContext;
    }
    out[k] = {
      contextTokens,
      ...scopeSummaries[k],
      usage: u,
      newInputTokens: newInput,
      // null while Claude's usage has not been read yet (rather than a misleading 100%)
      percentSaved: newInput > 0 ? (saved / (saved + newInput)) * 100 : null,
    };
  }
  return out;
}

export function formatPercent(p) {
  if (p === null || p === undefined) return 'n/a';
  if (!p) return '0%';
  return p < 10 ? `${p.toFixed(1)}%` : `${Math.round(p)}%`;
}

// ---- Shared, consistent presentation (text report; the side panel draws the same numbers) ----

/** A fixed-width bar for a 0..100 percentage. */
export function bar(percent, width = 20) {
  const p = Math.max(0, Math.min(100, Number.isFinite(percent) ? percent : 0));
  const filled = p > 0 ? Math.max(1, Math.round((p / 100) * width)) : 0;
  return '█'.repeat(filled) + '░'.repeat(width - filled);
}

const METHOD_LABEL = {
  'read-overlap': 'Read overlap trimmed',
  'read-delta': 'Read: changed lines only',
  dedup: 'repeat output (lossless)',
  'json-minify': 'JSON minify (lossless)',
  'log-fold': 'log folding',
  'test-summary': 'test summary',
  truncate: 'truncation',
};

export function methodLabel(m) {
  return METHOD_LABEL[m] || m;
}

/** "Bash 31.2k → 3.4k (-89%)": the size of a result before and after. */
export function sizeChange(seenChars, sentChars) {
  const a = Math.round(seenChars / 4);
  const b = Math.round(sentChars / 4);
  const pct = seenChars > 0 ? Math.round(((seenChars - sentChars) / seenChars) * 100) : 0;
  return `${formatTokens(a)} → ${formatTokens(b)} tokens (−${pct}%)`;
}

/** The biggest compressions in a summary, largest saving first. */
export function topEvents(s, n = 3) {
  return [...s.recent]
    .sort((a, b) => b.seenChars - b.sentChars - (a.seenChars - a.sentChars))
    .slice(0, n);
}

/** One scope as aligned text lines. */
export function renderScope(title, x) {
  const pad = (l) => l.padEnd(14);
  const lines = [`━━ ${title} ${'━'.repeat(Math.max(2, 44 - title.length))}`];
  if (x.contextTokens !== null && x.contextTokens !== undefined) {
    lines.push(`${pad('Context now')}${formatTokens(x.contextTokens)} tokens (last prompt size)`);
  }
  if (x.percentSaved === null) {
    lines.push(`${pad('Claude used')}usage data pending`);
  } else {
    lines.push(
      `${pad('Claude used')}${formatTokens(x.newInputTokens)} new input · ${formatTokens(x.usage.output)} output · ${x.usage.turns} turns`
    );
  }
  if (x.toolCalls > 0) {
    const pct = x.outputReducedPercent ?? 0;
    lines.push(
      `${pad('Tool output')}${formatTokens(x.seenTokens)} → ${formatTokens(x.sentTokens)} tokens  ${bar(pct)}  −${formatPercent(pct)}  (${x.toolCalls} calls)`
    );
  }
  const tools = Object.entries(x.byTool || {})
    .sort((a, b) => b[1].seenChars - a[1].seenChars)
    .slice(0, 4)
    .map(([name, t]) => {
      const short = name.startsWith('mcp__') ? `mcp:${name.split('__').pop()}` : name;
      const saved = t.savedChars > 0 ? `, −${Math.round((t.savedChars / t.seenChars) * 100)}%` : '';
      const rep = t.repeats ? `, ${t.repeats} repeats` : '';
      return `${short} ${formatTokens(Math.round(t.seenChars / 4))} (${t.calls}×${saved}${rep})`;
    });
  if (tools.length) lines.push(`${pad('  by tool')}${tools.join(' · ')}`);
  if (x.repeatPercent !== null && x.repeatPercent !== undefined && x.fingerprinted > 0) {
    lines.push(
      `${pad('Repeats')}${x.repeats} of ${x.fingerprinted} results (${formatPercent(x.repeatPercent)}) were identical to an earlier one, ` +
        `~${formatTokens(x.repeatTokens)} tokens`
    );
  }
  const share = x.percentSaved === null ? 0 : x.percentSaved;
  lines.push(
    `${pad('Saved (net)')}~${formatTokens(x.totalNetTokens)} tokens   ${bar(share)}  ` +
      (x.percentSaved === null ? 'share pending (usage not read yet)' : `${formatPercent(x.percentSaved)} of new input`)
  );
  const parts = x.methods.map((m) => `${methodLabel(m.method)} ${formatTokens(m.tokens)} (${m.count}×)`);
  if (x.readBlocks) parts.push(`blocked re-reads ${formatTokens(x.blockedReadTokens)} (${x.readBlocks}×)`);
  if (parts.length) lines.push(`${pad('  by method')}${parts.join(' · ')}`);
  if (x.readBackTokens) lines.push(`${pad('  read back')}−${formatTokens(x.readBackTokens)} (the model re-read omitted output)`);
  const ev = topEvents(x, 2).map(
    (e) => `${e.tool || 'Bash'} ${sizeChange(e.seenChars, e.sentChars)} via ${e.methods.join('+')}`
  );
  if (ev.length) lines.push(`${pad('Biggest')}${ev.join('  |  ')}`);
  lines.push(`${pad('Events')}${x.compressions} compressions · ${x.readBlocks} blocked reads · ${x.nudges} nudges · ${x.budgetWarns} budget warnings` +
      (x.autoCompacts || x.autoCompactWarns ? ` · ${x.autoCompacts} auto-compacts · ${x.autoCompactWarns} context warnings` : ''));
  return lines;
}

export function renderReport(s, { projectName = 'project' } = {}) {
  return [
    ...renderScope('Session', s.session),
    '',
    ...renderScope(`Project: ${projectName}`, s.project),
    '',
    ...renderScope(`All projects (${s.global.sessions} sessions)`, s.global),
    '',
    'Token figures are estimates (chars/4). Saved = net of what the model re-read from spill files.',
    'Percent = saved / (saved + new input); new input = input + cache writes (cache reads excluded).',
  ].join('\n');
}
