import { atom, read, update } from 'claude-code'
import type { Register } from 'claude-code'

import { COMPACT_INSTRUCTIONS, decide, parseConfig } from './autocompact.mjs'
import { detail, spark } from './detail.mjs'
import type { ContextState } from './autocompact.mjs'

import {
  formatPercent,
  formatTokens,
  methodLabel,
  parseLog,
  renderReport,
  scopes,
  sizeChange,
  topEvents,
  withUsage,
} from './aggregate.mjs'
import type { ScopeWithUsage, UsageCache } from './aggregate.mjs'

const PANE = 'token-saver'
const DETAIL = 'token-saver-detail'
const SCAN_EVERY_TICKS = 12 // 12 x 5 s: refresh Claude's usage totals once a minute
const MAX_READ = 3 * 1024 * 1024
// Bumped on a timer so the pane redraws while the log grows.
const tick = atom({ plugin: 'token-saver', key: 'tick' } as const, 0, {
  shape: 'tick-1',
})

type Scope = 'session' | 'project' | 'global'
const SCOPES: { id: Scope; label: string }[] = [
  { id: 'session', label: 'Session' },
  { id: 'project', label: 'Project' },
  { id: 'global', label: 'All projects' },
]
const detailScope = atom({ plugin: 'token-saver', key: 'detailScope' } as const, 'session' as Scope, {
  shape: 'detail-scope-1',
})

type Ids = { session?: string; project?: string; dataDir?: string }

async function ids($: any): Promise<Ids> {
  try {
    const env = await $.process.hookEnv()
    return {
      session: env.CLAUDE_CODE_SESSION_ID,
      project: env.CLAUDE_PROJECT_DIR,
      dataDir: env.CLAUDE_PLUGIN_DATA,
    }
  } catch {
    return {}
  }
}

async function loadLog($: any, dataDir?: string) {
  if (!dataDir) return []
  const file = `${dataDir}/log.jsonl`
  try {
    const { size } = await $.fs.stat(file)
    if (size <= MAX_READ) return parseLog(await $.fs.read(file))
    const text: string = await $.fs.read(file, {
      offset: size - MAX_READ,
      length: MAX_READ,
    })
    return parseLog(text.slice(text.indexOf('\n') + 1)) // drop the cut first line
  } catch {
    return [] // no log yet
  }
}

// Claude's own per-transcript usage totals, kept by scripts/usage-scan.js.
async function loadUsage($: any, dataDir?: string): Promise<UsageCache> {
  if (!dataDir) return { files: {} }
  try {
    const cache = JSON.parse(await $.fs.read(`${dataDir}/usage.json`))
    return cache && cache.files ? cache : { files: {} }
  } catch {
    return { files: {} }
  }
}

async function overview($: any) {
  const who = await ids($)
  const entries = await loadLog($, who.dataDir)
  const base = scopes(entries, who)
  const cache = await loadUsage($, who.dataDir)

  return { who, cache, entries, s: withUsage(base, cache, who) }
}

// The panel keeps usage.json current itself, so it works even before the Stop and
// SessionStart command hooks have run (e.g. right after an update).
let isScanning = false
async function scan($: any) {
  if (isScanning) return
  isScanning = true
  try {
    await $.process.run(['node', `${$.plugin.root}/scripts/usage-scan.js`, '--scan'], {
      env: await $.process.hookEnv(),
    })
  } catch {
    /* best effort */
  } finally {
    isScanning = false
  }
}

// ---- context auto-action: compact (or warn) when the window gets this full ----

let ctxState: ContextState = { armed: true, lastAt: 0 }
let ctxBusy = false

async function logEvent($: any, action: string, data: Record<string, unknown>) {
  try {
    await $.process.run(['node', `${$.plugin.root}/scripts/log-event.js`, action, JSON.stringify(data)], {
      env: await $.process.hookEnv(),
    })
  } catch {
    /* best effort */
  }
}

