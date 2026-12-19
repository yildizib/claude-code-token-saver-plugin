# Design

## Goal

Reduce token use in Claude Code sessions **without degrading the model's decisions**. Stability and correctness take priority over the size of the savings.

## Principles

1. **Recoverable or lossless.** An intervention either removes nothing (blocking a duplicate read of an unchanged file) or removes content that is saved in full on disk, with an explicit marker.
2. **Say what was removed.** Models treat partial output as complete unless told otherwise. Markers state the omitted size, the file path and surface error-like lines from the omitted region.
3. **Fail open.** Hooks run on every tool call. Any exception, malformed input or I/O failure must result in exit 0 and no output.
4. **Auditable and reversible.** Every intervention is logged. A single environment variable disables the plugin.
5. **Small trusted surface.** Zero dependencies, plain Node.js, no network, no LLM calls.

## Research summary

- Long-context degradation ("context rot") happens before the hard window limit, and compression errors compound across agent steps, so lossy LLM summarization is the riskiest option.
- Replacing old tool outputs with placeholders reportedly matches summarization on task success at roughly half the cost (secondhand report; hooks cannot do this retroactively, see below).
- Practitioners recommend flagging truncation explicitly and keeping the full output retrievable.
- Hook-based plugins in the ecosystem mainly (a) compress command output, (b) block redundant reads, (c) warn on budget. Savings claims come from the projects' own measurements and are unverified.

## Verified platform facts (Claude Code hooks reference)

- `PreToolUse` input has `tool_name`, `tool_input`, `tool_use_id`, `session_id`, `cwd`, `transcript_path`, and `scratchpad_dir` (newer versions). Output `hookSpecificOutput.permissionDecision` is `allow|deny|ask|defer`; `additionalContext` is supported. Exit 2 blocks.
- `PostToolUse` input adds `tool_response`. For Bash it is `{stdout, stderr, interrupted, isImage}`. `hookSpecificOutput.updatedToolOutput` replaces the result sent to the model and must match the tool's output shape.
- `SessionStart` input has `source` of `startup|resume|clear|compact|fork`.
- Hook stdin carries **no context-window usage**, so the budget feature is an estimate.
- Plugin layout: `.claude-plugin/plugin.json`, `hooks/hooks.json` (with a top-level `hooks` key), `${CLAUDE_PLUGIN_ROOT}` and `${CLAUDE_PLUGIN_DATA}`.

## Decisions

| Decision | Reason |
|---|---|
| Only Bash output is rewritten | Its response shape is documented. Shapes for Read, Grep and MCP tools are not, and a mismatched `updatedToolOutput` could break results. |
| No retroactive masking of old tool output | Hooks only see the current call. This was in the first proposal and was dropped after verifying the API. |
| Read guard denies only on the 3rd identical read of an unchanged file | One repeat is common and harmless; two repeats of the same unchanged content are almost certainly waste. Reads with other offsets or limits are distinct. |
| State resets on compact and clear | After compaction earlier content is gone from context, so re-reading is legitimate. |
| Budget warning is advisory (`additionalContext`) | The estimate is a heuristic. It must never block work. |
| Truncate above 12k chars; head 3k + tail 6k | Claude Code already caps Bash output itself (about 30k chars; larger output is persisted to a file and only a ~2 KB head preview is shown). A 30k threshold therefore never fired. At 12k our truncation adds value by keeping the tail and error-like lines, which the built-in preview drops. |
| Spill to `scratchpad_dir` when provided | Claude can read it without extra permission prompts. |
| Node.js, no dependencies | Hooks run on every call, so startup time and supply-chain surface matter. |

## Measuring savings

The audit log records one `tool` entry per tool result (size before `chars` and after `sent`, plus the `steps` we applied: method, characters saved, lossless or not), blocked reads (file size avoided) and every access to a spill file (`spill-read`). Lossless steps (JSON minify) are never offset by read-backs; lossy ones (log folding, truncation) are. `stats.js` reports gross savings, subtracts spill read-backs to get net savings, and states clearly that all figures are chars/4 heuristics.

## Side panel

`hooks/register.tsx` is a function-hooks module (declared in `hooks/panel.json`, referenced from `plugin.json`). It opens a pane that reads `log.jsonl` through `$.fs` and aggregates it with `hooks/aggregate.mjs`, the same pure module `scripts/stats.js` uses, for three scopes: the current session (`CLAUDE_CODE_SESSION_ID`), the current project (`CLAUDE_PROJECT_DIR`) and everything. A 5 second timer redraws it. Log entries carry a `project` field since 0.2.0; older entries count only toward global. Only the last 3 MiB of the log are read. ### Usage and percentage

Hook input carries no token counts, so Claude's own usage is read from the session transcripts (`~/.claude/projects/<project>/<session>.jsonl`, or `$CLAUDE_CONFIG_DIR/projects`). `scripts/lib/usage.js` totals each assistant message's `usage` (input, cache write, cache read, output) incrementally with cached byte offsets, time-boxed, run by a `SessionStart` and a `Stop` hook. Streaming chunks of one message share `message.id`; the last chunk is final. Sidechain (subagent) messages are skipped. The percentage is `saved / (saved + new input)`, where new input is input plus cache-write tokens, the kind savings act on. For the project and global scopes only transcripts touched since the plugin first logged anything are counted, otherwise old history would dilute the percentage. Cache reads are excluded from the denominator on purpose: they are re-reads, not new content, and are billed at a fraction.

Whether a given surface draws the pane is up to the host; the pane is verified in the plugin test harness, not in every client.

## Behavioral guidance

Research (JetBrains' observation-masking study, Anthropic's context-management guidance) suggests the largest safe wins are behavioral: keep noisy exploration in subagents, reset context between tasks, and do not break the prompt cache. Hooks cannot mask old tool output retroactively, so this guidance ships as a skill and as text in budget warnings instead of as automation.

## Known limitations

- Parallel tool calls can race on the state file. The worst case is an inaccurate counter, never an error.
- The budget estimate counts tool output only (chars / 4), not user or assistant messages, so it understates real usage.
- A deny from the read guard costs one round trip; the model must use Grep or another range.
- `updatedToolOutput` availability depends on the Claude Code version. If unsupported, the output is simply not changed.

## Possible future work

- Truncation for `Grep`/`Glob` once their `tool_response` shapes are verified.
- Estimate context from `transcript_path` once usage fields are documented.
- Per-project configuration file.


## Format-aware compression

`scripts/lib/format.js` works on whole units only: JSON minification removes whitespace outside strings (the input is parsed first, so only valid JSON is touched), and log folding keeps the first line of every repeated shape in place with a `×N` count, never folds lines with error/warning words, and preserves order. Lossy steps always save the full original to disk and say so in the output; if the file cannot be written, only the lossless step is applied. Per-token compressors (LLMLingua style) are deliberately not used because they damage tool-using agents.
