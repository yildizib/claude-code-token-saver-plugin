#!/usr/bin/env node
'use strict';
/**
 * Cut a release: node scripts/release.js <version> [--dry-run]
 *
 * Users install from the marketplace, which pins the plugin to a release tag, so they
 * only receive tagged releases (never in-progress commits on main). This script:
 *   1. checks branch, clean tree, tests, and that CHANGELOG.md has a "## <version>" section
 *   2. bumps the version in plugin.json and package.json, commits "Release v<version>"
 *   3. tags v<version>, pushes main and the tag, creates the GitHub release from CHANGELOG
 *   4. points marketplace.json at the new tag, commits and pushes
 * Requires: git, gh (authenticated), and `gh auth setup-git` or SSH for pushing.
 */
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const args = process.argv.slice(2);
const dry = args.includes('--dry-run');
const version = args.find((a) => !a.startsWith('--'));

function fail(msg) {
  console.error(`release: ${msg}`);
  process.exit(1);
}
function sh(cmd, argv, opts = {}) {
  return execFileSync(cmd, argv, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], ...opts }).trim();
}
function step(msg, fn) {
  console.log(`${dry ? '[dry-run] ' : ''}${msg}`);
  if (!dry) fn();
}
function editJson(rel, fn) {
  const p = path.join(root, rel);
  const j = JSON.parse(fs.readFileSync(p, 'utf8'));
  fn(j);
  fs.writeFileSync(p, JSON.stringify(j, null, 2) + '\n');
}

if (!/^\d+\.\d+\.\d+$/.test(version || '')) fail('usage: node scripts/release.js <x.y.z> [--dry-run]');
const tag = `v${version}`;

if (sh('git', ['branch', '--show-current']) !== 'main') fail('must be on main');
if (sh('git', ['status', '--porcelain'])) fail('working tree is not clean');
if (sh('git', ['tag', '--list', tag])) fail(`tag ${tag} already exists`);

const changelog = fs.readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8');
const m = changelog.match(new RegExp(`^## ${version.replace(/\./g, '\\.')}\\s*\\n([\\s\\S]*?)(?=^## |$(?![\\s\\S]))`, 'm'));
if (!m || !m[1].trim()) fail(`CHANGELOG.md has no "## ${version}" section with content`);
const notes = m[1].trim();

console.log('Running tests...');
sh('node', ['--test', 'test/'], { stdio: 'inherit' });

step(`bump versions to ${version}`, () => {
  editJson('.claude-plugin/plugin.json', (j) => (j.version = version));
  editJson('package.json', (j) => (j.version = version));
});
step(`commit "Release ${tag}"`, () => {
  sh('git', ['add', '-A']);
  sh('git', ['commit', '-q', '-m', `Release ${tag}\n\nCo-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`]);
});
step(`tag ${tag}`, () => sh('git', ['tag', '-a', tag, '-m', tag]));
step('push main and tag', () => sh('git', ['push', 'origin', 'main', tag]));
step(`create GitHub release ${tag}`, () => {
  sh('gh', ['release', 'create', tag, '--title', tag, '--notes', notes]);
});
step(`point marketplace.json at ${tag}`, () => {
  editJson('.claude-plugin/marketplace.json', (j) => (j.plugins[0].source.ref = tag));
  sh('git', ['add', '.claude-plugin/marketplace.json']);
  sh('git', ['commit', '-q', '-m', `Point marketplace at ${tag}\n\nCo-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`]);
  sh('git', ['push', 'origin', 'main']);
});

console.log(dry ? '\nDry run complete. Nothing was changed.' : `\nReleased ${tag}. Users get it via: claude plugin update token-saver@token-saver-marketplace`);