async function contextAction($: any) {
  if (ctxBusy) return
  ctxBusy = true
  try {
    const who = await ids($)
    let text = ''
    try {
      if (who.dataDir) text = await $.fs.read(`${who.dataDir}/settings.json`)
    } catch {
      /* no settings yet: defaults */
    }
    const cfg = parseConfig(text, await $.env.get('TOKEN_SAVER_CONTEXT'))
    const { context } = await $.session.usage()
    const percent: number | undefined = context.percent
    // Tell the command hooks how full the window is (adaptive truncation limits).
    if (typeof percent === 'number') await logEvent($, 'context-fill', { percent })
    const { action, state } = decide(percent, cfg, ctxState, Date.now())
    ctxState = state
    if (action === 'none') return

    const now = `${percent}% of the context window`
    if (action === 'warn') {
      $.ui.toast(`token-saver: context is ${now}. Consider /compact at a good stopping point.`)
      await logEvent($, 'auto-compact-warn', { percent, threshold: cfg.threshold, mode: cfg.mode })
      return
    }

    $.ui.toast(`token-saver: context is ${now}, compacting (switch off: /token-saver context off)`)
    // The turn that just ended may still be settling: retry a few times.
    let lastError = ''
    for (let attempt = 0; attempt < 4; attempt++) {
      await $.clock.sleep(1500 * (attempt + 1))
      try {
        const r: any = await $.session.compact({ instructions: COMPACT_INSTRUCTIONS })
        if (r && 'skip' in r) {
          lastError = 'skipped by another hook'
          break
        }
        await logEvent($, 'auto-compact', {
          percent, threshold: cfg.threshold, mode: cfg.mode,
          tokensBefore: r?.tokensBefore, tokensAfter: r?.tokensAfter,
        })
        return
      } catch (err) {
        lastError = String(err)
      }
    }
    ctxState = { armed: true, lastAt: Date.now() - 4 * 60 * 1000 } // try again in about a minute
    await logEvent($, 'auto-compact-failed', { percent, threshold: cfg.threshold, mode: cfg.mode, error: lastError })
  } catch {
    /* never disturb the session */
  } finally {
    ctxBusy = false
  }
}

