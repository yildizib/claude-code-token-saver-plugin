# Commands

Everything you can type, in one place. Slash commands work in the Claude Code desktop app and CLI once the plugin is installed. The same operations are available as plain `node` scripts, which is useful in a terminal or CI.

All figures are estimates (characters / 4) unless stated otherwise.

## Slash commands

| Command | What it does |
| --- | --- |
| `/token-saver` | Opens the side panel and prints the report (same as `stats`). |
| `/token-saver usage detail` | Opens a separate **usage detail** side panel with a Session / Project / All projects switch: headline savings, a savings-over-time chart, savings by method, breakdowns by tool, MCP server and skill, the biggest compressions and event counts. |
| `/token-saver usage` (alias `stats`) | Prints directly in the chat (no panel) the report for this **session**, this **project** and **all projects**. |
| `/token-saver panel` | Same as `stats`. |
| `/token-saver status` | Lists every switch and the context auto-compact setting, and whether each is open or closed. |
| `/token-saver <feature> open` | Switches a feature on. |
| `/token-saver <feature> close` | Switches a feature off. Everything else keeps working. |
| `/token-saver context` | Shows the context auto-compact setting. |
| `/token-saver context 0.70` | Sets the fill threshold. Accepts `0.70`, `70` or `70%`; allowed range 30 to 95. Also turns it on. |
| `/token-saver context compact` | At the threshold, compact the conversation (default). |
| `/token-saver context warn` | At the threshold, only show a notice. |
| `/token-saver context on` / `off` | Enables or disables it. |

`open` and `close` also accept `on` and `off`.

### Features

| Feature | Switches | Default |
| --- | --- | --- |
| `delta` | Read: changed-lines-only re-reads of a changed file, and trimming of an already-read start or end of a range. | open |
| `dedup` | Bash: a pointer instead of an identical output that is already in the context (2000+ chars). | open |
| `format` | Bash: lossless JSON minify, test-output summaries and log folding. | open |
| `truncate` | Bash: all output compression, including head/tail truncation. Closing it also stops `format` and `dedup` for Bash. | open |
| `adaptive` | Bash: truncation limits that shrink as the context window fills (unchanged up to 30%, halved from 70%). | open |
| `guard` | Read: blocks the third identical read of an unchanged file (with a nudge on the second). | open |

### Context auto-compact

After each turn of the main conversation the plugin reads the real context fill. When it reaches the threshold (default 70%) it compacts the conversation, with instructions that keep your goal, changed files, decisions, failed commands and next steps.

- It fires once per crossing, re-arms when the fill drops 10 points below the threshold, and waits at least 5 minutes between actions.
- It never clears the conversation.
- Compaction is lossy and breaks the prompt cache once. If that is not what you want, use `context warn`, raise the threshold (`context 0.85`) or `context off`.

## Environment variables beat switches

A switch changed with a slash command is stored in `settings.json` in the plugin data directory. An environment variable always wins over it, and `status` marks such a switch as *forced by env*.

| Variable | Overrides |
| --- | --- |
| `TOKEN_SAVER_READ_DELTA` | `delta` |
| `TOKEN_SAVER_DEDUP` | `dedup` |
| `TOKEN_SAVER_FORMAT` | `format` |
| `TOKEN_SAVER_TRUNCATE` | `truncate` |
| `TOKEN_SAVER_ADAPTIVE` | `adaptive` |
| `TOKEN_SAVER_READ_GUARD` | `guard` |
| `TOKEN_SAVER_CONTEXT` | context auto-compact (`0` forces it off) |
| `TOKEN_SAVER_DISABLE=1` | the whole plugin (kill switch) |

All other settings are listed in [CONFIGURATION.md](CONFIGURATION.md).

## Scripts (no Claude Code needed)

Run these from the plugin directory. Point `CLAUDE_PLUGIN_DATA` at the plugin data directory to read your real data (the desktop app keeps it under `~/.claude/plugins/data/`).

```bash
node scripts/stats.js                       # the same report as /token-saver usage
node scripts/mode.js status                 # list switches
node scripts/mode.js delta close            # same as /token-saver delta close
node scripts/mode.js context 0.65           # same as /token-saver context 0.65
node scripts/usage-scan.js --scan           # refresh Claude's usage totals from your transcripts
```

## Reading the report

| Line | Meaning |
| --- | --- |
| `Context now` | Size of the last prompt sent, in tokens (session only). |
| `Claude used` | New input (input plus cache writes), output and turns, from your session transcripts. Cache reads are excluded. |
| `Tool output` | Tool results seen, sent after compression, and the share kept out. |
| `by tool` | The largest tools by volume, with calls, share saved and repeated results. |
| `Repeats` | Results identical to an earlier one in the same session and tool. Measurement only. |
| `Saved (net)` | Estimated tokens saved, minus what the model re-read from the saved copies. The bar and percent are saved / (saved + new input). |
| `by method` | Savings per method: repeat output, JSON minify, test summary, log folding, truncation, Read changes, blocked re-reads. |
| `read back` | Tokens the model re-read from a saved full copy; subtracted from the savings. |
| `Biggest` | The two largest single compressions, before and after. |
| `Events` | Counts of compressions, blocked reads, nudges, budget warnings, auto-compacts and context warnings. |

For ground truth, run the same task with and without `TOKEN_SAVER_DISABLE=1` and compare real usage.
