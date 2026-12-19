'use strict';
/** Per-session state, stored as a small JSON file. Best effort, written atomically. */
const fs = require('fs');
const path = require('path');
const { dataDir, safeId } = require('./common');

function stateFile(sessionId) {
  return path.join(dataDir(), `state-${safeId(sessionId)}.json`);
}

function fresh() {
  return { reads: {}, shapes: {}, files: {}, outputs: {}, calls: 0, chars: 0, warned: [] };
}

function load(sessionId) {
  try {
    const s = JSON.parse(fs.readFileSync(stateFile(sessionId), 'utf8'));
    return { ...fresh(), ...s };
  } catch {
    return fresh();
  }
}

function save(sessionId, state) {
  const file = stateFile(sessionId);
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(state));
    fs.renameSync(tmp, file);
  } catch {
    try {
      fs.unlinkSync(tmp);
    } catch {
      /* ignore */
    }
  }
}

function reset(sessionId) {
  save(sessionId, fresh());
}

module.exports = { load, save, reset, fresh };
