'use strict';
/**
 * Incremental scanner for Claude Code's own usage data.
 *
 * Every session transcript (~/.claude/projects/<project>/<session>.jsonl) records the
 * API `usage` of each assistant message. This scanner totals those per transcript and
 * caches byte offsets in <data dir>/usage.json, so each run only reads new bytes.
 * It is time-boxed: a long history is finished over several runs.
 *
 * One assistant message is written as several lines sharing message.id while it
 * streams; the LAST line of a run of equal ids holds the final usage, so a message is
 * committed when the next id arrives and the open one is kept as `pending`.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const ZERO = () => ({ input: 0, cacheCreate: 0, cacheRead: 0, output: 0, turns: 0 });

function projectsDir() {
  const base = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
  return path.join(base, 'projects');
}

/** Claude Code names a project's transcript folder after its path. */
function encodeProject(dir) {
  return String(dir || '').replace(/[^A-Za-z0-9]/g, '-');
}

function loadCache(file) {
  try {
    const c = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (c && c.files) return c;
  } catch {
    /* none yet */
  }
  return { files: {} };
}

function saveCache(file, cache) {
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(cache));
    fs.renameSync(tmp, file);
  } catch {
    try {
      fs.unlinkSync(tmp);
    } catch {
      /* ignore */
    }
  }
}

function addUsage(t, u) {
  t.input += u.input_tokens || 0;
  t.cacheCreate += u.cache_creation_input_tokens || 0;
  t.cacheRead += u.cache_read_input_tokens || 0;
  t.output += u.output_tokens || 0;
  t.turns += 1;
}

/** Scan new bytes of one transcript into its cache entry. Returns true if it advanced. */
function scanFile(file, entry) {
  let st;
  try {
    st = fs.statSync(file);
  } catch {
    return false;
  }
  if (st.size < entry.offset) {
    // The transcript was rewritten (e.g. compacted): start over.
    entry.offset = 0;
    entry.totals = ZERO();
    entry.pending = null;
  }
  entry.mtimeMs = st.mtimeMs;
  if (st.size === entry.offset) return false;

  const fd = fs.openSync(file, 'r');
  try {
    const CHUNK = 4 * 1024 * 1024;
    while (entry.offset < st.size) {
      const len = Math.min(CHUNK, st.size - entry.offset);
      const buf = Buffer.alloc(len);
      fs.readSync(fd, buf, 0, len, entry.offset);
      const text = buf.toString('utf8');
      const lastNl = text.lastIndexOf('\n');
      if (lastNl < 0) {
        if (entry.offset + len < st.size) {
          entry.offset += len; // a single line longer than the chunk: skip it
          continue;
        }
        break; // partial last line: wait for the rest
      }
      const complete = text.slice(0, lastNl + 1);
      for (const line of complete.split('\n')) {
        if (!line.includes('"usage"')) continue;
        let e;
        try {
          e = JSON.parse(line);
        } catch {
          continue;
        }
        const m = e.message;
        if (!m || !m.usage || e.isSidechain === true) continue;
        const id = m.id || e.uuid;
        if (entry.pending && entry.pending.id !== id) {
          addUsage(entry.totals, entry.pending.usage);
          entry.pending = null;
        }
        entry.pending = { id, usage: m.usage };
        // size of the prompt this turn sent: what "context length" means right now
        entry.lastContext =
          (m.usage.input_tokens || 0) + (m.usage.cache_creation_input_tokens || 0) + (m.usage.cache_read_input_tokens || 0);
      }
      entry.offset += Buffer.byteLength(complete, 'utf8');
    }
  } finally {
    fs.closeSync(fd);
  }
  return true;
}

/**
 * When the plugin started doing anything: the first audit log entry, else now. Usage of
 * transcripts last touched before that is not counted against savings, which could not
 * have existed then.
 */
function firstActiveTime(cacheFile) {
  try {
    const first = fs.readFileSync(path.join(path.dirname(cacheFile), 'log.jsonl'), 'utf8').split('\n')[0];
    const ts = JSON.parse(first).ts;
    if (ts && !Number.isNaN(Date.parse(ts))) return ts;
  } catch {
    /* no log yet */
  }
  return new Date().toISOString();
}

/**
 * Update the cache. `first` (an absolute transcript path) is scanned before the rest.
 * @returns {{cache: object, complete: boolean}}
 */
function scanUsage({ cacheFile, first, budgetMs = 4000, root = projectsDir() }) {
  const started = Date.now();
  const cache = loadCache(cacheFile);
  if (!cache.activeSince) cache.activeSince = firstActiveTime(cacheFile);
  const queue = [];
  if (first) queue.push(first);

  let projects = [];
  try {
    projects = fs.readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory());
  } catch {
    /* no transcripts */
  }
  for (const p of projects) {
    let names = [];
    try {
      names = fs.readdirSync(path.join(root, p.name)).filter((n) => n.endsWith('.jsonl'));
    } catch {
      continue;
    }
    for (const n of names) {
      const f = path.join(root, p.name, n);
      if (f !== first) queue.push(f);
    }
  }

  let complete = true;
  for (const f of queue) {
    if (Date.now() - started > budgetMs) {
      complete = false;
      break;
    }
    const entry =
      cache.files[f] ||
      (cache.files[f] = {
        project: path.basename(path.dirname(f)),
        session: path.basename(f, '.jsonl'),
        offset: 0,
        totals: ZERO(),
        pending: null,
      });
    try {
      scanFile(f, entry);
    } catch {
      /* unreadable transcript: skip */
    }
  }
  cache.updatedAt = new Date().toISOString();
  cache.complete = complete;
  saveCache(cacheFile, cache);
  return { cache, complete };
}

module.exports = { scanUsage, scanFile, encodeProject, projectsDir, ZERO };
