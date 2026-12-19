import { expect, test } from 'claude-code/testing'

const PANE = {
  plugin: 'token-saver',
  component: 'Pane',
  requestId: 'token-saver',
  props: {
    title: 'Token Saver',
    isFocused: false,
    bodyColumns: 40,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 20 },
    view: {},
  },
} as const

const LOG = [
  { session: 's1', project: '/p', action: 'truncate', originalChars: 24000, keptChars: 8000 },
  {
    session: 's1', project: '/p', action: 'tool', tool: 'Bash', chars: 40000, sent: 4000,
    steps: [['log-fold', 36000, false]],
  },
  { session: 's2', project: '/q', action: 'deny', avoidedChars: 8000 },
]
  .map(e => JSON.stringify(e))
  .join('\n')

const USAGE = JSON.stringify({
  complete: true,
  files: {
    a: { session: 's1', project: '-p', totals: { input: 0, cacheCreate: 12000, cacheRead: 900, output: 300, turns: 3 }, pending: null },
    b: { session: 's2', project: '-q', totals: { input: 0, cacheCreate: 8000, cacheRead: 0, output: 100, turns: 2 }, pending: null },
  },
})

test('the pane shows session, project and global savings', async ($, on) => {
  on('process.hookEnv', () => ({
    value: { CLAUDE_CODE_SESSION_ID: 's1', CLAUDE_PROJECT_DIR: '/p', CLAUDE_PLUGIN_DATA: '/data' },
  }))
  on('fs.stat', () => ({ value: { kind: 'file', size: LOG.length, mtimeMs: 0, isLink: false } }))
  on('fs.read', (_, e: any) => ({ value: String(e.path).endsWith('usage.json') ? USAGE : LOG }))

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.find({ type: 'Text', text: /This session/ }))?.text).toBe('This session')
    expect((await ui.find({ type: 'Text', text: /Project: p/ }))?.text).toBe('Project: p')
    expect(await ui.find({ type: 'Text', text: /All projects \(2 sessions\)/ })).toBeTruthy()
    // session s1: saved 13000 tokens (52000 chars), 12000 new input -> 52%
    expect(await ui.find({ type: 'Text', text: /~13\.0k tokens saved/ })).toBeTruthy()
    expect(await ui.find({ type: 'Text', text: /Share of new input \(12\.0k used\)/ })).toBeTruthy()
    // the tool output row: 10.0k -> 1.0k tokens
    expect(await ui.find({ type: 'Text', text: /10\.0k → 1\.0k/ })).toBeTruthy()
    expect(await ui.find({ type: 'Text', text: /log folding \(1×\)/ })).toBeTruthy()
    await ui.unmount()
  }
})

test('the pane copes with no log yet', async ($, on) => {
  on('process.hookEnv', () => ({ value: { CLAUDE_PLUGIN_DATA: '/data' } }))
  on('fs.stat', () => { throw new Error('ENOENT') })

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /0 compressions/ })).toBeTruthy()
  await ui.unmount()
})

test('the pane says usage is pending instead of showing 100%', async ($, on) => {
  on('process.hookEnv', () => ({
    value: { CLAUDE_CODE_SESSION_ID: 's1', CLAUDE_PROJECT_DIR: '/p', CLAUDE_PLUGIN_DATA: '/data' },
  }))
  on('fs.stat', () => ({ value: { kind: 'file', size: LOG.length, mtimeMs: 0, isLink: false } }))
  on('fs.read', (_, e: any) => {
    if (String(e.path).endsWith('usage.json')) throw new Error('ENOENT')
    return { value: LOG }
  })

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /usage pending/ })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /100%/ })).toBeFalsy()
  await ui.unmount()
})

const DETAIL_PANE = { ...PANE, requestId: 'token-saver-detail', props: { ...PANE.props, title: 'Token Saver: usage detail' } } as const

const DETAIL_LOG = [
  { ts: '2026-12-19T10:00:00Z', session: 's1', project: '/p', action: 'tool', tool: 'Bash', chars: 40000, sent: 4000, steps: [['log-fold', 36000, false]] },
  { ts: '2026-12-19T10:05:00Z', session: 's1', project: '/p', action: 'tool', tool: 'mcp__github__list_prs', chars: 8000, sent: 8000 },
  { ts: '2026-12-19T10:06:00Z', session: 's1', project: '/p', action: 'tool', tool: 'Skill', chars: 2000, sent: 2000, skill: 'frontend-design' },
  { ts: '2026-12-19T10:07:00Z', session: 's2', project: '/q', action: 'tool', tool: 'Read', chars: 8000, sent: 4000, steps: [['read-delta', 4000, true]] },
]
  .map(e => JSON.stringify(e))
  .join('\n')

test('the detail pane breaks usage down by tool, MCP server and skill, and switches scope', async ($, on) => {
  on('process.hookEnv', () => ({
    value: { CLAUDE_CODE_SESSION_ID: 's1', CLAUDE_PROJECT_DIR: '/p', CLAUDE_PLUGIN_DATA: '/data' },
  }))
  on('fs.stat', () => ({ value: { kind: 'file', size: DETAIL_LOG.length, mtimeMs: 0, isLink: false } }))
  on('fs.read', (_, e: any) => {
    if (String(e.path).endsWith('usage.json')) throw new Error('ENOENT')
    return { value: DETAIL_LOG }
  })

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...DETAIL_PANE, surface })
    expect(await ui.find({ type: 'Text', text: /This session/ })).toBeTruthy()
    expect(await ui.find({ type: 'Text', text: /Bash \(1×\)/ })).toBeTruthy()
    expect(await ui.find({ type: 'Text', text: /github \(1×\)/ })).toBeTruthy()
    expect(await ui.find({ type: 'Text', text: /frontend-design/ })).toBeTruthy()
    // the other session's Read is not in this scope
    expect(await ui.find({ type: 'Text', text: /Read \(1×\)/ })).toBeFalsy()
    await ui.unmount()
  }
})
