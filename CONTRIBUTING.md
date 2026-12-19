# Contributing

## Ground rules

1. A change must never silently remove information the model may need. If it removes anything, the content must be recoverable and the model must be told.
2. Hooks must fail open: wrap new logic in `run()` from `scripts/lib/common.js` and never exit non-zero on error.
3. No runtime dependencies.
4. Every new behavior needs a test in `test/`.
5. Verify API shapes against the official hooks reference before relying on them. Record them in `docs/DESIGN.md`.

## Workflow

```bash
npm test
claude plugin validate .
```

Manual end-to-end check:

```bash
claude --plugin-dir . -p "run: seq 1 20000"
node scripts/stats.js
```

## Commit style

Short imperative subject line, with a body explaining *why* when it is not obvious.
