---
name: token-saving-guide
description: Practical, low-risk habits for keeping Claude Code context and token use down. Use when the user asks how to save tokens, reduce context size or cost, or when a token-saver budget warning appears.
---

# Token saving guide

Behavioral habits first; they cost no information and no tooling. Apply the ones that fit the situation and say briefly which you are applying.

## 1. Keep the main context clean
- **Delegate noisy exploration to a subagent** (wide searches, reading many files, log digging). Only its conclusion returns to the main context. Give it a narrow, explicit question, otherwise it wanders.
- **Prefer targeted reads**: Grep for the symbol, then Read with `offset`/`limit`, instead of reading whole files.
- **Do not re-read unchanged files.** The token-saver plugin nudges and eventually blocks identical re-reads; use Grep or another range instead.

## 2. Reset at task boundaries
- Suggest `/clear` when the user switches to an unrelated task, so stale context is not resent on every turn.
- Suggest `/compact` mid-task only at a natural pause, after the current subtask is finished, with a note on what must survive.

## 3. Protect the prompt cache
- Cache reads cost roughly a tenth of normal input, so avoid breaking the cache: do not change model or effort in the middle of a session unless needed, and keep long stable instructions at the start.
- Idle gaps can expire the cache (about an hour on a subscription, five minutes on an API key); a long pause followed by a big context is a good moment for `/clear` or `/compact`.

## 4. Handle truncated output honestly
- If a tool result contains `[token-saver: OUTPUT TRUNCATED ...]`, the middle was omitted but is saved in full at the path shown. Grep that file for what you need. Never assume the omitted part succeeded or was empty.

## What not to do
- Do not summarize tool output from memory and then act on the summary as if it were the original.
- Do not skip verification steps just to save tokens; correctness outranks cost.
