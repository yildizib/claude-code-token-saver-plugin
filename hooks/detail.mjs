// Pure helpers for the "usage detail" view: breakdowns by tool family, MCP server and
// skill, plus a savings timeline. Input is the parsed audit log (see parseLog).

const tok = (chars) => Math.round(chars / 4);

/** "mcp__github__list_prs" -> { kind: 'mcp', name: 'github' }; "Bash" -> { kind: 'builtin', name: 'Bash' } */
export function family(tool) {
  const t = String(tool || '?');
  if (t.startsWith('mcp__')) {
    const parts = t.split('__');
    return { kind: 'mcp', name: parts[1] || 'mcp' };
  }
  return { kind: 'builtin', name: t };
}

function bucketKey(ts, unit) {
  const d = new Date(ts);
  const p = (n) => String(n).padStart(2, '0');
  const day = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  return unit === 'hour' ? `${day} ${p(d.getHours())}:00` : day;
}

function step(ts, unit) {
  const d = new Date(ts);
  if (unit === 'hour') d.setHours(d.getHours() + 1, 0, 0, 0);
  else d.setDate(d.getDate() + 1);
  return d.getTime();
}

/**
 * @param {object[]} entries audit log entries (already filtered to one scope)
 * @param {{maxBuckets?: number}} [opts]
 */
export function detail(entries, { maxBuckets = 24 } = {}) {
  const fam = new Map(); // "kind|name" -> row
  const skills = new Map();
  const saved = []; // [ts, tokens]
  let first = Infinity;
  let last = -Infinity;

  for (const e of entries) {
    const t = Date.parse(e.ts);
    if (Number.isFinite(t)) {
      first = Math.min(first, t);
      last = Math.max(last, t);
    }
    if (e.action === 'read-overlap' && Number.isFinite(t)) {
      saved.push([t, tok(e.avoidedChars || 0)]);
      continue;
    }
    if (e.action !== 'tool') continue;
    const seen = e.chars || 0;
    const sent = e.sent === undefined ? seen : e.sent;
    const f = family(e.tool);
    const key = `${f.kind}|${f.name}`;
    const row = fam.get(key) || { ...f, calls: 0, seenTokens: 0, sentTokens: 0, savedTokens: 0 };
    row.calls++;
    row.seenTokens += tok(seen);
    row.sentTokens += tok(sent);
    const sv = Array.isArray(e.steps) && e.steps.length ? Math.max(0, seen - sent) : 0;
    row.savedTokens += tok(sv);
    fam.set(key, row);
    if (sv > 0 && Number.isFinite(t)) saved.push([t, tok(sv)]);
    if (e.tool === 'Skill' && e.skill) {
      const sk = skills.get(e.skill) || { name: e.skill, calls: 0, seenTokens: 0 };
      sk.calls++;
      sk.seenTokens += tok(seen);
      skills.set(e.skill, sk);
    }
  }

  const rows = [...fam.values()].sort((a, b) => b.seenTokens - a.seenTokens);
  const reduced = (r) => (r.seenTokens > 0 ? ((r.seenTokens - r.sentTokens) / r.seenTokens) * 100 : 0);
  for (const r of rows) r.reducedPercent = reduced(r);

  // timeline
  let timeline = { unit: 'hour', buckets: [] };
  if (saved.length) {
    const span = last - first;
    const unit = span <= 48 * 3600e3 ? 'hour' : 'day';
    const map = new Map();
    for (const [t, v] of saved) map.set(bucketKey(t, unit), (map.get(bucketKey(t, unit)) || 0) + v);
    const buckets = [];
    for (let t = first; t <= last + 1; t = step(t, unit)) {
      const k = bucketKey(t, unit);
      if (!buckets.length || buckets[buckets.length - 1].label !== k) buckets.push({ label: k, tokens: map.get(k) || 0 });
    }
    timeline = { unit, buckets: buckets.slice(-maxBuckets) };
  }

  return {
    tools: rows.filter((r) => r.kind === 'builtin'),
    mcp: rows.filter((r) => r.kind === 'mcp'),
    skills: [...skills.values()].sort((a, b) => b.calls - a.calls || b.seenTokens - a.seenTokens),
    timeline,
  };
}

const BLOCKS = '▁▂▃▄▅▆▇█';

/** "▁▃█▂": one block character per value, scaled to the largest. Zero stays the lowest block. */
export function spark(values) {
  const max = Math.max(0, ...values);
  if (max <= 0) return BLOCKS[0].repeat(values.length);
  return values
    .map((v) => (v <= 0 ? BLOCKS[0] : BLOCKS[Math.min(7, Math.max(0, Math.ceil((v / max) * 8) - 1))]))
    .join('');
}
