# Changelog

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
