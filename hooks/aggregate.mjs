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
