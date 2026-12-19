import { atom, read, update } from 'claude-code'
import type { Register } from 'claude-code'

import { formatTokens, parseLog, scopes } from './aggregate.mjs'
import type { Summary } from './aggregate.mjs'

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

function summaryLine(label: string, s: Summary) {
  return `${label}: ~${formatTokens(s.totalNetTokens)} tokens saved (${s.truncations} truncations, ${s.readBlocks} blocked reads)`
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
    const who = await ids($)
    const s = scopes(await loadLog($, who.dataDir), who)

    return {
      text: [
        'Token Saver panel opened. Estimates (chars/4):',
        summaryLine('Session', s.session),
        summaryLine('Project', s.project),
        summaryLine('Global', s.global),
      ].join('\n'),
    }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text } = $.ui.resolve(e)
    await read($, tick) // redraw on every tick
    const who = await ids($)
    const s = scopes(await loadLog($, who.dataDir), who)
    const name = (who.project ?? '').split('/').filter(Boolean).pop() ?? 'project'

    const block = (title: string, x: Summary) => (
      <Box flexDirection="column" gap={0}>
        <Text bold>{title}</Text>
        <Text>~{formatTokens(x.totalNetTokens)} tokens saved</Text>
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
        <Text dimColor>Estimates: chars / 4, net of spill read-backs.</Text>
      </Box>
    )
  })
}
