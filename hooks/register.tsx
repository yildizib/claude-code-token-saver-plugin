import { atom, read, update } from 'claude-code'
import type { Register } from 'claude-code'

import { formatPercent, formatTokens, parseLog, scopes, withUsage } from './aggregate.mjs'
import type { ScopeWithUsage, UsageCache } from './aggregate.mjs'

const PANE = 'token-saver'
const MAX_READ = 3 * 1024 * 1024
// Bumped on a timer so the pane redraws while the log grows.
const tick = atom({ plugin: 'token-saver', key: 'tick' } as const, 0, {
  shape: 'tick-1',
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
  const base = scopes(await loadLog($, who.dataDir), who)
  const cache = await loadUsage($, who.dataDir)

  return { who, cache, s: withUsage(base, cache, who) }
}

function summaryLine(label: string, s: ScopeWithUsage) {
  return `${label}: ~${formatTokens(s.totalNetTokens)} tokens saved, ${formatPercent(s.percentSaved)} of ${formatTokens(s.newInputTokens + s.totalNetTokens)} new input (${s.truncations} truncations, ${s.readBlocks} blocked reads)`
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'token-saver',
      description: 'Token Saver statistics in the side panel: /token-saver stats',
    })
    if ((await $.env.get('TOKEN_SAVER_PANEL')) !== '0') {
      void $.ui.open({ id: PANE, title: 'Token Saver' })
    }
    $.clock.every(5000, () => update($, tick, n => n + 1))

    return next(e)
  })

  on('command.run', { command: 'token-saver' }, async ($, e) => {
    const arg = e.args.trim().toLowerCase()
    if (arg !== '' && arg !== 'stats' && arg !== 'panel') {
      return { text: 'Usage: /token-saver stats  (opens the Token Saver side panel)' }
    }
    await $.ui.open({ id: PANE, title: 'Token Saver' })
    const { s } = await overview($)

    return {
      text: [
        'Token Saver panel opened. Savings are estimates (chars/4); usage is from Claude transcripts:',
        summaryLine('Session', s.session),
        summaryLine('Project', s.project),
        summaryLine('Global', s.global),
      ].join('\n'),
    }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text } = $.ui.resolve(e)
    await read($, tick) // redraw on every tick
    const { who, cache, s } = await overview($)
    const name = (who.project ?? '').split('/').filter(Boolean).pop() ?? 'project'

    const block = (title: string, x: ScopeWithUsage) => (
      <Box flexDirection="column" gap={0}>
        <Text bold>{title}</Text>
        <Text>
          Saved ~{formatTokens(x.totalNetTokens)} tokens ({formatPercent(x.percentSaved)})
        </Text>
        <Text dimColor>
          Used: {formatTokens(x.newInputTokens)} new input, {formatTokens(x.usage.output)} output
        </Text>
        <Text dimColor>
          {x.truncations} truncations, ~{formatTokens(x.truncationNetTokens)} net
        </Text>
        <Text dimColor>
          {x.readBlocks} blocked reads, ~{formatTokens(x.blockedReadTokens)}
        </Text>
        <Text dimColor>
          {x.nudges} nudges, {x.budgetWarns} budget warnings
        </Text>
      </Box>
    )

    return (
      <Box flexDirection="column" gap={1}>
        {block('This session', s.session)}
        {block(`Project: ${name}`, s.project)}
        {block(`All projects (${s.global.sessions} sessions)`, s.global)}
        <Text dimColor>
          Saved is an estimate (chars / 4, net of read-backs). Used comes from Claude transcripts
          {cache.complete === false ? ' (still scanning older sessions)' : ''}. Percent = saved / (saved + new input).
        </Text>
      </Box>
    )
  })
}
