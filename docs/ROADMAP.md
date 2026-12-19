# Roadmap

Status of the planned work, by phase. Phase 1 is lossless or recoverable; anything that changes what the model sees in a lossy way stays behind a switch and is measured first. Items marked *unverified* are released but have not yet been seen working in a live session.

## Phase 0: shipped before 0.4.0

- Redundant-read guard (nudge on the 2nd identical read, deny from the 3rd).
- Bash output truncation with error lines surfaced and the full output saved to disk.
- Context budget warnings, net savings accounting, usage percentages, side panel and `/token-saver`.

## Phase 1: lossless or recoverable (0.4.0)

| # | Item | Status |
| --- | --- | --- |
| 1 | JSON minify | done |
| 2 | Log folding | done |
| 3 | Honest error counts | done |
| 4 | Detailed statistics | done |
| 5 | Repeat output pointer | Bash done; Grep and WebFetch open (tool result shapes are logged, to be written against real data) |
| 6 | Changed-lines-only re-reads | done, *unverified* |
| 7 | Overlapping range trimming | done, *unverified* |
| 8 | Per-tool volume and repeat statistics | done |

Added along the way: runtime switches (`/token-saver <feature> open|close`, `status`), context auto-compact (`/token-saver context`), adaptive truncation limits (item 12 below), result shape logging.

## Phase 2: controlled loss and presentation

| # | Item | Status |
| --- | --- | --- |
| 9 | Grep/Glob result caps (default `head_limit`, per-file limit, with a note) | open, needs real result shapes |
| 10 | Automatic `limit` on very large Reads | won't do: Read already caps at 2000 lines, little gain, risk of unnoticed skipped content |
| 11 | Routing hints for broad searches | won't do: extra instructions cost tokens every session; the token-saving-guide skill covers it on demand |
| 12 | Truncation limits that shrink as the context fills | done, *unverified* |
| 13 | Test-output summaries (node --test, pytest -v, jest, vitest) | done (switch: `format`) |
| 17 | **Usage detail view**: `/token-saver usage detail` opens a dedicated side panel with charts | open, design below |

The side panel no longer opens by itself; it opens on request (`TOKEN_SAVER_PANEL=1` restores automatic opening).

### 17. Usage detail view (design)

Opened only by `/token-saver usage detail`, in its own pane. `/token-saver usage` (alias `stats`) prints the compact report straight into the chat.

- **Scope switch**: Session, Project, All projects.
- **Headline numbers**: tokens saved, percent of new input, context fill now, tool output seen versus sent.
- **Charts** drawn with meters (a filled bar inside a track) on the desktop app and with block characters in the terminal: savings by method, volume and savings by tool, a timeline of savings per day or hour, context fill gauge, repeats.
- **Breakdowns**: by tool, by MCP server, by skill (the skill name will be added to the audit log), biggest single compressions with before/after, auto-compact and warning events.
- **Data**: the audit log and Claude's own usage totals, as now. The only new log field is the skill name.

## Phase 3: ambitious, off by default

| # | Item | Status |
| --- | --- | --- |
| 14 | Relevance-based selection (BM25) instead of fixed head/tail | open |
| 15 | Code map for very large files (symbol list first) | open |
| 16 | Evaluation set: run the same task with and without the plugin and compare | open, prerequisite for Phase 3 |
