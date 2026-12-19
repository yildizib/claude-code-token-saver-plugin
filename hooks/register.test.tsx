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
    // session s1: saved 4000 tokens (16000 chars), 12000 new input -> 25%
    expect(await ui.find({ type: 'Text', text: /Saved ~4\.0k tokens \(25%\)/ })).toBeTruthy()
    expect(await ui.find({ type: 'Text', text: /Used: 12\.0k new input/ })).toBeTruthy()
    await ui.unmount()
  }
})

test('the pane copes with no log yet', async ($, on) => {
  on('process.hookEnv', () => ({ value: { CLAUDE_PLUGIN_DATA: '/data' } }))
  on('fs.stat', () => { throw new Error('ENOENT') })

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /0 truncations/ })).toBeTruthy()
  await ui.unmount()
})
