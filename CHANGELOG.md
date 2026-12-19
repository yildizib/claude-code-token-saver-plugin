# Changelog

## 0.1.0

- Redundant-read guard (`PreToolUse(Read)`).
- Recoverable Bash output truncation (`PostToolUse(Bash)`).
- Context budget warnings at 70% and 90% (`PostToolUse`).
- State reset and pruning (`SessionStart`).
- Audit log, kill switch, environment-based configuration.
