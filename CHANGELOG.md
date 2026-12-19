# Changelog

## Unreleased

- Test output (node --test, jest, vitest, mocha, pytest -v): passing-test lines are replaced by a count; failures, errors and the summary stay, the full output is saved to disk. Part of the `format` switch.
- `/token-saver usage` prints the report straight into the chat (`stats` still works as an alias); `/token-saver usage detail` opens the new detail panel (Session / Project / All projects, charts, by tool / MCP server / skill). Skill calls now log the skill name.
- **The side panel no longer opens by itself** at session start. `/token-saver usage detail` opens the detail panel; `TOKEN_SAVER_PANEL=1` restores the old behaviour.

## 0.4.0

- **Adaptive truncation** (switch `adaptive`, on by default): Bash truncation limits shrink with the real context fill, from unchanged at 30% to half at 70%+. The side-panel module records the fill after each turn (`context.json`, per session, ignored when stale or from another session); explicit `TOKEN_SAVER_BASH_*` limits win. Applied limits are logged (`fill`, `lim`).
- **Context auto-compact** (on by default, 70%): the side-panel module reads the real context fill after each main-conversation turn and compacts (with instructions that keep goal, changed files, decisions and next steps) when it reaches the threshold; `warn` mode only shows a notice. Fires once per crossing, re-arms 10 points lower, 5-minute cooldown, never clears. `/token-saver context 0.65|warn|compact|on|off`, `TOKEN_SAVER_CONTEXT=0`. Counted in the report as auto-compacts.
- **Read: changed lines only** (switch `delta`, on by default): a full re-read of a changed file that was read in full before returns only the changed regions; a Read whose start/end is already in context is narrowed to the new lines (repeat the same Read to get everything). Never applied to subagents, explicit `offset`/`limit` reads (delta) or another transcript.
- **Runtime switches**: `/token-saver status` and `/token-saver <feature> open|close` (`delta`, `dedup`, `format`, `truncate`, `guard`) via `scripts/mode.js` and `settings.json`; environment variables take precedence.
- **Repeat-output detection** for Bash (`TOKEN_SAVER_DEDUP=0` disables it): an identical output (2000+ chars) already in the session's context is replaced by a short pointer to the earlier call. Lossless in information, reset on `/clear` and `/compact`, never applied to subagent results.
- **Per-tool volume** in the stats report (`by tool` line).
- **Result shapes**: the first result of each tool other than Bash and Read in a session logs its shape (key names and value types, never content), so Grep/Glob/WebFetch handling can be written against real data.
- **Repeat statistics**: each tool call logs a 10-character content fingerprint (results of 200+ chars only); the report shows how many results were identical to an earlier one in the same session and tool, per scope and per tool. Measurement only.
- **Format-aware compression** of Bash output (`TOKEN_SAVER_FORMAT=0` disables it): large JSON is minified exactly (lossless, no marker, no spill file); repetitive logs are folded (`line  [×N: ...]`), keeping error/warning lines in place and in order, with the full original saved to disk. Head/tail truncation still applies afterwards if the result is still huge.
- **Per-call accounting**: every tool result is logged with its size before and after (`action: "tool"`, `chars`, `sent`, `steps`). Reports now show tool output before → after, the share removed, savings by method (JSON minify, log folding, truncation, blocked re-reads), the biggest single wins, and the current context size of the session.
- Consistent presentation: `/token-saver stats` and `scripts/stats.js` share one text report with bars; the side panel shows the same numbers as cards with level meters.
- Truncation markers now state how many error/warning lines the omitted part holds, not just the first 30.
- Usage is "pending" instead of 100% before Claude's usage has been read; the panel scans transcripts itself.

## 0.3.0

- Real usage data: Claude's token usage is read incrementally from session transcripts (`usage.json`), by new `SessionStart` and `Stop` hooks.
- The side panel, `/token-saver stats` and `scripts/stats.js` now show used tokens and the **percentage saved** per session, project and global scope.
- Tests: per-test timeouts so a hung child process fails fast.

## 0.2.0

- Side panel with estimated savings for the session, the project and all projects; `/token-saver stats` opens it and prints the numbers.
- Log entries now record the project; `scripts/stats.js` reports session, project and global scopes using the shared `hooks/aggregate.mjs`.
- `TOKEN_SAVER_PANEL=0` disables automatic opening.

## 0.1.3

- Marketplace now pins the plugin to release tags, so users only receive tagged releases.
- Add `scripts/release.js` to bump versions, tag, publish the GitHub release and re-point the marketplace.
- Document the update flow in the README and release steps in CONTRIBUTING.

## 0.1.2

- Budget warnings now recommend subagents, `/clear` vs `/compact`, and protecting the prompt cache.
- New `token-saving-guide` skill with low-risk behavioral habits.

## 0.1.1

- Lower default Bash truncation threshold to 12,000 chars (head 3,000, tail 6,000): Claude Code's own cap made the 30,000 default a no-op.
- Net savings accounting: log reads of spill files and avoided redundant reads; `stats.js` reports gross, read-back and net estimates.

## 0.1.0

- Redundant-read guard (`PreToolUse(Read)`).
- Recoverable Bash output truncation (`PostToolUse(Bash)`).
- Context budget warnings at 70% and 90% (`PostToolUse`).
- State reset and pruning (`SessionStart`).
- Audit log, kill switch, environment-based configuration.
