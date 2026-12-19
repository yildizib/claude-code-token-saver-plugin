'use strict';
/**
 * Adaptive truncation limits: the fuller the context window, the less a single Bash
 * output may add to it. The panel module writes the real fill (context.json) after each
 * turn; hooks read it here. Unknown, stale or foreign data means "no scaling".
 */
const fs = require('fs');
const path = require('path');
const { dataDir } = require('./common');

const FROM_PERCENT = 30; // below this fill nothing changes
const TO_PERCENT = 70; // at this fill and above the limits are halved
const MIN_FACTOR = 0.5;
const MAX_AGE_MS = 30 * 60 * 1000;

function fillFile() {
  return path.join(dataDir(), 'context.json');
}

/** 1 at <=30% fill, falling linearly to 0.5 at >=70%. */
function factor(percent) {
  if (typeof percent !== 'number' || !Number.isFinite(percent)) return 1;
  const t = Math.min(1, Math.max(0, (percent - FROM_PERCENT) / (TO_PERCENT - FROM_PERCENT)));
  return 1 - (1 - MIN_FACTOR) * t;
}

/** The recorded fill for this session, or undefined when unknown or stale. */
function readFill(sessionId, now = Date.now()) {
  try {
    const f = JSON.parse(fs.readFileSync(fillFile(), 'utf8'));
    if (f.session !== sessionId || typeof f.percent !== 'number') return undefined;
    if (!(now - f.ts < MAX_AGE_MS)) return undefined;
    return f.percent;
  } catch {
    return undefined;
  }
}

function writeFill(sessionId, percent, now = Date.now()) {
  const tmp = `${fillFile()}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ session: sessionId, percent, ts: now }));
  fs.renameSync(tmp, fillFile());
}

function clearFill() {
  try {
    fs.unlinkSync(fillFile());
  } catch {
    /* none */
  }
}

module.exports = { factor, readFill, writeFill, clearFill };
