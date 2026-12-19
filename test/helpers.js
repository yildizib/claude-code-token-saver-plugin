'use strict';
const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const SCRIPTS = path.join(__dirname, '..', 'scripts');

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'ts-test-'));
}

/** Run a hook script with a JSON payload on stdin. Returns {status, stdout, json}. */
function runHook(script, payload, env = {}) {
  const r = spawnSync(process.execPath, [path.join(SCRIPTS, script)], {
    input: typeof payload === 'string' ? payload : JSON.stringify(payload),
    env: { ...process.env, ...env },
    encoding: 'utf8',
    timeout: 20000, // a hung child fails the test instead of blocking the run
  });
  let json = null;
  try {
    json = r.stdout ? JSON.parse(r.stdout) : null;
  } catch {
    /* not json */
  }
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, json };
}

module.exports = { runHook, tmpDir };
