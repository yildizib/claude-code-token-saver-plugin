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

export function summarize(entries) {
  const sessions = new Set();
  const s = {
    truncations: 0, grossChars: 0, spillReadChars: 0,
    readBlocks: 0, avoidedChars: 0, nudges: 0, budgetWarns: 0, sessions: 0,
  };
  for (const e of entries) {
    if (e.session) sessions.add(e.session);
    switch (e.action) {
      case 'truncate':
        s.truncations++;
        s.grossChars += (e.originalChars || 0) - (e.keptChars || 0);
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
      case 'budget-warn':
        s.budgetWarns++;
        break;
      default:
    }
  }
  s.sessions = sessions.size;
  s.grossTokens = tok(s.grossChars);
  s.readBackTokens = tok(s.spillReadChars);
  s.truncationNetTokens = Math.max(0, tok(s.grossChars - s.spillReadChars));
  s.blockedReadTokens = tok(s.avoidedChars);
  s.totalNetTokens = s.truncationNetTokens + s.blockedReadTokens;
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
    out[k] = {
      ...scopeSummaries[k],
      usage: u,
      newInputTokens: newInput,
      percentSaved: saved + newInput > 0 ? (saved / (saved + newInput)) * 100 : 0,
    };
  }
  return out;
}

export function formatPercent(p) {
  if (!p) return '0%';
  return p < 10 ? `${p.toFixed(1)}%` : `${Math.round(p)}%`;
}
