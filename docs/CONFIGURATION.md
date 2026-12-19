# Configuration

All settings are environment variables, read by each hook process. Set them in your shell profile or in the `env` block of Claude Code's `settings.json`.

| Variable | Default | Description |
|---|---|---|
| `TOKEN_SAVER_DISABLE` | unset | `1` disables every hook (kill switch). |
| `TOKEN_SAVER_LOG` | `1` | `0` disables the audit log. |
| `TOKEN_SAVER_READ_GUARD` | `1` | `0` disables the redundant-read guard. |
| `TOKEN_SAVER_READ_DENY_AFTER` | `3` | Deny the Nth identical read of an unchanged file. Minimum 3; the read before it gets a nudge. |
| `TOKEN_SAVER_TRUNCATE` | `1` | `0` disables all Bash output compression (JSON minify, log folding, truncation). |
| `TOKEN_SAVER_FORMAT` | `1` | `0` disables only the format-aware steps (JSON minify, log folding); head/tail truncation stays. |
| `TOKEN_SAVER_DEDUP` | `1` | `0` disables repeat-output detection: an identical Bash output (>= `TOKEN_SAVER_DEDUP_MIN_CHARS`, default `2000`) seen earlier in the same session and transcript is replaced by a pointer to it. Never applied to subagent results. |
| `TOKEN_SAVER_READ_DELTA` | `1` | `0` disables Read changed-lines-only re-reads and overlap trimming. Also switchable at runtime: `/token-saver delta open|close` (stored in `settings.json` in the plugin data dir; the environment variable wins). |
| `TOKEN_SAVER_CONTEXT` | on | `0` forces the context auto-compact off. Runtime settings: `/token-saver context 0.70` (threshold, 30-95%), `context compact`/`warn` (action), `context on`/`off`; stored in `settings.json`. Defaults: on, 70%, compact. |
| `TOKEN_SAVER_ADAPTIVE` | `1` | `0` disables adaptive truncation limits (the Bash limits halve between 30% and 70% context fill). Ignored when any `TOKEN_SAVER_BASH_*` limit is set explicitly. Runtime switch: `/token-saver adaptive open|close`. |
| `TOKEN_SAVER_BASH_MAX_CHARS` | `12000` | Truncate only when `stdout` is longer than this. |
| `TOKEN_SAVER_BASH_HEAD_CHARS` | `3000` | Characters kept from the start. |
| `TOKEN_SAVER_BASH_TAIL_CHARS` | `6000` | Characters kept from the end (errors usually appear last). |
| `TOKEN_SAVER_PANEL` | `0` | `1` opens the side panel automatically at every session start. By default it opens only when you ask (`/token-saver usage detail`). |
| `TOKEN_SAVER_USAGE_BUDGET_MS` | `4000` | Time box for one scan of Claude's session transcripts (`scripts/usage-scan.js`, run at session start and when a turn ends). A long history is finished over several runs. |
| `TOKEN_SAVER_BUDGET_WARN` | `1` | `0` disables budget warnings. |
| `TOKEN_SAVER_BUDGET_TOKENS` | `150000` | Budget used for the 70% and 90% warnings. `0` disables warnings. |

## Where data lives

- Plugin data directory: `$CLAUDE_PLUGIN_DATA`, falling back to `<os tmpdir>/claude-token-saver`.
- `log.jsonl`: audit log, rotated to `log.jsonl.1` above 5 MB.
- `usage.json`: cache of per-transcript token usage totals with byte offsets (incremental); `activeSince` is the first log entry.
- `state-<session>.json`: per-session read history and budget estimate.
- Full Bash outputs: `<scratchpad_dir>/token-saver/bash-*.txt` when Claude Code provides a scratchpad directory, otherwise `<data dir>/spill/token-saver/`.
- State and spill files older than 7 days are pruned at `SessionStart`.

## Measuring savings

`node scripts/stats.js` (with `CLAUDE_PLUGIN_DATA` pointing at the plugin data directory) reports, in chars/4 estimated tokens:

- gross tokens removed by Bash truncation,
- tokens the model read back from spill files (subtracted, because that spends the savings again),
- net truncation savings,
- an upper bound for redundant reads that were blocked.

These are heuristics. For ground truth, run the same task with and without `TOKEN_SAVER_DISABLE=1` and compare real token usage.

## Tuning advice

- If the model keeps asking for omitted output, raise `TOKEN_SAVER_BASH_MAX_CHARS`.
- If you work with very large files on purpose, raise `TOKEN_SAVER_READ_DENY_AFTER` or set `TOKEN_SAVER_READ_GUARD=0`.
- Use `npm run stats` after a week to see what the plugin actually did.