let ticks = 0

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'token-saver',
      description: 'Token Saver statistics in the side panel: /token-saver usage | usage detail',
    })
    if ((await $.env.get('TOKEN_SAVER_PANEL')) === '1') {
      void $.ui.open({ id: PANE, title: 'Token Saver' })
    }
    void scan($)
    $.clock.every(5000, async () => {
      ticks += 1
      if (ticks % SCAN_EVERY_TICKS === 0) void scan($)
      await update($, tick, n => n + 1)
    })

    return next(e)
  })

  // Between turns, on the main conversation only.
  on('turn.complete', async ($, e, next) => {
    if (e.agentId === undefined && !e.isAborted) void contextAction($)
    return next(e)
  })

  on('command.run', { command: 'token-saver' }, async ($, e) => {
    const words = e.args.trim().toLowerCase().split(/\s+/).filter(Boolean)
    const arg = words.join(' ')
    // /token-saver status | /token-saver <feature> open|close  (see scripts/mode.js)
    const [first = '', second = ''] = words
    const safe = words.length <= 3 && words.every(w => /^[a-z0-9.%]+$/.test(w))
    if (safe && (first === 'status' || first === 'context' || (words.length === 2 && /^[a-z]+$/.test(first) && /^(open|close|on|off|status)$/.test(second)))) {
      try {
        const r = await $.process.run(['node', `${$.plugin.root}/scripts/mode.js`, ...words], {
          env: await $.process.hookEnv(),
        })
        return { text: r.stdout.trim() || r.stderr.trim() || 'token-saver: no output' }
      } catch (err) {
        return { text: `token-saver: could not run mode.js (${String(err)})` }
      }
    }
    if (arg === 'usage detail' || arg === 'detail') {
      await $.ui.open({ id: DETAIL, title: 'Token Saver: usage detail' })
      void scan($)
      return { text: 'Token Saver usage detail opened in the side panel (Session / Project / All projects).' }
    }
    if (arg !== '' && arg !== 'usage' && arg !== 'stats' && arg !== 'panel') {
      return {
        text: 'Usage: /token-saver usage | usage detail | status | <feature> open|close | context 0.70 [compact|warn|off]   (features: delta, dedup, format, truncate, adaptive, guard)',
      }
    }
    await scan($) // /token-saver usage prints in the chat; the panels are opened by `usage detail`. So the numbers below include Claude's current usage
    const { who, s } = await overview($)
    const name = (who.project ?? '').split('/').filter(Boolean).pop() ?? 'project'

    return { text: renderReport(s, { projectName: name }) }
  })

  on('ui.render', { component: 'Pane', requestId: DETAIL }, async ($, e) => {
    const { Box, Text, Button } = $.ui.resolve(e)
    await read($, tick)
    const scope = (await read($, detailScope)) as Scope
    const { who, cache, entries, s } = await overview($)
    const name = (who.project ?? '').split('/').filter(Boolean).pop() ?? 'project'
    const x: ScopeWithUsage = s[scope]
    const mine = entries.filter((en: any) =>
      scope === 'session' ? en.session === who.session : scope === 'project' ? en.project === who.project : true,
    )
    const d = detail(mine, { maxBuckets: 24 })

    const mono = e.surface === 'terminal'
    const track = mono ? 'userMessageBackground' : 'promptBorder'
    const meter = (percent: number | null, color: string) => {
      const p = Math.max(0, Math.min(100, Math.round(percent ?? 0)))
      return (
        <Box width="100%" height={mono ? 1 : 0.3} backgroundColor={track}>
          <Box width={`${p}%`} height={mono ? 1 : 0.3} backgroundColor={color} />
        </Box>
      )
    }
    const row = (key: string, label: string, value: string, percent: number | null, color: string) => (
      <Box key={key} flexDirection="column" gap={0}>
        <Box justifyContent="space-between">
          <Text dimColor>{label}</Text>
          <Text>{value}</Text>
        </Box>
        {meter(percent, color)}
      </Box>
    )
    const section = (title: string, children: any, hint?: string) => (
      <Box flexDirection="column" gap={1} borderStyle="round" borderColor="promptBorder" paddingX={1}>
        <Box justifyContent="space-between">
          <Text bold>{title}</Text>
          {hint ? <Text dimColor>{hint}</Text> : null}
        </Box>
        {children}
      </Box>
    )

    const maxSeen = Math.max(1, ...[...d.tools, ...d.mcp].map(r => r.seenTokens))
    const groupRows = (rows: typeof d.tools, color: string, prefix: string) =>
      rows.slice(0, 8).map(r =>
        row(
          `${prefix}${r.name}`,
          `${r.name} (${r.calls}×)`,
          r.savedTokens > 0
            ? `${formatTokens(r.seenTokens)} → ${formatTokens(r.sentTokens)}  −${formatPercent(r.reducedPercent)}`
            : formatTokens(r.seenTokens),
          (r.seenTokens / maxSeen) * 100,
          color,
        ),
      )
    const maxMethod = Math.max(1, ...x.methods.map(m => m.tokens), x.blockedReadTokens)
    const methodRows = [
      ...x.methods.map(m => ({ k: m.method, label: `${methodLabel(m.method)} (${m.count}×)`, tokens: m.tokens })),
      ...(x.readBlocks ? [{ k: 'blocked', label: `blocked re-reads (${x.readBlocks}×)`, tokens: x.blockedReadTokens }] : []),
    ]
    const buckets = d.timeline.buckets
    const peak = buckets.reduce((m, b) => Math.max(m, b.tokens), 0)
    const maxSkill = Math.max(1, ...d.skills.map(k => k.calls))
    const scopeTitle =
      scope === 'session' ? 'This session' : scope === 'project' ? `Project: ${name}` : `All projects (${x.sessions} sessions)`

    return (
      <Box flexDirection="column" gap={1}>
        <Box gap={1}>
          {SCOPES.map(sc => (
            <Button
              key={sc.id}
              variant={sc.id === scope ? 'primary' : 'secondary'}
              onPress={() => update($, detailScope, () => sc.id)}
            >
              {sc.label}
            </Button>
          ))}
        </Box>

        {section(
          scopeTitle,
          <Box flexDirection="column" gap={1}>
            <Box justifyContent="space-between">
              <Text bold color="success">
                ~{formatTokens(x.totalNetTokens)} tokens saved
              </Text>
              <Text bold>{x.percentSaved === null ? 'n/a' : formatPercent(x.percentSaved)}</Text>
            </Box>
            {row(
              'share',
              x.percentSaved === null
                ? 'Share of new input (usage pending)'
                : `Share of new input (${formatTokens(x.newInputTokens)} used)`,
              formatPercent(x.percentSaved),
              x.percentSaved,
              'success',
            )}
            {x.toolCalls > 0
              ? row(
                  'out',
                  `Tool output, ${x.toolCalls} calls`,
                  `${formatTokens(x.seenTokens)} → ${formatTokens(x.sentTokens)}  −${formatPercent(x.outputReducedPercent)}`,
                  x.outputReducedPercent,
                  'claude',
                )
              : null}
            {x.repeatPercent !== null && x.fingerprinted > 0
              ? row(
                  'rep',
                  `Repeated results (${x.repeats} of ${x.fingerprinted})`,
                  `~${formatTokens(x.repeatTokens)}`,
                  x.repeatPercent,
                  'warning',
                )
              : null}
            <Text dimColor>
              {x.contextTokens !== null ? `Context now ${formatTokens(x.contextTokens)} · ` : ''}
              {x.usage.turns} turns · {formatTokens(x.usage.output)} output
            </Text>
          </Box>,
        )}

        {section(
          'Savings over time',
          buckets.length === 0 ? (
            <Text dimColor>No savings recorded yet.</Text>
          ) : (
            <Box flexDirection="column" gap={0}>
              <Box mono>
                <Text color="success">{spark(buckets.map(b => b.tokens))}</Text>
              </Box>
              <Box justifyContent="space-between">
                <Text dimColor>{buckets[0]?.label}</Text>
                <Text dimColor>{buckets[buckets.length - 1]?.label}</Text>
              </Box>
              <Text dimColor>
                per {d.timeline.unit} · peak {formatTokens(peak)} tokens
              </Text>
            </Box>
          ),
        )}

        {methodRows.length > 0
          ? section(
              'Where the savings came from',
              <Box flexDirection="column" gap={1}>
                {methodRows.map(r => row(r.k, r.label, `~${formatTokens(r.tokens)}`, (r.tokens / maxMethod) * 100, 'permission'))}
                {x.readBackTokens > 0 ? (
                  <Text dimColor>−{formatTokens(x.readBackTokens)} read back from spill files (already subtracted)</Text>
                ) : null}
              </Box>,
            )
          : null}

        {d.tools.length > 0
          ? section('By tool', <Box flexDirection="column" gap={1}>{groupRows(d.tools, 'claude', 't:')}</Box>, 'seen → sent')
          : null}
        {d.mcp.length > 0
          ? section('By MCP server', <Box flexDirection="column" gap={1}>{groupRows(d.mcp, 'permission', 'm:')}</Box>, 'seen → sent')
          : null}
        {d.skills.length > 0
          ? section(
              'Skills used',
              <Box flexDirection="column" gap={1}>
                {d.skills.slice(0, 8).map(k => row(`k:${k.name}`, k.name, `${k.calls}×`, (k.calls / maxSkill) * 100, 'success'))}
              </Box>,
              'calls',
            )
          : null}

        {topEvents(x, 5).length > 0
          ? section(
              'Biggest compressions',
              <Box flexDirection="column" gap={0}>
                {topEvents(x, 5).map((ev, i) => (
                  <Text key={`b${i}`} dimColor>
                    {ev.tool ?? 'Bash'} {sizeChange(ev.seenChars, ev.sentChars)} via {ev.methods.join(' + ')}
                  </Text>
                ))}
              </Box>,
            )
          : null}

        {section(
          'Events',
          <Text dimColor>
            {x.compressions} compressions · {x.readBlocks} blocked reads · {x.nudges} nudges · {x.budgetWarns} budget
            warnings · {x.autoCompacts} auto-compacts · {x.autoCompactWarns} context warnings
          </Text>,
        )}

        <Text dimColor>
          Estimates (chars / 4), net of read-backs. Usage comes from Claude transcripts
          {cache.complete === false ? ' (still scanning older sessions)' : ''}. Percent = saved / (saved + new input).
          Skills appear once a Skill call has been logged.
        </Text>
      </Box>
    )
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text } = $.ui.resolve(e)
    await read($, tick) // redraw on every tick
    const { who, cache, s } = await overview($)
    const name = (who.project ?? '').split('/').filter(Boolean).pop() ?? 'project'

    const mono = e.surface === 'terminal'
    const track = mono ? 'userMessageBackground' : 'promptBorder'

    // A level meter: coloured Box of whole-percent width inside a track.
    const meter = (percent: number | null, color: string) => {
      const p = Math.max(0, Math.min(100, Math.round(percent ?? 0)))
      return (
        <Box width="100%" height={mono ? 1 : 0.3} backgroundColor={track}>
          <Box width={`${p}%`} height={mono ? 1 : 0.3} backgroundColor={color} />
        </Box>
      )
    }

    const row = (label: string, value: string, percent: number | null, color: string) => (
      <Box flexDirection="column" gap={0}>
        <Box justifyContent="space-between">
          <Text dimColor>{label}</Text>
          <Text>{value}</Text>
        </Box>
        {meter(percent, color)}
      </Box>
    )

    const block = (title: string, x: ScopeWithUsage) => {
      const maxMethod = Math.max(1, ...x.methods.map(m => m.tokens), x.blockedReadTokens)
      const rows = [
        ...x.methods.map(m => ({ label: `${methodLabel(m.method)} (${m.count}×)`, tokens: m.tokens })),
        ...(x.readBlocks
          ? [{ label: `blocked re-reads (${x.readBlocks}×)`, tokens: x.blockedReadTokens }]
          : []),
      ]
      return (
        <Box flexDirection="column" gap={1} borderStyle="round" borderColor="promptBorder" paddingX={1}>
          <Box justifyContent="space-between">
            <Text bold>{title}</Text>
            {x.contextTokens !== null ? (
              <Text dimColor>context now {formatTokens(x.contextTokens)}</Text>
            ) : null}
          </Box>
          <Box justifyContent="space-between">
            <Text bold color="success">
              ~{formatTokens(x.totalNetTokens)} tokens saved
            </Text>
            <Text bold>{x.percentSaved === null ? 'n/a' : formatPercent(x.percentSaved)}</Text>
          </Box>
          {row(
            x.percentSaved === null
              ? 'Share of new input (usage pending)'
              : `Share of new input (${formatTokens(x.newInputTokens)} used)`,
            formatPercent(x.percentSaved),
            x.percentSaved,
            'success',
          )}
          {x.toolCalls > 0
            ? row(
                `Tool output, ${x.toolCalls} calls`,
                `${formatTokens(x.seenTokens)} → ${formatTokens(x.sentTokens)}  −${formatPercent(x.outputReducedPercent)}`,
                x.outputReducedPercent,
                'claude',
              )
            : null}
          {rows.length > 0 ? (
            <Box flexDirection="column" gap={0}>
              <Text dimColor>Where the savings came from</Text>
              {rows.map(r =>
                row(r.label, `~${formatTokens(r.tokens)}`, (r.tokens / maxMethod) * 100, 'permission'),
              )}
            </Box>
          ) : null}
          {x.readBackTokens > 0 ? (
            <Text dimColor>
              −{formatTokens(x.readBackTokens)} read back from spill files (already subtracted)
            </Text>
          ) : null}
          {topEvents(x, 2).map(ev => (
            <Text dimColor>
              Biggest: {ev.tool ?? 'Bash'} {sizeChange(ev.seenChars, ev.sentChars)} via {ev.methods.join(' + ')}
            </Text>
          ))}
          <Text dimColor>
            {x.compressions} compressions · {x.readBlocks} blocked reads · {x.nudges} nudges · {x.budgetWarns} budget warnings
          </Text>
        </Box>
      )
    }

    return (
      <Box flexDirection="column" gap={1}>
        {block('This session', s.session)}
        {block(`Project: ${name}`, s.project)}
        {block(`All projects (${s.global.sessions} sessions)`, s.global)}
        <Text dimColor>
          Estimates (chars / 4), net of read-backs. Usage comes from Claude transcripts
          {cache.complete === false ? ' (still scanning older sessions)' : ''}. Percent = saved / (saved + new input).
        </Text>
      </Box>
    )
  })
}
